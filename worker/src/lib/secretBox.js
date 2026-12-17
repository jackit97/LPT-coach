// Cifratura dei token di accesso salvati nel database (Garmin, Strava) con AES-GCM.
// Chiave: secret TOKEN_ENC_KEY del worker (qualsiasi stringa lunga e casuale). Senza chiave i valori restano
// in chiaro come prima; i valori gia' salvati in chiaro si leggono comunque e vengono cifrati al prossimo salvataggio.
const PREFIX = 'enc:v1:';
let keyPromise = null;
let keySource = null;

export function configureSecretBox(env) {
  const source = env?.TOKEN_ENC_KEY || null;
  if (source === keySource) return;
  keySource = source;
  keyPromise = source
    ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
      .then((raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']))
    : null;
}

const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

export async function seal(value) {
  if (value === null || value === undefined || value === '' || !keyPromise) return value ?? null;
  const text = String(value);
  if (text.startsWith(PREFIX)) return text;
  const key = await keyPromise;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  const out = new Uint8Array(iv.length + data.length);
  out.set(iv);
  out.set(data, iv.length);
  return PREFIX + toB64(out);
}

export async function open(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value ?? null;
  if (!keyPromise) throw new Error('TOKEN_ENC_KEY mancante: impossibile leggere i token cifrati');
  const bytes = fromB64(value.slice(PREFIX.length));
  const key = await keyPromise;
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return new TextDecoder().decode(plain);
}

// campi segreti dentro un oggetto (es. data_json di Strava)
const SECRET_FIELDS = ['access_token', 'refresh_token', 'client_secret'];
export async function sealFields(obj) {
  const out = { ...obj };
  for (const field of SECRET_FIELDS) if (out[field]) out[field] = await seal(out[field]);
  return out;
}
export async function openFields(obj) {
  const out = { ...obj };
  for (const field of SECRET_FIELDS) if (out[field]) out[field] = await open(out[field]);
  return out;
}
