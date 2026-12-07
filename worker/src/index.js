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
import { runGarminCron } from './lib/garminSync.js';
import { isDbConfigured, DbNotConfiguredError, db } from './db.js';

const app = new Hono();

app.use('*', async (c, next) => {
  const middleware = cors({ origin: c.env.CORS_ORIGIN || '*', allowHeaders: ['Content-Type', 'Authorization', 'X-Filename', 'X-Timezone'], exposeHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'], allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] });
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
app.route('/checks', checksRoutes);
app.route('/dev', devRoutes);
app.route('/garmin', garminRoutes);
app.route('/body', bodyRoutes);

app.notFound((c) => c.json({ message: 'Not found' }, 404));
app.onError((err, c) => {
  if (err instanceof DbNotConfiguredError) {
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
  return c.json({ message: 'Server error', detail: err.message }, 500);
});

// Cron facoltativo (oggi non attivo in wrangler.toml): attivita' Garmin in coda e settimana sul calendario Garmin
async function scheduled(_event, env, ctx) {
  if (!isDbConfigured(env)) return;
  ctx.waitUntil(runGarminCron(db(env), env).catch((error) => console.error('cron garmin', error?.message)));
}

export default { fetch: app.fetch, scheduled };
