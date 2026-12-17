// Inserimento nel catalogo esercizi (tabella esercizifull).
// Il catalogo e' stato importato con id espliciti: se la sequence di esercizioid resta indietro,
// nextval() restituisce un id gia' usato e Postgres risponde "duplicate key ... esercizifull_pkey".
// In quel caso riallineo la sequence al MAX(esercizioid) e riprovo una volta.

const isPkeyCollision = (error) => error?.code === '23505'
  && (error?.constraint === 'esercizifull_pkey' || /esercizifull_pkey/.test(String(error?.message)));

export async function resyncExerciseSequence(sql) {
  await sql`
    SELECT setval(
      pg_get_serial_sequence(${sql.table('esercizifull')}::text, 'esercizioid'),
      COALESCE((SELECT MAX(esercizioid) FROM esercizifull), 0) + 1,
      false
    )
  `;
}

export async function insertExercise(sql, name, creatorId = null) {
  // creato_da: chi puo' rinominarlo o eliminarlo (migrazione 20261217_sicurezza); senza colonna si inserisce come prima
  let withCreator = !!creatorId;
  const insert = () => (withCreator
    ? sql`INSERT INTO esercizifull (nomeesercizio, creato_da) VALUES (${name}, ${creatorId}) RETURNING esercizioid, nomeesercizio`
    : sql`INSERT INTO esercizifull (nomeesercizio) VALUES (${name}) RETURNING esercizioid, nomeesercizio`);
  try {
    try {
      return (await insert())[0];
    } catch (error) {
      if (!/creato_da/.test(String(error?.message))) throw error;
      withCreator = false;
      return (await insert())[0];
    }
  } catch (error) {
    if (!isPkeyCollision(error)) throw error;
    await resyncExerciseSequence(sql);
    return (await insert())[0];
  }
}

// Catalogo condiviso tra i coach: modifica ed eliminazione solo a chi ha creato la voce;
// le voci storiche senza autore restano del coach principale dell'app.
export async function canManageCatalogItem(sql, env, userId, ownerId, defaultCoachId) {
  if (ownerId) return Number(ownerId) === Number(userId);
  const main = await defaultCoachId(sql, env);
  return !main || Number(main) === Number(userId);
}
