-- Funzionale a blocchi (circuito, EMOM, AMRAP, For Time): struttura dei blocchi in JSON.
-- Gli esercizi restano anche nelle tabelle degli esercizi, nello stesso ordine dei blocchi.
ALTER TABLE lptapp.calendar_workouts ADD COLUMN IF NOT EXISTS funzionale_json TEXT;
ALTER TABLE lptapp.workouttemplates ADD COLUMN IF NOT EXISTS funzionale_json TEXT;
