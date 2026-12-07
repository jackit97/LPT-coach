-- Schede palestra complete salvate in libreria dal coach (tutte le giornate insieme), da riassegnare agli atleti
CREATE TABLE IF NOT EXISTS lptapp.library_sheets (
  sheet_id SERIAL PRIMARY KEY,
  coach_userid INTEGER NOT NULL REFERENCES lptapp.utenti(utenteid) ON DELETE CASCADE,
  nome VARCHAR(150) NOT NULL,
  note TEXT,
  giorni_json TEXT NOT NULL DEFAULT '[]',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_library_sheets_coach ON lptapp.library_sheets (coach_userid);
