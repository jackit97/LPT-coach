import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate, roleCheck } from '../auth.js';
import { assertCoachOwnsAthlete } from '../utils.js';
import { ANAMNESIS_SECTIONS } from '../lib/anamnesis.js';

// Anamnesi del cliente: schede palestra e nutrizione scritte dal coach, visibili solo al coach
const app = new Hono();
app.use('*', authenticate());
app.use('*', roleCheck('personal_trainer'));

const parseJson = (text) => { try { return JSON.parse(text || '{}') || {}; } catch { return {}; } };

// tiene solo i campi previsti, come testo
function clean(input) {
  const out = {};
  for (const section of ANAMNESIS_SECTIONS) {
    const values = {};
    for (const field of section.fields) {
      const value = String(input?.[section.key]?.[field.key] ?? '').trim().slice(0, 4000);
      if (value) values[field.key] = value;
    }
    out[section.key] = values;
  }
  return out;
}

async function updatedByName(sql, userId) {
  if (!userId) return null;
  const rows = await sql`SELECT u.nome, p.cognome FROM utenti u LEFT JOIN profiloutente p ON p.utenteid = u.utenteid WHERE u.utenteid = ${userId}`;
  return rows[0] ? [rows[0].nome, rows[0].cognome].filter(Boolean).join(' ') : null;
}

// GET /anamnesi?utenteId=
app.get('/', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const utenteId = Number(c.req.query('utenteId'));
  if (!utenteId) return c.json({ message: 'utenteId richiesto' }, 400);
  if (!await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const rows = await sql`SELECT dati_json, updated_by, updated_at FROM anamnesi WHERE utenteid = ${utenteId}`;
  const row = rows[0];
  return c.json({
    utenteid: utenteId,
    dati: clean(parseJson(row?.dati_json)),
    updated_at: row?.updated_at || null,
    updated_by: row ? await updatedByName(sql, row.updated_by) : null,
  });
});

// PUT /anamnesi { utenteId, dati: { palestra: {...}, nutrizione: {...} } }
app.put('/', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const body = await c.req.json().catch(() => ({}));
  const utenteId = Number(body.utenteId);
  if (!utenteId) return c.json({ message: 'utenteId richiesto' }, 400);
  if (!await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const dati = clean(body.dati);
  const rows = await sql`
    INSERT INTO anamnesi (utenteid, dati_json, updated_by, updated_at)
    VALUES (${utenteId}, ${JSON.stringify(dati)}, ${user.userId}, NOW())
    ON CONFLICT (utenteid) DO UPDATE SET dati_json = EXCLUDED.dati_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()
    RETURNING updated_at
  `;
  return c.json({ utenteid: utenteId, dati, updated_at: rows[0].updated_at, updated_by: await updatedByName(sql, user.userId) });
});

export default app;
