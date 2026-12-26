// Notifiche push Web (PWA) senza librerie esterne: firma VAPID (RFC 8292) e cifratura aes128gcm (RFC 8291)
// fatte con WebCrypto, disponibile nei Workers.
// Chiavi (generate con `npx web-push generate-vapid-keys`): VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY come segreti del Worker,
// VAPID_SUBJECT (mailto:...) come variabile. Senza chiavi le push sono semplicemente disattivate.

const enc = new TextEncoder();

export const b64urlToBytes = (value) => {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export const bytesToB64url = (bytes) => {
  let binary = '';
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};

async function hmac(key, data) {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data));
}

export const pushConfigured = (env) => Boolean(env?.VAPID_PUBLIC_KEY && env?.VAPID_PRIVATE_KEY);

// JWT VAPID firmato con la chiave privata del server (ES256)
export async function vapidHeader(env, endpoint) {
  const publicBytes = b64urlToBytes(env.VAPID_PUBLIC_KEY);
  if (publicBytes.length !== 65 || publicBytes[0] !== 4) throw new Error('VAPID_PUBLIC_KEY non valida');
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC',
    crv: 'P-256',
    d: env.VAPID_PRIVATE_KEY,
    x: bytesToB64url(publicBytes.slice(1, 33)),
    y: bytesToB64url(publicBytes.slice(33, 65)),
    ext: true,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = bytesToB64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: env.VAPID_SUBJECT || 'mailto:noreply@lpt-coach.pages.dev',
  })));
  const unsigned = `${header}.${claims}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${bytesToB64url(signature)}, k=${env.VAPID_PUBLIC_KEY}`;
}

// Cifra il contenuto per un abbonamento ({ p256dh, auth }) nel formato aes128gcm (un solo record)
export async function encryptPayload(subscription, payload, { salt: fixedSalt, keyPair: fixedKeyPair } = {}) {
  const uaPublic = b64urlToBytes(subscription.p256dh);
  const authSecret = b64urlToBytes(subscription.auth);
  const keyPair = fixedKeyPair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, keyPair.privateKey, 256));

  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hmac(prkKey, concat(keyInfo, new Uint8Array([1])));
  const salt = fixedSalt || crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const plaintext = concat(enc.encode(typeof payload === 'string' ? payload : JSON.stringify(payload)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

// Invia una push a un abbonamento. Ritorna lo status HTTP del servizio push (201 = consegnata al servizio).
export async function sendPush(env, subscription, payload, { ttl = 24 * 60 * 60, topic = null, urgency = 'high' } = {}) {
  const body = await encryptPayload(subscription, payload);
  const headers = {
    Authorization: await vapidHeader(env, subscription.endpoint),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: urgency,
  };
  // stesso topic = una push non ancora consegnata viene sostituita dalla successiva (max 32 caratteri base64url)
  if (topic) headers.Topic = String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const response = await fetch(subscription.endpoint, { method: 'POST', headers, body });
  return response.status;
}

// Invia a tutti i dispositivi dell'utente; gli abbonamenti scaduti (404/410) vengono cancellati.
// Non lancia mai: la push e' un extra rispetto alla notifica in app.
export async function pushToUser(sql, env, userId, payload, options = {}) {
  if (!pushConfigured(env) || !userId) return { sent: 0 };
  let sent = 0;
  try {
    const subscriptions = await sql`SELECT subscription_id, endpoint, p256dh, auth FROM push_subscriptions WHERE utenteid = ${userId}`;
    for (const subscription of subscriptions.slice(0, 5)) {
      try {
        const status = await sendPush(env, subscription, payload, options);
        if (status === 404 || status === 410) {
          await sql`DELETE FROM push_subscriptions WHERE subscription_id = ${subscription.subscription_id}`;
        } else if (status >= 200 && status < 300) {
          sent += 1;
          await sql`UPDATE push_subscriptions SET last_used_at = NOW() WHERE subscription_id = ${subscription.subscription_id}`;
        } else {
          console.error('Push rifiutata dal servizio:', status);
        }
      } catch (error) {
        console.error('Push non inviata:', error?.message);
      }
    }
  } catch (error) {
    console.error('Push non inviate:', error?.message); // es. migrazione 20261226_push non ancora applicata
  }
  return { sent };
}
