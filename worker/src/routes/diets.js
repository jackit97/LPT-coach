import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate, roleCheck } from '../auth.js';
import { resolveTargetUserId, assertAccessToAthlete } from '../utils.js';
import { notify, fmtDay, coachOf, userName } from '../lib/notify.js';

const app = new Hono();
app.use('*', authenticate());

const toNumber = (value) => {
  if (value === null || value === undefined) return null;
  const number = Number.parseFloat(String(value).replace(',', '.').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(number) ? number : null;
};

// Normalizza un alimento: valori numerici per 100 g e kcal coerenti con i macro.
function normalizeFood(row, source) {
  const proteins = toNumber(row.proteins);
  const carbs = toNumber(row.carbs);
  const fat = toNumber(row.fat);
  const fiber = toNumber(row.fiber);
  let kcal = toNumber(row.kcal);
  let kcalCalcolate = false;
  const estimate = (proteins || 0) * 4 + (carbs || 0) * 4 + (fat || 0) * 9 + (fiber || 0) * 2;
  if ((!kcal || kcal <= 0) && estimate > 0) {
    kcal = estimate;
    kcalCalcolate = true;
  } else if (kcal && estimate > 20 && kcal / estimate > 3.6 && kcal / estimate < 4.8) {
    // valore probabilmente in kJ invece che kcal
    kcal /= 4.184;
    kcalCalcolate = true;
  }
  return {
    code: `${source}:${row.code}`,
    source,
    product_name: String(row.product_name || '').trim(),
    brands: row.brands ? String(row.brands).trim() : null,
    energy_kcal_100g: kcal !== null ? Math.round(kcal) : null,
    proteins_100g: proteins,
    carbohydrates_100g: carbs,
    fat_100g: fat,
    sugars_100g: toNumber(row.sugars),
    fiber_100g: fiber,
    kcal_calcolate: kcalCalcolate,
  };
}

// GET /diets/foods/search?q= - cerca prima negli alimenti generici (tabella CREA) e poi nei prodotti confezionati.
app.get('/foods/search', async (c) => {
  const query = (c.req.query('q') || '').trim();
  if (query.length < 2) return c.json([]);
  const sql = db(c.env);
  const like = `%${query}%`;
  let generic = [];
  try {
    generic = await sql`
      SELECT food_code::text AS code, name::text AS product_name, category::text AS brands,
        energy_kcal::text AS kcal, proteins::text AS proteins, available_carbohydrates::text AS carbs,
        lipids::text AS fat, soluble_sugars::text AS sugars, total_fiber::text AS fiber
      FROM foodcompositionraw WHERE name ILIKE ${like} LIMIT 80
    `;
  } catch (error) {
    console.error('Ricerca foodcompositionraw fallita', error.message);
  }
  let packaged = [];
  try {
    packaged = await sql`
      SELECT code::text AS code, product_name::text AS product_name, brands::text AS brands,
        energy_kcal_100g::text AS kcal, proteins_100g::text AS proteins, carbohydrates_100g::text AS carbs,
        fat_100g::text AS fat, sugars_100g::text AS sugars, fiber_100g::text AS fiber
      FROM food_and_nutritional_value WHERE product_name ILIKE ${like} LIMIT 80
    `;
  } catch (error) {
    console.error('Ricerca food_and_nutritional_value fallita', error.message);
  }

  const q = query.toLowerCase();
  const rank = (food) => {
    const name = food.product_name.toLowerCase();
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[\s,()/-]+/).some((word) => word.startsWith(q))) return 2;
    return 3;
  };
  const seen = new Set();
  const foods = [...generic.map((row) => normalizeFood(row, 'crea')), ...packaged.map((row) => normalizeFood(row, 'off'))]
    .filter((food) => food.product_name && food.energy_kcal_100g !== null)
    .filter((food) => {
      const key = `${food.product_name.toLowerCase()}|${(food.brands || '').toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => rank(a) - rank(b) || (a.source === b.source ? 0 : a.source === 'crea' ? -1 : 1) || a.product_name.length - b.product_name.length);
  return c.json(foods.slice(0, 30));
});

// Il coach puo' gestire solo le diete dei propri atleti.
async function loadOwnedDiet(sql, user, id) {
  const rows = await sql`SELECT * FROM diete WHERE dietaid = ${id}`;
  if (!rows[0]) return { error: 'Dieta non trovata', status: 404 };
  if (!await assertAccessToAthlete(sql, user, rows[0].utenteid)) return { error: 'Accesso negato', status: 403 };
  return { diet: rows[0] };
}

// Calorie nascoste all'atleta: tolte dall'obiettivo e dai totali (per il coach restano sempre)
const hideKcal = (user, diet) => user.ruolo === 'cliente' && diet?.mostra_calorie === false;
function withoutKcal(diet) {
  let fabbisogno = diet.fabbisogno_json;
  try {
    const parsed = JSON.parse(fabbisogno || 'null');
    if (parsed) {
      const { kcal, ...target } = parsed.target || {};
      fabbisogno = JSON.stringify({ target: parsed.target ? target : null });
    }
  } catch { /* lascia com'e' */ }
  return {
    ...diet,
    macrototali: diet.macrototali ? String(diet.macrototali).replace(/\bkcal\s*:?\s*\d+\s*/i, '').trim() || null : diet.macrototali,
    fabbisogno_json: fabbisogno,
  };
}

const mealJson = (pasto) => {
  if (!pasto?.alimenti_json) return null;
  return typeof pasto.alimenti_json === 'string' ? pasto.alimenti_json : JSON.stringify(pasto.alimenti_json);
};

async function insertMeals(sql, dietId, pasti) {
  for (const pasto of pasti) {
    if (!pasto?.tipopasto) continue;
    await sql`
      INSERT INTO pastidieta (dietaid, giorno_settimana, tipopasto, descrizione, alimenti_json)
      VALUES (${dietId}, ${pasto.giorno_settimana || 'Lunedi'}, ${pasto.tipopasto}, ${pasto.descrizione || null}, ${mealJson(pasto)})
    `;
  }
}

// GET /diets?utenteId= - list diets for an athlete
app.get('/', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const { utenteId: qUtenteId } = c.req.query();
  const { utenteId, error } = resolveTargetUserId(user, qUtenteId);
  if (error) return c.json({ message: error }, 400);

  const ok = await assertAccessToAthlete(sql, user, utenteId);
  if (!ok) return c.json({ message: 'Accesso negato' }, 403);

  // attiva = 0: bozza (es. dieta appena copiata) che l'atleta non vede finche' il coach non la rende visibile
  const rows = await sql`
    SELECT * FROM diete WHERE utenteid = ${utenteId} AND (attiva = 1 OR ${user.ruolo !== 'cliente'})
    ORDER BY datainizio DESC NULLS LAST, dietaid DESC
  `;
  const unread = await unreadDietMessages(sql, user, rows.map((row) => row.dietaid));
  return c.json(rows.map((row) => ({ ...(hideKcal(user, row) ? withoutKcal(row) : row), feedback_da_leggere: unread[row.dietaid] || 0 })));
});

// ---- Feedback e domande sulla dieta: chat atleta-coach per ogni dieta ----

// messaggi dell'altra parte non ancora letti, per dieta
async function unreadDietMessages(sql, user, ids) {
  if (!ids.length) return {};
  const fromCoach = user.ruolo === 'cliente';
  try {
    // l'atleta conta i messaggi del coach dopo la sua ultima lettura, il coach quelli dell'atleta
    const rows = await sql`
      SELECT m.dietaid, COUNT(*)::int AS n FROM diet_messages m JOIN diete d ON d.dietaid = m.dietaid
      WHERE m.dietaid = ANY(${ids}) AND m.da_coach = ${fromCoach}
        AND m.created_at > COALESCE(CASE WHEN ${fromCoach} THEN d.feedback_letto_atleta_at ELSE d.feedback_letto_coach_at END, 'epoch'::timestamptz)
      GROUP BY m.dietaid
    `;
    return Object.fromEntries(rows.map((row) => [row.dietaid, row.n]));
  } catch (error) {
    if (/diet_messages|feedback_letto/.test(String(error?.message))) return {}; // migrazione non applicata
    throw error;
  }
}

async function dietForChat(sql, user, id) {
  const diet = (await sql`SELECT dietaid, utenteid, nome FROM diete WHERE dietaid = ${id}`)[0];
  if (!diet || !await assertAccessToAthlete(sql, user, diet.utenteid)) return null;
  return diet;
}
const chatMissing = (error) => /diet_messages|feedback_letto/.test(String(error?.message));

// GET /diets/:id/messages — aprire la chat segna come letti i messaggi dell'altra parte
app.get('/:id{[0-9]+}/messages', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const diet = await dietForChat(sql, user, Number(c.req.param('id')));
  if (!diet) return c.json({ message: 'Dieta non trovata' }, 404);
  try {
    const messages = await sql`
      SELECT message_id, da_coach, testo, created_at FROM diet_messages WHERE dietaid = ${diet.dietaid}
      ORDER BY created_at ASC, message_id ASC
    `;
    const read = user.ruolo === 'cliente'
      ? await sql`UPDATE diete SET feedback_letto_atleta_at = NOW() WHERE dietaid = ${diet.dietaid} RETURNING feedback_letto_coach_at, feedback_letto_atleta_at`
      : await sql`UPDATE diete SET feedback_letto_coach_at = NOW() WHERE dietaid = ${diet.dietaid} RETURNING feedback_letto_coach_at, feedback_letto_atleta_at`;
    return c.json({ messages, ...read[0] });
  } catch (error) {
    if (chatMissing(error)) return c.json({ message: 'Feedback sulla dieta non ancora attivi: va applicata la migrazione 20261217_dieta_feedback.sql' }, 503);
    throw error;
  }
});

// POST /diets/:id/messages { testo } — feedback/domanda dell'atleta o risposta del coach; l'altra parte riceve una notifica
app.post('/:id{[0-9]+}/messages', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const diet = await dietForChat(sql, user, Number(c.req.param('id')));
  if (!diet) return c.json({ message: 'Dieta non trovata' }, 404);
  const { testo } = await c.req.json().catch(() => ({}));
  const text = String(testo ?? '').trim().slice(0, 4000);
  if (!text) return c.json({ message: 'Scrivi un messaggio' }, 400);
  const fromCoach = user.ruolo !== 'cliente';
  let message;
  try {
    message = (await sql`
      INSERT INTO diet_messages (dietaid, autore_id, da_coach, testo) VALUES (${diet.dietaid}, ${user.userId}, ${fromCoach}, ${text})
      RETURNING message_id, da_coach, testo, created_at
    `)[0];
    if (fromCoach) await sql`UPDATE diete SET feedback_letto_coach_at = NOW() WHERE dietaid = ${diet.dietaid}`;
    else await sql`UPDATE diete SET feedback_letto_atleta_at = NOW() WHERE dietaid = ${diet.dietaid}`;
  } catch (error) {
    if (chatMissing(error)) return c.json({ message: 'Feedback sulla dieta non ancora attivi: va applicata la migrazione 20261217_dieta_feedback.sql' }, 503);
    throw error;
  }
  const dietName = diet.nome || 'la dieta';
  if (fromCoach) {
    await notify(sql, diet.utenteid, {
      tipo: 'dieta_feedback',
      mittenteId: user.userId,
      titolo: `Il coach ti ha risposto su "${dietName}"`,
      messaggio: text.slice(0, 160),
      link: { screen: 'DietDetail', params: { dietId: diet.dietaid } },
    });
  } else {
    const coachId = await coachOf(sql, diet.utenteid);
    if (coachId) {
      await notify(sql, coachId, {
        tipo: 'dieta_feedback',
        mittenteId: user.userId,
        titolo: `${await userName(sql, user.userId)} ha scritto sulla dieta "${dietName}"`,
        messaggio: text.slice(0, 160),
        link: { screen: 'DietDetail', params: { dietId: diet.dietaid, athleteId: diet.utenteid } },
      });
    }
  }
  return c.json(message, 201);
});

// GET /diets/:id - diet + meals
app.get('/:id', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));

  const rows = await sql`SELECT * FROM diete WHERE dietaid = ${id}`;
  const diet = rows[0];
  if (!diet || (user.ruolo === 'cliente' && diet.attiva === 0)) return c.json({ message: 'Dieta non trovata' }, 404);

  const ok = await assertAccessToAthlete(sql, user, diet.utenteid);
  if (!ok) return c.json({ message: 'Accesso negato' }, 403);

  const pasti = await sql`SELECT * FROM pastidieta WHERE dietaid = ${id} ORDER BY pastoid ASC`;
  return c.json({ ...(hideKcal(user, diet) ? withoutKcal(diet) : diet), pasti });
});

// POST /diets - coach creates a diet for an athlete
app.post('/', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const { utenteId, nome, datainizio, datafine, macrototali, notegenerali, pasti, fabbisogno, mostra_calorie: mostraCalorie } = await c.req.json();
  if (!utenteId || !nome) return c.json({ message: 'utenteId e nome sono richiesti' }, 400);
  if (!await assertAccessToAthlete(sql, c.get('user'), Number(utenteId))) return c.json({ message: 'Accesso negato' }, 403);

  const inserted = await sql`
    INSERT INTO diete (utenteid, nome, datainizio, datafine, attiva, notegenerali, macrototali, fabbisogno_json, mostra_calorie)
    VALUES (${utenteId}, ${nome}, ${datainizio || null}, ${datafine || null}, 1, ${notegenerali || null}, ${macrototali || null},
            ${fabbisogno ? JSON.stringify(fabbisogno) : null}, ${mostraCalorie !== false})
    RETURNING *
  `;
  const diet = inserted[0];
  if (Array.isArray(pasti)) await insertMeals(sql, diet.dietaid, pasti);
  await notify(sql, Number(utenteId), {
    tipo: 'dieta',
    mittenteId: c.get('user').userId,
    titolo: `Nuova dieta: ${nome}`,
    messaggio: datainizio ? `Valida dal ${fmtDay(datainizio)}${datafine ? ` al ${fmtDay(datafine)}` : ''}` : null,
    link: { screen: 'DietDetail', params: { dietId: diet.dietaid } },
  });
  return c.json(diet);
});

// PUT /diets/:id - coach edits a diet
app.put('/:id', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedDiet(sql, c.get('user'), id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  const { nome, datainizio, datafine, macrototali, notegenerali, attiva, fabbisogno, mostra_calorie: mostraCalorie } = await c.req.json();

  const updated = await sql`
    UPDATE diete SET
      nome = COALESCE(${nome || null}, nome),
      datainizio = COALESCE(${datainizio || null}, datainizio),
      datafine = COALESCE(${datafine || null}, datafine),
      macrototali = COALESCE(${macrototali ?? null}, macrototali),
      notegenerali = COALESCE(${notegenerali ?? null}, notegenerali),
      attiva = COALESCE(${typeof attiva === 'undefined' ? null : attiva ? 1 : 0}, attiva),
      fabbisogno_json = COALESCE(${fabbisogno ? JSON.stringify(fabbisogno) : null}, fabbisogno_json),
      mostra_calorie = COALESCE(${typeof mostraCalorie === 'boolean' ? mostraCalorie : null}, mostra_calorie)
    WHERE dietaid = ${id}
    RETURNING *
  `;
  if (!updated[0]) return c.json({ message: 'Dieta non trovata' }, 404);
  // bozza resa visibile: ora l'atleta la vede e riceve l'avviso
  if (owned.diet.attiva === 0 && updated[0].attiva === 1) {
    const diet = updated[0];
    await notify(sql, diet.utenteid, {
      tipo: 'dieta',
      mittenteId: c.get('user').userId,
      titolo: `Nuova dieta: ${diet.nome}`,
      messaggio: diet.datainizio ? `Valida dal ${fmtDay(diet.datainizio)}${diet.datafine ? ` al ${fmtDay(diet.datafine)}` : ''}` : null,
      link: { screen: 'DietDetail', params: { dietId: diet.dietaid } },
    });
  }
  return c.json(updated[0]);
});

// POST /diets/:id/copia - il coach copia una dieta (giorni, pasti, alimenti, note, fabbisogno) su un altro
// atleta o sullo stesso. La copia nasce come bozza non visibile all'atleta: il coach la adatta e poi la pubblica.
app.post('/:id{[0-9]+}/copia', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const user = c.get('user');
  const id = Number(c.req.param('id'));
  const source = (await sql`SELECT * FROM diete WHERE dietaid = ${id}`)[0];
  if (!source) return c.json({ message: 'Dieta non trovata' }, 404);
  // la dieta di partenza si puo' leggere anche da un atleta non attivo
  const readable = await sql`SELECT 1 FROM pt_clienti WHERE pt_userid = ${user.userId} AND cliente_userid = ${source.utenteid} AND attivo = 1`;
  if (!readable.length) return c.json({ message: 'Accesso negato' }, 403);
  const { utenteId, nome, datainizio, datafine } = await c.req.json().catch(() => ({}));
  const target = Number(utenteId);
  if (!target) return c.json({ message: 'Scegli l\'atleta' }, 400);
  if (!await assertAccessToAthlete(sql, user, target)) return c.json({ message: 'Accesso negato' }, 403);
  const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : null);
  const start = day(datainizio) || source.datainizio;
  const end = day(datafine) || source.datafine;
  if (start && end && String(end).slice(0, 10) < String(start).slice(0, 10)) return c.json({ message: 'La fine deve essere dopo l\'inizio' }, 400);
  const copy = (await sql`
    INSERT INTO diete (utenteid, nome, datainizio, datafine, attiva, notegenerali, macrototali, fabbisogno_json, mostra_calorie)
    VALUES (${target}, ${String(nome || '').trim() || source.nome}, ${start}, ${end}, 0, ${source.notegenerali},
            ${source.macrototali}, ${source.fabbisogno_json}, ${source.mostra_calorie !== false})
    RETURNING *
  `)[0];
  await sql`
    INSERT INTO pastidieta (dietaid, giorno_settimana, tipopasto, descrizione, alimenti_json)
    SELECT ${copy.dietaid}, giorno_settimana, tipopasto, descrizione, alimenti_json
    FROM pastidieta WHERE dietaid = ${id} ORDER BY pastoid
  `;
  const meals = await sql`SELECT COUNT(*)::int AS n FROM pastidieta WHERE dietaid = ${copy.dietaid}`;
  return c.json({ ...copy, pasti_copiati: meals[0].n });
});

// PUT /diets/:id/meals - coach replaces the meal list
app.put('/:id/meals', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedDiet(sql, c.get('user'), id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  const { pasti } = await c.req.json();
  if (!Array.isArray(pasti)) return c.json({ message: 'pasti deve essere un array' }, 400);

  await sql`DELETE FROM pastidieta WHERE dietaid = ${id}`;
  await insertMeals(sql, id, pasti);
  const rows = await sql`SELECT * FROM pastidieta WHERE dietaid = ${id} ORDER BY pastoid ASC`;
  return c.json(rows);
});

// DELETE /diets/:id
app.delete('/:id', roleCheck('personal_trainer'), async (c) => {
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const owned = await loadOwnedDiet(sql, c.get('user'), id);
  if (owned.error) return c.json({ message: owned.error }, owned.status);
  await sql`DELETE FROM diete WHERE dietaid = ${id}`;
  return c.json({ message: 'Eliminata' });
});

export default app;
