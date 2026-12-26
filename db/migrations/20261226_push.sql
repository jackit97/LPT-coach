-- Abbonamenti alle notifiche push (PWA): uno per dispositivo/browser
CREATE TABLE IF NOT EXISTS lptapp.push_subscriptions (
  subscription_id SERIAL PRIMARY KEY,
  utenteid INT NOT NULL REFERENCES lptapp.utenti(utenteid) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_utente ON lptapp.push_subscriptions(utenteid);
