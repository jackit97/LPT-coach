import { runWithRequest, InactiveAthleteError } from './lib/requestContext.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import calendarRoutes from './routes/calendar.js';
import dietsRoutes from './routes/diets.js';
import paymentsRoutes from './routes/payments.js';
import enduranceRoutes from './routes/endurance.js';
import videosRoutes from './routes/videos.js';
import exercisesRoutes from './routes/exercises.js';
import workoutsRoutes from './routes/workouts.js';
import ptRoutes from './routes/pt.js';
import zonesRoutes from './routes/zones.js';
import stravaRoutes from './routes/strava.js';
import notificationsRoutes from './routes/notifications.js';
import checksRoutes from './routes/checks.js';
import activitiesRoutes from './routes/activities.js';
import reportsRoutes from './routes/reports.js';
import tipsRoutes from './routes/tips.js';
import anamnesiRoutes from './routes/anamnesi.js';
import librarySheetsRoutes from './routes/librarySheets.js';
import devRoutes from './routes/dev.js';
import garminRoutes from './routes/garmin.js';
import bodyRoutes from './routes/body.js';
import chatRoutes from './routes/chat.js';
import pushRoutes from './routes/push.js';
import { runGarminCron } from './lib/garminSync.js';
import { isDbConfigured, DbNotConfiguredError, db } from './db.js';
import { MissingSecretError } from './auth.js';
import { configureSecretBox } from './lib/secretBox.js';

const app = new Hono();

// CORS: solo i siti dell'app (le app native non mandano Origin). CORS_ORIGIN = elenco separato da virgole;
// "*" solo se scritto esplicitamente. Le anteprime di Cloudflare Pages (<hash>.lpt-coach.pages.dev) e localhost sono ammesse.
function allowedOrigin(env) {
  const list = String(env.CORS_ORIGIN || env.APP_URL || '').split(',').map((item) => item.trim().replace(/\/$/, '')).filter(Boolean);
  if (list.includes('*')) return '*';
  return (origin) => {
    if (!origin) return null;
    if (list.includes(origin)) return origin;
    if (list.some((allowed) => { try { const host = new URL(allowed).host; return origin.startsWith('https://') && origin.endsWith(`.${host}`); } catch { return false; } })) return origin;
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
    return null;
  };
}

app.use('*', async (c, next) => runWithRequest({ method: c.req.method }, next));

app.use('*', async (c, next) => {
  configureSecretBox(c.env);
  const middleware = cors({ origin: allowedOrigin(c.env), allowHeaders: ['Content-Type', 'Authorization', 'X-Filename', 'X-Timezone'], exposeHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'], allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] });
  return middleware(c, next);
});

app.get('/', (c) => c.json({ name: 'lpt-worker', status: 'ok' }));
app.get('/health', (c) => c.json({ status: 'ok', dbConfigured: isDbConfigured(c.env) }));

app.route('/auth', authRoutes);
app.route('/users', usersRoutes);
app.route('/calendar', calendarRoutes);
app.route('/diets', dietsRoutes);
app.route('/payments', paymentsRoutes);
app.route('/endurance', enduranceRoutes);
app.route('/videos', videosRoutes);
app.route('/exercises', exercisesRoutes);
app.route('/workouts', workoutsRoutes);
app.route('/pt', ptRoutes);
app.route('/zones', zonesRoutes);
app.route('/strava', stravaRoutes);
app.route('/activities', activitiesRoutes);
app.route('/reports', reportsRoutes);
app.route('/tips', tipsRoutes);
app.route('/anamnesi', anamnesiRoutes);
app.route('/library-sheets', librarySheetsRoutes);
app.route('/notifications', notificationsRoutes);
app.route('/chat', chatRoutes);
app.route('/push', pushRoutes);
app.route('/checks', checksRoutes);
app.route('/dev', devRoutes);
app.route('/garmin', garminRoutes);
app.route('/body', bodyRoutes);

app.notFound((c) => c.json({ message: 'Not found' }, 404));
app.onError((err, c) => {
  if (err instanceof DbNotConfiguredError || err instanceof MissingSecretError || err instanceof InactiveAthleteError) {
    return c.json({ message: err.message }, err.status);
  }
  console.error(err);
  // salvato per la sezione Errori del profilo developer (senza mai far fallire la risposta)
  try {
    const save = db(c.env)`
      INSERT INTO app_errors (origine, utenteid, metodo, percorso, messaggio, stack, user_agent)
      VALUES ('server', ${c.get('user')?.userId || null}, ${c.req.method}, ${new URL(c.req.url).pathname.slice(0, 300)},
              ${String(err?.message || err).slice(0, 2000)}, ${String(err?.stack || '').slice(0, 6000)}, ${(c.req.header('user-agent') || '').slice(0, 300)})
    `;
    const pending = Promise.resolve(save).catch(() => {});
    try { c.executionCtx.waitUntil(pending); } catch { /* fuori da Workers (sviluppo locale) */ }
  } catch { /* database non raggiungibile */ }
  // nessun dettaglio interno al client (nomi di tabelle, query): il messaggio completo resta negli Errori del developer
  return c.json({ message: 'Errore del server: riprova tra poco. Se continua, segnalalo dal Profilo.' }, 500);
});

// Cron facoltativo (oggi non attivo in wrangler.toml): attivita' Garmin in coda e settimana sul calendario Garmin
async function scheduled(_event, env, ctx) {
  configureSecretBox(env);
  if (!isDbConfigured(env)) return;
  ctx.waitUntil(runGarminCron(db(env), env).catch((error) => console.error('cron garmin', error?.message)));
}

export default { fetch: app.fetch, scheduled };
