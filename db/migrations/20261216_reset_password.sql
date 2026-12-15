-- Recupero password: link monouso inviato via email (si salva solo l'hash del token)
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS reset_token_hash TEXT;
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS reset_scadenza TIMESTAMP;
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS reset_inviato_at TIMESTAMP;
CREATE INDEX IF NOT EXISTS utenti_reset_token_idx ON lptapp.utenti (reset_token_hash) WHERE reset_token_hash IS NOT NULL;
