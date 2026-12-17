-- Feedback e domande dell'atleta sulla dieta, con le risposte del coach (chat per dieta)
CREATE TABLE IF NOT EXISTS lptapp.diet_messages (
  message_id SERIAL PRIMARY KEY,
  dietaid INT NOT NULL REFERENCES lptapp.diete(dietaid) ON DELETE CASCADE,
  autore_id INT REFERENCES lptapp.utenti(utenteid) ON DELETE SET NULL,
  da_coach BOOLEAN NOT NULL DEFAULT FALSE,
  testo TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_diet_messages_dieta ON lptapp.diet_messages (dietaid, created_at);
ALTER TABLE lptapp.diete ADD COLUMN IF NOT EXISTS feedback_letto_coach_at TIMESTAMPTZ;
ALTER TABLE lptapp.diete ADD COLUMN IF NOT EXISTS feedback_letto_atleta_at TIMESTAMPTZ;
