import { accessTokenFor, garminApi } from './garmin.js';
import { deleteRemote, romeDay } from './garminSync.js';
import { notify, userName } from './notify.js';

// Toglie dal calendario Garmin dell'atleta gli allenamenti indicati (o tutti quelli futuri). Best effort:
// un errore Garmin non blocca la rimozione nell'app.
async function clearGarmin(sql, env, utenteId, workoutIds = null) {
  const connection = (await sql`SELECT * FROM garmin_connections WHERE utenteid = ${utenteId}`)[0];
  if (!connection || !env.GARMIN_CLIENT_ID) return;
  const rows = workoutIds
    ? await sql`SELECT * FROM garmin_workout_sync WHERE utenteid = ${utenteId} AND workout_id = ANY(${workoutIds})`
    : await sql`SELECT * FROM garmin_workout_sync WHERE utenteid = ${utenteId} AND scheduled_date >= ${romeDay(0)}`;
  if (!rows.length) return;
  try {
    const token = await accessTokenFor(sql, env, connection);
    const budget = { left: 30 };
    for (const row of rows) {
      const res = await deleteRemote(token, row, budget);
      if (res.ok) await sql`DELETE FROM garmin_workout_sync WHERE workout_id = ${row.workout_id} AND utenteid = ${utenteId}`;
    }
  } catch (error) {
    console.error('garmin clear', error?.message);
  }
}

// Allenamenti futuri ancora da fare pianificati dal coach: tolti dal calendario (e dal Garmin). Ritorna quanti.
async function clearFutureWorkouts(sql, env, { coachId, athleteId }) {
  const today = romeDay(0);
  // allenamenti senza coach indicato (dati vecchi): solo se l'atleta non ha altri coach
  const otherCoach = (await sql`SELECT 1 FROM pt_clienti WHERE cliente_userid = ${athleteId} AND pt_userid <> ${coachId} AND attivo = 1 AND non_attivo_at IS NULL LIMIT 1`).length > 0;
  const future = await sql`
    SELECT workout_id, endurance_session_id FROM calendar_workouts
    WHERE utenteid = ${athleteId} AND stato = 'pianificato' AND data >= ${today} AND external_provider IS NULL
      AND (coach_userid = ${coachId} OR (coach_userid IS NULL AND ${!otherCoach}))
  `;
  const ids = future.map((row) => row.workout_id);
  if (ids.length) {
    await clearGarmin(sql, env, athleteId, ids);
    await sql`DELETE FROM calendar_workouts WHERE workout_id = ANY(${ids})`;
    const sessions = future.map((row) => row.endurance_session_id).filter(Boolean);
    if (sessions.length) await sql`DELETE FROM endurance_sessions WHERE session_id = ANY(${sessions})`;
  }
  return ids.length;
}

// Coach: toglie l'atleta dai propri atleti. L'account e lo storico dell'atleta restano; il coach non vede
// piu' i suoi dati e gli allenamenti futuri ancora da fare che aveva pianificato spariscono dal calendario.
// La riga pt_clienti resta con attivo = 0 (senza richiesta): cosi' il profilo non lo ricollega da solo al coach.
export async function removeClient(sql, env, { coachId, athleteId }) {
  const link = (await sql`SELECT attivo FROM pt_clienti WHERE pt_userid = ${coachId} AND cliente_userid = ${athleteId}`)[0];
  if (!link) return { error: 'Atleta non trovato tra i tuoi', status: 404 };
  const removed = await clearFutureWorkouts(sql, env, { coachId, athleteId });
  await sql`UPDATE pt_clienti SET attivo = 0, richiesta_at = NULL, non_attivo_at = NULL WHERE pt_userid = ${coachId} AND cliente_userid = ${athleteId}`;
  if (link.attivo === 1) {
    await notify(sql, athleteId, {
      tipo: 'coach_rimosso',
      mittenteId: coachId,
      titolo: `${await userName(sql, coachId)} non ti segue più come coach`,
      messaggio: 'Il tuo account e lo storico restano nell\'app. Gli allenamenti futuri che aveva pianificato sono stati tolti dal calendario.',
    });
  }
  return { rimossi: removed };
}

// Atleta: elimina definitivamente il proprio account e tutti i dati collegati (cascata nel database),
// dopo aver scollegato Garmin, tolto gli allenamenti dal calendario Garmin e cancellato le foto dei check.
export async function deleteAthleteAccount(sql, env, utenteId) {
  await clearGarmin(sql, env, utenteId);
  const connection = (await sql`SELECT * FROM garmin_connections WHERE utenteid = ${utenteId}`)[0];
  if (connection && env.GARMIN_CLIENT_ID) {
    try {
      const token = await accessTokenFor(sql, env, connection);
      const unreg = await garminApi(token, 'DELETE', '/wellness-api/rest/user/registration');
      if (!unreg.ok && unreg.status !== 404) await garminApi(token, 'DELETE', '/partner-gateway/rest/user/registration');
    } catch (error) {
      console.error('garmin unregister', error?.message);
    }
  }
  if (env.CHECK_PHOTOS) {
    const photos = await sql`
      SELECT p.storage_key FROM body_check_photos p JOIN body_checks b ON b.check_id = p.check_id
      WHERE b.athlete_id = ${utenteId} AND p.storage = 'r2' AND p.storage_key IS NOT NULL
    `;
    for (const photo of photos) {
      try { await env.CHECK_PHOTOS.delete(photo.storage_key); } catch (error) { console.error('R2 delete', error?.message); }
    }
  }
  // riferimenti "creato da" senza cascata: si staccano prima di eliminare l'utente
  for (const query of [
    () => sql`UPDATE videotutorial SET creatodaid = NULL WHERE creatodaid = ${utenteId}`,
    () => sql`UPDATE pagamenti SET creatodaid = NULL WHERE creatodaid = ${utenteId}`,
    () => sql`UPDATE workout_sessions SET created_by_id = NULL WHERE created_by_id = ${utenteId}`,
  ]) {
    try { await query(); } catch (error) { console.error('account delete detach', error?.message); }
  }
  await sql`DELETE FROM utenti WHERE utenteid = ${utenteId} AND ruolo = 'cliente'`;
}

// Coach: atleta attivo / non attivo (il legame resta: il coach vede lo storico in sola lettura)
export async function setClientActive(sql, env, { coachId, athleteId, active }) {
  const link = (await sql`SELECT attivo, non_attivo_at FROM pt_clienti WHERE pt_userid = ${coachId} AND cliente_userid = ${athleteId}`)[0];
  if (!link || link.attivo !== 1) return { error: 'Atleta non trovato tra i tuoi', status: 404 };
  if (active) {
    await sql`UPDATE pt_clienti SET non_attivo_at = NULL WHERE pt_userid = ${coachId} AND cliente_userid = ${athleteId}`;
    return { attivo: true, message: 'Atleta di nuovo attivo' };
  }
  const removed = link.non_attivo_at ? 0 : await clearFutureWorkouts(sql, env, { coachId, athleteId });
  await sql`UPDATE pt_clienti SET non_attivo_at = COALESCE(non_attivo_at, NOW()) WHERE pt_userid = ${coachId} AND cliente_userid = ${athleteId}`;
  return { attivo: false, allenamenti_tolti: removed, message: 'Atleta segnato come non attivo' };
}
