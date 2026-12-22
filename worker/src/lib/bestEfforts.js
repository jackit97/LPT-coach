// Migliori tempi su distanze standard ("best effort", come Strava/Garmin): il tratto piu' veloce di
// ogni distanza dentro un'attivita', ricavato da tempo e distanza cumulativa dei punti registrati.

export const RECORD_DISTANCES = {
  corsa: [200, 400, 800, 1000, 5000, 10000, 21097, 42195],
  ciclismo: [5000, 10000, 20000, 40000, 50000, 100000],
  nuoto: [50, 100, 200, 400, 800, 1500],
};
const ALL = [...new Set(Object.values(RECORD_DISTANCES).flat())].sort((a, b) => a - b);

// velocita' oltre cui il tratto e' un errore del GPS (m/s)
const MAX_SPEED = { corsa: 10.5, ciclismo: 30, nuoto: 2.6 };

// points: [{ t: secondi, d: metri cumulativi }]. Restituisce { [metri]: secondi } (1 decimale).
export function bestEfforts(points, distances = ALL) {
  const clean = [];
  for (const point of points || []) {
    if (!Number.isFinite(point?.t) || !Number.isFinite(point?.d)) continue;
    const last = clean[clean.length - 1];
    if (last && (point.t <= last.t || point.d < last.d)) continue; // tempo e distanza devono crescere
    clean.push({ t: point.t, d: point.d });
  }
  if (clean.length < 2) return {};
  const total = clean[clean.length - 1].d - clean[0].d;
  const out = {};
  for (const target of distances) {
    if (target > total + 0.5) continue;
    let best = Infinity;
    let i = 0;
    for (let j = 1; j < clean.length; j += 1) {
      const startDistance = clean[j].d - target;
      if (startDistance < clean[0].d - 0.5) continue;
      while (i + 1 < j && clean[i + 1].d <= startDistance) i += 1;
      const a = clean[i];
      const b = clean[i + 1] || a;
      // inizio del tratto interpolato tra i due punti vicini
      const share = b.d > a.d ? Math.min(1, Math.max(0, (startDistance - a.d) / (b.d - a.d))) : 0;
      const startTime = a.t + share * (b.t - a.t);
      const seconds = clean[j].t - startTime;
      if (seconds > 0 && seconds < best) best = seconds;
    }
    if (Number.isFinite(best)) out[target] = Math.round(best * 10) / 10;
  }
  return out;
}

// i tempi plausibili per lo sport (scarta i salti del GPS)
export function plausibleEfforts(efforts, sport) {
  const cap = MAX_SPEED[sport];
  const allowed = RECORD_DISTANCES[sport] || [];
  const out = {};
  for (const [meters, seconds] of Object.entries(efforts || {})) {
    const m = Number(meters);
    if (!allowed.includes(m) || !(seconds > 0)) continue;
    if (cap && m / seconds > cap) continue;
    out[m] = seconds;
  }
  return out;
}
