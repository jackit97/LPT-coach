import { notify, userName } from './notify.js';

// Collegamento coach-atleta con il consenso dell'atleta: il coach invia una richiesta (pt_clienti attivo = 0,
// richiesta_at valorizzato) e vede i dati solo dopo che l'atleta l'ha accettata dall'app.
const missing = (error) => /richiesta_at/.test(String(error?.message));

export async function requestCoachLink(sql, { coachId, athlete }) {
  const existing = (await sql`SELECT attivo FROM pt_clienti WHERE pt_userid = ${coachId} AND cliente_userid = ${athlete.utenteid}`)[0];
  if (existing?.attivo === 1) return { status: 'gia_collegato' };
  try {
    await sql`
      INSERT INTO pt_clienti (pt_userid, cliente_userid, attivo, richiesta_at) VALUES (${coachId}, ${athlete.utenteid}, 0, NOW())
      ON CONFLICT (pt_userid, cliente_userid) DO UPDATE SET attivo = 0, richiesta_at = NOW()
    `;
  } catch (error) {
    if (missing(error)) return { status: 'non_attivo' };
    throw error;
  }
  await notify(sql, athlete.utenteid, {
    tipo: 'richiesta_coach',
    mittenteId: coachId,
    titolo: `${await userName(sql, coachId)} vuole seguirti come coach`,
    messaggio: 'Apri la Home per accettare o rifiutare: il coach vedrà allenamenti, dieta e progressi solo se accetti.',
    link: { screen: 'AthleteHome', params: {} },
  });
  return { status: 'richiesta_inviata' };
}

// Coach predefinito per chi si registra da solo: quello indicato in DEFAULT_COACH_EMAIL,
// oppure l'unico coach se ce n'e' uno solo (mai "il primo trovato").
export async function defaultCoachId(sql, env) {
  const email = String(env.DEFAULT_COACH_EMAIL || '').trim().toLowerCase();
  if (email) {
    const rows = await sql`SELECT utenteid FROM utenti WHERE ruolo = 'personal_trainer' AND LOWER(TRIM(email)) = ${email} LIMIT 1`;
    return rows[0]?.utenteid || null;
  }
  const rows = await sql`SELECT utenteid FROM utenti WHERE ruolo = 'personal_trainer' LIMIT 2`;
  return rows.length === 1 ? rows[0].utenteid : null;
}
