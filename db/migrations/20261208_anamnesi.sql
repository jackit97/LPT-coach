-- Anamnesi del cliente (palestra e nutrizione): note private del coach, una riga per atleta
CREATE TABLE IF NOT EXISTS lptapp.anamnesi (
  utenteid INTEGER PRIMARY KEY REFERENCES lptapp.utenti(utenteid) ON DELETE CASCADE,
  dati_json TEXT NOT NULL DEFAULT '{}',
  updated_by INTEGER,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
