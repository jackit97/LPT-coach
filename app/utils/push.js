import { Platform } from 'react-native';
import api from '../api/client';

// Notifiche push della PWA (Android, desktop e iPhone con l'app installata sulla schermata Home, iOS 16.4+).

const isWeb = Platform.OS === 'web' && typeof window !== 'undefined' && typeof navigator !== 'undefined';

const isIos = () => isWeb && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const isStandalone = () => isWeb && (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches);

const keyToBytes = (base64) => {
  const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
};

const supported = () => isWeb && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration() {
  // il service worker viene registrato da AppUpdater; qui si aspetta che sia pronto (max 8 s)
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Service worker non pronto: ricarica l\'app e riprova')), 8000)),
  ]);
}

async function currentSubscription() {
  if (!supported()) return null;
  try { return await (await registration()).pushManager.getSubscription(); } catch { return null; }
}

/**
 * Stato delle notifiche su questo dispositivo:
 * native | install (iPhone: va aggiunta alla Home) | unsupported | unconfigured | denied | off | on
 */
export async function pushStatus() {
  if (Platform.OS !== 'web') return 'native';
  if (!supported()) return isIos() && !isStandalone() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const subscription = await currentSubscription();
  let config;
  try { config = (await api.get('/push/config', { params: subscription ? { endpoint: subscription.endpoint } : {} })).data; } catch { config = null; }
  if (!config?.publicKey) return 'unconfigured';
  return subscription && config.registered && Notification.permission === 'granted' ? 'on' : 'off';
}

// Da chiamare dentro un tocco dell'utente (iPhone chiede il permesso solo cosi')
export async function enablePush() {
  if (!supported()) throw new Error(isIos() ? 'Su iPhone aggiungi prima LPT Coach alla schermata Home e aprila da li\'.' : 'Questo browser non supporta le notifiche.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Permesso negato: puoi riattivarlo dalle impostazioni del telefono per LPT Coach.');
  const { data } = await api.get('/push/config');
  if (!data?.publicKey) throw new Error('Notifiche push non ancora configurate sul server.');
  const reg = await registration();
  let subscription = await reg.pushManager.getSubscription();
  const key = keyToBytes(data.publicKey);
  if (subscription) {
    // abbonamento creato con un'altra chiave: va rifatto
    const current = subscription.options?.applicationServerKey;
    const same = current && new Uint8Array(current).every((byte, index) => byte === key[index]);
    if (!same) { await subscription.unsubscribe().catch(() => {}); subscription = null; }
  }
  if (!subscription) subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.post('/push/subscribe', subscription.toJSON());
}

export async function disablePush() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await api.post('/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
  await subscription.unsubscribe().catch(() => {});
}

// All'avvio: se su questo dispositivo le notifiche sono gia' permesse, ricollega l'abbonamento all'utente attuale
export async function syncPush() {
  if (!supported() || Notification.permission !== 'granted') return;
  const subscription = await currentSubscription();
  if (subscription) await api.post('/push/subscribe', subscription.toJSON()).catch(() => {});
}

// All'uscita dall'account: il dispositivo smette di ricevere le notifiche di questo utente
export async function forgetPushOnServer() {
  const subscription = await currentSubscription();
  if (subscription) await api.post('/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
}
