import { strengthSeconds } from '../lib/duration.js';
import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate, roleCheck } from '../auth.js';
import { assertCoachOwnsAthlete } from '../utils.js';
import { loadWorkoutsWithLoad, loadMergedZones } from '../lib/athleteData.js';
import { notify, coachOf, userName, notifyNewWorkout } from '../lib/notify.js';
import { isoDay, zoneSecondsFromSamples, todayIso, addDaysIso } from '../lib/trainingLoad.js';
import { executionsFor, reportFor } from './reports.js';
import { buildStrengthAnalysis, nameKey } from '../lib/strengthAnalysis.js';
import { rescheduleOnGarmin } from '../lib/garminSync.js';
import { normalizeBlocks, flattenBlocks, parseBlocks, blocksMinutes } from '../lib/functional.js';
import { mergeCandidates, mergeIntoPlanned, unlinkFromPlanned } from '../lib/mergeActivity.js';

// Superserie: lettera del gruppo (A, B, ...) condivisa dagli esercizi da eseguire di seguito
// serie di riscaldamento in piu' (per Garmin): vero solo se impostato esplicitamente
const warmup = (value) => value === true || value === 'true' || value === 1;
const superset = (value) => (value ? String(value).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || null : null);

const app = new Hono();
app.use('*', authenticate());

// Un coach puo' modificare solo i workout degli atleti che segue.
async function loadOwnedWorkout(sql, user, id) {
  const rows = await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${id}`;
  const workout = rows[0];
  if (!workout) return { error: 'Workout non trovato', status: 404 };
  // sempre il legame attivo con l'atleta (anche per i workout creati dal coach: un atleta rimosso non si tocca piu')
  if (!await assertCoachOwnsAthlete(sql, user.userId, workout.utenteid)) {
    return { error: 'Accesso negato', status: 403 };
  }
  return { workout };
}

// Esercizi di un funzionale: dai blocchi (circuito/EMOM/AMRAP/For Time) se ci sono, altrimenti l'elenco semplice
function functionalPayload(body) {
  const blocks = normalizeBlocks(body.blocchi);
  if (blocks.length) return { json: JSON.stringify({ blocchi: blocks }), esercizi: flattenBlocks(blocks) };
  return { json: null, esercizi: (Array.isArray(body.esercizi) ? body.esercizi : []).filter((exercise) => exercise?.nome) };
}

async function insertFunctionalExercises(sql, workoutId, esercizi) {
  const rows = esercizi.map((exercise, index) => ({
    nome: String(exercise.nome).slice(0, 150), serie: Math.min(Math.max(Math.round(Number(exercise.serie) || 1), 1), 50),
    ripetizioni: exercise.ripetizioni ? String(exercise.ripetizioni).slice(0, 50) : null, carico: exercise.carico ? String(exercise.carico).slice(0, 50) : null,
    note: exercise.note || null, video: exercise.videoUrl || null, pos: index,
  }));
  if (!rows.length) return;
  await sql`
    INSERT INTO calendar_workout_exercises (workout_id, nome, serie, ripetizioni, carico, note, video_url, order_index)
    SELECT ${workoutId}::int, nome, serie, ripetizioni, carico, note, video, pos
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(nome text, serie int, ripetizioni text, carico text, note text, video text, pos int)
  `;
}

app.post('/functional', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const body = await c.req.json();
  const { utenteId, data, titolo, descrizione, durataMinuti, rpePianificato } = body;
  if (!utenteId || !data || !titolo) return c.json({ message: 'utenteId, data e titolo sono richiesti' }, 400);
  const sql = db(c.env);
  if (!await assertCoachOwnsAthlete(sql, user.userId, Number(utenteId))) return c.json({ message: 'Accesso negato' }, 403);
  const payload = functionalPayload(body);
  const inserted = await sql`
    INSERT INTO calendar_workouts (utenteid, coach_userid, data, tipo, titolo, descrizione, durata_minuti, durata_secondi, rpe_pianificato, stato, funzionale_json)
    VALUES (${utenteId}, ${user.userId}, ${data}, 'funzionale', ${titolo}, ${descrizione || null}, ${durataMinuti || null},
            ${durataMinuti ? Number(durataMinuti) * 60 : null}, ${rpePianificato || null}, 'pianificato', ${payload.json})
    RETURNING *
  `;
  await insertFunctionalExercises(sql, inserted[0].workout_id, payload.esercizi);
  await notifyNewWorkout(sql, inserted[0], user.userId);
  return c.json(inserted[0], 201);
});

// PUT /calendar/:id/functional — modifica di un funzionale (blocchi ed esercizi riscritti)
app.put('/:id{[0-9]+}/functional', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedWorkout(sql, user, id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  const body = await c.req.json().catch(() => ({}));
  const { data, titolo, descrizione, durataMinuti, rpePianificato } = body;
  if (!data || !titolo) return c.json({ message: 'Data e titolo sono richiesti' }, 400);
  const payload = functionalPayload(body);
  const updated = await sql`
    UPDATE calendar_workouts SET data = ${data}, titolo = ${titolo}, descrizione = ${descrizione || null},
      durata_minuti = ${durataMinuti || null}, durata_secondi = ${durataMinuti ? Number(durataMinuti) * 60 : null},
      rpe_pianificato = ${rpePianificato || null}, funzionale_json = ${payload.json}, updated_at = NOW()
    WHERE workout_id = ${id}
    RETURNING *
  `;
  // prima i nuovi esercizi, poi via i vecchi: se qualcosa va storto non resta vuoto
  const previous = (await sql`SELECT exercise_id FROM calendar_workout_exercises WHERE workout_id = ${id}`).map((row) => row.exercise_id);
  await insertFunctionalExercises(sql, id, payload.esercizi);
  if (previous.length) await sql`DELETE FROM calendar_workout_exercises WHERE exercise_id = ANY(${previous})`;
  // calendario Garmin: allenamento aggiornato (o spostato) anche sull'orologio
  const garmin = await rescheduleOnGarmin(sql, c.env, updated[0].utenteid, id).catch(() => null);
  return c.json({ ...updated[0], garmin });
});

// Giorni cardio delle schede: gli allenamenti in calendario del giorno (creati come quelli di forza) diventano
// allenamenti endurance con la loro sessione (fasi, zone, sport) presa dall'allenamento endurance del giorno.
// Poche query qualunque sia il numero di allenamenti (Cloudflare limita le query per richiesta).
// Giorni funzionali delle schede: gli allenamenti in calendario prendono blocchi, esercizi, durata e RPE del funzionale.
async function materializeFunctionalDays(sql, utenteId) {
  let todo;
  try {
    todo = await sql`
      SELECT w.workout_id, t.templateid, t.funzionale_json, t.durata_minuti, t.durata_secondi, t.rpe_pianificato
      FROM calendar_workouts w
      JOIN schedeallenamento s ON s.schedaid = w.schedaid
      JOIN workouttemplates t ON t.templateid = s.cardio_templateid
      WHERE w.utenteid = ${utenteId} AND s.tipo_giorno = 'funzionale' AND w.funzionale_json IS NULL AND w.stato <> 'completato'
    `;
  } catch (error) {
    if (/tipo_giorno|cardio_templateid/.test(String(error?.message))) return;
    throw error;
  }
  if (!todo.length) return;
  const ids = todo.map((row) => row.workout_id);
  // esercizi e durata ricavati dai blocchi del funzionale (come quando il coach lo salva dall'editor)
  const json = JSON.stringify(todo.map((row) => {
    const blocks = parseBlocks(row.funzionale_json);
    const minutes = Number(row.durata_minuti) || blocksMinutes(blocks) || null;
    return {
      workout_id: row.workout_id, funzionale_json: row.funzionale_json || JSON.stringify({ blocchi: [] }),
      durata_minuti: minutes, durata_secondi: Number(row.durata_secondi) || (minutes ? minutes * 60 : null), rpe: row.rpe_pianificato,
    };
  }));
  await sql`
    UPDATE calendar_workouts w SET tipo = 'funzionale', funzionale_json = x.funzionale_json, durata_minuti = x.durata_minuti,
      durata_secondi = x.durata_secondi, rpe_pianificato = x.rpe, updated_at = NOW()
    FROM jsonb_to_recordset(${json}::jsonb) AS x(workout_id int, funzionale_json text, durata_minuti int, durata_secondi int, rpe int)
    WHERE w.workout_id = x.workout_id
  `;
  await sql`DELETE FROM calendar_workout_exercises WHERE workout_id = ANY(${ids})`;
  const exercises = todo.flatMap((row) => flattenBlocks(parseBlocks(row.funzionale_json)).map((exercise, index) => ({
    workout_id: row.workout_id, nome: exercise.nome, serie: exercise.serie || 1, ripetizioni: exercise.ripetizioni || null,
    carico: exercise.carico || null, recupero: exercise.recupero || null, note: exercise.note || null, order_index: index,
  })));
  if (exercises.length) {
    await sql`
      INSERT INTO calendar_workout_exercises (workout_id, nome, serie, ripetizioni, carico, recupero, note, order_index)
      SELECT workout_id, nome, serie, ripetizioni, carico, recupero, note, order_index
      FROM jsonb_to_recordset(${JSON.stringify(exercises)}::jsonb) AS x(workout_id int, nome text, serie int, ripetizioni text, carico text, recupero text, note text, order_index int)
    `;
  }
}

async function materializeCardioDays(sql, utenteId) {
  let todo;
  try {
    todo = await sql`
      SELECT w.workout_id, w.data, w.titolo, t.endurance_json, t.durata_minuti, t.durata_secondi, t.rpe_pianificato, t.notegenerali
      FROM calendar_workouts w
      JOIN schedeallenamento s ON s.schedaid = w.schedaid
      JOIN workouttemplates t ON t.templateid = s.cardio_templateid
      WHERE w.utenteid = ${utenteId} AND s.tipo_giorno = 'cardio' AND w.endurance_session_id IS NULL AND w.stato <> 'completato'
    `;
  } catch (error) {
    if (/tipo_giorno|cardio_templateid/.test(String(error?.message))) return; // migrazione 20261227 non ancora applicata
    throw error;
  }
  if (!todo.length) return;
  let plan = (await sql`SELECT plan_id FROM endurance_plans WHERE user_id = ${utenteId} AND is_active = 1 ORDER BY plan_id DESC LIMIT 1`)[0];
  if (!plan) {
    const first = isoDay(todo[0].data);
    plan = (await sql`
      INSERT INTO endurance_plans (user_id, title, block, start_date, end_date, weeks, is_active)
      VALUES (${utenteId}, 'Allenamenti endurance', 'workout', ${first}, ${first}, 1, 1) RETURNING plan_id
    `)[0];
  }
  const ids = (await sql`
    SELECT array_agg(nextval(pg_get_serial_sequence(${sql.table('endurance_sessions')}::text, 'session_id'))) AS ids FROM generate_series(1, ${todo.length}::int)
  `)[0].ids.map(Number);
  const int = (value) => { const n = Math.round(Number(value)); return Number.isFinite(n) && n > 0 ? n : null; };
  const sessions = todo.map((row, index) => {
    let e = {};
    try { e = JSON.parse(row.endurance_json || '{}') || {}; } catch { e = {}; }
    const minutes = int(e.duration_minutes) || int(row.durata_minuti) || 0;
    return {
      session_id: ids[index], plan_id: plan.plan_id, workout_id: row.workout_id, date: isoDay(row.data), title: String(row.titolo || 'Cardio').slice(0, 200),
      zone: e.zone ? String(e.zone).slice(0, 10) : null, duration_minutes: minutes, duration_seconds: int(e.duration_seconds) || int(row.durata_secondi) || (minutes ? minutes * 60 : null),
      target: e.target ? String(e.target).slice(0, 100) : null, description: e.description || row.notegenerali || null, rpe_target: int(e.rpe_target) || int(row.rpe_pianificato),
      steps_text: e.steps_text || null, steps_json: e.steps_json ? (typeof e.steps_json === 'string' ? e.steps_json : JSON.stringify(e.steps_json)) : null,
      sport: e.sport ? String(e.sport).slice(0, 20) : 'corsa', elevation_m: int(e.elevation_m), video_urls_json: e.video_urls_json || null,
    };
  });
  const json = JSON.stringify(sessions);
  await sql`
    INSERT INTO endurance_sessions (session_id, plan_id, "date", title, zone, duration_minutes, duration_seconds, target, description,
                                    rpe_target, steps_text, steps_json, sport, elevation_m, video_urls_json)
    SELECT session_id, plan_id, "date", title, zone, duration_minutes, duration_seconds, target, description,
           rpe_target, steps_text, steps_json, sport, elevation_m, video_urls_json
    FROM jsonb_to_recordset(${json}::jsonb) AS x(session_id int, plan_id int, "date" date, title text, zone text, duration_minutes int,
      duration_seconds int, target text, description text, rpe_target int, steps_text text, steps_json text, sport text, elevation_m int, video_urls_json text)
  `;
  await sql`
    UPDATE calendar_workouts w SET tipo = 'endurance', endurance_session_id = x.session_id, sport = x.sport,
      durata_minuti = NULLIF(x.duration_minutes, 0), durata_secondi = x.duration_seconds, rpe_pianificato = x.rpe_target, updated_at = NOW()
    FROM jsonb_to_recordset(${json}::jsonb) AS x(workout_id int, session_id int, sport text, duration_minutes int, duration_seconds int, rpe_target int)
    WHERE w.workout_id = x.workout_id
  `;
  await sql`DELETE FROM calendar_workout_exercises WHERE workout_id = ANY(${todo.map((row) => row.workout_id)})`;
}

async function syncSourceWorkouts(sql, utenteId, includeStrength) {
  if (includeStrength) await sql`
    INSERT INTO calendar_workouts
      (utenteid, coach_userid, schedaid, data, tipo, titolo, descrizione, stato)
    SELECT s.utenteid, NULL, s.schedaid, scheduled_date, 'forza',
           COALESCE(NULLIF(TRIM(s.nomescheda), ''), 'Allenamento pesi'),
           s.notegenerali, 'pianificato'
    FROM schedeallenamento s
    CROSS JOIN LATERAL generate_series(
      s.datainizio,
      COALESCE(s.datafine, s.datainizio),
      INTERVAL '7 days'
    ) AS occurrences(scheduled_date)
    WHERE s.utenteid = ${utenteId}
      AND s.datainizio IS NOT NULL
      -- la scheda viene espansa una sola volta: le occorrenze eliminate dal coach non ricompaiono
      AND NOT EXISTS (
        SELECT 1 FROM calendar_workouts w
        WHERE w.schedaid = s.schedaid
      )
  `;

  if (includeStrength) await sql`
    INSERT INTO calendar_workout_exercises
      (workout_id, nome, serie, ripetizioni, note, video_url, recupero, superserie, riscaldamento, order_index)
    SELECT w.workout_id, e.nomeesercizio, e.serie, e.ripetizioni, e.noteutente, e.videourl,
           e.recupero, e.superserie, COALESCE(e.riscaldamento, FALSE), ROW_NUMBER() OVER (PARTITION BY w.workout_id ORDER BY e.order_index NULLS LAST, e.esercizioid) - 1
    FROM calendar_workouts w
    JOIN esercizischeda e ON e.schedaid = w.schedaid
    WHERE w.utenteid = ${utenteId}
      AND w.tipo = 'forza'
      AND NOT EXISTS (
        SELECT 1 FROM calendar_workout_exercises x
        WHERE x.workout_id = w.workout_id
      )
  `;

  // durata stimata degli allenamenti di forza ancora da fare (serie x lavoro + recupero), se non indicata
  if (includeStrength) {
    const pending = await sql`
      SELECT w.workout_id, x.nome, x.serie, x.ripetizioni, x.recupero, x.superserie, x.riscaldamento
      FROM calendar_workouts w JOIN calendar_workout_exercises x ON x.workout_id = w.workout_id
      WHERE w.utenteid = ${utenteId} AND w.tipo = 'forza' AND w.stato = 'pianificato'
        AND w.durata_minuti IS NULL AND w.data >= CURRENT_DATE - 1
      ORDER BY w.workout_id, x.order_index NULLS LAST, x.exercise_id
    `;
    const byWorkout = new Map();
    for (const row of pending) {
      if (!byWorkout.has(row.workout_id)) byWorkout.set(row.workout_id, []);
      byWorkout.get(row.workout_id).push(row);
    }
    const updates = [...byWorkout.entries()]
      .map(([id, list]) => ({ id, seconds: strengthSeconds(list) }))
      .filter((row) => row.seconds > 0)
      .map((row) => ({ id: row.id, minuti: Math.max(5, Math.round(row.seconds / 60)), secondi: row.seconds }));
    if (updates.length) {
      await sql`
        UPDATE calendar_workouts w SET durata_minuti = u.minuti, durata_secondi = u.secondi
        FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS u(id int, minuti int, secondi int)
        WHERE w.workout_id = u.id AND w.durata_minuti IS NULL
      `;
    }
  }

    await sql`
      UPDATE calendar_workout_exercises x
      SET note = COALESCE(NULLIF(x.note, ''), NULLIF(e.descrizione, ''), NULLIF(e.noteutente, '')),
          video_url = COALESCE(x.video_url, e.videourl),
          recupero = COALESCE(x.recupero, e.recupero),
          superserie = COALESCE(x.superserie, e.superserie),
          riscaldamento = COALESCE(e.riscaldamento, x.riscaldamento)
      FROM calendar_workouts w, esercizischeda e
      WHERE x.workout_id = w.workout_id AND w.schedaid = e.schedaid
        AND e.nomeesercizio = x.nome AND w.utenteid = ${utenteId} AND w.tipo = 'forza'
    `;

  await sql`
    INSERT INTO calendar_workouts
      (utenteid, coach_userid, endurance_session_id, data, tipo, titolo, descrizione, durata_minuti, durata_secondi, rpe_pianificato, sport, stato)
    SELECT p.user_id, NULL, s.session_id,
           COALESCE(
             s."date"::date,
             p.start_date::date + (
               (ROW_NUMBER() OVER (PARTITION BY p.plan_id ORDER BY s.session_id) - 1) * 7
             )::int
           ),
           'endurance', s.title, s.description, s.duration_minutes, s.duration_seconds, s.rpe_target, s.sport, 'pianificato'
    FROM endurance_sessions s
    JOIN endurance_plans p ON p.plan_id = s.plan_id
    WHERE p.user_id = ${utenteId}
      AND NOT EXISTS (
        SELECT 1 FROM calendar_workouts w WHERE w.endurance_session_id = s.session_id
      )
  `;
  if (includeStrength) {
    await materializeCardioDays(sql, utenteId);
    await materializeFunctionalDays(sql, utenteId);
  }
}

// GET /calendar?utenteId=&from=YYYY-MM-DD&to=YYYY-MM-DD
// Athletes only ever see their own workouts; coaches must pass utenteId.
app.get('/', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const { from, to } = c.req.query();
  let { utenteId } = c.req.query();

  if (user.ruolo === 'cliente') {
    utenteId = user.userId;
  } else if (!utenteId) {
    return c.json({ message: 'utenteId richiesto per il coach' }, 400);
  } else {
    utenteId = Number(utenteId);
    if (!await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  }

  const fromDate = from || '1970-01-01';
  const toDate = to || '2999-12-31';

  // La generazione delle occorrenze da schede/piani non deve mai svuotare il calendario
  try {
    await syncSourceWorkouts(sql, utenteId, true);
  } catch (error) {
    console.error('syncSourceWorkouts', utenteId, error?.message);
  }

  // Ogni workout include "load": TRIMP/tempo/km pianificati ed eseguiti e profilo zone (stile CoachPeaking)
  const workouts = await loadWorkoutsWithLoad(sql, utenteId, fromDate, toDate);
  const events = await sql`
        SELECT -dietaid AS workout_id, utenteid, ${user.userId} AS coach_userid,
          datafine AS data,
           'scadenza_dieta' AS tipo, COALESCE(nome, 'Dieta') AS titolo,
           CONCAT('Dieta valida dal ', datainizio, ' al ', COALESCE(datafine::text, '')) AS descrizione,
           NULL::int AS durata_minuti, 'pianificato' AS stato
    FROM diete
        WHERE utenteid = ${utenteId} AND ${user.ruolo === 'personal_trainer'}
          AND datafine BETWEEN ${fromDate} AND ${toDate}
    UNION ALL
    SELECT -100000 - schedaid AS workout_id, utenteid, ${user.userId} AS coach_userid,
           datafine AS data, 'scadenza_scheda' AS tipo,
           CONCAT(COALESCE(split_part(nomescheda, ' - Giorno ', 1), 'Scheda palestra'), ' - Scadenza') AS titolo,
           CONCAT('Scheda valida dal ', COALESCE(datainizio::text, ''), ' al ', COALESCE(datafine::text, '')) AS descrizione,
           NULL::int AS durata_minuti, 'pianificato' AS stato
    FROM (SELECT DISTINCT ON (utenteid, split_part(nomescheda, ' - Giorno ', 1)) *
          FROM schedeallenamento
          WHERE utenteid = ${utenteId} AND datafine IS NOT NULL AND ${user.ruolo === 'personal_trainer'}
            AND datafine BETWEEN ${fromDate} AND ${toDate}
          ORDER BY utenteid, split_part(nomescheda, ' - Giorno ', 1), datafine DESC, schedaid DESC) sheets
    UNION ALL
    SELECT -200000 - pagamentoid AS workout_id, utenteid, ${user.userId} AS coach_userid,
           scadenza AS data, 'pagamento' AS tipo,
           COALESCE(causale, 'Pagamento in scadenza') AS titolo,
           CONCAT('Importo: ', importo, ' · Stato: ', COALESCE(stato, 'In sospeso')) AS descrizione,
           NULL::int AS durata_minuti, 'pianificato' AS stato
    FROM pagamenti
    WHERE utenteid = ${utenteId} AND scadenza BETWEEN ${fromDate} AND ${toDate}
      AND ${user.ruolo === 'personal_trainer'}
  `;
  return c.json([...workouts, ...events].sort((left, right) => String(left.data).localeCompare(String(right.data))));
});

// GET /calendar/assigned-plans?utenteId= — piani della libreria assegnati (attivi, futuri e conclusi) con i loro allenamenti
app.get('/assigned-plans', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const utenteId = user.ruolo === 'cliente' ? user.userId : Number(c.req.query('utenteId'));
  if (!utenteId) return c.json({ message: 'utenteId richiesto' }, 400);
  if (user.ruolo === 'personal_trainer' && !await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  let plans;
  let workouts;
  try {
    plans = await sql`SELECT * FROM plan_assignments WHERE utenteid = ${utenteId} ORDER BY data_inizio DESC, assignment_id DESC`;
    workouts = plans.length ? await sql`
      SELECT workout_id, plan_assignment_id, data, titolo, tipo, stato, sport, durata_minuti, durata_secondi
      FROM calendar_workouts WHERE plan_assignment_id = ANY(${plans.map((plan) => plan.assignment_id)})
      ORDER BY data ASC, workout_id ASC
    ` : [];
  } catch (error) {
    if (/plan_assignment/.test(String(error?.message))) return c.json([]); // migrazione 20261125 non ancora applicata
    throw error;
  }
  const today = todayIso();
  return c.json(plans.map((plan) => {
    const allenamenti = workouts.filter((w) => w.plan_assignment_id === plan.assignment_id).map((w) => ({ ...w, data: isoDay(w.data) }));
    const inizio = isoDay(plan.data_inizio);
    const fine = isoDay(plan.data_fine);
    return {
      ...plan,
      data_inizio: inizio,
      data_fine: fine,
      stato: today < inizio ? 'futuro' : today > fine ? 'concluso' : 'attivo',
      allenamenti,
      totale: allenamenti.length,
      completati: allenamenti.filter((w) => w.stato === 'completato').length,
    };
  }));
});

// PUT /calendar/assigned-plans/:id { dataInizio, dataFine } — il coach cambia le date del piano.
// Cambiano solo inizio e fine del piano (stato In arrivo / In corso / Concluso): gli allenamenti restano nei loro giorni.
app.put('/assigned-plans/:id{[0-9]+}', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const rows = await sql`SELECT * FROM plan_assignments WHERE assignment_id = ${id}`;
  if (!rows[0] || !await assertCoachOwnsAthlete(sql, user.userId, rows[0].utenteid)) return c.json({ message: 'Piano non trovato' }, 404);
  const { dataInizio, dataFine } = await c.req.json().catch(() => ({}));
  const valid = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(new Date(`${value}T12:00:00Z`).getTime());
  if (!valid(dataInizio) || !valid(dataFine)) return c.json({ message: 'Date non valide' }, 400);
  if (dataFine < dataInizio) return c.json({ message: 'La fine deve essere dopo l\'inizio' }, 400);
  const days = Math.round((new Date(`${dataFine}T12:00:00Z`) - new Date(`${dataInizio}T12:00:00Z`)) / 86400000) + 1;
  const updated = await sql`
    UPDATE plan_assignments SET data_inizio = ${dataInizio}, data_fine = ${dataFine}, settimane = ${Math.max(1, Math.ceil(days / 7))}
    WHERE assignment_id = ${id} RETURNING *
  `;
  return c.json({ ...updated[0], data_inizio: dataInizio, data_fine: dataFine });
});

// DELETE /calendar/assigned-plans/:id — il coach toglie il piano: elimina gli allenamenti non ancora svolti, quelli fatti restano
app.delete('/assigned-plans/:id{[0-9]+}', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const rows = await sql`SELECT * FROM plan_assignments WHERE assignment_id = ${id}`;
  if (!rows[0] || !await assertCoachOwnsAthlete(sql, user.userId, rows[0].utenteid)) return c.json({ message: 'Piano non trovato' }, 404);
  const removed = await sql`
    DELETE FROM calendar_workouts WHERE plan_assignment_id = ${id} AND stato <> 'completato' RETURNING workout_id
  `;
  await sql`DELETE FROM plan_assignments WHERE assignment_id = ${id}`;
  return c.json({ message: `Piano tolto: ${removed.length} allenamenti non svolti eliminati`, eliminati: removed.length });
});

app.get('/strength-sheets', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  let { utenteId } = c.req.query();
  if (user.ruolo === 'cliente') utenteId = user.userId;
  if (!utenteId) return c.json({ message: 'utenteId richiesto' }, 400);
  utenteId = Number(utenteId);
  if (user.ruolo === 'personal_trainer' && !await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);

  // Il video arriva dalla libreria del coach: prima quello collegato all'esercizio del catalogo
  // (stesso nome, maiuscole/spazi ignorati), altrimenti un video non collegato con lo stesso titolo.
  // Se la migrazione 20261118 (note_atleta) non e' ancora stata applicata la scheda deve comunque comparire.
  let rows;
  try {
    rows = await sql`
    SELECT s.*, e.esercizioid AS esercizioid, e.nomeesercizio, e.serie, e.ripetizioni,
           e.descrizione AS exercise_description, e.recupero, e.superserie, e.riscaldamento, e.noteutente, e.videourl AS legacy_video_url,
           e.note_atleta, e.note_atleta_at,
           vid.videoid, vid.titolo AS video_title, vid.videourl AS catalog_video_url
    FROM schedeallenamento s
    LEFT JOIN esercizischeda e ON e.schedaid = s.schedaid
    LEFT JOIN LATERAL (
      SELECT v.videoid, v.titolo, v.videourl
      FROM videotutorial v
      LEFT JOIN esercizifull ef ON ef.esercizioid = v.esercizioid
      WHERE e.nomeesercizio IS NOT NULL AND (
        LOWER(TRIM(ef.nomeesercizio)) = LOWER(TRIM(e.nomeesercizio))
        OR (v.esercizioid IS NULL AND LOWER(TRIM(v.titolo)) = LOWER(TRIM(e.nomeesercizio)))
      )
      ORDER BY (ef.esercizioid IS NOT NULL) DESC, v.videoid DESC
      LIMIT 1
    ) vid ON TRUE
    WHERE s.utenteid = ${utenteId}
    ORDER BY s.datainizio ASC NULLS LAST, s.schedaid ASC, e.order_index ASC NULLS LAST, e.esercizioid ASC
  `;
  } catch (error) {
    if (!/note_atleta/.test(String(error?.message))) throw error;
    rows = await sql`
    SELECT s.*, e.esercizioid AS esercizioid, e.nomeesercizio, e.serie, e.ripetizioni,
           e.descrizione AS exercise_description, e.recupero, e.superserie, e.riscaldamento, e.noteutente, e.videourl AS legacy_video_url,
           NULL::text AS note_atleta, NULL::timestamp AS note_atleta_at,
           vid.videoid, vid.titolo AS video_title, vid.videourl AS catalog_video_url
    FROM schedeallenamento s
    LEFT JOIN esercizischeda e ON e.schedaid = s.schedaid
    LEFT JOIN LATERAL (
      SELECT v.videoid, v.titolo, v.videourl
      FROM videotutorial v
      LEFT JOIN esercizifull ef ON ef.esercizioid = v.esercizioid
      WHERE e.nomeesercizio IS NOT NULL AND (
        LOWER(TRIM(ef.nomeesercizio)) = LOWER(TRIM(e.nomeesercizio))
        OR (v.esercizioid IS NULL AND LOWER(TRIM(v.titolo)) = LOWER(TRIM(e.nomeesercizio)))
      )
      ORDER BY (ef.esercizioid IS NOT NULL) DESC, v.videoid DESC
      LIMIT 1
    ) vid ON TRUE
    WHERE s.utenteid = ${utenteId}
    ORDER BY s.datainizio ASC NULLS LAST, s.schedaid ASC, e.order_index ASC NULLS LAST, e.esercizioid ASC
  `;
  }
  // Per ogni giorno della scheda: quando e' stato fatto l'ultima volta e quando e' il prossimo in programma
  const today = todayIso();
  const statsRows = await sql`
    SELECT schedaid,
           MAX(data) FILTER (WHERE stato = 'completato') AS ultima_volta,
           MIN(data) FILTER (WHERE stato <> 'completato' AND data >= ${today}) AS prossima_volta,
           COUNT(*) FILTER (WHERE stato = 'completato')::int AS volte
    FROM calendar_workouts WHERE utenteid = ${utenteId} AND schedaid IS NOT NULL
    GROUP BY schedaid
  `;
  const dayStats = new Map(statsRows.map((row) => [row.schedaid, { ultima_volta: row.ultima_volta ? isoDay(row.ultima_volta) : null, prossima_volta: row.prossima_volta ? isoDay(row.prossima_volta) : null, volte: row.volte }]));
  // giorni cardio: nome, sport e durata dell'allenamento endurance del giorno
  const cardioIds = [...new Set(rows.filter((row) => TEMPLATE_DAY_TYPES[row.tipo_giorno] && row.cardio_templateid).map((row) => row.cardio_templateid))];
  const cardioOf = new Map((cardioIds.length ? await sql`
    SELECT templateid, nometemplate, tipo, (CASE WHEN tipo = 'endurance' THEN endurance_json::jsonb ->> 'sport' END) AS sport,
           COALESCE(durata_minuti, CASE WHEN (endurance_json::jsonb ->> 'duration_minutes') ~ '^[0-9]+$' THEN (endurance_json::jsonb ->> 'duration_minutes')::int END) AS durata_minuti
    FROM workouttemplates WHERE templateid = ANY(${cardioIds})
  ` : []).map((row) => [row.templateid, { templateid: row.templateid, nome: row.nometemplate, tipo: row.tipo, durata_minuti: row.durata_minuti, sport: row.tipo === 'endurance' ? row.sport || 'corsa' : null }]));
  const groups = new Map();
  for (const row of rows) {
    const match = String(row.nomescheda || '').match(/^(.*?)(?:\s+-\s+Giorno\s+([A-Za-z0-9]+))?$/i);
    const name = (match?.[1] || row.nomescheda || 'Scheda palestra').trim();
    if (!groups.has(name)) groups.set(name, { nome: name, datainizio: row.datainizio, datafine: row.datafine, programmazione: row.programmazione || 'settimanale', giorni: new Map() });
    const group = groups.get(name);
    const dayName = match?.[2] ? `Giorno ${match[2]}` : 'Giorno 1';
    if (!group.giorni.has(row.schedaid)) {
      const stats = dayStats.get(row.schedaid) || {};
      const cardio = TEMPLATE_DAY_TYPES[row.tipo_giorno] ? cardioOf.get(row.cardio_templateid) || null : null;
      group.giorni.set(row.schedaid, { schedaid: row.schedaid, nome: dayName, note: row.notegenerali || '', data: row.datainizio, esercizi: [], ultima_volta: stats.ultima_volta || null, prossima_volta: stats.prossima_volta || null, volte: stats.volte || 0, tipo: cardio ? row.tipo_giorno : 'forza', cardio });
    }
    if (row.nomeesercizio && !group.giorni.get(row.schedaid).esercizi.some((exercise) => exercise.esercizioid === row.esercizioid)) {
      group.giorni.get(row.schedaid).esercizi.push({
        esercizioid: row.esercizioid, nome: row.nomeesercizio, serie: row.serie, ripetizioni: row.ripetizioni,
        descrizione: row.exercise_description, recupero: row.recupero, superserie: row.superserie || null, riscaldamento: row.riscaldamento === true, note: row.noteutente,
        video_url: row.legacy_video_url || row.catalog_video_url, video_title: row.video_title, legacy_video_url: row.legacy_video_url || null,
        note_atleta: row.note_atleta, note_atleta_at: row.note_atleta_at,
      });
    }
  }
  return c.json([...groups.values()].map((group) => ({ ...group, giorni: [...group.giorni.values()] })));
});

// Giorni della settimana dal profilo atleta ("Lunedi, Mercoledi, ...") -> numeri 1 (lun) .. 7 (dom)
const WEEKDAYS = { lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6, domenica: 7 };
export function parseWeekdays(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(list.map((item) => {
    if (Number.isInteger(Number(item)) && Number(item) >= 1 && Number(item) <= 7) return Number(item);
    const key = String(item).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return WEEKDAYS[key] || WEEKDAYS[Object.keys(WEEKDAYS).find((name) => key && name.startsWith(key.slice(0, 3)))] || null;
  }).filter(Boolean))].sort();
}

const isoWeekday = (iso) => { const day = new Date(`${iso}T12:00:00Z`).getUTCDay(); return day === 0 ? 7 : day; };

// Programmazione automatica: i giorni della scheda (A, B, C...) si susseguono sui giorni disponibili
// dell'atleta, al massimo un ciclo di allenamenti a settimana. Es. lun-ven + scheda di 4 giorni:
// lun A, mar B, mer C, gio D, ven riposo; la settimana dopo si riparte da dove si era rimasti.
export function autoSchedule(start, end, weekdays, dayCount) {
  const available = new Set(weekdays);
  const weeklyCap = Math.min(dayCount, available.size);
  const out = [];
  let next = 0;
  let weekKey = null;
  let inWeek = 0;
  for (let day = start; day <= end && out.length < 400; day = addDaysIso(day, 1)) {
    const weekday = isoWeekday(day);
    const monday = addDaysIso(day, -(weekday - 1));
    if (monday !== weekKey) { weekKey = monday; inWeek = 0; }
    if (!available.has(weekday) || inWeek >= weeklyCap) continue;
    out.push({ data: day, giorno: next });
    next = (next + 1) % dayCount;
    inWeek += 1;
  }
  return out;
}

async function insertSheetExercise(sql, schedaId, exercise, position) {
  try {
    await sql`
      INSERT INTO esercizischeda (schedaid, nomeesercizio, serie, ripetizioni, descrizione, recupero, noteutente, videourl, order_index, superserie, riscaldamento)
      VALUES (${schedaId}, ${String(exercise.nome).trim()}, ${Number(exercise.serie) || null}, ${exercise.ripetizioni || null},
              ${exercise.descrizione || null}, ${exercise.recupero || null}, ${exercise.note || null}, ${exercise.videoUrl || null}, ${position}, ${superset(exercise.superserie)}, ${warmup(exercise.riscaldamento)})
    `;
  } catch (error) {
    if (!/order_index/.test(String(error?.message))) throw error; // migrazione 20261123 non ancora applicata
    await sql`
      INSERT INTO esercizischeda (schedaid, nomeesercizio, serie, ripetizioni, descrizione, recupero, noteutente, videourl)
      VALUES (${schedaId}, ${String(exercise.nome).trim()}, ${Number(exercise.serie) || null}, ${exercise.ripetizioni || null},
              ${exercise.descrizione || null}, ${exercise.recupero || null}, ${exercise.note || null}, ${exercise.videoUrl || null})
    `;
  }
}

// Tipo dei giorni della scheda (forza / cardio / funzionale) in una query. days: [{ schedaid, tipo, cardioTemplateId }].
// Il giorno cardio usa un allenamento endurance del coach, il giorno funzionale un funzionale
// (cardio_templateid = allenamento del giorno); altrimenti il giorno resta di forza.
const TEMPLATE_DAY_TYPES = { cardio: 'endurance', funzionale: 'funzionale' };
async function saveDayTypes(sql, coachId, days) {
  const list = days.filter((day) => day.schedaid).map((day) => {
    const tipo = TEMPLATE_DAY_TYPES[day.tipo] && Number(day.cardioTemplateId) ? day.tipo : 'forza';
    return { id: Number(day.schedaid), tipo, tpl: tipo === 'forza' ? null : Number(day.cardioTemplateId), ttipo: TEMPLATE_DAY_TYPES[tipo] || null };
  });
  if (!list.length) return;
  try {
    await sql`
      UPDATE schedeallenamento s SET tipo_giorno = CASE WHEN x.tipo <> 'forza' AND t.templateid IS NOT NULL THEN x.tipo ELSE 'forza' END,
        cardio_templateid = CASE WHEN x.tipo <> 'forza' THEN t.templateid ELSE NULL END
      FROM jsonb_to_recordset(${JSON.stringify(list)}::jsonb) AS x(id int, tipo text, tpl int, ttipo text)
      LEFT JOIN workouttemplates t ON t.templateid = x.tpl AND t.ptuserid = ${coachId} AND t.tipo = x.ttipo
      WHERE s.schedaid = x.id
    `;
  } catch (error) {
    if (!/tipo_giorno|cardio_templateid/.test(String(error?.message))) throw error;
  }
}

// Cloudflare Workers (piano gratuito): massimo 50 query per richiesta. Le schede lunghe vanno scritte
// con poche query "di gruppo" invece di una per esercizio / per allenamento.
const sheetExerciseRow = (schedaid, exercise, position) => ({
  schedaid, nome: String(exercise.nome).trim().slice(0, 100), serie: Number.isFinite(Math.round(Number(exercise.serie))) && Number(exercise.serie) > 0 ? Math.round(Number(exercise.serie)) : null,
  ripetizioni: exercise.ripetizioni ? String(exercise.ripetizioni).slice(0, 50) : null, descrizione: exercise.descrizione || null,
  recupero: exercise.recupero ? String(exercise.recupero).slice(0, 50) : null, note: exercise.note || null,
  video: exercise.videoUrl ? String(exercise.videoUrl).slice(0, 255) : null, pos: position, superserie: superset(exercise.superserie), riscaldamento: warmup(exercise.riscaldamento),
});

async function insertSheetExercisesBulk(sql, rows) {
  if (!rows.length) return;
  const json = JSON.stringify(rows);
  try {
    await sql`
      INSERT INTO esercizischeda (schedaid, nomeesercizio, serie, ripetizioni, descrizione, recupero, noteutente, videourl, order_index, superserie, riscaldamento)
      SELECT schedaid, nome, serie, ripetizioni, descrizione, recupero, note, video, pos, superserie, riscaldamento
      FROM jsonb_to_recordset(${json}::jsonb) AS x(schedaid int, nome text, serie int, ripetizioni text, descrizione text, recupero text, note text, video text, pos int, superserie text, riscaldamento boolean)
    `;
  } catch (error) {
    if (!/order_index/.test(String(error?.message))) throw error; // migrazione 20261123 non ancora applicata
    await sql`
      INSERT INTO esercizischeda (schedaid, nomeesercizio, serie, ripetizioni, descrizione, recupero, noteutente, videourl)
      SELECT schedaid, nome, serie, ripetizioni, descrizione, recupero, note, video
      FROM jsonb_to_recordset(${json}::jsonb) AS x(schedaid int, nome text, serie int, ripetizioni text, descrizione text, recupero text, note text, video text, pos int)
      ORDER BY pos
    `;
  }
}

// allenamenti di una scheda (senza esercizi: li aggiunge syncSourceWorkouts) in una query
async function insertSheetWorkoutsBulk(sql, rows) {
  if (!rows.length) return 0;
  await sql`
    INSERT INTO calendar_workouts (utenteid, coach_userid, schedaid, data, tipo, titolo, descrizione, stato)
    SELECT utenteid, coach, schedaid, data, 'forza', titolo, descrizione, 'pianificato'
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(utenteid int, coach int, schedaid int, data date, titolo text, descrizione text)
  `;
  return rows.length;
}

// PUT /calendar/strength-sheets — modifica di una scheda gia' assegnata: nome, scadenza, note e esercizi (anche l'ordine)
// di ogni giorno. Gli allenamenti in programma da domani in poi vengono aggiornati; quelli passati o svolti restano com'erano.
app.put('/strength-sheets', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const { schedaIds = [], nome, datafine, giorni = [], nuoviGiorni = [], rimuoviGiorni = [] } = await c.req.json().catch(() => ({}));
  let ids = [...new Set(schedaIds.map(Number).filter(Boolean))];
  if (!ids.length || !String(nome || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(String(datafine || ''))) {
    return c.json({ message: 'Nome, scadenza e giorni della scheda sono richiesti' }, 400);
  }
  let rows = await sql`SELECT * FROM schedeallenamento WHERE schedaid = ANY(${ids})`;
  if (rows.length !== ids.length || new Set(rows.map((row) => row.utenteid)).size !== 1) return c.json({ message: 'Scheda non trovata' }, 404);
  const athleteId = rows[0].utenteid;
  if (!await assertCoachOwnsAthlete(sql, user.userId, athleteId)) return c.json({ message: 'Accesso negato' }, 403);
  const start = rows.map((row) => isoDay(row.datainizio)).sort()[0];
  if (datafine < start) return c.json({ message: 'La scadenza deve essere dopo l\'inizio della scheda' }, 400);
  const oldEnd = rows.map((row) => isoDay(row.datafine)).sort().reverse()[0];
  const today = todayIso();
  const cleanName = String(nome).trim();
  const isAutoSheet = rows.some((row) => row.programmazione === 'auto');
  const addedDays = (Array.isArray(nuoviGiorni) ? nuoviGiorni : []).filter((day) => day && typeof day === 'object');
  if (rows.length + addedDays.length > 7) return c.json({ message: 'Una scheda può avere al massimo 7 giorni' }, 400);
  if (!isAutoSheet && addedDays.some((day) => !/^\d{4}-\d{2}-\d{2}$/.test(String(day.data || '')))) {
    return c.json({ message: 'Per ogni giorno nuovo indica la data del primo allenamento' }, 400);
  }
  if (!isAutoSheet && addedDays.some((day) => day.data > datafine)) return c.json({ message: 'La data del primo allenamento deve essere entro la scadenza' }, 400);
  const removeIds = [...new Set((Array.isArray(rimuoviGiorni) ? rimuoviGiorni : []).map(Number))].filter((id) => ids.includes(id));
  if (removeIds.length && removeIds.length >= rows.length) return c.json({ message: 'Nella scheda deve restare almeno uno dei giorni già salvati' }, 400);

  // Giorni tolti dalla scheda: spariscono i loro allenamenti da fare (da oggi in poi); quelli gia' svolti
  // restano nel calendario con i loro dati, come allenamenti a se'
  let removedDays = 0;
  if (removeIds.length) {
    const gone = await sql`
      DELETE FROM calendar_workouts WHERE schedaid = ANY(${removeIds}) AND stato <> 'completato' AND data >= ${today}
      RETURNING endurance_session_id
    `;
    const goneSessions = gone.map((row) => row.endurance_session_id).filter(Boolean);
    if (goneSessions.length) await sql`DELETE FROM endurance_sessions WHERE session_id = ANY(${goneSessions})`;
    await sql`DELETE FROM schedeallenamento WHERE schedaid = ANY(${removeIds})`;
    removedDays = removeIds.length;
    rows = rows.filter((row) => !removeIds.includes(row.schedaid));
    ids = ids.filter((id) => !removeIds.includes(id));
  }

  // nomi e note dei giorni: una query
  const sheetUpdates = rows.map((row) => {
    const day = giorni.find((item) => Number(item.schedaid) === row.schedaid) || {};
    const label = String(row.nomescheda || '').match(/\s+-\s+Giorno\s+([A-Za-z0-9]+)$/i)?.[1];
    return { id: row.schedaid, nome: label ? `${cleanName} - Giorno ${label}` : cleanName, note: day.note !== undefined ? (day.note || null) : row.notegenerali };
  });
  await sql`
    UPDATE schedeallenamento SET nomescheda = x.nome, notegenerali = x.note, datafine = ${datafine}::date
    FROM jsonb_to_recordset(${JSON.stringify(sheetUpdates)}::jsonb) AS x(id int, nome text, note text)
    WHERE schedeallenamento.schedaid = x.id
  `;
  // esercizi: quelli esistenti (con esercizioid) vengono aggiornati e mantengono le note dell'atleta
  const existingAll = await sql`SELECT esercizioid, schedaid FROM esercizischeda WHERE schedaid = ANY(${ids})`;
  const toUpdate = [];
  const toInsert = [];
  const keep = new Set();
  const touched = new Set();
  for (const row of rows) {
    const day = giorni.find((item) => Number(item.schedaid) === row.schedaid) || {};
    if (!Array.isArray(day.esercizi)) continue;
    touched.add(row.schedaid);
    let position = 0;
    for (const exercise of day.esercizi) {
      if (!String(exercise?.nome || '').trim()) continue;
      const id = Number(exercise.esercizioid);
      const data = sheetExerciseRow(row.schedaid, exercise, position);
      if (id && existingAll.some((item) => item.esercizioid === id && item.schedaid === row.schedaid)) {
        keep.add(id);
        toUpdate.push({ ...data, id });
      } else {
        toInsert.push(data);
      }
      position += 1;
    }
  }
  if (toUpdate.length) {
    const json = JSON.stringify(toUpdate);
    try {
      await sql`
        UPDATE esercizischeda SET nomeesercizio = x.nome, serie = x.serie, ripetizioni = x.ripetizioni, descrizione = x.descrizione,
          recupero = x.recupero, noteutente = x.note, order_index = x.pos, superserie = x.superserie, riscaldamento = x.riscaldamento
        FROM jsonb_to_recordset(${json}::jsonb) AS x(id int, nome text, serie int, ripetizioni text, descrizione text, recupero text, note text, pos int, superserie text, riscaldamento boolean)
        WHERE esercizischeda.esercizioid = x.id
      `;
    } catch (error) {
      if (!/order_index/.test(String(error?.message))) throw error;
      await sql`
        UPDATE esercizischeda SET nomeesercizio = x.nome, serie = x.serie, ripetizioni = x.ripetizioni, descrizione = x.descrizione,
          recupero = x.recupero, noteutente = x.note
        FROM jsonb_to_recordset(${json}::jsonb) AS x(id int, nome text, serie int, ripetizioni text, descrizione text, recupero text, note text, pos int)
        WHERE esercizischeda.esercizioid = x.id
      `;
    }
  }
  const toDelete = existingAll.filter((item) => touched.has(item.schedaid) && !keep.has(item.esercizioid)).map((item) => item.esercizioid);
  if (toDelete.length) await sql`DELETE FROM esercizischeda WHERE esercizioid = ANY(${toDelete})`;
  await insertSheetExercisesBulk(sql, toInsert);

  // tipo dei giorni (forza / cardio) e allenamento cardio scelto
  await saveDayTypes(sql, user.userId, rows.map((row) => {
    const day = giorni.find((item) => Number(item.schedaid) === row.schedaid);
    return day && day.tipo !== undefined ? { schedaid: row.schedaid, tipo: day.tipo, cardioTemplateId: day.cardioTemplateId } : { schedaid: null };
  }));
  // Allenamenti futuri non svolti: titolo e note aggiornati, esercizi ricopiati dalla scheda (nel nuovo ordine)
  const future = await sql`
    SELECT w.workout_id, w.schedaid, w.endurance_session_id FROM calendar_workouts w
    WHERE w.schedaid = ANY(${ids}) AND w.stato <> 'completato' AND w.data > ${today}
  `;
  // i cardio futuri si rifanno dall'allenamento attuale del giorno (o tornano di forza): via la vecchia sessione
  const oldSessions = future.map((workout) => workout.endurance_session_id).filter(Boolean);
  if (oldSessions.length) {
    await sql`UPDATE calendar_workouts SET endurance_session_id = NULL, tipo = 'forza', sport = NULL WHERE workout_id = ANY(${future.map((workout) => workout.workout_id)}) AND endurance_session_id IS NOT NULL`;
    await sql`DELETE FROM endurance_sessions WHERE session_id = ANY(${oldSessions})`;
  }
  // i funzionali futuri si rifanno dal funzionale attuale del giorno (o tornano di forza)
  if (future.length) {
    await sql`UPDATE calendar_workouts SET funzionale_json = NULL, tipo = 'forza' WHERE workout_id = ANY(${future.map((workout) => workout.workout_id)}) AND funzionale_json IS NOT NULL`;
  }
  const updatedRows = await sql`SELECT schedaid, nomescheda, notegenerali FROM schedeallenamento WHERE schedaid = ANY(${ids})`;
  const byId = new Map(updatedRows.map((row) => [row.schedaid, row]));
  const futureIds = future.map((workout) => workout.workout_id);
  if (futureIds.length) {
    await sql`
      UPDATE calendar_workouts SET titolo = s.nomescheda, descrizione = s.notegenerali, updated_at = NOW()
      FROM schedeallenamento s
      WHERE calendar_workouts.schedaid = s.schedaid AND calendar_workouts.workout_id = ANY(${futureIds})
    `;
    await sql`DELETE FROM calendar_workout_exercises WHERE workout_id = ANY(${futureIds})`;
    // esercizi cambiati: la durata stimata si ricalcola alla sync qui sotto
    await sql`UPDATE calendar_workouts SET durata_minuti = NULL, durata_secondi = NULL, rpe_pianificato = NULL WHERE workout_id = ANY(${futureIds}) AND tipo = 'forza'`;
  }

  // Scadenza anticipata: tolti gli allenamenti in programma dopo la nuova data
  let removed = 0;
  if (datafine < oldEnd) {
    const deleted = await sql`
      DELETE FROM calendar_workouts WHERE schedaid = ANY(${ids}) AND stato <> 'completato' AND data > ${datafine} RETURNING workout_id
    `;
    removed = deleted.length;
  }
  // Scadenza posticipata: si continua la programmazione fino alla nuova data
  let added = 0;
  if (datafine > oldEnd) {
    const ordered = [...rows].sort((a, b) => a.schedaid - b.schedaid);
    const last = (await sql`SELECT schedaid, data FROM calendar_workouts WHERE schedaid = ANY(${ids}) ORDER BY data DESC, workout_id DESC LIMIT 1`)[0];
    const auto = rows.some((row) => row.programmazione === 'auto');
    let entries = [];
    if (auto) {
      // giorni scelti alla creazione della scheda; se mancano, quelli del profilo dell'atleta
      let weekdays = parseWeekdays(rows.find((row) => row.giorni_settimana)?.giorni_settimana);
      if (!weekdays.length) {
        const profile = (await sql`SELECT giorni_allenamento FROM profiloutente WHERE utenteid = ${athleteId}`)[0];
        weekdays = parseWeekdays(profile?.giorni_allenamento);
      }
      const from = addDaysIso(last ? isoDay(last.data) : oldEnd, 1);
      const nextIndex = last ? (ordered.findIndex((row) => row.schedaid === last.schedaid) + 1) % ordered.length : 0;
      if (weekdays.length) {
        entries = autoSchedule(from, datafine, weekdays, ordered.length).map((entry) => ({ data: entry.data, row: ordered[(entry.giorno + nextIndex) % ordered.length] }));
      }
    } else {
      const lastRows = await sql`SELECT schedaid, MAX(data) AS data FROM calendar_workouts WHERE schedaid = ANY(${ids}) GROUP BY schedaid`;
      const lastOf = new Map(lastRows.map((item) => [item.schedaid, item.data]));
      for (const row of ordered) {
        const lastOfDay = lastOf.get(row.schedaid);
        for (let day = addDaysIso(lastOfDay ? isoDay(lastOfDay) : isoDay(row.datainizio), 7); day <= datafine; day = addDaysIso(day, 7)) {
          entries.push({ data: day, row });
        }
      }
    }
    added = await insertSheetWorkoutsBulk(sql, entries.map((entry) => ({
      utenteid: athleteId, coach: user.userId, schedaid: entry.row.schedaid, data: entry.data,
      titolo: byId.get(entry.row.schedaid).nomescheda, descrizione: byId.get(entry.row.schedaid).notegenerali || null,
    })));
  }
  // Giorni nuovi aggiunti alla scheda (es. scheda nata con 1 giorno che diventa di 4)
  let newDays = 0;
  let rescheduled = 0;
  if (addedDays.length) {
    const labels = rows.map((row) => Number(String(row.nomescheda || '').match(/\s+-\s+Giorno\s+(\d+)$/i)?.[1])).filter(Number.isFinite);
    let nextLabel = Math.max(rows.length, ...labels) + 1;
    const created = [];
    const exercisesToAdd = [];
    for (const day of addedDays) {
      const inserted = (await sql`
        INSERT INTO schedeallenamento (utenteid, nomescheda, datainizio, datafine, attiva, notegenerali)
        VALUES (${athleteId}, ${`${cleanName} - Giorno ${nextLabel}`}, ${isAutoSheet ? start : day.data}, ${datafine}, 1, ${day.note || null})
        RETURNING *
      `)[0];
      nextLabel += 1;
      let position = 0;
      for (const exercise of Array.isArray(day.esercizi) ? day.esercizi : []) {
        if (!String(exercise?.nome || '').trim()) continue;
        exercisesToAdd.push(sheetExerciseRow(inserted.schedaid, exercise, position));
        position += 1;
      }
      created.push(inserted);
    }
    await insertSheetExercisesBulk(sql, exercisesToAdd);
    await saveDayTypes(sql, user.userId, created.map((row, index) => ({ schedaid: row.schedaid, tipo: addedDays[index]?.tipo, cardioTemplateId: addedDays[index]?.cardioTemplateId })));
    newDays = created.length;
    const createdIds = created.map((row) => row.schedaid);
    if (isAutoSheet) {
      const auto = rows.find((row) => row.programmazione === 'auto');
      try {
        await sql`UPDATE schedeallenamento SET programmazione = 'auto', giorni_settimana = ${auto.giorni_settimana || null} WHERE schedaid = ANY(${createdIds})`;
      } catch (error) {
        console.error('programmazione giorni nuovi', error?.message);
      }
      let weekdays = parseWeekdays(auto.giorni_settimana);
      if (!weekdays.length) {
        const profile = (await sql`SELECT giorni_allenamento FROM profiloutente WHERE utenteid = ${athleteId}`)[0];
        weekdays = parseWeekdays(profile?.giorni_allenamento);
      }
      // da domani si riprogramma con tutti i giorni: si riparte dal giorno dopo l'ultimo gia' fatto o passato
      const allRows = [...rows, ...created].sort((a, b) => a.schedaid - b.schedaid);
      const from = addDaysIso(today > start ? today : addDaysIso(start, -1), 1);
      const dropped = await sql`DELETE FROM calendar_workouts WHERE schedaid = ANY(${ids}) AND stato <> 'completato' AND data >= ${from} RETURNING workout_id`;
      const last = (await sql`SELECT schedaid FROM calendar_workouts WHERE schedaid = ANY(${ids}) AND data < ${from} ORDER BY data DESC, workout_id DESC LIMIT 1`)[0];
      const nextIndex = last ? (allRows.findIndex((row) => row.schedaid === last.schedaid) + 1) % allRows.length : 0;
      const names = new Map([...byId.entries()].map(([id, row]) => [id, row]));
      for (const row of created) names.set(row.schedaid, row);
      const entries = weekdays.length && from <= datafine
        ? autoSchedule(from, datafine, weekdays, allRows.length).map((entry) => ({ data: entry.data, row: allRows[(entry.giorno + nextIndex) % allRows.length] }))
        : [];
      rescheduled = await insertSheetWorkoutsBulk(sql, entries.map((entry) => ({
        utenteid: athleteId, coach: user.userId, schedaid: entry.row.schedaid, data: entry.data,
        titolo: names.get(entry.row.schedaid).nomescheda, descrizione: names.get(entry.row.schedaid).notegenerali || null,
      })));
      rescheduled = Math.max(0, rescheduled - dropped.length);
      // un giorno nuovo che non cade mai prima della scadenza non va espanso ogni settimana dalla sync
      const scheduled = new Set(entries.map((entry) => entry.row.schedaid));
      const idle = createdIds.filter((id) => !scheduled.has(id));
      if (idle.length) await sql`UPDATE schedeallenamento SET datainizio = NULL WHERE schedaid = ANY(${idle})`;
    }
    // programmazione settimanale: la sync qui sotto crea un allenamento a settimana dal primo giorno indicato
  }
  // Giorni tolti da una scheda automatica: da domani il calendario si riprogramma con i giorni rimasti
  // (senza buchi nella rotazione). Nella programmazione settimanale bastano le date tolte sopra.
  if (removedDays && isAutoSheet && !addedDays.length) {
    const auto = rows.find((row) => row.programmazione === 'auto') || rows[0];
    let weekdays = parseWeekdays(auto?.giorni_settimana);
    if (!weekdays.length) {
      const profile = (await sql`SELECT giorni_allenamento FROM profiloutente WHERE utenteid = ${athleteId}`)[0];
      weekdays = parseWeekdays(profile?.giorni_allenamento);
    }
    if (weekdays.length) {
      const allRows = [...rows].sort((a, b) => a.schedaid - b.schedaid);
      const from = addDaysIso(today > start ? today : addDaysIso(start, -1), 1);
      await sql`DELETE FROM calendar_workouts WHERE schedaid = ANY(${ids}) AND stato <> 'completato' AND data >= ${from}`;
      const last = (await sql`SELECT schedaid FROM calendar_workouts WHERE schedaid = ANY(${ids}) AND data < ${from} ORDER BY data DESC, workout_id DESC LIMIT 1`)[0];
      const nextIndex = last ? (allRows.findIndex((row) => row.schedaid === last.schedaid) + 1) % allRows.length : 0;
      const entries = from <= datafine
        ? autoSchedule(from, datafine, weekdays, allRows.length).map((entry) => ({ data: entry.data, row: allRows[(entry.giorno + nextIndex) % allRows.length] }))
        : [];
      rescheduled = await insertSheetWorkoutsBulk(sql, entries.map((entry) => ({
        utenteid: athleteId, coach: user.userId, schedaid: entry.row.schedaid, data: entry.data,
        titolo: byId.get(entry.row.schedaid).nomescheda, descrizione: byId.get(entry.row.schedaid).notegenerali || null,
      })));
    }
  }
  await syncSourceWorkouts(sql, athleteId, true); // ricopia gli esercizi negli allenamenti aggiornati o aggiunti

  const parts = [`${future.length} allenamenti futuri aggiornati`];
  if (removedDays) parts.push(`${removedDays} ${removedDays === 1 ? 'giorno tolto' : 'giorni tolti'}${isAutoSheet ? ' e calendario riprogrammato' : ''}`);
  if (newDays) parts.push(`${newDays} ${newDays === 1 ? 'giorno aggiunto' : 'giorni aggiunti'}${isAutoSheet ? ' e calendario riprogrammato' : ''}`);
  if (removed) parts.push(`${removed} tolti dopo la nuova scadenza`);
  if (added) parts.push(`${added} aggiunti fino alla nuova scadenza`);
  return c.json({ message: `Scheda salvata: ${parts.join(', ')}.`, aggiornati: future.length, rimossi: removed, aggiunti: added });
});

app.post('/strength-sheets', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const { utenteId, nome, dataInizio, datafine, giorni = [], programmazione, giorniSettimana } = await c.req.json();
  const auto = programmazione === 'auto';
  if (!utenteId || !nome?.trim() || !dataInizio || !datafine || datafine < dataInizio || !Array.isArray(giorni) || !giorni.length || giorni.length > 7) {
    return c.json({ message: 'Nome, data inizio, data scadenza e da 1 a 7 giorni sono richiesti' }, 400);
  }
  const weekdays = auto ? parseWeekdays(giorniSettimana) : [];
  if (auto && !weekdays.length) return c.json({ message: 'Per la programmazione automatica servono i giorni di allenamento dell\'atleta' }, 400);
  const sql = db(c.env);
  if (!await assertCoachOwnsAthlete(sql, user.userId, Number(utenteId))) return c.json({ message: 'Accesso negato' }, 403);
  const created = [];
  const newExercises = [];
  for (let index = 0; index < giorni.length; index += 1) {
    const day = giorni[index] || {};
    if (!auto && !day.data) continue;
    const sheet = await sql`
      INSERT INTO schedeallenamento (utenteid, nomescheda, datainizio, datafine, attiva, notegenerali)
      VALUES (${utenteId}, ${`${nome.trim()} - Giorno ${index + 1}`}, ${auto ? dataInizio : (day.data || dataInizio)}, ${datafine}, 1, ${day.note || null})
      RETURNING *
    `;
    const sheetRow = sheet[0];
    let position = 0;
    for (const exercise of Array.isArray(day.esercizi) ? day.esercizi : []) {
      if (!exercise?.nome) continue;
      newExercises.push(sheetExerciseRow(sheetRow.schedaid, exercise, position));
      position += 1;
    }
    created.push(Object.defineProperty(sheetRow, '_day', { value: day, enumerable: false }));
  }
  await insertSheetExercisesBulk(sql, newExercises); // tutti gli esercizi di tutti i giorni in una query
  await saveDayTypes(sql, user.userId, created.map((row) => ({ schedaid: row.schedaid, tipo: row._day?.tipo, cardioTemplateId: row._day?.cardioTemplateId })));

  let occurrences = 0;
  if (auto && created.length) {
    try {
      await sql`UPDATE schedeallenamento SET programmazione = 'auto' WHERE schedaid = ANY(${created.map((row) => row.schedaid)})`;
      await sql`UPDATE schedeallenamento SET giorni_settimana = ${weekdays.join(',')} WHERE schedaid = ANY(${created.map((row) => row.schedaid)})`;
    } catch (error) {
      console.error('programmazione non salvata (migrazione 20261122?)', error?.message);
    }
    // Le occorrenze vengono create subito: la sync del calendario non le ricalcola (la scheda ha gia' allenamenti)
    occurrences = await insertSheetWorkoutsBulk(sql, autoSchedule(dataInizio, datafine, weekdays, created.length).map((entry) => ({
      utenteid: Number(utenteId), coach: user.userId, schedaid: created[entry.giorno].schedaid, data: entry.data,
      titolo: created[entry.giorno].nomescheda, descrizione: created[entry.giorno].notegenerali || null,
    })));
    await syncSourceWorkouts(sql, Number(utenteId), true); // aggiunge gli esercizi agli allenamenti appena creati
  }
  await notify(sql, Number(utenteId), {
    tipo: 'workout',
    mittenteId: user.userId,
    titolo: `Nuova scheda di pesistica: ${nome.trim()}`,
    messaggio: `${created.length} giorni · dal ${dataInizio.split('-').reverse().join('/')} al ${datafine.split('-').reverse().join('/')}`,
    link: { screen: 'StrengthHome', params: {} },
  });
  return c.json({ nome: nome.trim(), giorni: created, programmazione: auto ? 'auto' : 'settimanale', occorrenze: occurrences }, 201);
});

// POST /calendar/strength-sheets/log { schedaid, data } — l'atleta segna quale giorno della scheda ha fatto in una data.
// Se in quella settimana c'era gia' quel giorno in programma (non ancora fatto) viene spostato alla data indicata,
// altrimenti viene aggiunto. Restituisce l'allenamento da aprire per il feedback.
app.post('/strength-sheets/log', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const { schedaid, data } = await c.req.json().catch(() => ({}));
  if (!schedaid || !/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) return c.json({ message: 'Giorno della scheda e data sono richiesti' }, 400);
  const sheet = (await sql`SELECT * FROM schedeallenamento WHERE schedaid = ${Number(schedaid)}`)[0];
  if (!sheet) return c.json({ message: 'Scheda non trovata' }, 404);
  const allowed = user.ruolo === 'cliente' ? sheet.utenteid === user.userId : await assertCoachOwnsAthlete(sql, user.userId, sheet.utenteid);
  if (!allowed) return c.json({ message: 'Accesso negato' }, 403);
  if (data > addDaysIso(todayIso(), 1)) return c.json({ message: 'Puoi registrare solo allenamenti di oggi o dei giorni passati' }, 400);

  const same = (await sql`SELECT workout_id FROM calendar_workouts WHERE schedaid = ${sheet.schedaid} AND data = ${data} LIMIT 1`)[0];
  if (same) return c.json({ workout_id: same.workout_id, azione: 'esistente', message: 'Questo giorno era già in programma in quella data' });

  const weekday = isoWeekday(data);
  const monday = addDaysIso(data, -(weekday - 1));
  const sunday = addDaysIso(monday, 6);
  const planned = (await sql`
    SELECT workout_id, data FROM calendar_workouts
    WHERE schedaid = ${sheet.schedaid} AND stato <> 'completato' AND data BETWEEN ${monday} AND ${sunday}
    ORDER BY ABS(data - ${data}::date) ASC LIMIT 1
  `)[0];
  if (planned) {
    await sql`UPDATE calendar_workouts SET data = ${data}, updated_at = NOW() WHERE workout_id = ${planned.workout_id}`;
    return c.json({ workout_id: planned.workout_id, azione: 'spostato', da: isoDay(planned.data), message: `Spostato dal ${isoDay(planned.data).split('-').reverse().slice(0, 2).join('/')} al ${data.split('-').reverse().slice(0, 2).join('/')}` });
  }
  const coachId = user.ruolo === 'personal_trainer' ? user.userId : await coachOf(sql, sheet.utenteid);
  const inserted = await sql`
    INSERT INTO calendar_workouts (utenteid, coach_userid, schedaid, data, tipo, titolo, descrizione, stato)
    VALUES (${sheet.utenteid}, ${coachId}, ${sheet.schedaid}, ${data}, 'forza', ${sheet.nomescheda}, ${sheet.notegenerali || null}, 'pianificato')
    RETURNING workout_id
  `;
  await syncSourceWorkouts(sql, sheet.utenteid, true); // copia gli esercizi del giorno
  return c.json({ workout_id: inserted[0].workout_id, azione: 'aggiunto', message: 'Allenamento aggiunto al calendario' }, 201);
});

// GET /calendar/home?utenteId= — Home dell'atleta: allenamenti di oggi e prossimi, scheda attiva, messaggi del coach
app.get('/home', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  let utenteId = user.userId;
  if (user.ruolo === 'personal_trainer') {
    utenteId = Number(c.req.query('utenteId'));
    if (!utenteId || !await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  }
  const today = todayIso();
  try { await syncSourceWorkouts(sql, utenteId, true); } catch (error) { console.error('home sync', error?.message); }
  const workouts = await loadWorkoutsWithLoad(sql, utenteId, today, addDaysIso(today, 7));
  const training = workouts.filter((workout) => workout.load || workout.tipo === 'forza');
  const oggi = training.filter((workout) => isoDay(workout.data) === today);
  const prossimi = training.filter((workout) => isoDay(workout.data) > today && workout.stato !== 'completato').slice(0, 4);

  const sheetRows = await sql`
    SELECT schedaid, nomescheda, datainizio, datafine FROM schedeallenamento
    WHERE utenteid = ${utenteId} AND datainizio <= ${today} AND (datafine IS NULL OR datafine >= ${today})
    ORDER BY schedaid ASC
  `;
  const sheets = new Map();
  for (const row of sheetRows) {
    const match = String(row.nomescheda || '').match(/^(.*?)(?:\s+-\s+Giorno\s+([A-Za-z0-9]+))?$/i);
    const name = (match?.[1] || row.nomescheda || 'Scheda').trim();
    if (!sheets.has(name)) sheets.set(name, { nome: name, datafine: row.datafine, giorni: [] });
    sheets.get(name).giorni.push({ schedaid: row.schedaid, nome: match?.[2] ? `Giorno ${match[2]}` : 'Giorno 1' });
  }

  // Dal coach: consigli, risposte ai report, commenti ai check (gli ultimi, dal piu' recente)
  const feed = [];
  const safe = async (query) => { try { return await query(); } catch (error) { console.error('home feed', error?.message); return []; } };
  for (const tip of await safe(() => sql`SELECT tip_id, testo, created_at FROM coach_tips WHERE athlete_id = ${utenteId} ORDER BY created_at DESC LIMIT 5`)) {
    feed.push({ id: `tip-${tip.tip_id}`, tipo: 'consiglio', titolo: 'Consiglio del coach', testo: tip.testo, data: tip.created_at });
  }
  for (const report of await safe(() => sql`
    SELECT r.report_id, r.workout_id, r.risposta, r.risposta_at, w.titolo FROM workout_reports r JOIN calendar_workouts w ON w.workout_id = r.workout_id
    WHERE r.athlete_id = ${utenteId} AND r.risposta IS NOT NULL ORDER BY r.risposta_at DESC LIMIT 5`)) {
    feed.push({ id: `rep-${report.report_id}`, tipo: 'report', titolo: `Risposta al report di "${report.titolo}"`, testo: report.risposta, data: report.risposta_at, link: { screen: 'WorkoutDetail', params: { workoutId: report.workout_id } } });
  }
  for (const check of await safe(() => sql`
    SELECT check_id, commento_coach, revisionato_at FROM body_checks
    WHERE athlete_id = ${utenteId} AND commento_coach IS NOT NULL AND commento_coach <> '' ORDER BY revisionato_at DESC NULLS LAST LIMIT 3`)) {
    feed.push({ id: `chk-${check.check_id}`, tipo: 'check', titolo: 'Commento al check fotografico', testo: check.commento_coach, data: check.revisionato_at, link: { screen: 'CheckDetail', params: { checkId: check.check_id } } });
  }
  feed.sort((a, b) => new Date(b.data || 0) - new Date(a.data || 0));

  return c.json({ oggi: today, allenamenti_oggi: oggi, prossimi, schede_attive: [...sheets.values()], dal_coach: feed.slice(0, 8) });
});

app.delete('/strength-sheets/:id', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const rows = await sql`SELECT utenteid FROM schedeallenamento WHERE schedaid = ${id}`;
  if (!rows[0] || !await assertCoachOwnsAthlete(sql, user.userId, rows[0].utenteid)) return c.json({ message: 'Accesso negato' }, 403);
  const deleted = await sql`DELETE FROM schedeallenamento WHERE schedaid = ${id} RETURNING schedaid`;
  if (!deleted[0]) return c.json({ message: 'Scheda non trovata' }, 404);
  return c.json({ message: 'Scheda eliminata' });
});

// PUT /calendar/exercise-notes { source: 'scheda' | 'workout', id, note }
// L'atleta salva le proprie note sul singolo esercizio (carichi usati, sensazioni, dubbi per il coach).
app.put('/exercise-notes', async (c) => {
  const user = c.get('user');
  if (user.ruolo !== 'cliente') return c.json({ message: 'Le note esercizio le scrive l\'atleta' }, 403);
  const { source, id, note } = await c.req.json().catch(() => ({}));
  const text = String(note ?? '').trim().slice(0, 2000) || null;
  const sql = db(c.env);
  let rows;
  try {
  if (source === 'scheda') {
    rows = await sql`
      UPDATE esercizischeda e SET note_atleta = ${text}, note_atleta_at = NOW()
      FROM schedeallenamento s
      WHERE e.esercizioid = ${Number(id)} AND s.schedaid = e.schedaid AND s.utenteid = ${user.userId}
      RETURNING e.esercizioid AS id, e.note_atleta, e.note_atleta_at
    `;
  } else {
    rows = await sql`
      UPDATE calendar_workout_exercises x SET note_atleta = ${text}, note_atleta_at = NOW()
      FROM calendar_workouts w
      WHERE x.exercise_id = ${Number(id)} AND w.workout_id = x.workout_id AND w.utenteid = ${user.userId}
      RETURNING x.exercise_id AS id, x.note_atleta, x.note_atleta_at
    `;
  }
  } catch (error) {
    if (/note_atleta/.test(String(error?.message))) return c.json({ message: 'Note non ancora attive: va applicata la migrazione 20261118_esercizi_note_video.sql' }, 503);
    throw error;
  }
  if (!rows[0]) return c.json({ message: 'Esercizio non trovato' }, 404);
  return c.json(rows[0]);
});

// Dati campione dell'attivita' (import da file) + tempo trascorso in ogni zona FC dell'atleta
async function loadStreams(sql, workout) {
  let row;
  try {
    row = (await sql`SELECT samples_json, laps_json FROM activity_streams WHERE workout_id = ${workout.workout_id}`)[0];
  } catch (error) {
    if (/activity_streams/.test(String(error?.message))) return null; // migrazione non ancora applicata
    throw error;
  }
  if (!row?.samples_json) return null;
  let samples;
  let laps = [];
  try { samples = JSON.parse(row.samples_json); } catch { return null; }
  try { laps = JSON.parse(row.laps_json || '[]'); } catch { laps = []; }
  let hrZones = [];
  try { hrZones = (await loadMergedZones(sql, workout.utenteid)).heartRate || []; } catch { hrZones = []; }
  const zoneSeconds = zoneSecondsFromSamples(samples, hrZones);
  return {
    ...samples,
    laps,
    zone_fc: hrZones.map((zone) => ({ key: zone.key, min: zone.min, max: zone.max })),
    secondi_zona_fc: zoneSeconds,
  };
}

// Storico degli stessi esercizi (per nome) nelle sedute precedenti dell'atleta -> analisi forza
async function strengthAnalysisFor(sql, workout, exercises, fileSets) {
  const names = [...new Set(exercises.map((ex) => nameKey(ex.nome)).filter(Boolean))];
  let history = [];
  if (names.length) {
    try {
      history = await sql`
        SELECT x.nome, x.serie, x.ripetizioni, x.carico, x.serie_eseguite_json, w.workout_id, w.data
        FROM calendar_workout_exercises x
        JOIN calendar_workouts w ON w.workout_id = x.workout_id
        WHERE w.utenteid = ${workout.utenteid} AND w.workout_id <> ${workout.workout_id}
          AND w.data < ${isoDay(workout.data)} AND w.data >= ${addDaysIso(isoDay(workout.data), -365)}
          AND (w.stato = 'completato' OR x.serie_eseguite_json IS NOT NULL)
          AND LOWER(REGEXP_REPLACE(TRIM(x.nome), '\\s+', ' ', 'g')) = ANY(${names})
        ORDER BY w.data DESC
        LIMIT 400
      `;
    } catch (error) {
      if (!/serie_eseguite_json/.test(String(error?.message))) throw error;
      // migrazione 20261124 non ancora applicata: storico sul solo pianificato
      history = await sql`
        SELECT x.nome, x.serie, x.ripetizioni, x.carico, w.workout_id, w.data
        FROM calendar_workout_exercises x JOIN calendar_workouts w ON w.workout_id = x.workout_id
        WHERE w.utenteid = ${workout.utenteid} AND w.workout_id <> ${workout.workout_id}
          AND w.data < ${isoDay(workout.data)} AND w.stato = 'completato'
          AND LOWER(REGEXP_REPLACE(TRIM(x.nome), '\\s+', ' ', 'g')) = ANY(${names})
        ORDER BY w.data DESC LIMIT 400
      `;
    }
  }
  return buildStrengthAnalysis({ workout, exercises, history, fileSets });
}

// PUT /calendar/exercises/:id/sets { serie: [{ reps, kg, fatta }] } — serie eseguite dall'atleta
app.put('/exercises/:id{[0-9]+}/sets', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const { serie } = await c.req.json().catch(() => ({}));
  if (!Array.isArray(serie)) return c.json({ message: 'serie deve essere un elenco' }, 400);
  // numero oppure testo libero scritto dall'atleta (es. "4-6", "20+20", "max"): salvato com'e'
  const val = (value, max) => {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const text = String(value).trim();
    const n = Number(text.replace(',', '.'));
    if (Number.isFinite(n)) return n >= 0 && n <= max ? Math.round(n * 100) / 100 : null;
    return text.replace(/[^0-9a-zA-Zàèéìòù .,+\-–/x×"']/g, '').slice(0, 15) || null;
  };
  // serie senza peso (es. a corpo libero): il carico vale 0 kg
  const clean = serie.slice(0, 30).map((set) => ({ reps: val(set?.reps, 500), kg: val(set?.kg, 1000), fatta: set?.fatta !== false }))
    .filter((set) => set.reps !== null || set.kg !== null)
    .map((set) => ({ ...set, kg: set.kg === null ? 0 : set.kg }));
  const rows = await sql`
    SELECT x.exercise_id, w.utenteid FROM calendar_workout_exercises x JOIN calendar_workouts w ON w.workout_id = x.workout_id
    WHERE x.exercise_id = ${id}
  `;
  const row = rows[0];
  if (!row) return c.json({ message: 'Esercizio non trovato' }, 404);
  if (user.ruolo === 'cliente' ? row.utenteid !== user.userId : !await assertCoachOwnsAthlete(sql, user.userId, row.utenteid)) {
    return c.json({ message: 'Accesso negato' }, 403);
  }
  try {
    await sql`UPDATE calendar_workout_exercises SET serie_eseguite_json = ${clean.length ? JSON.stringify(clean) : null} WHERE exercise_id = ${id}`;
  } catch (error) {
    if (/serie_eseguite_json/.test(String(error?.message))) return c.json({ message: 'Serie eseguite non ancora attive: va applicata la migrazione 20261124_serie_eseguite.sql' }, 503);
    throw error;
  }
  return c.json({ exercise_id: id, serie_eseguite_json: clean.length ? JSON.stringify(clean) : null });
});

// ---- Esercizi saltati: l'atleta segna un esercizio come saltato e lo recupera nella scheda di forza successiva ----

// esercizi saltati nella seduta di forza precedente a questa e non ancora recuperati
async function skippedToRecover(sql, workout) {
  if (workout.tipo !== 'forza' || workout.stato === 'completato') return { from: null, esercizi: [] };
  let prev;
  try {
    prev = (await sql`
      SELECT workout_id, data, titolo FROM calendar_workouts
      WHERE utenteid = ${workout.utenteid} AND tipo = 'forza' AND workout_id <> ${workout.workout_id}
        AND (data < ${isoDay(workout.data)} OR (data = ${isoDay(workout.data)} AND workout_id < ${workout.workout_id}))
      ORDER BY data DESC, order_index DESC, workout_id DESC LIMIT 1
    `)[0];
    if (!prev) return { from: null, esercizi: [] };
    const rows = await sql`
      SELECT x.exercise_id, x.nome, x.serie, x.ripetizioni, x.carico, x.recupero
      FROM calendar_workout_exercises x
      WHERE x.workout_id = ${prev.workout_id} AND x.saltato = TRUE
        AND NOT EXISTS (SELECT 1 FROM calendar_workout_exercises r WHERE r.recupero_di = x.exercise_id)
      ORDER BY x.order_index, x.exercise_id
    `;
    return { from: { workout_id: prev.workout_id, data: isoDay(prev.data), titolo: prev.titolo }, esercizi: rows };
  } catch (error) {
    if (/saltato|recupero_di/.test(String(error?.message))) return { from: null, esercizi: [] }; // migrazione non applicata
    throw error;
  }
}

const loadExerciseOwner = async (sql, id) => (await sql`
  SELECT x.*, w.utenteid, w.coach_userid, w.titolo AS workout_titolo, w.tipo AS workout_tipo, w.workout_id AS w_id
  FROM calendar_workout_exercises x JOIN calendar_workouts w ON w.workout_id = x.workout_id
  WHERE x.exercise_id = ${id}
`)[0];

const canTouch = async (sql, user, row) => (user.ruolo === 'cliente'
  ? row.utenteid === user.userId
  : await assertCoachOwnsAthlete(sql, user.userId, row.utenteid));

// PUT /calendar/exercises/:id/saltato { saltato: true|false }
app.put('/exercises/:id{[0-9]+}/saltato', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const row = await loadExerciseOwner(sql, id);
  if (!row) return c.json({ message: 'Esercizio non trovato' }, 404);
  if (!await canTouch(sql, user, row)) return c.json({ message: 'Accesso negato' }, 403);
  const value = body.saltato === true;
  try {
    // gia' recuperato in una seduta successiva: non si puo' togliere il "saltato" (resterebbe un doppione)
    if (!value && (await sql`SELECT 1 FROM calendar_workout_exercises WHERE recupero_di = ${id} LIMIT 1`).length) {
      return c.json({ message: 'Questo esercizio è già stato recuperato nella scheda successiva: togli prima quello aggiunto.' }, 409);
    }
    const updated = await sql`
      UPDATE calendar_workout_exercises SET saltato = ${value}, saltato_at = ${value ? new Date() : null}
      WHERE exercise_id = ${id} RETURNING exercise_id, saltato, saltato_at
    `;
    return c.json(updated[0]);
  } catch (error) {
    if (/saltato/.test(String(error?.message))) return c.json({ message: 'Esercizi saltati non ancora attivi: va applicata la migrazione 20261217_esercizi_saltati.sql' }, 503);
    throw error;
  }
});

// POST /calendar/:id/recupera { exerciseId } — aggiunge a questa scheda di forza un esercizio saltato nella precedente
app.post('/:id{[0-9]+}/recupera', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const workout = (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${id}`)[0];
  if (!workout) return c.json({ message: 'Workout non trovato' }, 404);
  if (!await canTouch(sql, user, workout)) return c.json({ message: 'Accesso negato' }, 403);
  // si puo' recuperare solo un esercizio saltato nella seduta di forza precedente, non altri
  const { esercizi } = await skippedToRecover(sql, workout);
  const source = esercizi.find((ex) => ex.exercise_id === Number(body.exerciseId));
  if (!source) return c.json({ message: 'Puoi aggiungere solo un esercizio saltato nella scheda di forza precedente e non ancora recuperato.' }, 400);
  const original = await loadExerciseOwner(sql, source.exercise_id);
  const nextIndex = Number((await sql`SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM calendar_workout_exercises WHERE workout_id = ${id}`)[0]?.n || 0);
  const inserted = await sql`
    INSERT INTO calendar_workout_exercises (workout_id, nome, serie, ripetizioni, carico, recupero, note, video_url, order_index, riscaldamento, recupero_di)
    VALUES (${id}, ${original.nome}, ${original.serie}, ${original.ripetizioni}, ${original.carico}, ${original.recupero}, ${original.note}, ${original.video_url}, ${nextIndex}, ${original.riscaldamento === true}, ${original.exercise_id})
    RETURNING *
  `;
  await sql`UPDATE calendar_workouts SET updated_at = NOW() WHERE workout_id = ${id}`;
  if (user.ruolo === 'cliente') {
    const coachId = workout.coach_userid || await coachOf(sql, user.userId);
    await notify(sql, coachId, {
      tipo: 'esercizio_recuperato',
      mittenteId: user.userId,
      titolo: `${await userName(sql, user.userId)} ha recuperato "${original.nome}"`,
      messaggio: `Saltato in "${original.workout_titolo}", aggiunto a "${workout.titolo}"`,
      link: { screen: 'WorkoutDetail', params: { workoutId: id, athleteId: user.userId } },
    });
  }
  return c.json(inserted[0], 201);
});

// DELETE /calendar/exercises/:id/recupero — toglie un esercizio aggiunto per recupero (torna recuperabile)
app.delete('/exercises/:id{[0-9]+}/recupero', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const row = await loadExerciseOwner(sql, id);
  if (!row || !row.recupero_di) return c.json({ message: 'Esercizio di recupero non trovato' }, 404);
  if (!await canTouch(sql, user, row)) return c.json({ message: 'Accesso negato' }, 403);
  await sql`DELETE FROM calendar_workout_exercises WHERE exercise_id = ${id}`;
  return c.json({ ok: true });
});

// GET /calendar/:id - full detail (exercises + feedback)
// GET /calendar/exercise-history?nome=&utenteId=&before=YYYY-MM-DD&exclude=workoutId
// Storico di un esercizio (per nome) nelle sedute precedenti: serie eseguite, carico massimo e volume.
// L'atleta vede il suo; il coach quello dei suoi atleti (anche mentre crea la nuova scheda).
app.get('/exercise-history', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const utenteId = user.ruolo === 'cliente' ? user.userId : Number(c.req.query('utenteId'));
  if (!utenteId) return c.json({ message: 'utenteId richiesto per il coach' }, 400);
  if (user.ruolo !== 'cliente' && !await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const key = nameKey(c.req.query('nome'));
  if (key.length < 2) return c.json([]);
  const beforeParam = String(c.req.query('before') || '').slice(0, 10);
  const before = /^\d{4}-\d{2}-\d{2}$/.test(beforeParam) ? beforeParam : addDaysIso(todayIso(), 1);
  const exclude = Number(c.req.query('exclude')) || 0;
  const rows = await sql`
    SELECT x.exercise_id, x.serie, x.ripetizioni, x.carico, x.serie_eseguite_json, to_jsonb(x)->>'note_atleta' AS note_atleta, w.workout_id, w.titolo, w.stato,
           to_char(w.data, 'YYYY-MM-DD') AS data
    FROM calendar_workout_exercises x
    JOIN calendar_workouts w ON w.workout_id = x.workout_id
    WHERE w.utenteid = ${utenteId} AND w.workout_id <> ${exclude}
      AND w.data < ${before} AND w.data >= ${addDaysIso(before, -365)}
      AND w.tipo IN ('forza', 'funzionale')
      AND (w.stato = 'completato' OR x.serie_eseguite_json IS NOT NULL OR NULLIF(TRIM(to_jsonb(x)->>'note_atleta'), '') IS NOT NULL)
      AND LOWER(REGEXP_REPLACE(TRIM(x.nome), '\\s+', ' ', 'g')) = ${key}
    ORDER BY w.data DESC, x.exercise_id
    LIMIT 12
  `;
  const toNumber = (value) => {
    const match = String(value ?? '').replace(',', '.').match(/\d+(\.\d+)?/);
    return match ? Number(match[0]) : null;
  };
  const sessions = [];
  for (const row of rows) {
    if (sessions.some((session) => session.workout_id === row.workout_id)) continue; // un esercizio per seduta
    let sets = [];
    try { sets = JSON.parse(row.serie_eseguite_json || '[]') || []; } catch { sets = []; }
    sets = (Array.isArray(sets) ? sets : []).map((set) => ({ reps: set.reps ?? null, kg: set.kg ?? null })).filter((set) => set.reps !== null || set.kg !== null);
    const kgs = sets.map((set) => toNumber(set.kg)).filter((value) => value !== null);
    const volume = sets.reduce((sum, set) => sum + (toNumber(set.kg) || 0) * (toNumber(set.reps) || 0), 0);
    sessions.push({
      workout_id: row.workout_id, data: row.data, titolo: row.titolo, completato: row.stato === 'completato',
      pianificato: { serie: row.serie, ripetizioni: row.ripetizioni, carico: row.carico },
      serie: sets,
      top_kg: kgs.length ? Math.max(...kgs) : toNumber(row.carico),
      volume: Math.round(volume),
      da_programma: !sets.length,
      nota: String(row.note_atleta || '').trim() || null,
    });
    if (sessions.length >= 6) break;
  }
  return c.json(sessions);
});

// GET /calendar/search?q=&utenteId= — allenamenti svolti che contengono tutte le parole chiave
// nel titolo o nella descrizione (anche nome e descrizione dell'attivita' arrivata dall'orologio)
app.get('/search', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  let utenteId = user.ruolo === 'cliente' ? user.userId : Number(c.req.query('utenteId'));
  if (!utenteId) return c.json({ message: 'utenteId richiesto per il coach' }, 400);
  if (user.ruolo !== 'cliente' && !await assertCoachOwnsAthlete(sql, user.userId, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const words = String(c.req.query('q') || '').toLowerCase().split(/\s+/).map((word) => word.trim()).filter((word) => word.length >= 2).slice(0, 6);
  if (!words.length) return c.json([]);
  // le parole valgono come testo semplice: % e _ non fanno da jolly
  const patterns = words.map((word) => `%${word.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
  const rows = await sql`
    SELECT w.workout_id, to_char(w.data, 'YYYY-MM-DD') AS data, w.tipo, w.sport, w.titolo, w.descrizione, w.durata_minuti, w.durata_secondi, w.distance_km,
           w.external_provider, to_jsonb(w)->>'descrizione_attivita' AS descrizione_attivita, to_jsonb(w)->>'external_name' AS external_name,
           f.durata_effettiva_minuti
    FROM calendar_workouts w
    LEFT JOIN workout_feedback f ON f.workout_id = w.workout_id AND f.utenteid = w.utenteid
    WHERE w.utenteid = ${utenteId}
      AND (w.stato = 'completato' OR f.completato = 1)
      AND w.tipo NOT IN ('riposo', 'dieta', 'scadenza_dieta', 'scheda', 'scadenza_scheda', 'pagamento')
      AND (
        SELECT bool_and(LOWER(CONCAT_WS(' ', w.titolo, w.descrizione, to_jsonb(w)->>'descrizione_attivita', to_jsonb(w)->>'external_name')) LIKE pattern)
        FROM unnest(${patterns}::text[]) AS pattern
      )
    ORDER BY w.data DESC, w.workout_id DESC
    LIMIT 100
  `;
  return c.json(rows);
});

app.get('/:id', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));

  const rows = await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${id}`;
  const workout = rows[0];
  if (!workout) return c.json({ message: 'Workout non trovato' }, 404);

  if (user.ruolo === 'cliente' && workout.utenteid !== user.userId) {
    return c.json({ message: 'Accesso negato' }, 403);
  }
  if (user.ruolo === 'personal_trainer' && workout.coach_userid !== user.userId) {
    const owns = await assertCoachOwnsAthlete(sql, user.userId, workout.utenteid);
    if (!owns) return c.json({ message: 'Accesso negato' }, 403);
  }

  // Se all'esercizio non e' stato associato un video, usa quello della libreria con lo stesso nome
  const exercises = await sql`
    SELECT x.*, COALESCE(NULLIF(x.video_url, ''), (
      SELECT v.videourl FROM videotutorial v
      LEFT JOIN esercizifull ef ON ef.esercizioid = v.esercizioid
      WHERE LOWER(TRIM(ef.nomeesercizio)) = LOWER(TRIM(x.nome))
         OR (v.esercizioid IS NULL AND LOWER(TRIM(v.titolo)) = LOWER(TRIM(x.nome)))
      ORDER BY (ef.esercizioid IS NOT NULL) DESC, v.videoid DESC LIMIT 1
    )) AS video_url
    FROM calendar_workout_exercises x WHERE x.workout_id = ${id} ORDER BY x.order_index ASC, x.exercise_id ASC
  `;
  const feedback = await sql`
    SELECT * FROM workout_feedback WHERE workout_id = ${id} AND utenteid = ${workout.utenteid} LIMIT 1
  `;
  const endurance = workout.endurance_session_id
    ? (await sql`SELECT * FROM endurance_sessions WHERE session_id = ${workout.endurance_session_id} LIMIT 1`)[0] || null
    : null;
  const scheda = workout.schedaid
    ? (await sql`SELECT * FROM schedeallenamento WHERE schedaid = ${workout.schedaid} LIMIT 1`)[0] || null
    : null;
  const day = isoDay(workout.data);
  const withLoad = (await loadWorkoutsWithLoad(sql, workout.utenteid, day, day)).find((row) => row.workout_id === id);

  // campioni FC/GPS anche per la forza importata dall'orologio (+ serie registrate dal Garmin)
  const streams = await loadStreams(sql, workout);
  const analisiForza = workout.tipo !== 'endurance' ? await strengthAnalysisFor(sql, workout, exercises, streams?.sets || []) : null;

  // Forza: video di esecuzione e dubbi dell'atleta + stato del report inviato al coach
  const isStrength = workout.tipo !== 'endurance' && exercises.length > 0;
  const executions = isStrength ? await executionsFor(c, sql, id) : {};
  // report per il coach: per tutti gli allenamenti (forza, funzionale, endurance)
  const report = await reportFor(sql, id);

  return c.json({
    ...workout,
    sport: withLoad?.sport || workout.sport || endurance?.sport || null,
    load: withLoad?.load || null,
    analisi_forza: analisiForza,
    esercizi: exercises.map((exercise) => ({
      ...exercise,
      esecuzione_dubbi: executions[exercise.exercise_id]?.dubbi || null,
      esecuzione_video_url: executions[exercise.exercise_id]?.video_url || null,
    })),
    report,
    streams,
    feedback: feedback[0] || null,
    // esercizi saltati nella scheda di forza precedente che l'atleta puo' aggiungere a questa
    da_recuperare: await skippedToRecover(sql, workout),
    endurance,
    scheda,
    // settimane successive della stessa giornata di scheda ancora da fare (per "applica anche alle successive")
    settimane_successive: workout.schedaid && user.ruolo !== 'cliente'
      ? Number((await sql`SELECT COUNT(*)::int AS n FROM calendar_workouts WHERE schedaid = ${workout.schedaid} AND workout_id <> ${workout.workout_id} AND data > ${isoDay(workout.data)} AND stato <> 'completato'`)[0]?.n || 0)
      : 0,
  });
});

// POST /calendar - coach creates a workout for an athlete
app.post('/', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const body = await c.req.json();
  const { utenteId, data, tipo, titolo, descrizione, durataMinuti, rpePianificato, colore, esercizi, testResult, testUnit } = body;

  if (!utenteId || !data || !titolo) {
    return c.json({ message: 'utenteId, data e titolo sono richiesti' }, 400);
  }
  if (!await assertCoachOwnsAthlete(sql, user.userId, Number(utenteId))) return c.json({ message: 'Accesso negato' }, 403);

  const workoutDescription = tipo === 'test' && testResult
    ? `${descrizione || ''}\nRisultato: ${testResult}${testUnit ? ` ${testUnit}` : ''}`.trim()
    : descrizione;

  const inserted = await sql`
    INSERT INTO calendar_workouts
      (utenteid, coach_userid, data, tipo, titolo, descrizione, durata_minuti, durata_secondi, rpe_pianificato, colore, stato)
    VALUES
      (${utenteId}, ${user.userId}, ${data}, ${tipo || 'forza'}, ${titolo}, ${workoutDescription || null},
      ${durataMinuti || null}, ${durataMinuti ? Number(durataMinuti) * 60 : null}, ${rpePianificato || null}, ${colore || null}, 'pianificato')
    RETURNING *
  `;
  const workout = inserted[0];

  if (Array.isArray(esercizi)) {
    for (let i = 0; i < esercizi.length; i += 1) {
      const ex = esercizi[i] || {};
      if (!ex.nome) continue;
      await sql`
        INSERT INTO calendar_workout_exercises
          (workout_id, nome, serie, ripetizioni, carico, recupero, note, video_url, order_index, superserie, riscaldamento)
        VALUES
          (${workout.workout_id}, ${ex.nome}, ${ex.serie || null}, ${ex.ripetizioni || null}, ${ex.carico || null},
           ${ex.recupero || null}, ${ex.note || null}, ${ex.videoUrl || ex.video_url || null}, ${i}, ${superset(ex.superserie)}, ${warmup(ex.riscaldamento)})
      `;
    }
  }

  await notifyNewWorkout(sql, workout, user.userId);
  return c.json(workout);
});

// PUT /calendar/:id - coach edits a workout
// PUT /calendar/:id/title { titolo } — rinomina: il coach qualsiasi allenamento dei suoi atleti,
// l'atleta le proprie attivita' importate (file/Strava), il cui nome arriva spesso accorciato dall'orologio
app.put('/:id{[0-9]+}/title', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const { titolo } = await c.req.json().catch(() => ({}));
  const clean = String(titolo || '').trim().slice(0, 255);
  if (!clean) return c.json({ message: 'Il titolo non può essere vuoto' }, 400);
  const workout = (await sql`SELECT workout_id, utenteid, external_provider FROM calendar_workouts WHERE workout_id = ${id}`)[0];
  if (!workout) return c.json({ message: 'Allenamento non trovato' }, 404);
  const allowed = user.ruolo === 'personal_trainer'
    ? await assertCoachOwnsAthlete(sql, user.userId, workout.utenteid)
    : workout.utenteid === user.userId && !!workout.external_provider;
  if (!allowed) return c.json({ message: 'Non puoi rinominare questo allenamento' }, 403);
  const rows = await sql`UPDATE calendar_workouts SET titolo = ${clean}, updated_at = NOW() WHERE workout_id = ${id} RETURNING workout_id, titolo`;
  return c.json(rows[0]);
});

// PUT /calendar/:id/descrizione-attivita { testo } — descrizione sotto il titolo (come su Garmin Connect / Strava):
// l'atleta sui propri allenamenti, il coach su quelli dei suoi atleti
app.put('/:id{[0-9]+}/descrizione-attivita', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const { testo } = await c.req.json().catch(() => ({}));
  const clean = String(testo ?? '').trim().slice(0, 4000) || null;
  const workout = (await sql`SELECT workout_id, utenteid FROM calendar_workouts WHERE workout_id = ${id}`)[0];
  if (!workout) return c.json({ message: 'Allenamento non trovato' }, 404);
  const allowed = user.ruolo === 'personal_trainer'
    ? await assertCoachOwnsAthlete(sql, user.userId, workout.utenteid)
    : workout.utenteid === user.userId;
  if (!allowed) return c.json({ message: 'Non puoi modificare questo allenamento' }, 403);
  try {
    const rows = await sql`UPDATE calendar_workouts SET descrizione_attivita = ${clean}, updated_at = NOW() WHERE workout_id = ${id} RETURNING workout_id, descrizione_attivita`;
    return c.json(rows[0]);
  } catch (error) {
    if (/descrizione_attivita/.test(String(error?.message))) return c.json({ message: 'Descrizione non ancora attiva: va applicata la migrazione 20261201' }, 503);
    throw error;
  }
});

app.put('/:id', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedWorkout(sql, c.get('user'), id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  const body = await c.req.json();
  const { data, tipo, titolo, descrizione, durataMinuti, rpePianificato, colore, stato, testResult, testUnit } = body;

  const updated = await sql`
    UPDATE calendar_workouts SET
      data = COALESCE(${data || null}, data),
      tipo = COALESCE(${tipo || null}, tipo),
      titolo = COALESCE(${titolo || null}, titolo),
      descrizione = COALESCE(${tipo === 'test' && testResult ? `${descrizione || ''}\nRisultato: ${testResult}${testUnit ? ` ${testUnit}` : ''}` : descrizione ?? null}, descrizione),
      durata_minuti = COALESCE(${durataMinuti ?? null}, durata_minuti),
      durata_secondi = CASE WHEN ${durataMinuti ?? null}::int IS NULL THEN durata_secondi ELSE ${durataMinuti ?? null}::int * 60 END,
      rpe_pianificato = COALESCE(${rpePianificato ?? null}, rpe_pianificato),
      colore = COALESCE(${colore ?? null}, colore),
      stato = COALESCE(${stato || null}, stato),
      updated_at = NOW()
    WHERE workout_id = ${id}
    RETURNING *
  `;
  if (!updated[0]) return c.json({ message: 'Workout non trovato' }, 404);
  // Spostamento di un allenamento endurance: mantiene allineata la data della sessione
  if (data && updated[0].endurance_session_id) {
    await sql`UPDATE endurance_sessions SET "date" = ${data}, updated_at = NOW() WHERE session_id = ${updated[0].endurance_session_id}`;
  }
  // cambiata la data: anche il calendario Garmin dell'atleta segue lo spostamento
  if (data && isoDay(data) !== isoDay(owned.workout.data)) {
    const garmin = await rescheduleOnGarmin(sql, c.env, updated[0].utenteid, id).catch(() => null);
    return c.json({ ...updated[0], garmin });
  }
  return c.json(updated[0]);
});

// Attivita' importata (Strava, Garmin, file) e allenamento programmato: associazione manuale
// quando l'unione automatica non e' avvenuta (giorno o sport diversi, attivita' generica...).
async function loadActivityForMerge(c, sql, id) {
  const user = c.get('user');
  const workout = (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${id}`)[0];
  if (!workout) return { error: 'Workout non trovato', status: 404 };
  if (user.ruolo === 'cliente') {
    if (workout.utenteid !== user.userId) return { error: 'Accesso negato', status: 403 };
  } else {
    const owned = await loadOwnedWorkout(sql, user, id);
    if (owned.error) return owned;
  }
  return { workout };
}

// GET /calendar/:id/associabili — allenamenti programmati vicini (±3 giorni) a cui associare l'attivita'
app.get('/:id{[0-9]+}/associabili', async (c) => {
  const sql = db(c.env);
  const loaded = await loadActivityForMerge(c, sql, Number(c.req.param('id')));
  if (loaded.error) return c.json({ message: loaded.error }, loaded.status);
  if (!loaded.workout.external_provider) return c.json([]);
  return c.json(await mergeCandidates(sql, loaded.workout, { days: 3, manual: true }));
});

// POST /calendar/:id/associa { plannedId } — l'attivita' si unisce al programmato (che diventa completato)
app.post('/:id{[0-9]+}/associa', async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const loaded = await loadActivityForMerge(c, sql, id);
  if (loaded.error) return c.json({ message: loaded.error }, loaded.status);
  const body = await c.req.json().catch(() => ({}));
  const result = await mergeIntoPlanned(sql, id, Number(body.plannedId), { manual: true });
  if (result.error) return c.json({ message: result.error }, result.status);
  return c.json(result.workout);
});

// POST /calendar/:id/scollega — l'attivita' dell'orologio unita a questo allenamento programmato torna separata
// (atleta o coach): il programmato torna da fare, l'attivita' diventa un allenamento svolto a se'
app.post('/:id{[0-9]+}/scollega', async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const loaded = await loadActivityForMerge(c, sql, id);
  if (loaded.error) return c.json({ message: loaded.error }, loaded.status);
  const result = await unlinkFromPlanned(sql, id);
  if (result.error) return c.json({ message: result.error }, result.status);
  return c.json({ plannedId: id, activityId: result.activity.workout_id });
});

// PUT /calendar/:id/sposta { data } — sposta un allenamento non ancora svolto a un altro giorno.
// Lo puo' fare anche l'atleta (es. allenamento saltato da recuperare): torna "pianificato",
// il coach riceve una notifica e il calendario Garmin segue lo spostamento.
app.put('/:id{[0-9]+}/sposta', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const day = String(body.data || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ message: 'Scegli il nuovo giorno' }, 400);
  const workout = (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${id}`)[0];
  if (!workout) return c.json({ message: 'Workout non trovato' }, 404);
  const isAthlete = user.ruolo === 'cliente';
  if (isAthlete) {
    if (workout.utenteid !== user.userId) return c.json({ message: 'Accesso negato' }, 403);
  } else {
    const owned = await loadOwnedWorkout(sql, user, id);
    if (owned.error) return c.json({ message: owned.error }, owned.status);
  }
  if (workout.stato === 'completato' || workout.external_provider) return c.json({ message: 'Un allenamento già svolto non si può spostare' }, 400);
  if (['riposo', 'dieta', 'scadenza_dieta', 'scheda', 'scadenza_scheda', 'pagamento'].includes(workout.tipo)) return c.json({ message: 'Questo elemento non si può spostare' }, 400);
  const oldDay = isoDay(workout.data);
  if (day === oldDay) return c.json({ ...workout, garmin: null });
  // l'atleta lo recupera nei giorni vicini: da una settimana fa a due mesi avanti
  if (isAthlete && (day < addDaysIso(todayIso(), -7) || day > addDaysIso(todayIso(), 60))) {
    return c.json({ message: 'Puoi spostarlo al massimo da una settimana fa a due mesi avanti' }, 400);
  }

  const updated = await sql`
    UPDATE calendar_workouts SET data = ${day}, stato = CASE WHEN stato = 'saltato' THEN 'pianificato' ELSE stato END, updated_at = NOW()
    WHERE workout_id = ${id}
    RETURNING *
  `;
  if (workout.endurance_session_id) {
    await sql`UPDATE endurance_sessions SET "date" = ${day}, updated_at = NOW() WHERE session_id = ${workout.endurance_session_id}`;
  }
  // il "saltato" non vale piu': resta da fare nel nuovo giorno
  if (workout.stato === 'saltato') await sql`DELETE FROM workout_feedback WHERE workout_id = ${id} AND completato = 0`;

  const garmin = await rescheduleOnGarmin(sql, c.env, workout.utenteid, id).catch(() => null);

  if (isAthlete) {
    const fmt = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
    const coachId = workout.coach_userid || await coachOf(sql, user.userId);
    await notify(sql, coachId, {
      tipo: 'spostamento',
      mittenteId: user.userId,
      titolo: `${await userName(sql, user.userId)} ha spostato "${workout.titolo}"`,
      messaggio: `Da ${fmt(oldDay)} a ${fmt(day)}${body.motivo ? ` · "${String(body.motivo).slice(0, 140)}"` : ''}`,
      link: { screen: 'WorkoutDetail', params: { workoutId: id, athleteId: user.userId } },
    });
  }
  return c.json({ ...updated[0], garmin });
});

// DELETE /calendar/:id
app.delete('/:id', async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const user = c.get('user');
  // L'atleta puo' eliminare i propri allenamenti gia' svolti e le attivita' importate (file, Garmin, Strava)
  if (user.ruolo === 'cliente') {
    const rows = await sql`
      SELECT workout_id, endurance_session_id, external_provider, schedaid FROM calendar_workouts
      WHERE workout_id = ${id} AND utenteid = ${user.userId} AND (external_provider IS NOT NULL OR stato = 'completato')
    `;
    if (!rows.length) return c.json({ message: 'Puoi eliminare solo gli allenamenti già svolti o le attività importate' }, 403);
    await sql`DELETE FROM calendar_workouts WHERE workout_id = ${id}`;
    if (rows[0].endurance_session_id) await sql`DELETE FROM endurance_sessions WHERE session_id = ${rows[0].endurance_session_id}`;
    await keepSheetDayDeleted(sql, rows[0].schedaid);
    return c.json({ message: 'Eliminato' });
  }
  if (user.ruolo !== 'personal_trainer') return c.json({ message: 'Accesso negato' }, 403);
  const owned = await loadOwnedWorkout(sql, user, id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  await sql`DELETE FROM calendar_workouts WHERE workout_id = ${id}`;
  // Senza questa pulizia la sync del calendario ricreerebbe il workout dalla sessione endurance
  if (owned.workout.endurance_session_id) {
    await sql`DELETE FROM endurance_sessions WHERE session_id = ${owned.workout.endurance_session_id}`;
  }
  await keepSheetDayDeleted(sql, owned.workout.schedaid);
  return c.json({ message: 'Eliminato' });
});

// Tolta l'ultima data rimasta di un giorno della scheda: senza segno la sync del calendario
// (che espande i giorni senza allenamenti) rimetterebbe tutte le settimane. Come per i giorni
// nuovi mai programmati, il giorno resta nella scheda ma senza data di partenza.
async function keepSheetDayDeleted(sql, schedaid) {
  if (!schedaid) return;
  const left = await sql`SELECT 1 FROM calendar_workouts WHERE schedaid = ${schedaid} LIMIT 1`;
  if (!left.length) await sql`UPDATE schedeallenamento SET datainizio = NULL WHERE schedaid = ${schedaid}`;
}

// Replace the exercise list of a workout (coach)
// Riscrive gli esercizi di un allenamento del calendario.
async function replaceWorkoutExercises(sql, id, esercizi) {
  // note, serie (kg/ripetizioni) e video/dubbi gia' registrati dall'atleta restano sugli esercizi con lo stesso nome.
  // Prima si creano i nuovi esercizi, poi si spostano video e dubbi e solo alla fine si tolgono i vecchi
  // (cancellarli per primi eliminava anche i video di esecuzione collegati).
  const previous = await sql`SELECT * FROM calendar_workout_exercises WHERE workout_id = ${id}`;
  const keep = new Map(previous.map((row) => [nameKey(row.nome), row]));
  const moves = [];
  for (let i = 0; i < esercizi.length; i += 1) {
    const ex = esercizi[i] || {};
    if (!ex.nome) continue;
    const inserted = await sql`
      INSERT INTO calendar_workout_exercises
        (workout_id, nome, serie, ripetizioni, carico, recupero, note, video_url, order_index, superserie, riscaldamento)
      VALUES
        (${id}, ${ex.nome}, ${ex.serie || null}, ${ex.ripetizioni || null}, ${ex.carico || null},
         ${ex.recupero || null}, ${ex.note || null}, ${ex.videoUrl || ex.video_url || null}, ${i}, ${superset(ex.superserie)}, ${warmup(ex.riscaldamento)})
      RETURNING exercise_id
    `;
    const old = keep.get(nameKey(ex.nome));
    if (old) {
      keep.delete(nameKey(ex.nome));
      moves.push({ from: old.exercise_id, to: inserted[0].exercise_id });
      if (old.note_atleta || old.serie_eseguite_json) {
        try {
          await sql`UPDATE calendar_workout_exercises SET note_atleta = ${old.note_atleta || null}, note_atleta_at = ${old.note_atleta_at || null},
            serie_eseguite_json = ${old.serie_eseguite_json || null} WHERE exercise_id = ${inserted[0].exercise_id}`;
        } catch { /* colonne non ancora migrate */ }
      }
      // esercizio saltato / aggiunto per recupero: lo stato resta anche quando il coach modifica la scheda
      if (old.saltato || old.recupero_di) {
        try {
          await sql`UPDATE calendar_workout_exercises SET saltato = ${old.saltato === true}, saltato_at = ${old.saltato_at || null},
            recupero_di = ${old.recupero_di || null} WHERE exercise_id = ${inserted[0].exercise_id}`;
        } catch { /* migrazione 20261217 non applicata */ }
      }
    }
  }
  if (moves.length) {
    // i recuperi fatti nella seduta successiva puntano al nuovo id dell'esercizio saltato
    try {
      await sql`
        UPDATE calendar_workout_exercises r SET recupero_di = m.to_id
        FROM jsonb_to_recordset(${JSON.stringify(moves.map((m) => ({ from_id: m.from, to_id: m.to })))}::jsonb) AS m(from_id int, to_id int)
        WHERE r.recupero_di = m.from_id
      `;
    } catch { /* migrazione 20261217 non applicata */ }
    try {
      await sql`
        UPDATE esecuzioni_video v SET exercise_id = m.to_id
        FROM jsonb_to_recordset(${JSON.stringify(moves.map((m) => ({ from_id: m.from, to_id: m.to })))}::jsonb) AS m(from_id int, to_id int)
        WHERE v.exercise_id = m.from_id
      `;
    } catch { /* tabella video non ancora migrata */ }
  }
  const oldIds = previous.map((row) => row.exercise_id);
  if (oldIds.length) await sql`DELETE FROM calendar_workout_exercises WHERE exercise_id = ANY(${oldIds})`;
}

// Modifica applicata anche alle settimane successive della stessa giornata di scheda:
// stessi esercizi (ordine, serie, ripetizioni, recupero, note, superserie, riscaldamento) negli allenamenti
// futuri non svolti; ogni settimana tiene il suo carico sugli esercizi che c'erano gia'. Si aggiorna anche la scheda.
async function applyToFollowingWeeks(sql, workout, esercizi) {
  const following = await sql`
    SELECT workout_id FROM calendar_workouts
    WHERE schedaid = ${workout.schedaid} AND workout_id <> ${workout.workout_id}
      AND data > ${isoDay(workout.data)} AND stato <> 'completato'
    ORDER BY data
  `;
  for (const { workout_id: otherId } of following) {
    const current = await sql`SELECT nome, carico FROM calendar_workout_exercises WHERE workout_id = ${otherId}`;
    const loads = new Map(current.map((row) => [nameKey(row.nome), row.carico]));
    await replaceWorkoutExercises(sql, otherId, esercizi.map((exercise) => (
      loads.has(nameKey(exercise.nome)) ? { ...exercise, carico: loads.get(nameKey(exercise.nome)) } : exercise
    )));
  }
  // la scheda (vista "Pesistica" e settimane aggiunte allungando la scadenza) segue la modifica
  const existing = await sql`SELECT esercizioid, nomeesercizio, descrizione FROM esercizischeda WHERE schedaid = ${workout.schedaid}`;
  const byName = new Map(existing.map((row) => [nameKey(row.nomeesercizio), row]));
  const toUpdate = [];
  const toInsert = [];
  let position = 0;
  for (const exercise of esercizi) {
    if (!String(exercise?.nome || '').trim()) continue;
    const match = byName.get(nameKey(exercise.nome));
    const row = sheetExerciseRow(workout.schedaid, { ...exercise, descrizione: match?.descrizione || null }, position);
    if (match) { toUpdate.push({ ...row, id: match.esercizioid }); byName.delete(nameKey(exercise.nome)); } else toInsert.push(row);
    position += 1;
  }
  if (toUpdate.length) {
    await sql`
      UPDATE esercizischeda SET nomeesercizio = x.nome, serie = x.serie, ripetizioni = x.ripetizioni, recupero = x.recupero,
        noteutente = x.note, order_index = x.pos, superserie = x.superserie, riscaldamento = x.riscaldamento
      FROM jsonb_to_recordset(${JSON.stringify(toUpdate)}::jsonb) AS x(id int, nome text, serie int, ripetizioni text, recupero text, note text, pos int, superserie text, riscaldamento boolean)
      WHERE esercizischeda.esercizioid = x.id
    `;
  }
  const removed = [...byName.values()].map((row) => row.esercizioid);
  if (removed.length) await sql`DELETE FROM esercizischeda WHERE esercizioid = ANY(${removed})`;
  await insertSheetExercisesBulk(sql, toInsert);
  return following.length;
}

// PUT /calendar/:id/exercises { esercizi, applicaSuccessive }
app.put('/:id/exercises', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedWorkout(sql, c.get('user'), id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  const { esercizi, applicaSuccessive } = await c.req.json();
  if (!Array.isArray(esercizi)) return c.json({ message: 'esercizi deve essere un array' }, 400);
  await replaceWorkoutExercises(sql, id, esercizi);
  let successive = 0;
  if (applicaSuccessive && owned.workout.schedaid) successive = await applyToFollowingWeeks(sql, owned.workout, esercizi);
  const rows = await sql`SELECT * FROM calendar_workout_exercises WHERE workout_id = ${id} ORDER BY order_index ASC`;
  if (applicaSuccessive) return c.json({ esercizi: rows, settimaneAggiornate: successive });
  return c.json(rows);
});

// Nome della scheda senza il " - Giorno N" finale: i giorni con lo stesso nome sono la stessa scheda
const sheetBaseName = (value) => (String(value || '').match(/^(.*?)(?:\s+-\s+Giorno\s+([A-Za-z0-9]+))?$/i)?.[1] || String(value || '')).trim();

// POST /calendar/:id/replace-exercise { sostituzioni: [{ da, a }] }
// Esercizio cambiato in un allenamento di una scheda o di un piano assegnato: stesso cambio in tutto il programma,
// negli allenamenti non ancora svolti da questa data in poi (e nella scheda stessa). Carichi, serie e note restano.
app.post('/:id{[0-9]+}/replace-exercise', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedWorkout(sql, c.get('user'), id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  const workout = owned.workout;
  const body = await c.req.json().catch(() => ({}));
  const pairs = (Array.isArray(body.sostituzioni) ? body.sostituzioni : [])
    .map((pair) => ({ da: String(pair?.da || '').trim().slice(0, 150), a: String(pair?.a || '').trim().slice(0, 150) }))
    .filter((pair) => pair.da && pair.a && nameKey(pair.da) !== nameKey(pair.a))
    .slice(0, 20);
  if (!pairs.length) return c.json({ message: 'Nessun esercizio da cambiare' }, 400);
  const from = isoDay(workout.data);
  let targets = [];
  let sheetIds = [];
  if (workout.schedaid) {
    const sheet = (await sql`SELECT nomescheda, utenteid FROM schedeallenamento WHERE schedaid = ${workout.schedaid}`)[0];
    if (sheet) {
      const base = sheetBaseName(sheet.nomescheda);
      const siblings = await sql`SELECT schedaid, nomescheda FROM schedeallenamento WHERE utenteid = ${sheet.utenteid}`;
      sheetIds = siblings.filter((row) => sheetBaseName(row.nomescheda) === base).map((row) => row.schedaid);
    }
    if (!sheetIds.length) sheetIds = [workout.schedaid];
    targets = await sql`
      SELECT workout_id FROM calendar_workouts
      WHERE schedaid = ANY(${sheetIds}) AND stato <> 'completato' AND data >= ${from} AND workout_id <> ${id}
    `;
  } else if (workout.plan_assignment_id) {
    targets = await sql`
      SELECT workout_id FROM calendar_workouts
      WHERE plan_assignment_id = ${workout.plan_assignment_id} AND stato <> 'completato' AND data >= ${from} AND workout_id <> ${id}
    `;
  } else {
    return c.json({ message: 'Questo allenamento non fa parte di una scheda o di un piano' }, 400);
  }
  const targetIds = targets.map((row) => row.workout_id);
  const json = JSON.stringify(pairs.map((pair) => ({ da: nameKey(pair.da), a: pair.a })));
  // nome normalizzato come nameKey(): minuscole, spazi singoli
  const changed = targetIds.length ? await sql`
    UPDATE calendar_workout_exercises x SET nome = p.a, video_url = NULL
    FROM jsonb_to_recordset(${json}::jsonb) AS p(da text, a text)
    WHERE x.workout_id = ANY(${targetIds}) AND lower(regexp_replace(trim(x.nome), '\\s+', ' ', 'g')) = p.da
    RETURNING x.workout_id
  ` : [];
  let sheetRows = [];
  if (sheetIds.length) {
    sheetRows = await sql`
      UPDATE esercizischeda e SET nomeesercizio = p.a, videourl = NULL
      FROM jsonb_to_recordset(${json}::jsonb) AS p(da text, a text)
      WHERE e.schedaid = ANY(${sheetIds}) AND lower(regexp_replace(trim(e.nomeesercizio), '\\s+', ' ', 'g')) = p.da
      RETURNING e.esercizioid
    `;
  }
  const workouts = new Set(changed.map((row) => row.workout_id)).size;
  return c.json({
    allenamenti: workouts,
    esercizi_scheda: sheetRows.length,
    message: workouts ? `Cambio applicato anche a ${workouts} ${workouts === 1 ? 'altro allenamento' : 'altri allenamenti'} del programma.` : 'Negli altri allenamenti del programma l\'esercizio non c\'era.',
  });
});

// POST /calendar/:id/feedback - athlete leaves feedback on their own workout
app.post('/:id/feedback', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const { completato, sensazione, note } = body;
  // numeri interi validi o null: un valore come 24.05 non deve far fallire il salvataggio
  const wholeNumber = (value, max) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : null;
  };
  const rpe = wholeNumber(body.rpe, 10);
  const durataEffettivaMinuti = wholeNumber(body.durataEffettivaMinuti, 24 * 60);

  const workoutRows = await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${id}`;
  const workout = workoutRows[0];
  if (!workout) return c.json({ message: 'Workout non trovato' }, 404);
  if (workout.utenteid !== user.userId) return c.json({ message: 'Accesso negato' }, 403);

  const upserted = await sql`
    INSERT INTO workout_feedback (workout_id, utenteid, completato, rpe, sensazione, durata_effettiva_minuti, note)
    VALUES (${id}, ${user.userId}, ${completato ? 1 : 0}, ${rpe || null}, ${sensazione || null},
            ${durataEffettivaMinuti || null}, ${note || null})
    ON CONFLICT (workout_id, utenteid) DO UPDATE SET
      completato = EXCLUDED.completato,
      rpe = EXCLUDED.rpe,
      sensazione = EXCLUDED.sensazione,
      durata_effettiva_minuti = EXCLUDED.durata_effettiva_minuti,
      note = EXCLUDED.note,
      updated_at = NOW()
    RETURNING *
  `;

  await sql`
    UPDATE calendar_workouts SET stato = ${completato ? 'completato' : 'saltato'}, updated_at = NOW()
    WHERE workout_id = ${id}
  `;

  const coachId = workout.coach_userid || await coachOf(sql, user.userId);
  await notify(sql, coachId, {
    tipo: 'feedback',
    mittenteId: user.userId,
    titolo: `${await userName(sql, user.userId)} ha ${completato ? 'completato' : 'saltato'} "${workout.titolo}"`,
    messaggio: [rpe ? `RPE ${rpe}` : null, sensazione ? `sensazione ${sensazione}` : null, note ? `"${String(note).slice(0, 140)}"` : null].filter(Boolean).join(' · ') || null,
    link: { screen: 'WorkoutDetail', params: { workoutId: id, athleteId: user.userId } },
  });

  return c.json(upserted[0]);
});

export default app;
