-- Atleti attivi / non attivi: il coach puo' mettere un atleta tra i "non attivi" (sparisce dalle liste
-- principali, i suoi dati restano consultabili in sola lettura). NULL = attivo.
ALTER TABLE lptapp.pt_clienti ADD COLUMN IF NOT EXISTS non_attivo_at TIMESTAMP NULL;
