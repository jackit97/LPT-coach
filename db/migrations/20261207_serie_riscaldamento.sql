-- Serie di riscaldamento in piu' per esercizio (switch del coach): inviata a Garmin come serie extra prima di quelle di lavoro
ALTER TABLE lptapp.esercizischeda ADD COLUMN IF NOT EXISTS riscaldamento BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lptapp.calendar_workout_exercises ADD COLUMN IF NOT EXISTS riscaldamento BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lptapp.workouttemplateexercises ADD COLUMN IF NOT EXISTS riscaldamento BOOLEAN NOT NULL DEFAULT FALSE;
