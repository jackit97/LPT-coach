import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate, roleCheck } from '../auth.js';
import { assertAccessToAthlete, resolveTargetUserId } from '../utils.js';
import { loadMergedZones, saveMergedZones } from '../lib/athleteData.js';
import { RECORD_DISTANCES, bestEfforts, plausibleEfforts } from '../lib/bestEfforts.js';

const app = new Hono();
app.use('*', authenticate());

const BUILTIN_TESTS = [
  ['corsa', 'TEST_CORSA_6MIN', 'Test corsa 6 minuti', 'distance_m', 'Distanza (m)', 'TEST_CORSA_6MIN'],
  ['corsa', 'TEST_CORSA_5KM', 'Test corsa 5 km', 'time_mm_ss', 'Tempo (MM:SS)', 'TEST_CORSA_5KM'],
  ['corsa', 'TEST_CORSA_10KM', 'Test corsa 10 km', 'time_mm_ss', 'Tempo (MM:SS)', 'TEST_CORSA_10KM'],
  ['corsa', 'TEST_CORSA_THRESHOLD', 'Test corsa soglia', 'pace_mm_ss', 'Passo soglia (MM:SS/km)', 'TEST_CORSA_THRESHOLD'],
  ['corsa', 'TEST_CORSA_FC_MAX', 'Test corsa FC max', 'bpm_max', 'FC max (bpm)', 'TEST_CORSA_FC_MAX'],
  ['bike', 'TEST_BIKE_20MIN', 'Test bike 20 minuti', 'watt_avg', 'Potenza media (W)', 'TEST_BIKE_20MIN'],
  ['bike', 'TEST_BIKE_FC_MAX', 'Test bike FC max', 'bpm_max', 'FC max (bpm)', 'TEST_BIKE_FC_MAX'],
  ['nuoto', 'TEST_NUOTO_CSS', 'Test nuoto CSS (400 m + 200 m)', 'css_pair', 'Tempi 400 m e 200 m (MM:SS-MM:SS)', 'TEST_NUOTO_CSS'],
];

async function ensureBuiltinTests(sql) {
  for (const [sport, code, label, resultUnit, resultLabel, method] of BUILTIN_TESTS) {
    const existing = await sql`SELECT test_type_id FROM test_types WHERE code = ${code} LIMIT 1`;
    if (existing.length) continue;
    await sql`
      INSERT INTO test_types (sport, code, label, result_unit, result_label, zone_calc_method)
      VALUES (${sport}, ${code}, ${label}, ${resultUnit}, ${resultLabel}, ${method})
    `;
  }
}

function parseTime(value) {
  const parts = String(value || '').trim().split(':').map(Number);
  if (parts.length === 2 && parts.every(Number.isFinite)) return parts[0] * 60 + parts[1];
  return Number(value);
}

function pace(secondsPerKm, unit = '/km') {
  const total = Math.max(1, Math.round(secondsPerKm));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}${unit}`;
}

function calculateZones(test, rawResult) {
  if (test.zone_calc_method === 'TEST_NUOTO_CSS') {
    // Critical Swim Speed: (T400 - T200) / 2 = secondi per 100 m alla soglia
    const [t400, t200] = String(rawResult || '').split(/[-–;/ ]+/).filter(Boolean).map(parseTime);
    if (!Number.isFinite(t400) || !Number.isFinite(t200) || t400 <= t200 || t200 <= 0) throw new Error('Inserisci i tempi come 400m-200m, ad esempio 6:20-2:55');
    const css = (t400 - t200) / 2;
    const swim = (factor) => pace(css * factor, '/100m');
    return { sport: 'nuoto', swimPace: [
      { key: 'Z1', name: 'Recupero', min: swim(1.25), max: swim(1.15), unit: '/100m' },
      { key: 'Z2', name: 'Aerobico', min: swim(1.15), max: swim(1.08), unit: '/100m' },
      { key: 'Z3', name: 'Medio', min: swim(1.08), max: swim(1.03), unit: '/100m' },
      { key: 'Z4', name: 'Soglia', min: swim(1.03), max: swim(0.99), unit: '/100m' },
      { key: 'Z5', name: 'VO2Max', min: swim(0.99), max: swim(0.95), unit: '/100m' },
      { key: 'Z6', name: 'Anaerobico', min: swim(0.95), max: swim(0.9), unit: '/100m' },
      { key: 'Z7', name: 'Sprint', min: swim(0.9), max: swim(0.82), unit: '/100m' },
    ], css: pace(css, '/100m') };
  }
  const value = test.result_unit === 'time_mm_ss' || test.result_unit === 'pace_mm_ss'
    ? parseTime(rawResult)
    : Number(rawResult);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Risultato numerico non valido');
  if (test.zone_calc_method === 'TEST_CORSA_FC_MAX' || test.zone_calc_method === 'TEST_BIKE_FC_MAX') {
    return { sport: test.sport, hrMax: Math.round(value), heartRate: [
      { key: 'Z1', name: 'Recupero', min: Math.round(value * 0.50), max: Math.round(value * 0.60), unit: 'bpm' },
      { key: 'Z2', name: 'Aerobico', min: Math.round(value * 0.60), max: Math.round(value * 0.70), unit: 'bpm' },
      { key: 'Z3', name: 'Medio', min: Math.round(value * 0.70), max: Math.round(value * 0.80), unit: 'bpm' },
      { key: 'Z4', name: 'Soglia', min: Math.round(value * 0.80), max: Math.round(value * 0.90), unit: 'bpm' },
      { key: 'Z5', name: 'VO2Max', min: Math.round(value * 0.90), max: Math.round(value * 0.95), unit: 'bpm' },
      { key: 'Z6', name: 'Anaerobico', min: Math.round(value * 0.95), max: value, unit: 'bpm' },
      { key: 'Z7', name: 'Neuromuscolare', min: value, max: Math.round(value * 1.05), unit: 'bpm' },
    ] };
  }
  if (test.sport === 'bike') {
    const ftp = value;
    return { sport: 'bike', power: [
      { key: 'Z1', name: 'Recupero', min: Math.round(ftp * 0.39), max: Math.round(ftp * 0.54), unit: 'W' },
      { key: 'Z2', name: 'Aerobico', min: Math.round(ftp * 0.54), max: Math.round(ftp * 0.74), unit: 'W' },
      { key: 'Z3', name: 'Medio', min: Math.round(ftp * 0.74), max: Math.round(ftp * 0.88), unit: 'W' },
      { key: 'Z4', name: 'Soglia', min: Math.round(ftp * 0.88), max: Math.round(ftp * 1.02), unit: 'W' },
      { key: 'Z5', name: 'VO2Max', min: Math.round(ftp * 1.02), max: Math.round(ftp * 1.16), unit: 'W' },
      { key: 'Z6', name: 'Anaerobico', min: Math.round(ftp * 1.16), max: Math.round(ftp * 1.45), unit: 'W' },
      { key: 'Z7', name: 'Sprint', min: Math.round(ftp * 1.45), max: Math.round(ftp * 3.88), unit: 'W' },
    ], ftp: Math.round(ftp) };
  }
  let thresholdPace;
  if (test.zone_calc_method === 'TEST_CORSA_6MIN') thresholdPace = 360000 / value;
  else if (test.zone_calc_method === 'TEST_CORSA_THRESHOLD') thresholdPace = parseTime(rawResult);
  else {
    const distance = test.zone_calc_method === 'TEST_CORSA_5KM' ? 5000 : 10000;
    thresholdPace = parseTime(rawResult) / (distance / 1000);
  }
  return { sport: 'corsa', pace: [
    { key: 'Z1', name: 'Recupero', min: pace(thresholdPace * 1.52), max: pace(thresholdPace * 1.36), unit: '/km' },
    { key: 'Z2', name: 'Aerobico', min: pace(thresholdPace * 1.36), max: pace(thresholdPace * 1.21), unit: '/km' },
    { key: 'Z3', name: 'Medio', min: pace(thresholdPace * 1.21), max: pace(thresholdPace * 1.12), unit: '/km' },
    { key: 'Z4', name: 'Soglia', min: pace(thresholdPace * 1.12), max: pace(thresholdPace * 1.03), unit: '/km' },
    { key: 'Z5', name: 'VO2Max', min: pace(thresholdPace * 1.03), max: pace(thresholdPace * 0.94), unit: '/km' },
    { key: 'Z6', name: 'Anaerobico', min: pace(thresholdPace * 0.94), max: pace(thresholdPace * 0.86), unit: '/km' },
    { key: 'Z7', name: 'Sprint', min: pace(thresholdPace * 0.86), max: pace(thresholdPace * 0.76), unit: '/km' },
  ], thresholdPace: pace(thresholdPace) };
}

app.get('/tests/types', async (c) => {
  const sql = db(c.env);
  await ensureBuiltinTests(sql);
  return c.json(await sql`SELECT * FROM test_types ORDER BY sport ASC, test_type_id ASC`);
});

app.get('/tests/results', async (c) => {
  const user = c.get('user');
  const { utenteId, error } = resolveTargetUserId(user, c.req.query('utenteId'));
  if (error) return c.json({ message: error }, 400);
  const sql = db(c.env);
  if (!await assertAccessToAthlete(sql, user, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  await ensureBuiltinTests(sql);
  return c.json(await sql`SELECT * FROM (SELECT DISTINCT ON (r.test_type_id) r.*, t.sport, t.code, t.label, t.result_unit, t.result_label FROM athlete_test_results r JOIN test_types t ON t.test_type_id = r.test_type_id WHERE r.athlete_id = ${utenteId} ORDER BY r.test_type_id, r.test_date DESC, r.test_result_id DESC) latest ORDER BY test_date DESC, test_result_id DESC`);
});

app.post('/tests/results', async (c) => {
  const user = c.get('user');
  const { athleteId, testTypeId, testDate, rawResult, notes } = await c.req.json();
  const sql = db(c.env);
  const targetId = user.ruolo === 'cliente' ? user.userId : Number(athleteId);
  if (!targetId || !testTypeId || !rawResult || !testDate) return c.json({ message: 'test, data e risultato sono richiesti' }, 400);
  if (!await assertAccessToAthlete(sql, user, targetId)) return c.json({ message: 'Accesso negato' }, 403);
  const tests = await sql`SELECT * FROM test_types WHERE test_type_id = ${testTypeId}`;
  if (!tests[0]) return c.json({ message: 'Test non trovato' }, 404);
  let zones;
  try { zones = calculateZones(tests[0], rawResult); } catch (error) { return c.json({ message: error.message }, 400); }
  const previous = await sql`SELECT test_result_id FROM athlete_test_results WHERE athlete_id = ${targetId} AND test_type_id = ${testTypeId} ORDER BY test_date DESC, test_result_id DESC LIMIT 1`;
  const result = previous[0]
    ? await sql`UPDATE athlete_test_results SET test_date = ${testDate}, raw_result = ${String(rawResult)}, notes = ${notes || null}, computed_zones = ${JSON.stringify(zones)}::jsonb, is_active = true WHERE test_result_id = ${previous[0].test_result_id} RETURNING *`
    : await sql`INSERT INTO athlete_test_results (athlete_id, test_type_id, test_date, raw_result, notes, computed_zones, is_active) VALUES (${targetId}, ${testTypeId}, ${testDate}, ${String(rawResult)}, ${notes || null}, ${JSON.stringify(zones)}::jsonb, true) RETURNING *`;
  // I risultati vecchi dello stesso test possono essere ancora la fonte delle zone salvate: prima si sgancia il riferimento
  await sql`
    UPDATE training_zone_sets SET source_test_result_id = NULL
    WHERE source_test_result_id IN (
      SELECT test_result_id FROM athlete_test_results
      WHERE athlete_id = ${targetId} AND test_type_id = ${testTypeId} AND test_result_id <> ${result[0].test_result_id}
    )
  `;
  await sql`DELETE FROM athlete_test_results WHERE athlete_id = ${targetId} AND test_type_id = ${testTypeId} AND test_result_id <> ${result[0].test_result_id}`;
  // Le zone calcolate dal test sostituiscono solo il proprio gruppo (passo, potenza, FC, nuoto)
  const { sport: _sport, ...computedGroups } = zones;
  const merged = { ...await loadMergedZones(sql, targetId), ...computedGroups };
  await saveMergedZones(sql, targetId, merged, result[0].test_result_id);
  return c.json({ ...result[0], computed_zones: zones, zones: merged }, 201);
});

const DEFAULT_ZONES = {
  pace: [
    { key: 'Z1', name: 'Recupero', min: '', max: '', unit: '/km' },
    { key: 'Z2', name: 'Aerobico', min: '', max: '', unit: '/km' },
    { key: 'Z3', name: 'Medio', min: '', max: '', unit: '/km' },
    { key: 'Z4', name: 'Soglia', min: '', max: '', unit: '/km' },
    { key: 'Z5', name: 'VO2Max', min: '', max: '', unit: '/km' },
    { key: 'Z6', name: 'Anaerobico', min: '', max: '', unit: '/km' },
    { key: 'Z7', name: 'Neuromuscolare', min: '', max: '', unit: '/km' },
  ],
  power: [
    { key: 'LT1', name: 'LT1', min: '', max: '', unit: 'W' },
    { key: 'LT2', name: 'LT2', min: '', max: '', unit: 'W' },
    { key: 'FM', name: 'Fat Max', min: '', max: '', unit: 'W' },
    { key: 'SS', name: 'Sweet Spot', min: '', max: '', unit: 'W' },
    { key: 'FTP', name: 'FTP', min: '', max: '', unit: 'W' },
    { key: 'VO2Max', name: 'VO2Max', min: '', max: '', unit: 'W' },
    { key: 'Z6', name: 'Anaerobico', min: '', max: '', unit: 'W' },
    { key: 'Z7', name: 'Neuromuscolare', min: '', max: '', unit: 'W' },
  ],
  heartRate: [
    { key: 'Z1', name: 'Recupero', min: '', max: '', unit: 'bpm' },
    { key: 'Z2', name: 'Aerobico', min: '', max: '', unit: 'bpm' },
    { key: 'Z3', name: 'Medio', min: '', max: '', unit: 'bpm' },
    { key: 'Z4', name: 'Soglia', min: '', max: '', unit: 'bpm' },
    { key: 'Z5', name: 'VO2Max', min: '', max: '', unit: 'bpm' },
    { key: 'Z6', name: 'Anaerobico', min: '', max: '', unit: 'bpm' },
    { key: 'Z7', name: 'Neuromuscolare', min: '', max: '', unit: 'bpm' },
  ],
  swimPace: [
    { key: 'Z1', name: 'Recupero', min: '', max: '', unit: '/100m' },
    { key: 'Z2', name: 'Aerobico', min: '', max: '', unit: '/100m' },
    { key: 'Z3', name: 'Medio', min: '', max: '', unit: '/100m' },
    { key: 'Z4', name: 'Soglia', min: '', max: '', unit: '/100m' },
    { key: 'Z5', name: 'VO2Max', min: '', max: '', unit: '/100m' },
    { key: 'Z6', name: 'Anaerobico', min: '', max: '', unit: '/100m' },
    { key: 'Z7', name: 'Sprint', min: '', max: '', unit: '/100m' },
  ],
};

app.get('/', async (c) => {
  const user = c.get('user');
  const { utenteId, error } = resolveTargetUserId(user, c.req.query('utenteId'));
  if (error) return c.json({ message: error }, 400);
  const sql = db(c.env);
  if (!await assertAccessToAthlete(sql, user, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const merged = await loadMergedZones(sql, utenteId);
  // I gruppi mai impostati restano con i valori vuoti di default, cosi' la UI li mostra sempre tutti
  return c.json({ athlete_id: utenteId, zones: { ...DEFAULT_ZONES, ...merged } });
});

// GET /zones/records?utenteId= — migliori tempi su distanze standard (corsa, bici, nuoto) dalle attivita'
// registrate: il migliore di sempre, i 5 migliori e la progressione dei record nel tempo.
const parseJson = (value, fallback) => {
  if (value && typeof value === 'object') return value;
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};
const SPORT_OF = (sport) => (/cicl|bici|bike|cycl/i.test(sport || '') ? 'ciclismo' : /nuot|swim/i.test(sport || '') ? 'nuoto' : /corsa|run|trail/i.test(sport || '') ? 'corsa' : null);

// Migliori tempi di ogni attivita' (dai campioni o dai giri dell'orologio), in ordine di data.
// Ritorna { corsa: { 1000: [{ secondi, data, workout_id, titolo, approssimato }] }, ... }
async function collectEfforts(sql, utenteId, { sport: onlySport = null, until = null } = {}) {
  const rows = await sql`
    SELECT w.workout_id, to_char(w.data, 'YYYY-MM-DD') AS data, w.titolo, w.sport, s.samples_json, s.laps_json
    FROM calendar_workouts w JOIN activity_streams s ON s.workout_id = w.workout_id
    WHERE w.utenteid = ${utenteId} AND w.stato = 'completato' AND w.tipo IN ('endurance', 'test')
      AND (${until}::date IS NULL OR w.data <= ${until}::date)
    ORDER BY w.data, w.workout_id
  `;
  const efforts = { corsa: {}, ciclismo: {}, nuoto: {} };
  for (const row of rows) {
    const sport = SPORT_OF(row.sport);
    if (!sport || (onlySport && sport !== onlySport)) continue;
    const samples = parseJson(row.samples_json, {});
    let found = {};
    let approx = new Set();
    if (samples.best) {
      found = { ...samples.best };
    } else if (Array.isArray(samples.t) && Array.isArray(samples.d)) {
      // attivita' importate prima dei record: punti ridotti, i tratti brevi sono approssimati
      found = bestEfforts(samples.t.map((t, i) => ({ t, d: samples.d[i] })));
      const gap = samples.t.length > 1 ? (samples.t[samples.t.length - 1] - samples.t[0]) / (samples.t.length - 1) : 0;
      if (gap > 3) for (const meters of Object.keys(found)) if (Number(meters) <= 1000) approx.add(Number(meters));
    }
    // giri (lap) della stessa distanza: tempo esatto dell'orologio
    for (const lap of parseJson(row.laps_json, [])) {
      const meters = (RECORD_DISTANCES[sport] || []).find((target) => Math.abs((lap.metri || 0) - target) <= target * 0.01);
      if (!meters || !(lap.secondi > 0)) continue;
      const seconds = lap.secondi * (meters / lap.metri);
      if (!found[meters] || seconds <= found[meters] || approx.has(meters)) { found[meters] = Math.round(seconds * 10) / 10; approx.delete(meters); }
    }
    for (const [meters, seconds] of Object.entries(plausibleEfforts(found, sport))) {
      (efforts[sport][meters] ||= []).push({ secondi: seconds, data: row.data, workout_id: row.workout_id, titolo: row.titolo, approssimato: approx.has(Number(meters)) });
    }
  }
  return efforts;
}

// record battuti nel tempo: ogni tentativo piu' veloce di tutti i precedenti
function progressionOf(all) {
  const progressione = [];
  for (const effort of all) if (!progressione.length || effort.secondi < progressione[progressione.length - 1].secondi) progressione.push(effort);
  return progressione;
}

app.get('/records', async (c) => {
  const user = c.get('user');
  const { utenteId, error } = resolveTargetUserId(user, c.req.query('utenteId'));
  if (error) return c.json({ message: error }, 400);
  const sql = db(c.env);
  if (!await assertAccessToAthlete(sql, user, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const efforts = await collectEfforts(sql, utenteId);
  const out = {};
  for (const [sport, distances] of Object.entries(RECORD_DISTANCES)) {
    const list = distances.map((meters) => {
      const all = efforts[sport][meters] || [];
      if (!all.length) return { distanza: meters, migliore: null, top: [], progressione: [] };
      const sorted = [...all].sort((a, b) => a.secondi - b.secondi);
      return { distanza: meters, migliore: sorted[0], top: sorted.slice(0, 5), progressione: progressionOf(all).reverse() };
    });
    if (list.some((item) => item.migliore)) out[sport] = list;
  }
  return c.json({ athlete_id: utenteId, sport: out });
});

// GET /zones/records/workout/:id — record personali battuti in questo allenamento (la "coppa" nel dettaglio).
// Conta come record solo se migliora tutti i tentativi precedenti e non e' il primo in assoluto su quella distanza.
app.get('/records/workout/:id{[0-9]+}', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const id = Number(c.req.param('id'));
  const workout = (await sql`
    SELECT workout_id, utenteid, sport, to_char(data, 'YYYY-MM-DD') AS data FROM calendar_workouts WHERE workout_id = ${id}
  `)[0];
  if (!workout || !await assertAccessToAthlete(sql, user, workout.utenteid)) return c.json({ message: 'Allenamento non trovato' }, 404);
  const sport = SPORT_OF(workout.sport);
  if (!sport) return c.json({ records: [] });
  const efforts = await collectEfforts(sql, workout.utenteid, { sport, until: workout.data });
  const records = [];
  for (const meters of RECORD_DISTANCES[sport] || []) {
    const all = efforts[sport][meters] || [];
    const index = all.findIndex((effort) => effort.workout_id === id);
    if (index <= 0 || all[index].approssimato) continue; // primo tentativo o tempo approssimato: niente coppa
    const previousBest = Math.min(...all.slice(0, index).map((effort) => effort.secondi));
    if (all[index].secondi < previousBest) records.push({ distanza: meters, secondi: all[index].secondi, precedente: previousBest });
  }
  return c.json({ sport, records });
});

// GET /zones/history?utenteId=&sport=corsa — storico delle uscite svolte (corsa, bici, nuoto): data, distanza, tempo,
// FC, dislivello e numero di intertempi; il tempo e' quello dei giri dell'orologio se ci sono, altrimenti la durata
app.get('/history', async (c) => {
  const user = c.get('user');
  const { utenteId, error } = resolveTargetUserId(user, c.req.query('utenteId'));
  if (error) return c.json({ message: error }, 400);
  const sql = db(c.env);
  if (!await assertAccessToAthlete(sql, user, utenteId)) return c.json({ message: 'Accesso negato' }, 403);
  const wanted = ['corsa', 'ciclismo', 'nuoto'].includes(c.req.query('sport')) ? c.req.query('sport') : 'corsa';
  const rows = await sql`
    SELECT w.workout_id, to_char(w.data, 'YYYY-MM-DD') AS data, w.titolo, w.sport, w.distance_km, w.avg_hr, w.elev_gain_m,
           w.durata_secondi, w.durata_minuti, w.external_provider, f.durata_effettiva_minuti, f.rpe, f.sensazione,
           s.laps_json
    FROM calendar_workouts w
    LEFT JOIN workout_feedback f ON f.workout_id = w.workout_id AND f.utenteid = w.utenteid
    LEFT JOIN activity_streams s ON s.workout_id = w.workout_id
    WHERE w.utenteid = ${utenteId} AND w.stato = 'completato' AND w.distance_km > 0
    ORDER BY w.data DESC, w.workout_id DESC
    LIMIT 400
  `;
  const items = [];
  for (const row of rows) {
    if (SPORT_OF(row.sport) !== wanted) continue;
    const laps = parseJson(row.laps_json, []).filter((lap) => lap?.secondi > 0);
    // tempo dai giri solo se coprono tutta l'uscita (somma dei metri dei giri ~ distanza)
    const lapMeters = laps.reduce((sum, lap) => sum + (Number(lap.metri) || 0), 0);
    const meters = Number(row.distance_km) * 1000;
    const lapSeconds = lapMeters >= meters * 0.95 ? laps.reduce((sum, lap) => sum + (Number(lap.secondi) || 0), 0) : 0;
    const seconds = lapSeconds
      || (row.external_provider && !row.durata_effettiva_minuti ? Number(row.durata_secondi) || (Number(row.durata_minuti) || 0) * 60 : 0)
      || (Number(row.durata_effettiva_minuti) || 0) * 60
      || Number(row.durata_secondi) || 0;
    items.push({
      workout_id: row.workout_id, data: row.data, titolo: row.titolo, metri: Math.round(Number(row.distance_km) * 1000),
      secondi: Math.round(seconds) || null, fc_media: row.avg_hr || null, dislivello: row.elev_gain_m || null,
      intertempi: laps.length > 1 ? laps.length : 0, rpe: row.rpe || null, sensazione: row.sensazione || null,
    });
    if (items.length >= 200) break;
  }
  return c.json({ sport: wanted, items });
});

app.put('/', roleCheck('personal_trainer'), async (c) => {
  const user = c.get('user');
  const { athleteId, zones } = await c.req.json();
  if (!athleteId || !zones) return c.json({ message: 'athleteId e zones richiesti' }, 400);
  const sql = db(c.env);
  if (!await assertAccessToAthlete(sql, user, Number(athleteId))) return c.json({ message: 'Accesso negato' }, 403);
  const merged = { ...await loadMergedZones(sql, Number(athleteId)), ...zones };
  return c.json(await saveMergedZones(sql, Number(athleteId), merged));
});

export default app;