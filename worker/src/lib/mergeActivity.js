import { isImportedOnly } from './trainingLoad.js';

// Unione di un'attivita' importata (Strava, Garmin, file) con l'allenamento programmato dal coach.
// L'allenamento programmato prende i dati dell'attivita' (diventa "completato", con distanza, FC, tracciato...)
// e l'attivita' separata viene tolta. Usata dalla sincronizzazione Strava (in automatico) e
// dal pulsante "Associa a un allenamento programmato" (a mano).

const FAMILY = (tipo) => (['forza', 'funzionale'].includes(tipo) ? 'forza' : tipo || 'altro');
const day = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

// l'attivita' puo' andare su quel programmato? stessa famiglia; per l'endurance stesso sport se entrambi noti.
// A mano (manual) decide chi associa: si blocca solo l'endurance con due sport noti e diversi (corsa su bici...),
// cosi' un HIIT/Workout dall'orologio si puo' unire all'Hyrox o al funzionale programmato.
export function compatible(activity, planned, { manual = false } = {}) {
  if (manual) {
    const bothEndurance = FAMILY(activity.tipo) === 'endurance' && FAMILY(planned.tipo) === 'endurance';
    return !bothEndurance || !activity.sport || !planned.sport || activity.sport === planned.sport;
  }
  if (FAMILY(activity.tipo) !== FAMILY(planned.tipo)) return false;
  if (FAMILY(planned.tipo) !== 'endurance') return true;
  return !activity.sport || !planned.sport || activity.sport === planned.sport;
}

// allenamenti programmati a cui si puo' associare l'attivita': non svolti, senza altra attivita', giorni vicini
export async function mergeCandidates(sql, activity, { days = 3, manual = false } = {}) {
  const activityDay = day(activity.data);
  const rows = await sql`
    SELECT w.workout_id, to_char(w.data, 'YYYY-MM-DD') AS data, w.tipo, w.sport, w.titolo, w.stato,
           w.durata_minuti, w.durata_secondi, w.endurance_session_id
    FROM calendar_workouts w
    WHERE w.utenteid = ${activity.utenteid} AND w.workout_id <> ${activity.workout_id}
      AND w.external_provider IS NULL
      AND w.tipo NOT IN ('riposo', 'dieta', 'scadenza_dieta', 'scheda', 'scadenza_scheda', 'pagamento')
      AND w.data BETWEEN (${activityDay}::date - ${days}::int) AND (${activityDay}::date + ${days}::int)
    ORDER BY ABS(w.data - ${activityDay}::date), w.workout_id
  `;
  const distance = (row) => Math.abs(new Date(`${row.data}T12:00:00Z`) - new Date(`${activityDay}T12:00:00Z`));
  return rows
    .filter((row) => compatible(activity, row, { manual }))
    .map((row) => ({ ...row, stesso_giorno: row.data === activityDay, stesso_tipo: compatible(activity, row) }))
    // a parita' di giorno prima quelli dello stesso tipo
    .sort((a, b) => distance(a) - distance(b) || Number(b.stesso_tipo) - Number(a.stesso_tipo));
}

export async function mergeIntoPlanned(sql, activityId, plannedId, { manual = false } = {}) {
  const activity = (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${activityId}`)[0];
  const planned = (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${plannedId}`)[0];
  if (!activity || !planned || activity.utenteid !== planned.utenteid) return { error: 'Allenamento non trovato', status: 404 };
  if (!activity.external_provider || !isImportedOnly(activity)) return { error: 'Questa non è un\'attività importata da associare', status: 400 };
  // gia' unita a una scheda dell'app (esercizi con i carichi): non si sposta, i dati scritti resterebbero orfani
  const hasExercises = (await sql`SELECT 1 FROM calendar_workout_exercises WHERE workout_id = ${activityId} LIMIT 1`).length > 0;
  if (hasExercises) return { error: 'Questa attività è già unita a una scheda con esercizi', status: 400 };
  if (planned.external_provider) return { error: 'L\'allenamento programmato ha già un\'attività associata', status: 400 };
  if (!compatible(activity, planned, { manual })) return { error: 'Tipo di allenamento diverso: non si possono associare', status: 400 };

  const activityDay = day(activity.data);
  // Garmin e file hanno un indice unico (atleta, origine, id attivita'): l'attivita' separata cede prima il suo id,
  // altrimenti per un momento ci sarebbero due righe con la stessa attivita' e il database rifiuta l'unione
  const releasedId = activity.external_id ? `${activity.external_id}#unione-${activityId}` : null;
  if (releasedId) await sql`UPDATE calendar_workouts SET external_id = ${releasedId} WHERE workout_id = ${activityId}`;
  const restoreId = async () => {
    if (releasedId) await sql`UPDATE calendar_workouts SET external_id = ${activity.external_id} WHERE workout_id = ${activityId} AND external_id = ${releasedId}`;
  };
  // il programmato prende i dati dell'attivita' (e il giorno in cui e' stata fatta davvero)
  let updated;
  try {
    updated = await sql`
      UPDATE calendar_workouts SET stato = 'completato', data = ${activityDay},
        external_provider = ${activity.external_provider}, external_id = ${activity.external_id},
        distance_km = ${activity.distance_km}, avg_hr = ${activity.avg_hr}, elev_gain_m = ${activity.elev_gain_m},
        sport = COALESCE(sport, ${activity.sport}), updated_at = NOW()
      WHERE workout_id = ${plannedId} AND external_provider IS NULL
      RETURNING *
    `;
  } catch (error) {
    await restoreId();
    throw error;
  }
  if (!updated[0]) {
    await restoreId();
    return { error: 'L\'allenamento programmato ha già un\'attività associata', status: 409 };
  }
  if (planned.endurance_session_id && day(planned.data) !== activityDay) {
    await sql`UPDATE endurance_sessions SET "date" = ${activityDay}, updated_at = NOW() WHERE session_id = ${planned.endurance_session_id}`;
  }
  // nome e descrizione dell'attivita' (colonne della migrazione 20261126)
  try {
    await sql`
      UPDATE calendar_workouts SET external_name = COALESCE(${activity.external_name || null}, ${activity.titolo}),
        descrizione_attivita = ${activity.descrizione_attivita || null}
      WHERE workout_id = ${plannedId}
    `;
  } catch { /* colonne assenti */ }

  // feedback: quello dell'atleta sul programmato resta, si completano i dati con l'attivita'
  const feedback = (await sql`SELECT * FROM workout_feedback WHERE workout_id = ${activityId} AND utenteid = ${activity.utenteid}`)[0];
  const durationMinutes = feedback?.durata_effettiva_minuti || (activity.durata_secondi ? Math.round(activity.durata_secondi / 60) : activity.durata_minuti) || null;
  await sql`
    INSERT INTO workout_feedback (workout_id, utenteid, completato, rpe, durata_effettiva_minuti, note, updated_at)
    VALUES (${plannedId}, ${activity.utenteid}, 1, ${feedback?.rpe || null}, ${durationMinutes}, ${feedback?.note || activity.descrizione || null}, NOW())
    ON CONFLICT (workout_id, utenteid) DO UPDATE SET completato = 1,
      rpe = COALESCE(workout_feedback.rpe, EXCLUDED.rpe),
      durata_effettiva_minuti = COALESCE(EXCLUDED.durata_effettiva_minuti, workout_feedback.durata_effettiva_minuti),
      note = COALESCE(workout_feedback.note, EXCLUDED.note), updated_at = NOW()
  `;

  // tracciato/grafici e conversazione col coach passano al programmato (se non ne ha gia')
  try {
    await sql`
      UPDATE activity_streams SET workout_id = ${plannedId}
      WHERE workout_id = ${activityId} AND NOT EXISTS (SELECT 1 FROM activity_streams WHERE workout_id = ${plannedId})
    `;
  } catch { /* tabella assente */ }
  try {
    await sql`
      UPDATE workout_reports SET workout_id = ${plannedId}
      WHERE workout_id = ${activityId} AND NOT EXISTS (SELECT 1 FROM workout_reports WHERE workout_id = ${plannedId})
    `;
  } catch { /* tabella assente */ }

  // l'attivita' separata non serve piu' (feedback e resto vanno via in cascata)
  await sql`DELETE FROM calendar_workouts WHERE workout_id = ${activityId}`;
  return { workout: (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${plannedId}`)[0] };
}

// Scollega l'attivita' (Garmin, Strava, file) da un allenamento programmato a cui era stata unita
// (in automatico dalla sincronizzazione o a mano con "Associa"): l'attivita' torna un allenamento svolto a se',
// con tracciato e dati dell'orologio, e il programmato torna "da fare" con le sue note.
export async function unlinkFromPlanned(sql, plannedId) {
  const planned = (await sql`SELECT * FROM calendar_workouts WHERE workout_id = ${plannedId}`)[0];
  if (!planned) return { error: 'Allenamento non trovato', status: 404 };
  if (!planned.external_provider) return { error: 'Questo allenamento non ha un\'attività collegata', status: 400 };
  const hasExercises = (await sql`SELECT 1 FROM calendar_workout_exercises WHERE workout_id = ${plannedId} LIMIT 1`).length > 0;
  const plannedBehind = planned.endurance_session_id || planned.schedaid || planned.plan_assignment_id || planned.funzionale_json
    || (planned.rpe_pianificato !== null && planned.rpe_pianificato !== undefined) || hasExercises;
  if (!plannedBehind) return { error: 'Questa è un\'attività importata, non collegata a un allenamento programmato', status: 400 };

  const feedback = (await sql`SELECT * FROM workout_feedback WHERE workout_id = ${plannedId} AND utenteid = ${planned.utenteid}`)[0];
  const minutes = Number(feedback?.durata_effettiva_minuti) || null;
  const tipo = planned.tipo === 'endurance' ? 'endurance' : planned.tipo === 'forza' ? 'forza' : 'funzionale';
  const title = String(planned.external_name || (planned.external_provider === 'strava' ? 'Attività Strava' : planned.external_provider === 'garmin' ? 'Attività Garmin' : 'Attività importata')).slice(0, 255);
  const source = { strava: 'Strava', garmin: 'Garmin', file: 'file' }[planned.external_provider] || planned.external_provider;

  // il programmato libera l'attivita' (indice unico atleta/origine/id) e torna da fare
  await sql`
    UPDATE calendar_workouts SET external_provider = NULL, external_id = NULL, distance_km = NULL, avg_hr = NULL, elev_gain_m = NULL,
      stato = 'pianificato', updated_at = NOW()
    WHERE workout_id = ${plannedId}
  `;
  try {
    await sql`UPDATE calendar_workouts SET external_name = NULL, descrizione_attivita = NULL WHERE workout_id = ${plannedId}`;
  } catch { /* colonne assenti */ }

  let activity;
  try {
    activity = (await sql`
      INSERT INTO calendar_workouts (utenteid, coach_userid, data, tipo, titolo, descrizione, durata_minuti, durata_secondi,
        distance_km, avg_hr, elev_gain_m, sport, stato, external_id, external_provider)
      VALUES (${planned.utenteid}, ${planned.coach_userid}, ${day(planned.data)}, ${tipo}, ${title}, ${`Attività da ${source}`},
        ${minutes}, ${minutes ? minutes * 60 : null}, ${planned.distance_km}, ${planned.avg_hr}, ${planned.elev_gain_m},
        ${planned.sport}, 'completato', ${planned.external_id}, ${planned.external_provider})
      RETURNING *
    `)[0];
  } catch (error) {
    // qualcosa e' andato storto: il programmato riprende l'attivita' com'era
    await sql`
      UPDATE calendar_workouts SET external_provider = ${planned.external_provider}, external_id = ${planned.external_id},
        distance_km = ${planned.distance_km}, avg_hr = ${planned.avg_hr}, elev_gain_m = ${planned.elev_gain_m}, stato = ${planned.stato}
      WHERE workout_id = ${plannedId}
    `;
    throw error;
  }
  try {
    await sql`UPDATE calendar_workouts SET external_name = ${planned.external_name || null}, descrizione_attivita = ${planned.descrizione_attivita || null} WHERE workout_id = ${activity.workout_id}`;
  } catch { /* colonne assenti */ }

  // l'attivita' si porta via durata reale e tracciato; il programmato tiene note e RPE dell'atleta, non piu' "fatto"
  await sql`
    INSERT INTO workout_feedback (workout_id, utenteid, completato, durata_effettiva_minuti, updated_at)
    VALUES (${activity.workout_id}, ${planned.utenteid}, 1, ${minutes}, NOW())
    ON CONFLICT (workout_id, utenteid) DO NOTHING
  `;
  if (feedback) {
    await sql`UPDATE workout_feedback SET completato = 0, durata_effettiva_minuti = NULL, updated_at = NOW() WHERE workout_id = ${plannedId} AND utenteid = ${planned.utenteid}`;
  }
  try {
    await sql`UPDATE activity_streams SET workout_id = ${activity.workout_id} WHERE workout_id = ${plannedId}`;
  } catch { /* tabella assente */ }
  return { planned: { ...planned, stato: 'pianificato', external_provider: null }, activity };
}
