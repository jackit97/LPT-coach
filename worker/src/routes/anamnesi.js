import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate } from '../auth.js';
import { assertCoachOwnsAthlete } from '../utils.js';
import { ANAMNESIS_SECTIONS } from '../lib/anamnesis.js';
import { notify, coachOf, userName } from '../lib/notify.js';

// Anamnesi del cliente: schede palestra e nutrizione.
// L'atleta compila la sua; il coach la vede, la integra e ha in piu' le note riservate (campi coachOnly).
const app = new Hono();
app.use('*', authenticate());

const parseJson = (text) => { try { return JSON.parse(text || '{}') || {}; } catch { return {}; } };

// tiene solo i campi previsti, come testo; per l'atleta toglie le note riservate del coach
function clean(input, { includeCoachOnly }) {
  const out = {};
  for (const section of ANAMNESIS_SECTIONS) {
    const values = {};
    for (const field of section.fields) {
      if (field.coachOnly && !includeCoachOnly) continue;
      const value = String(input?.[section.key]?.[field.key] ?? '').trim().slice(0, 4000);
      if (value) values[field.key] = value;
    }
    out[section.key] = values;
  }
  return out;
}

// l'atleta vede solo la propria anamnesi; il coach solo quella dei suoi atleti
async function resolveAthlete(c, sql, requested) {
  const user = c.get('user');
  if (user.ruolo === 'cliente') return { utenteId: user.userId, isCoach: false };
  if (user.ruolo !== 'personal_trainer') return { error: 'Accesso negato', status: 403 };
  const utenteId = Number(requested);
  if (!utenteId) return { error: 'utenteId richiesto', status: 400 };
  if (!await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return { error: 'Accesso negato', status: 403 };
  return { utenteId, isCoach: true };
}

async function updatedByName(sql, userId) {
  if (!userId) return null;
  const rows = await sql`SELECT TRIM(CONCAT_WS(' ', nome, cognome)) AS nome FROM utenti WHERE utenteid = ${userId}`;
  return rows[0]?.nome || null;
}

// GET /anamnesi?utenteId=   (l'atleta non passa utenteId)
app.get('/', async (c) => {
  const sql = db(c.env);
  const target = await resolveAthlete(c, sql, c.req.query('utenteId'));
  if (target.error) return c.json({ message: target.error }, target.status);
  const rows = await sql`SELECT dati_json, updated_by, updated_at FROM anamnesi WHERE utenteid = ${target.utenteId}`;
  const row = rows[0];
  return c.json({
    utenteid: target.utenteId,
    dati: clean(parseJson(row?.dati_json), { includeCoachOnly: target.isCoach }),
    updated_at: row?.updated_at || null,
    updated_by: row ? await updatedByName(sql, row.updated_by) : null,
  });
});

// PUT /anamnesi { utenteId, dati: { palestra: {...}, nutrizione: {...} } }
app.put('/', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const body = await c.req.json().catch(() => ({}));
  const target = await resolveAthlete(c, sql, body.utenteId);
  if (target.error) return c.json({ message: target.error }, target.status);
  const existing = await sql`SELECT dati_json FROM anamnesi WHERE utenteid = ${target.utenteId}`;
  const previous = clean(parseJson(existing[0]?.dati_json), { includeCoachOnly: true });
  const dati = clean(body.dati, { includeCoachOnly: target.isCoach });
  if (!target.isCoach) {
    // l'atleta non vede le note riservate: restano quelle gia' salvate dal coach
    for (const section of ANAMNESIS_SECTIONS) {
      for (const field of section.fields) {
        if (field.coachOnly && previous[section.key]?.[field.key]) dati[section.key][field.key] = previous[section.key][field.key];
      }
    }
  }
  const rows = await sql`
    INSERT INTO anamnesi (utenteid, dati_json, updated_by, updated_at)
    VALUES (${target.utenteId}, ${JSON.stringify(dati)}, ${user.userId}, NOW())
    ON CONFLICT (utenteid) DO UPDATE SET dati_json = EXCLUDED.dati_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()
    RETURNING updated_at
  `;
  if (!target.isCoach) {
    const coachId = await coachOf(sql, target.utenteId);
    const name = await userName(sql, target.utenteId);
    await notify(sql, coachId, {
      tipo: 'anamnesi',
      mittenteId: target.utenteId,
      titolo: `${name || 'Un atleta'} ha aggiornato l'anamnesi`,
      messaggio: 'Apri la sua anamnesi per vedere le informazioni su salute, abitudini e preferenze.',
      link: { screen: 'Anamnesis', params: { athleteId: target.utenteId, athleteName: name || null } },
    });
  }
  return c.json({
    utenteid: target.utenteId,
    dati: clean(dati, { includeCoachOnly: target.isCoach }),
    updated_at: rows[0].updated_at,
    updated_by: await updatedByName(sql, user.userId),
  });
});

export default app;
