-- Dieta: il coach sceglie se l'atleta vede le calorie (per il coach restano sempre visibili)
ALTER TABLE lptapp.diete ADD COLUMN IF NOT EXISTS mostra_calorie BOOLEAN NOT NULL DEFAULT TRUE;
