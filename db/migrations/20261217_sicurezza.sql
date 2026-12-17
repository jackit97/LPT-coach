-- Correzioni di sicurezza (17/12/2026)
-- Limite dei tentativi di login, recupero password, registrazione e segnalazione errori
CREATE TABLE IF NOT EXISTS lptapp.auth_attempts (
  attempt_id BIGSERIAL PRIMARY KEY,
  chiave VARCHAR(200) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_chiave ON lptapp.auth_attempts (chiave, created_at);
-- Versione dei token: il reset della password la aumenta e chiude tutte le sessioni aperte
ALTER TABLE lptapp.utenti ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;
-- Richiesta di collegamento coach -> atleta in attesa di consenso (attivo = 0)
ALTER TABLE lptapp.pt_clienti ADD COLUMN IF NOT EXISTS richiesta_at TIMESTAMPTZ;
-- Autore delle voci del catalogo esercizi (solo lui le rinomina o elimina)
ALTER TABLE lptapp.esercizifull ADD COLUMN IF NOT EXISTS creato_da INT REFERENCES lptapp.utenti(utenteid) ON DELETE SET NULL;
