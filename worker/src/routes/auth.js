import { Hono } from 'hono';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { signToken, forgetSession } from '../auth.js';
import { appUrl, emailConfigured, emailLayout, newEmailToken, sendEmail, sha256 } from '../lib/mailer.js';
import { invitePending, issueInvite } from '../lib/invites.js';
import { limited, hit, clearHits, clientIp, tooManyResponse } from '../lib/rateLimit.js';

// token di accesso con la versione dei token dell'utente (il reset della password la aumenta)
const sessionToken = (env, user) => signToken({ userId: user.utenteid, ruolo: user.ruolo, tv: Number(user.token_version || 0) }, env);
const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export const PRIVACY_VERSION = '2026-11';
const EMAIL_TOKEN_HOURS = 48;

// Crea un nuovo link di verifica e lo invia. Il link punta al Worker stesso (GET /auth/verify-email).
export async function sendVerificationEmail(c, sql, user) {
  if (!emailConfigured(c.env)) return false;
  const { token, hash } = await newEmailToken();
  await sql`
    UPDATE utenti SET email_token_hash = ${hash}, email_token_scadenza = NOW() + (${EMAIL_TOKEN_HOURS} || ' hours')::interval
    WHERE utenteid = ${user.utenteid}
  `;
  const link = `${new URL(c.req.url).origin}/auth/verify-email?token=${token}`;
  const text = `Ciao ${user.nome},\nconferma il tuo indirizzo email per ricevere anche via email le notifiche di LPT Coach (nuovi allenamenti, risposte del coach, check).\nIl link vale ${EMAIL_TOKEN_HOURS} ore.`;
  const result = await sendEmail(c.env, {
    to: user.email,
    subject: 'Conferma la tua email - LPT Coach',
    text: `${text}\n${link}`,
    html: emailLayout({ title: 'Conferma la tua email', text, buttonLabel: 'Conferma email', buttonUrl: link, footer: 'Se non ti sei registrato tu su LPT Coach puoi ignorare questa email.' }),
  });
  return result.sent;
}

const htmlPage = (title, text, ok, env) => `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#F2F4F7;display:flex;min-height:100vh;align-items:center;justify-content:center">
<div style="background:#fff;border-radius:16px;padding:28px;max-width:420px;margin:16px;text-align:center">
<div style="font-size:44px">${ok ? '✅' : '⚠️'}</div><h1 style="font-size:20px;color:#101828">${escapeHtml(title)}</h1><p style="color:#475467;line-height:22px">${escapeHtml(text)}</p>
<a href="${appUrl(env)}" style="display:inline-block;margin-top:8px;background:#0B3D91;color:#fff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px">Apri LPT Coach</a>
</div></body></html>`;



const app = new Hono();

function isBcryptHash(str) {
  return typeof str === 'string' && /^\$2[aby]\$/i.test(str);
}

app.post('/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim();
  const password = String(body.password || '');
  if (!email || !password) return c.json({ message: 'Email e password richiesti' }, 400);

  const sql = db(c.env);
  // massimo 10 tentativi sbagliati in 15 minuti per account e 50 per indirizzo IP
  const emailKey = `login:email:${email.toLowerCase()}`;
  const ipKey = `login:ip:${clientIp(c)}`;
  if (await limited(sql, emailKey, { max: 10, minutes: 15 }) || await limited(sql, ipKey, { max: 50, minutes: 15 })) return tooManyResponse(c, 15);

  const rows = await sql`SELECT * FROM utenti WHERE LOWER(TRIM(email)) = LOWER(${email}) ORDER BY utenteid LIMIT 1`;
  const user = rows[0];
  const wrong = async () => {
    await hit(sql, emailKey, ipKey);
    return c.json({ message: 'Email o password non corretti' }, 401);
  };
  if (!user) return wrong();
  if (invitePending(user)) return c.json({ message: 'Account non ancora attivato: apri il link di invito che ti ha mandato il coach per scegliere la password.' }, 401);
  // solo password cifrate con bcrypt (nessun confronto in chiaro)
  if (!isBcryptHash(user.passwordhash) || !bcrypt.compareSync(password, user.passwordhash)) return wrong();
  await clearHits(sql, emailKey);

  const token = await sessionToken(c.env, user);
  return c.json({
    token,
    user: { id: user.utenteid, nome: user.nome, cognome: user.cognome || null, email: user.email, ruolo: user.ruolo },
  });
});

// GET /auth/verify-email?token= — link aperto dall'email
app.get('/verify-email', async (c) => {
  const token = String(c.req.query('token') || '');
  if (!/^[a-f0-9]{64}$/.test(token)) return c.html(htmlPage('Link non valido', 'Il link di verifica non è valido. Richiedine uno nuovo dal tuo Profilo.', false, c.env), 400);
  const sql = db(c.env);
  const rows = await sql`
    UPDATE utenti SET email_verificata = TRUE, email_verificata_at = NOW(), email_token_hash = NULL, email_token_scadenza = NULL
    WHERE email_token_hash = ${await sha256(token)} AND email_token_scadenza > NOW()
    RETURNING utenteid, nome
  `;
  if (!rows[0]) return c.html(htmlPage('Link scaduto', 'Il link è scaduto o è già stato usato. Puoi richiederne uno nuovo dal tuo Profilo in LPT Coach.', false, c.env), 400);
  return c.html(htmlPage('Email verificata', `Grazie ${rows[0].nome}! Da ora riceverai anche via email le notifiche di LPT Coach. Puoi disattivarle dal Profilo.`, true, c.env));
});

app.post('/register', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const nome = String(body.nome || '').trim();
  const cognome = String(body.cognome || '').trim();
  const email = String(body.email || '').trim();
  const { password } = body;
  if (!nome || !cognome || !email || !password) return c.json({ message: 'Compila nome, cognome, email e password' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ message: 'Email non valida' }, 400);
  if (String(password).length < 8) return c.json({ message: 'La password deve avere almeno 8 caratteri' }, 400);
  // GDPR: informativa privacy e consenso esplicito al trattamento dei dati sulla salute sono obbligatori
  if (body.privacy !== true || body.datiSalute !== true) {
    return c.json({ message: 'Per registrarti devi accettare l\'informativa privacy e il trattamento dei dati sulla salute' }, 400);
  }
  // Dall'app ci si registra solo come atleta: gli account coach li crea l'amministratore.
  const ruolo = 'cliente';

  const sql = db(c.env);
  const ipKey = `register:ip:${clientIp(c)}`;
  if (await limited(sql, ipKey, { max: 10, minutes: 60 })) return tooManyResponse(c, 60);
  await hit(sql, ipKey);
  const exists = await sql`SELECT * FROM utenti WHERE LOWER(TRIM(email)) = ${email.toLowerCase()} LIMIT 1`;
  if (exists.length && invitePending(exists[0]) && exists[0].ruolo === 'cliente') {
    // invito del coach ancora da attivare: l'account si attiva solo dal link arrivato a quell'indirizzo,
    // altrimenti chi conosce l'email potrebbe prendersi l'account (gia' collegato al coach)
    const pending = exists[0];
    const coach = pending.invitato_da
      ? (await sql`SELECT utenteid, TRIM(CONCAT_WS(' ', nome, cognome)) AS nome FROM utenti WHERE utenteid = ${pending.invitato_da}`)[0]
      : null;
    let emailSent = false;
    if (coach) {
      try { emailSent = (await issueInvite(c.env, sql, { athlete: pending, coach })).emailSent; } catch (error) { console.error('Invito non reinviato:', error?.message); }
    }
    return c.json({
      message: emailSent
        ? 'Per questa email c\'è un invito del coach: ti abbiamo mandato di nuovo il link per attivare l\'account. Aprilo dalla tua casella email.'
        : 'Per questa email c\'è un invito del coach da attivare: usa il link che ti ha mandato.',
      invitoInAttesa: true,
    }, 409);
  }
  if (exists.length) return c.json({ message: 'Email già registrata' }, 400);

  const hash = bcrypt.hashSync(password, 10);
  const inserted = await sql`
    INSERT INTO utenti (nome, cognome, email, passwordhash, ruolo, dataregistrazione, privacy_accettata_at, privacy_versione, consenso_salute_at)
    VALUES (${nome}, ${cognome}, ${email}, ${hash}, ${ruolo}, NOW(), NOW(), ${PRIVACY_VERSION}, NOW())
    RETURNING utenteid
  `;
  const userId = inserted[0].utenteid;
  let emailSent = false;
  try { emailSent = await sendVerificationEmail(c, sql, { utenteid: userId, nome, email }); } catch (error) { console.error('Verifica email non inviata:', error?.message); }
  const token = await sessionToken(c.env, { utenteid: userId, ruolo, token_version: 0 });
  return c.json({ user: { id: userId, nome, cognome, email, ruolo }, token, emailVerificaInviata: emailSent });
});

// ---- Invito dal coach ----
async function findInvite(sql, token) {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  const rows = await sql`
    SELECT u.*, TRIM(CONCAT_WS(' ', c.nome, c.cognome)) AS coach_nome
    FROM utenti u LEFT JOIN utenti c ON c.utenteid = u.invitato_da
    WHERE u.invito_token_hash = ${await sha256(token)} AND u.invito_accettato_at IS NULL
    LIMIT 1
  `;
  return rows[0] || null;
}

// GET /auth/invite?token= — dati dell'invito da mostrare nella pagina di attivazione
app.get('/invite', async (c) => {
  const sql = db(c.env);
  const invite = await findInvite(sql, c.req.query('token'));
  if (!invite) return c.json({ message: 'Invito non valido o già usato. Se hai già attivato l\'account accedi con email e password, altrimenti chiedi al coach un nuovo link.' }, 404);
  if (invite.invito_scadenza && new Date(invite.invito_scadenza) < new Date()) return c.json({ message: 'Il link di invito è scaduto: chiedi al coach di mandartene uno nuovo.' }, 410);
  return c.json({ nome: invite.nome, cognome: invite.cognome, email: invite.email, coach: invite.coach_nome || null });
});

// POST /auth/invite/accept { token, nome, cognome, password, privacy, datiSalute } — attiva l'account ed entra
app.post('/invite/accept', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const sql = db(c.env);
  const invite = await findInvite(sql, body.token);
  if (!invite) return c.json({ message: 'Invito non valido o già usato.' }, 404);
  if (invite.invito_scadenza && new Date(invite.invito_scadenza) < new Date()) return c.json({ message: 'Il link di invito è scaduto: chiedi al coach di mandartene uno nuovo.' }, 410);
  const nome = String(body.nome || invite.nome || '').trim().slice(0, 100);
  const cognome = String(body.cognome || invite.cognome || '').trim().slice(0, 100);
  const password = String(body.password || '');
  if (!nome || !cognome) return c.json({ message: 'Scrivi nome e cognome' }, 400);
  if (password.length < 8) return c.json({ message: 'La password deve avere almeno 8 caratteri' }, 400);
  if (body.privacy !== true || body.datiSalute !== true) {
    return c.json({ message: 'Per attivare l\'account devi accettare l\'informativa privacy e il trattamento dei dati sulla salute' }, 400);
  }
  // il link e' arrivato all'indirizzo scritto dal coach: l'email si considera verificata
  await sql`
    UPDATE utenti SET nome = ${nome}, cognome = ${cognome}, passwordhash = ${bcrypt.hashSync(password, 10)},
      privacy_accettata_at = NOW(), privacy_versione = ${PRIVACY_VERSION}, consenso_salute_at = NOW(),
      email_verificata = TRUE, email_verificata_at = NOW(),
      invito_token_hash = NULL, invito_scadenza = NULL, invito_accettato_at = NOW()
    WHERE utenteid = ${invite.utenteid}
  `;
  const token = await sessionToken(c.env, { ...invite, ruolo: 'cliente' });
  return c.json({ token, user: { id: invite.utenteid, nome, cognome, email: invite.email, ruolo: 'cliente' } });
});

// ---- Recupero password ----
const RESET_MINUTES = 60;
const genericResetMessage = 'Se l\'indirizzo è registrato su LPT Coach riceverai a breve un\'email con il link per scegliere una nuova password. Controlla anche lo spam.';

const findResetUser = async (sql, token) => {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  const rows = await sql`
    SELECT utenteid, nome, cognome, email, ruolo, reset_scadenza FROM utenti
    WHERE reset_token_hash = ${await sha256(token)} LIMIT 1
  `;
  return rows[0] || null;
};

// POST /auth/forgot { email } — invia il link; la risposta e' sempre la stessa (non rivela se l'email esiste)
app.post('/forgot', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim();
  if (!email || !email.includes('@')) return c.json({ message: 'Scrivi l\'email del tuo account' }, 400);
  if (!emailConfigured(c.env)) return c.json({ message: 'Il recupero via email non è disponibile al momento: chiedi al tuo coach di aiutarti.' }, 503);
  const sql = db(c.env);
  const ipKey = `forgot:ip:${clientIp(c)}`;
  if (await limited(sql, ipKey, { max: 10, minutes: 60 })) return tooManyResponse(c, 60);
  await hit(sql, ipKey);
  const rows = await sql`SELECT * FROM utenti WHERE LOWER(email) = LOWER(${email}) ORDER BY utenteid LIMIT 1`;
  const user = rows[0];
  // account non ancora attivato: serve il link di invito del coach, non il reset
  // massimo una email ogni 2 minuti per account
  if (user && !invitePending(user) && !(user.reset_inviato_at && Date.now() - new Date(user.reset_inviato_at).getTime() < 120000)) {
    const { token, hash } = await newEmailToken();
    await sql`
      UPDATE utenti SET reset_token_hash = ${hash}, reset_scadenza = NOW() + (${RESET_MINUTES} || ' minutes')::interval, reset_inviato_at = NOW()
      WHERE utenteid = ${user.utenteid}
    `;
    const link = `${appUrl(c.env)}/?reset=${token}`;
    const text = `Ciao ${user.nome || ''},\nabbiamo ricevuto una richiesta per reimpostare la password del tuo account LPT Coach.\nApri il link e scegli una nuova password. Il link vale ${RESET_MINUTES} minuti e si può usare una sola volta.`;
    await sendEmail(c.env, {
      to: user.email,
      subject: 'Reimposta la password - LPT Coach',
      text: `${text}\n${link}`,
      html: emailLayout({ title: 'Reimposta la password', text, buttonLabel: 'Scegli una nuova password', buttonUrl: link, footer: 'Se non hai chiesto tu di reimpostare la password puoi ignorare questa email: la password attuale resta valida.' }),
    });
  }
  return c.json({ message: genericResetMessage });
});

// GET /auth/reset?token= — controlla il link prima di mostrare il form
app.get('/reset', async (c) => {
  const user = await findResetUser(db(c.env), c.req.query('token'));
  if (!user || (user.reset_scadenza && new Date(user.reset_scadenza) < new Date())) {
    return c.json({ message: 'Il link è scaduto o è già stato usato. Richiedine uno nuovo da "Password dimenticata?" nella pagina di accesso.' }, 410);
  }
  return c.json({ email: user.email, nome: user.nome });
});

// POST /auth/reset { token, password } — nuova password ed entra
app.post('/reset', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const password = String(body.password || '');
  if (password.length < 8) return c.json({ message: 'La password deve avere almeno 8 caratteri' }, 400);
  const sql = db(c.env);
  const user = await findResetUser(sql, body.token);
  if (!user || (user.reset_scadenza && new Date(user.reset_scadenza) < new Date())) {
    return c.json({ message: 'Il link è scaduto o è già stato usato. Richiedine uno nuovo da "Password dimenticata?" nella pagina di accesso.' }, 410);
  }
  // il link e' arrivato alla sua casella: l'email risulta anche verificata
  await sql`
    UPDATE utenti SET passwordhash = ${bcrypt.hashSync(password, 10)}, reset_token_hash = NULL, reset_scadenza = NULL,
      email_verificata = TRUE, email_verificata_at = COALESCE(email_verificata_at, NOW())
    WHERE utenteid = ${user.utenteid}
  `;
  // nuova password: tutte le sessioni aperte (anche di chi avesse rubato un token) smettono di valere
  let tokenVersion = 0;
  try {
    tokenVersion = (await sql`UPDATE utenti SET token_version = COALESCE(token_version, 0) + 1 WHERE utenteid = ${user.utenteid} RETURNING token_version`)[0]?.token_version || 0;
  } catch (error) {
    if (!/token_version/.test(String(error?.message))) throw error;
  }
  forgetSession(user.utenteid);
  await clearHits(sql, `login:email:${String(user.email).toLowerCase()}`);
  const token = await sessionToken(c.env, { ...user, token_version: tokenVersion });
  return c.json({ token, user: { id: user.utenteid, nome: user.nome, cognome: user.cognome || null, email: user.email, ruolo: user.ruolo } });
});

app.post('/logout', (c) => c.json({ message: 'Logged out (client should discard token)' }));

export default app;
