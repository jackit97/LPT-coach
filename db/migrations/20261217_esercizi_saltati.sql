-- Esercizio saltato dall'atleta in una seduta di forza e recuperabile nella scheda di forza successiva
ALTER TABLE lptapp.calendar_workout_exercises ADD COLUMN IF NOT EXISTS saltato BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lptapp.calendar_workout_exercises ADD COLUMN IF NOT EXISTS saltato_at TIMESTAMP;
-- esercizio aggiunto dall'atleta per recuperarne uno saltato (exercise_id dell'originale)
ALTER TABLE lptapp.calendar_workout_exercises ADD COLUMN IF NOT EXISTS recupero_di INT;
CREATE INDEX IF NOT EXISTS idx_cwe_recupero_di ON lptapp.calendar_workout_exercises (recupero_di) WHERE recupero_di IS NOT NULL;
