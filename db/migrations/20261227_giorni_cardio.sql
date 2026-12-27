-- Giorni cardio nelle schede di palestra: il giorno usa un allenamento endurance (di solito una versione
-- "solo scheda" non visibile in libreria) e in calendario diventa un allenamento endurance con le sue fasi.
ALTER TABLE lptapp.schedeallenamento ADD COLUMN IF NOT EXISTS tipo_giorno VARCHAR(10) NOT NULL DEFAULT 'forza';
ALTER TABLE lptapp.schedeallenamento ADD COLUMN IF NOT EXISTS cardio_templateid INT REFERENCES lptapp.workouttemplates(templateid) ON DELETE SET NULL;
