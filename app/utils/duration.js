// Stima della durata di un allenamento di forza o di un blocco funzionale (uguale in app e worker:
// app/utils/duration.js = worker/src/lib/duration.js). Serve a precompilare la durata quando il coach
// aggiunge esercizi: serie x (tempo di lavoro + recupero), superserie senza recupero in mezzo.

const SECONDS_PER_REP = 3; // ritmo medio di una ripetizione (eccentrica + concentrica)
const DEFAULT_SET = 30; // serie senza ripetizioni leggibili
const DEFAULT_REST = 90; // recupero non indicato
const SWITCH = 15; // passaggio da un esercizio all'altro in superserie/circuito

const num = (value) => Number(String(value).replace(',', '.'));

// recupero scritto dal coach -> secondi ("90”", "2'", "1'30", "1:30", "90s"); null se non leggibile
export function parseRestSeconds(value) {
  const text = String(value ?? '').toLowerCase().replace(/,/g, '.').replace(/’|′/g, "'").replace(/”|″/g, '"').trim();
  if (!text) return null;
  const part = text.split(/\s*[-–/]\s*/)[0];
  let m = part.match(/^(\d+(?:\.\d+)?)\s*(?:'|min|m(?!s))\s*(\d{1,2})?\s*(?:"|''|s|sec)?$/);
  if (m) return Math.round(num(m[1]) * 60 + num(m[2] || 0));
  m = part.match(/^(\d{1,2}):(\d{2})$/);
  if (m) return num(m[1]) * 60 + num(m[2]);
  m = part.match(/^(\d+)\s*(?:"|''|s|sec|secondi)?$/);
  if (m) {
    const n = num(m[1]);
    return /["s]|''/.test(part) || n > 10 ? n : n * 60;
  }
  return null;
}

// tempo di lavoro di una serie dal campo ripetizioni: "8", "8-10", "10+10", "30''", "1'", "max"
export function setWorkSeconds(ripetizioni) {
  const text = String(ripetizioni ?? '').toLowerCase().replace(/’|′/g, "'").replace(/”|″/g, '"').trim();
  if (!text) return DEFAULT_SET;
  const time = text.match(/(\d+(?:[.,]\d+)?)\s*('|min|"|''|s\b|sec)/);
  if (time) {
    const timed = parseRestSeconds(text.replace(/\s*(x|per)\s*lato.*$/, ''));
    if (timed) return timed;
  }
  if (/max|amrap|cedimento/.test(text)) return 40;
  const numbers = (text.match(/\d+(?:[.,]\d+)?/g) || []).map(num).filter((n) => n > 0);
  if (!numbers.length) return DEFAULT_SET;
  let reps = numbers[0];
  if (text.includes('+')) reps = numbers.reduce((sum, n) => sum + n, 0);
  else if (/\d\s*[-–]\s*\d/.test(text)) reps = (numbers[0] + numbers[1]) / 2;
  if (/lato|gamba|braccio/.test(text) && !text.includes('+')) reps *= 2;
  return Math.max(10, Math.round(reps * SECONDS_PER_REP));
}

// esercizi di forza [{ serie, ripetizioni, recupero, superserie }] -> secondi stimati
export function strengthSeconds(exercises = []) {
  const list = (exercises || []).filter((exercise) => String(exercise?.nome ?? exercise?.nomeesercizio ?? '').trim());
  let total = 0;
  let i = 0;
  while (i < list.length) {
    // gruppo: esercizi consecutivi con la stessa lettera di superserie
    const letter = String(list[i].superserie || '').trim().toUpperCase();
    let end = i;
    while (letter && end + 1 < list.length && String(list[end + 1].superserie || '').trim().toUpperCase() === letter) end += 1;
    const group = list.slice(i, end + 1);
    const sets = Math.max(1, ...group.map((exercise) => Math.round(num(exercise.serie)) || 1));
    const work = group.reduce((sum, exercise) => sum + setWorkSeconds(exercise.ripetizioni), 0) + SWITCH * (group.length - 1);
    const rest = parseRestSeconds(group[group.length - 1].recupero) ?? DEFAULT_REST;
    total += sets * (work + rest);
    // "serie di riscaldamento": una serie in piu' prima di quelle di lavoro, con un recupero piu' breve
    for (const exercise of group) if (exercise.riscaldamento) total += setWorkSeconds(exercise.ripetizioni) + 60;
    i = end + 1;
  }
  return Math.round(total);
}

// esercizio di un blocco funzionale { nome, amount, unit } -> secondi stimati
export function functionalExerciseSeconds(exercise) {
  const amount = num(exercise?.amount);
  const name = String(exercise?.nome || '').toLowerCase();
  if (!(amount > 0)) return DEFAULT_SET;
  if (exercise.unit === 'minuti') return amount * 60;
  if (exercise.unit === 'calorie') return amount * 4; // ~15 kcal al minuto su bike/remo
  if (exercise.unit === 'metri') {
    const perMeter = /bike|bici|cyclette|assault|echo/.test(name) ? 0.15
      : /row|remo|vogatore/.test(name) ? 0.24
        : /ski/.test(name) ? 0.26
          : /swim|nuot/.test(name) ? 1.2
            : /carry|farmer|sled|slitta|affond|lunge|walk|cammin|sandbag|bear/.test(name) ? 0.9
              : 0.33; // corsa ~5:30/km
    return amount * perMeter;
  }
  return Math.max(5, amount * SECONDS_PER_REP);
}
