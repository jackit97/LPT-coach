import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate } from '../auth.js';
import { pushConfigured } from '../lib/webpush.js';

// Notifiche push della PWA: l'app chiede la chiave pubblica, il browser crea l'abbonamento e l'app lo registra qui.
const app = new Hono();
app.use('*', authenticate());

// GET /push/config — chiave pubblica VAPID (null se le push non sono configurate) e se questo dispositivo e' registrato
app.get('/config', async (c) => {
  const user = c.get('user');
  const endpoint = c.req.query('endpoint');
  let registered = false;
  if (endpoint && pushConfigured(c.env)) {
    try {
      const rows = await db(c.env)`SELECT 1 FROM push_subscriptions WHERE endpoint = ${endpoint} AND utenteid = ${user.userId}`;
      registered = rows.length > 0;
    } catch { registered = false; }
  }
  return c.json({ publicKey: pushConfigured(c.env) ? c.env.VAPID_PUBLIC_KEY : null, registered });
});

const validEndpoint = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && value.length <= 1000;
  } catch { return false; }
};

// POST /push/subscribe { endpoint, keys: { p256dh, auth } } — lo stesso dispositivo passa all'utente che ha fatto l'accesso
app.post('/subscribe', async (c) => {
  const user = c.get('user');
  if (!pushConfigured(c.env)) return c.json({ message: 'Notifiche push non ancora configurate' }, 503);
  const body = await c.req.json().catch(() => ({}));
  const endpoint = String(body?.endpoint || '');
  const p256dh = String(body?.keys?.p256dh || '');
  const auth = String(body?.keys?.auth || '');
  if (!validEndpoint(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) {
    return c.json({ message: 'Abbonamento non valido' }, 400);
  }
  const sql = db(c.env);
  await sql`
    INSERT INTO push_subscriptions (utenteid, endpoint, p256dh, auth, user_agent)
    VALUES (${user.userId}, ${endpoint}, ${p256dh}, ${auth}, ${String(c.req.header('user-agent') || '').slice(0, 300)})
    ON CONFLICT (endpoint) DO UPDATE SET utenteid = EXCLUDED.utenteid, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
      user_agent = EXCLUDED.user_agent, created_at = NOW()
  `;
  // al massimo 5 dispositivi per utente: si tengono i piu' recenti
  await sql`
    DELETE FROM push_subscriptions WHERE utenteid = ${user.userId} AND subscription_id NOT IN (
      SELECT subscription_id FROM push_subscriptions WHERE utenteid = ${user.userId} ORDER BY created_at DESC LIMIT 5
    )
  `;
  return c.json({ ok: true }, 201);
});

// POST /push/unsubscribe { endpoint }
app.post('/unsubscribe', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  if (!body?.endpoint) return c.json({ ok: true });
  try {
    await db(c.env)`DELETE FROM push_subscriptions WHERE endpoint = ${String(body.endpoint)} AND utenteid = ${user.userId}`;
  } catch { /* migrazione non applicata */ }
  return c.json({ ok: true });
});

export default app;
