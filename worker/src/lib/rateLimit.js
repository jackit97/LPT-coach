// Limite dei tentativi (login, recupero password, registrazione...) contato nel database:
// funziona su tutte le istanze del worker. Se la tabella non c'e' ancora (migrazione) non blocca nulla.
const missing = (error) => /auth_attempts/.test(String(error?.message));

export const clientIp = (c) => c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'locale';

// true se la chiave ha gia' raggiunto il massimo di tentativi nella finestra
export async function limited(sql, key, { max, minutes }) {
  try {
    const rows = await sql`
      SELECT COUNT(*)::int AS n FROM auth_attempts
      WHERE chiave = ${key} AND created_at > NOW() - (${minutes} || ' minutes')::interval
    `;
    return (rows[0]?.n || 0) >= max;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

export async function hit(sql, ...keys) {
  try {
    for (const key of keys) await sql`INSERT INTO auth_attempts (chiave) VALUES (${key})`;
    // pulizia saltuaria dei tentativi vecchi
    if (Math.random() < 0.02) await sql`DELETE FROM auth_attempts WHERE created_at < NOW() - INTERVAL '1 day'`;
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

export async function clearHits(sql, key) {
  try { await sql`DELETE FROM auth_attempts WHERE chiave = ${key}`; } catch (error) { if (!missing(error)) throw error; }
}

export const tooManyResponse = (c, minutes) => c.json({ message: `Troppi tentativi: riprova tra ${minutes} minuti.` }, 429);
