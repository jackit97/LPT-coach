import { sign, verify } from 'hono/jwt';
import { db } from './db.js';

const EXPIRES_SECONDS = 60 * 60 * 24 * 7; // 7 days

export class MissingSecretError extends Error {
  constructor() {
    super('JWT_SECRET non configurato sul worker: impostalo con npx wrangler secret put JWT_SECRET');
    this.status = 503;
  }
}

// Chiave per firmare token e link: obbligatoria, nessun valore di riserva (chi la conosce puo' entrare come chiunque)
export function jwtSecret(env) {
  const secret = env?.JWT_SECRET;
  if (!secret) throw new MissingSecretError();
  return secret;
}

// tv = versione dei token dell'utente: il reset della password la aumenta e i token vecchi smettono di valere
export async function signToken(payload, env) {
  const exp = Math.floor(Date.now() / 1000) + EXPIRES_SECONDS;
  return sign({ ...payload, exp }, jwtSecret(env));
}

export async function verifyToken(token, env) {
  return verify(token, jwtSecret(env), 'HS256');
}

// Ruolo e versione del token letti dal database (cache di 30 s per istanza del worker):
// un cambio di ruolo o un reset della password valgono subito, non alla scadenza del token.
const sessionCache = new Map();
const CACHE_MS = 30000;
async function loadSession(env, userId) {
  const cached = sessionCache.get(userId);
  if (cached && cached.at > Date.now() - CACHE_MS) return cached.row;
  const rows = await db(env)`SELECT utenteid, ruolo, to_jsonb(u)->>'token_version' AS tv FROM utenti u WHERE utenteid = ${userId}`;
  const row = rows[0] || null;
  sessionCache.set(userId, { at: Date.now(), row });
  if (sessionCache.size > 5000) sessionCache.clear();
  return row;
}
export function forgetSession(userId) {
  sessionCache.delete(userId);
}

// Hono middleware: requires a valid Bearer token, sets c.set('user', payload)
export function authenticate() {
  return async (c, next) => {
    const header = c.req.header('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return c.json({ message: 'Token richiesto' }, 401);
    let payload;
    try {
      payload = await verifyToken(token, c.env);
    } catch (e) {
      if (e instanceof MissingSecretError) throw e;
      return c.json({ message: 'Token non valido o scaduto' }, 401);
    }
    // solo token di accesso: i link firmati (foto, video, collegamento Strava) non hanno utente e ruolo
    if (!Number.isInteger(payload?.userId) || typeof payload?.ruolo !== 'string' || payload.purpose) {
      return c.json({ message: 'Token non valido o scaduto' }, 401);
    }
    const session = await loadSession(c.env, payload.userId);
    if (!session) return c.json({ message: 'Sessione scaduta: accedi di nuovo', sessionExpired: true }, 401);
    if (Number(session.tv || 0) !== Number(payload.tv || 0)) {
      return c.json({ message: 'Sessione scaduta: accedi di nuovo', sessionExpired: true }, 401);
    }
    c.set('user', { ...payload, ruolo: session.ruolo });
    await next();
  };
}

// Hono middleware factory: requires the authenticated user to have one of the given roles
export function roleCheck(...roles) {
  return async (c, next) => {
    const user = c.get('user');
    if (!user || !roles.includes(user.ruolo)) {
      return c.json({ message: 'Accesso negato' }, 403);
    }
    await next();
  };
}
