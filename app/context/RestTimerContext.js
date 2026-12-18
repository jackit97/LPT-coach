import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Vibration } from 'react-native';

// Timer del recupero tra le serie di pesistica. Si basa sull'orario di fine (non su un contatore), cosi'
// resta giusto anche se il telefono va in standby o si cambia schermata; alla fine vibra e suona.

// "90\"", "90''", "90 s", "1'30", "1'30\"", "1:30", "2'", "2 min", "60-90\"" -> secondi (per gli intervalli il primo valore)
export function parseRest(value) {
  const text = String(value ?? '').toLowerCase().replace(/,/g, '.').replace(/’|′/g, "'").replace(/”|″/g, '"').trim();
  if (!text) return null;
  const part = text.split(/\s*[-–/]\s*/)[0];
  let m = part.match(/^(\d+(?:\.\d+)?)\s*(?:'|min|m(?!s))\s*(\d{1,2})?\s*(?:"|''|s|sec)?$/);
  if (m) return Math.round(Number(m[1]) * 60 + Number(m[2] || 0));
  m = part.match(/^(\d{1,2}):(\d{2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = part.match(/^(\d+)\s*(?:"|''|s|sec|secondi)?$/);
  if (m) {
    const n = Number(m[1]);
    // un numero piccolo senza unita' (es. "2", "3") e' in minuti
    return /["s]|''/.test(part) || n > 10 ? n : n * 60;
  }
  return null;
}

export const formatClock = (seconds) => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

let audioCtx = null;
function primeAudio() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* niente audio */ }
}
function beep() {
  if (!audioCtx) return;
  try {
    [0, 0.35, 0.7].forEach((offset, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = i === 2 ? 1175 : 880;
      gain.gain.setValueAtTime(0.0001, audioCtx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.35, audioCtx.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + offset + 0.25);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(audioCtx.currentTime + offset);
      osc.stop(audioCtx.currentTime + offset + 0.3);
    });
  } catch { /* niente audio */ }
}
function buzz() {
  try {
    if (Platform.OS === 'web') navigator?.vibrate?.([300, 150, 300, 150, 500]);
    else Vibration.vibrate([0, 300, 150, 300, 150, 500]);
  } catch { /* niente vibrazione */ }
}

const RestTimerContext = createContext(null);

export function RestTimerProvider({ children }) {
  const [timer, setTimer] = useState(null); // { endAt, total, label, done }
  const [now, setNow] = useState(Date.now());
  const firedRef = useRef(false);

  useEffect(() => {
    if (!timer || timer.done) return undefined;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= timer.endAt && !firedRef.current) {
        firedRef.current = true;
        beep();
        buzz();
        setTimer((current) => (current ? { ...current, done: true } : current));
      }
    };
    tick();
    const handle = setInterval(tick, 250);
    // tornando nell'app dopo lo standby il tempo si aggiorna subito
    const onVisible = () => tick();
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(handle);
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }, [timer]);

  const start = useCallback((seconds, label = '') => {
    const total = Math.max(5, Math.min(Number(seconds) || 90, 1800));
    primeAudio(); // va fatto durante il tocco, altrimenti il browser blocca il suono
    firedRef.current = false;
    setNow(Date.now());
    setTimer({ endAt: Date.now() + total * 1000, total, label, done: false });
  }, []);
  const add = useCallback((seconds) => {
    setTimer((current) => {
      if (!current) return current;
      const base = current.done ? Date.now() : current.endAt;
      const endAt = Math.max(Date.now() + 1000, base + seconds * 1000);
      firedRef.current = false;
      return { ...current, endAt, total: Math.max(current.total, Math.round((endAt - Date.now()) / 1000)), done: false };
    });
  }, []);
  const stop = useCallback(() => { setTimer(null); firedRef.current = false; }, []);

  const remaining = timer ? Math.max(0, (timer.endAt - now) / 1000) : 0;
  const value = useMemo(() => ({ timer, remaining, start, add, stop }), [timer, remaining, start, add, stop]);
  return <RestTimerContext.Provider value={value}>{children}</RestTimerContext.Provider>;
}

export const useRestTimer = () => useContext(RestTimerContext) || { timer: null, remaining: 0, start: () => {}, add: () => {}, stop: () => {} };
