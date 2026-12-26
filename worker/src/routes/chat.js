import { Hono } from 'hono';
import { db } from '../db.js';
import { authenticate } from '../auth.js';
import { userName } from '../lib/notify.js';
import { pushToUser } from '../lib/webpush.js';

// Chat libera coach-atleta (solo testo). Una conversazione per coppia coach/atleta collegati.
// Il coach parla con i suoi atleti (anche non attivi, in sola lettura); l'atleta con i suoi coach.
// Ogni nuovo messaggio crea (o aggiorna, se non ancora letta) una notifica in app, senza email.

const app = new Hono();
app.use('*', authenticate());

const MAX_TEXT = 4000;

// Coppia coach/atleta tra l'utente e "withId", se sono collegati
async function pairFor(sql, user, withId) {
  const other = Number(withId);
  if (!other) return null;
  const isCoach = user.ruolo !== 'cliente';
  const coachId = isCoach ? user.userId : other;
  const athleteId = isCoach ? other : user.userId;
  const rows = await sql`
    SELECT non_attivo_at FROM pt_clienti WHERE pt_userid = ${coachId} AND cliente_userid = ${athleteId} AND attivo = 1
  `;
  if (!rows.length) return null;
  return { coachId, athleteId, isCoach, otherId: other, inactive: Boolean(rows[0].non_attivo_at) };
}

// GET /chat/threads — conversazioni dell'utente, con ultimo messaggio e non letti
app.get('/threads', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const isCoach = user.ruolo !== 'cliente';
  const rows = isCoach
    ? await sql`
        SELECT p.cliente_userid AS other_id, TRIM(CONCAT_WS(' ', u.nome, u.cognome)) AS nome, p.non_attivo_at,
               last.testo AS ultimo_testo, last.created_at AS ultimo_at, last.da_coach AS ultimo_da_coach,
               (SELECT COUNT(*)::int FROM chat_messages m WHERE m.coach_id = p.pt_userid AND m.athlete_id = p.cliente_userid AND NOT m.da_coach AND m.letto_at IS NULL) AS non_letti
        FROM pt_clienti p
        JOIN utenti u ON u.utenteid = p.cliente_userid
        LEFT JOIN LATERAL (
          SELECT testo, created_at, da_coach FROM chat_messages m
          WHERE m.coach_id = p.pt_userid AND m.athlete_id = p.cliente_userid
          ORDER BY created_at DESC, message_id DESC LIMIT 1
        ) last ON TRUE
        WHERE p.pt_userid = ${user.userId} AND p.attivo = 1
      `
    : await sql`
        SELECT p.pt_userid AS other_id, TRIM(CONCAT_WS(' ', u.nome, u.cognome)) AS nome, p.non_attivo_at,
               last.testo AS ultimo_testo, last.created_at AS ultimo_at, last.da_coach AS ultimo_da_coach,
               (SELECT COUNT(*)::int FROM chat_messages m WHERE m.coach_id = p.pt_userid AND m.athlete_id = p.cliente_userid AND m.da_coach AND m.letto_at IS NULL) AS non_letti
        FROM pt_clienti p
        JOIN utenti u ON u.utenteid = p.pt_userid
        LEFT JOIN LATERAL (
          SELECT testo, created_at, da_coach FROM chat_messages m
          WHERE m.coach_id = p.pt_userid AND m.athlete_id = p.cliente_userid
          ORDER BY created_at DESC, message_id DESC LIMIT 1
        ) last ON TRUE
        WHERE p.cliente_userid = ${user.userId} AND p.attivo = 1
      `;
  const threads = rows
    .map((row) => ({
      other_id: row.other_id,
      nome: row.nome || (isCoach ? 'Atleta' : 'Coach'),
      non_attivo: Boolean(row.non_attivo_at),
      ultimo_testo: row.ultimo_testo,
      ultimo_at: row.ultimo_at,
      ultimo_mio: row.ultimo_at ? row.ultimo_da_coach === isCoach : null,
      non_letti: row.non_letti || 0,
    }))
    // prima le conversazioni con messaggi (piu' recenti in alto), poi gli altri in ordine alfabetico;
    // gli atleti non attivi senza messaggi non compaiono
    .filter((t) => t.ultimo_at || !t.non_attivo)
    .sort((a, b) => {
      if (a.ultimo_at && b.ultimo_at) return new Date(b.ultimo_at) - new Date(a.ultimo_at);
      if (a.ultimo_at) return -1;
      if (b.ultimo_at) return 1;
      return a.nome.localeCompare(b.nome, 'it');
    });
  return c.json({ threads });
});

// GET /chat/unread-count — messaggi non letti in tutte le conversazioni (badge)
app.get('/unread-count', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const rows = user.ruolo === 'cliente'
    ? await sql`SELECT COUNT(*)::int AS n FROM chat_messages WHERE athlete_id = ${user.userId} AND da_coach AND letto_at IS NULL`
    : await sql`SELECT COUNT(*)::int AS n FROM chat_messages WHERE coach_id = ${user.userId} AND NOT da_coach AND letto_at IS NULL`;
  return c.json({ unread: rows[0]?.n || 0 });
});

// GET /chat/:withId/messages — apre la conversazione e segna come letti i messaggi dell'altra parte
app.get('/:withId{[0-9]+}/messages', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const pair = await pairFor(sql, user, c.req.param('withId'));
  if (!pair) return c.json({ message: 'Conversazione non disponibile' }, 404);
  const messages = await sql`
    SELECT message_id, da_coach, testo, created_at, letto_at FROM chat_messages
    WHERE coach_id = ${pair.coachId} AND athlete_id = ${pair.athleteId}
    ORDER BY created_at DESC, message_id DESC
    LIMIT 300
  `;
  messages.reverse();
  await sql`
    UPDATE chat_messages SET letto_at = NOW()
    WHERE coach_id = ${pair.coachId} AND athlete_id = ${pair.athleteId} AND da_coach = ${!pair.isCoach} AND letto_at IS NULL
  `;
  await sql`UPDATE notifiche SET letta = true WHERE utenteid = ${user.userId} AND tipo = 'chat' AND mittente_id = ${pair.otherId} AND letta = false`;
  const mine = messages.filter((m) => m.da_coach === pair.isCoach && m.letto_at);
  return c.json({
    nome: await userName(sql, pair.otherId),
    non_attivo: pair.inactive,
    altro_letto_at: mine.length ? mine[mine.length - 1].letto_at : null,
    messages: messages.map(({ letto_at: _l, ...m }) => ({ ...m, mio: m.da_coach === pair.isCoach })),
  });
});

// POST /chat/:withId/messages { testo }
app.post('/:withId{[0-9]+}/messages', async (c) => {
  const user = c.get('user');
  const sql = db(c.env);
  const pair = await pairFor(sql, user, c.req.param('withId'));
  if (!pair) return c.json({ message: 'Conversazione non disponibile' }, 404);
  if (pair.inactive) return c.json({ message: 'Atleta non attivo: la chat è in sola lettura' }, 409);
  const { testo } = await c.req.json().catch(() => ({}));
  const text = String(testo ?? '').trim().slice(0, MAX_TEXT);
  if (!text) return c.json({ message: 'Scrivi un messaggio' }, 400);
  const message = (await sql`
    INSERT INTO chat_messages (coach_id, athlete_id, da_coach, testo)
    VALUES (${pair.coachId}, ${pair.athleteId}, ${pair.isCoach}, ${text})
    RETURNING message_id, da_coach, testo, created_at
  `)[0];
  await notifyChat(sql, pair.otherId, user.userId, text);
  // push sul telefono dell'altra parte, inviata dopo la risposta per non rallentare l'invio
  const push = (async () => pushToUser(sql, c.env, pair.otherId, {
    title: await userName(sql, user.userId),
    body: text.slice(0, 180),
    tag: `chat-${user.userId}`,
    link: { screen: 'Chat', params: { withId: user.userId } },
  }, { topic: `chat${user.userId}` }))();
  try { c.executionCtx.waitUntil(push); } catch { await push; }
  return c.json({ ...message, mio: true }, 201);
});

// Una sola notifica non letta per mittente: i messaggi successivi la aggiornano invece di accumularsi
async function notifyChat(sql, recipientId, senderId, text) {
  try {
    const preview = text.slice(0, 160);
    const updated = await sql`
      UPDATE notifiche SET messaggio = ${preview}, created_at = NOW()
      WHERE notifica_id = (
        SELECT notifica_id FROM notifiche WHERE utenteid = ${recipientId} AND tipo = 'chat' AND mittente_id = ${senderId} AND letta = false
        ORDER BY created_at DESC LIMIT 1
      )
      RETURNING notifica_id
    `;
    if (updated.length) return;
    const name = await userName(sql, senderId);
    await sql`
      INSERT INTO notifiche (utenteid, mittente_id, tipo, titolo, messaggio, link_json)
      VALUES (${recipientId}, ${senderId}, 'chat', ${`Nuovo messaggio da ${name}`.slice(0, 200)}, ${preview},
              ${JSON.stringify({ screen: 'Chat', params: { withId: senderId } })})
    `;
  } catch (error) {
    console.error('Notifica chat non salvata:', error.message);
  }
}

export default app;
