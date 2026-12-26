-- Chat libera coach-atleta (solo testo). Una conversazione per coppia coach/atleta.
CREATE TABLE IF NOT EXISTS lptapp.chat_messages (
  message_id SERIAL PRIMARY KEY,
  coach_id INT NOT NULL REFERENCES lptapp.utenti(utenteid) ON DELETE CASCADE,
  athlete_id INT NOT NULL REFERENCES lptapp.utenti(utenteid) ON DELETE CASCADE,
  da_coach BOOLEAN NOT NULL,
  testo TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  letto_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_coppia ON lptapp.chat_messages(coach_id, athlete_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_messages_non_letti ON lptapp.chat_messages(athlete_id, coach_id) WHERE letto_at IS NULL;
