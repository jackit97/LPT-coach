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

export async function insertExercise(sql, name) {
  const insert = () => sql`
    INSERT INTO esercizifull (nomeesercizio)
    VALUES (${name})
    RETURNING esercizioid, nomeesercizio
  `;
  try {
    return (await insert())[0];
  } catch (error) {
    if (!isPkeyCollision(error)) throw error;
    await resyncExerciseSequence(sql);
    return (await insert())[0];
  }
}
