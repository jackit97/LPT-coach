-- Riallinea tutte le sequence SERIAL dello schema lptapp al MAX(id) della propria tabella.
-- Serve dopo import con id espliciti (es. catalogo esercizifull), altrimenti gli INSERT
-- falliscono con "duplicate key value violates unique constraint ..._pkey".
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_schema, c.table_name, c.column_name,
           pg_get_serial_sequence(quote_ident(c.table_schema) || '.' || quote_ident(c.table_name), c.column_name) AS seq
    FROM information_schema.columns c
    WHERE c.table_schema = 'lptapp' AND c.column_default LIKE 'nextval(%'
  LOOP
    IF r.seq IS NOT NULL THEN
      EXECUTE format('SELECT setval(%L, COALESCE((SELECT MAX(%I) FROM %I.%I), 0) + 1, false)',
                     r.seq, r.column_name, r.table_schema, r.table_name);
    END IF;
  END LOOP;
END $$;
