-- Invito degli atleti da parte del coach: il coach crea l'account (nome, cognome, email) e manda un link;
-- l'atleta lo apre, sceglie la password e accetta privacy e consenso dati salute.
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS invito_token_hash VARCHAR(64);
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS invito_scadenza TIMESTAMP;
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS invito_inviato_at TIMESTAMP;
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS invitato_da INTEGER;
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS invito_accettato_at TIMESTAMP;
