-- Allenamenti modificati "solo in questo giorno" dentro un piano della libreria: copie che non compaiono
-- nell'elenco degli allenamenti della libreria. Si cancellano da sole quando nessun piano le usa piu'.
ALTER TABLE lptapp.workouttemplates ADD COLUMN IF NOT EXISTS solo_piano BOOLEAN NOT NULL DEFAULT false;
