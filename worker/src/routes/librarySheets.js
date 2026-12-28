import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate, roleCheck } from '../auth.js';

// Libreria del coach: schede palestra complete (tutte le giornate), da riassegnare agli atleti
const app = new Hono();
app.use('*', authenticate());
app.use('*', roleCheck('personal_trainer'));

const str = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : '';
};

// tiene solo i campi della scheda (stesso formato dell'editor delle schede)
function cleanDays(giorni) {
  return (Array.isArray(giorni) ? giorni : []).slice(0, 7).map((day, index) => ({
    nome: str(day?.nome || day?.nomeGiorno, 100) || `Giorno ${index + 1}`,
    note: str(day?.note, 1000),
    // giorno cardio o funzionale: allenamento della libreria (versione solo scheda) al posto degli esercizi
    tipo: ['cardio', 'funzionale'].includes(day?.tipo) && Number(day?.cardioTemplateId) ? day.tipo : 'forza',
    cardioTemplateId: ['cardio', 'funzionale'].includes(day?.tipo) && Number(day?.cardioTemplateId) ? Number(day.cardioTemplateId) : null,
    cardio: ['cardio', 'funzionale'].includes(day?.tipo) && day?.cardio && typeof day.cardio === 'object'
      ? { nome: str(day.cardio.nome, 150), tipo: day.tipo === 'cardio' ? 'endurance' : 'funzionale', sport: day.tipo === 'cardio' ? str(day.cardio.sport, 20) || 'corsa' : null, durata_minuti: Number(day.cardio.durata_minuti) || null }
      : null,
    esercizi: (Array.isArray(day?.esercizi) ? day.esercizi : [])
      .filter((exercise) => str(exercise?.nome, 200))
      .slice(0, 40)
      .map((exercise) => ({
        nome: str(exercise.nome, 200),
        serie: str(exercise.serie, 20),
        ripetizioni: str(exercise.ripetizioni, 50),
        recupero: str(exercise.recupero, 50),
        descrizione: str(exercise.descrizione, 2000),
        note: str(exercise.note, 2000),
        videoUrl: str(exercise.videoUrl || exercise.legacy_video_url, 255) || null,
        superserie: str(exercise.superserie, 20) || null,
        riscaldamento: exercise.riscaldamento === true,
      })),
  }));
}

const parseDays = (text) => { try { return JSON.parse(text || '[]') || []; } catch { return []; } };
const toSheet = (row) => ({ sheet_id: row.sheet_id, nome: row.nome, note: row.note || '', giorni: parseDays(row.giorni_json), updated_at: row.updated_at });

async function owned(sql, coachId, id) {
  const rows = await sql`SELECT * FROM library_sheets WHERE sheet_id = ${id} AND coach_userid = ${coachId}`;
  return rows[0] || null;
}

// GET /library-sheets
app.get('/', async (c) => {
  const sql = db(c.env);
  const rows = await sql`SELECT * FROM library_sheets WHERE coach_userid = ${c.get('user').userId} ORDER BY updated_at DESC, sheet_id DESC`;
  return c.json(rows.map(toSheet));
});

// GET /library-sheets/:id
app.get('/:id{[0-9]+}', async (c) => {
  const row = await owned(db(c.env), c.get('user').userId, Number(c.req.param('id')));
  if (!row) return c.json({ message: 'Scheda non trovata' }, 404);
  return c.json(toSheet(row));
});

// POST /library-sheets { nome, note, giorni }
app.post('/', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const nome = str(body.nome, 150);
  const giorni = cleanDays(body.giorni);
  if (!nome) return c.json({ message: 'Dai un nome alla scheda' }, 400);
  if (!giorni.some((day) => day.esercizi.length)) return c.json({ message: 'La scheda non ha esercizi' }, 400);
  const sql = db(c.env);
  const rows = await sql`
    INSERT INTO library_sheets (coach_userid, nome, note, giorni_json)
    VALUES (${c.get('user').userId}, ${nome}, ${str(body.note, 2000) || null}, ${JSON.stringify(giorni)})
    RETURNING *
  `;
  return c.json(toSheet(rows[0]), 201);
});

// PUT /library-sheets/:id { nome, note, giorni }
app.put('/:id{[0-9]+}', async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  if (!await owned(sql, c.get('user').userId, id)) return c.json({ message: 'Scheda non trovata' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const nome = str(body.nome, 150);
  const giorni = cleanDays(body.giorni);
  if (!nome) return c.json({ message: 'Dai un nome alla scheda' }, 400);
  if (!giorni.some((day) => day.esercizi.length)) return c.json({ message: 'La scheda non ha esercizi' }, 400);
  const rows = await sql`
    UPDATE library_sheets SET nome = ${nome}, note = ${str(body.note, 2000) || null}, giorni_json = ${JSON.stringify(giorni)}, updated_at = NOW()
    WHERE sheet_id = ${id} RETURNING *
  `;
  return c.json(toSheet(rows[0]));
});

// POST /library-sheets/:id/duplicate
app.post('/:id{[0-9]+}/duplicate', async (c) => {
  const sql = db(c.env);
  const row = await owned(sql, c.get('user').userId, Number(c.req.param('id')));
  if (!row) return c.json({ message: 'Scheda non trovata' }, 404);
  const rows = await sql`
    INSERT INTO library_sheets (coach_userid, nome, note, giorni_json)
    VALUES (${row.coach_userid}, ${`${row.nome} (copia)`.slice(0, 150)}, ${row.note}, ${row.giorni_json})
    RETURNING *
  `;
  return c.json(toSheet(rows[0]), 201);
});

// DELETE /library-sheets/:id (le schede gia' assegnate agli atleti restano)
app.delete('/:id{[0-9]+}', async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  if (!await owned(sql, c.get('user').userId, id)) return c.json({ message: 'Scheda non trovata' }, 404);
  await sql`DELETE FROM library_sheets WHERE sheet_id = ${id}`;
  return c.json({ ok: true });
});

export default app;
