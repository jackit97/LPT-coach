-- Ripetizioni, carico e recupero devono essere testo ("6-8", "12", "60 kg", "90s").
-- Su database creati con una versione vecchia dello schema alcune di queste colonne erano numeriche:
-- vengono convertite in VARCHAR(50) solo se non sono gia' testo (i valori esistenti restano uguali).
DO $$
DECLARE
  target RECORD;
BEGIN
  FOR target IN
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'lptapp'
      AND c.table_name IN ('workouttemplateexercises', 'esercizischeda', 'calendar_workout_exercises')
      AND c.column_name IN ('ripetizioni', 'carico', 'recupero')
      AND c.data_type NOT IN ('character varying', 'text')
  LOOP
    EXECUTE format('ALTER TABLE lptapp.%I ALTER COLUMN %I TYPE VARCHAR(50) USING %I::text',
      target.table_name, target.column_name, target.column_name);
    RAISE NOTICE 'Convertita %.% in VARCHAR(50)', target.table_name, target.column_name;
  END LOOP;
END $$;
