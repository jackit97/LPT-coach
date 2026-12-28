// Allenamento funzionale a blocchi (uguale in app e worker: app/utils/functional.js = worker/src/lib/functional.js).
// Ogni allenamento ha uno o piu' blocchi, come nei WOD Hyrox/CrossFit:
//   circuito: la sequenza di esercizi ripetuta N giri
//   emom:     ogni X secondi (di solito 1 minuto) si fa l'esercizio successivo, per M minuti in tutto
//   amrap:    piu' giri possibili della sequenza in M minuti
//   fortime:  N giri il prima possibile, con un tempo limite (cap) facoltativo
//   scala:    scala crescente: al giro 1 il primo esercizio, a ogni giro se ne aggiunge uno (giri = numero di esercizi),
//             il prima possibile con un cap facoltativo
//   intervalli ("HIIT" nell'app): ogni esercizio per X secondi di lavoro e Y di pausa, N giri
// Gli esercizi vengono anche "appiattiti" nella tabella esercizi (statistiche, compatibilita'), con serie = giri del blocco.
// Gruppi ripetuti: blocchi consecutivi con lo stesso gruppo { id, giri, recupero } si ripetono insieme,
// es. 4 x (800 m di corsa + 3 giri di circuito), con un recupero facoltativo tra una ripetizione e l'altra.

import { functionalExerciseSeconds } from './duration.js';

export const BLOCK_TYPES = [
  { key: 'circuito', label: 'Circuito', short: 'Circuito', hint: 'La sequenza di esercizi ripetuta per un numero di giri.' },
  { key: 'emom', label: 'EMOM', short: 'EMOM', hint: 'Ogni minuto (o l\'intervallo scelto) parte l\'esercizio successivo: il tempo che avanza è recupero.' },
  { key: 'amrap', label: 'AMRAP', short: 'AMRAP', hint: 'Più giri possibili della sequenza nel tempo indicato.' },
  { key: 'fortime', label: 'For Time', short: 'For Time', hint: 'I giri indicati il più velocemente possibile, entro il tempo limite.' },
  { key: 'intervalli', label: 'HIIT', short: 'HIIT', hint: 'Ogni esercizio a tempo: lavoro e pausa fissi (es. 30" + 10"), per i giri indicati.' },
  { key: 'scala', label: 'Scala', short: 'Scala crescente', hint: 'Al primo giro solo il primo esercizio, a ogni giro se ne aggiunge uno, finché si fa tutta la lista: tanti giri quanti esercizi, il più veloce possibile.' },
];
export const UNITS = ['ripetizioni', 'metri', 'minuti', 'calorie'];
const SUFFIX = { metri: 'm', minuti: 'min', calorie: 'kcal' };

const int = (value, min, max, fallback) => {
  const n = Math.round(Number(String(value ?? '').replace(',', '.')));
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : fallback;
};
const str = (value, max) => String(value ?? '').trim().slice(0, max);

export const emptyBlock = (tipo = 'circuito') => ({ tipo, nome: '', giri: tipo === 'intervalli' ? 3 : 1, minuti: tipo === 'emom' ? 10 : tipo === 'amrap' ? 12 : null, ogni: 60, cap: null, recupero: 0, lavoro: tipo === 'intervalli' ? 30 : null, pausa: tipo === 'intervalli' ? 10 : null, esercizi: [] });

// pulizia/normalizzazione (anche dei dati arrivati dal client)
export function normalizeBlocks(input) {
  const list = Array.isArray(input) ? input : (Array.isArray(input?.blocchi) ? input.blocchi : []);
  return list.slice(0, 12).map((block) => {
    const tipo = BLOCK_TYPES.some((type) => type.key === block?.tipo) ? block.tipo : 'circuito';
    return {
      tipo,
      nome: str(block?.nome, 80),
      giri: tipo === 'circuito' || tipo === 'fortime' || tipo === 'intervalli' ? int(block?.giri, 1, 50, 1) : 1,
      minuti: tipo === 'emom' || tipo === 'amrap' ? int(block?.minuti, 1, 120, tipo === 'emom' ? 10 : 12) : null,
      ogni: tipo === 'emom' ? int(block?.ogni, 10, 600, 60) : null,
      cap: tipo === 'fortime' || tipo === 'scala' ? int(block?.cap, 1, 180, null) : null,
      recupero: int(block?.recupero, 0, 1800, 0),
      // intervalli: secondi di lavoro per esercizio e di pausa tra un esercizio e l'altro
      lavoro: tipo === 'intervalli' ? int(block?.lavoro, 5, 600, 30) : null,
      pausa: tipo === 'intervalli' ? int(block?.pausa, 0, 600, 10) : null,
      gruppo: block?.gruppo && typeof block.gruppo === 'object' && str(block.gruppo.id, 20)
        ? { id: str(block.gruppo.id, 20), giri: int(block.gruppo.giri, 1, 50, 2), recupero: int(block.gruppo.recupero, 0, 1800, 0) }
        : null,
      esercizi: (Array.isArray(block?.esercizi) ? block.esercizi : [])
        .filter((exercise) => str(exercise?.nome, 100))
        .slice(0, 30)
        .map((exercise) => ({
          nome: str(exercise.nome, 100),
          amount: str(exercise.amount, 20),
          unit: UNITS.includes(exercise.unit) ? exercise.unit : 'ripetizioni',
          note: str(exercise.note, 500),
        })),
    };
  }).filter((block) => block.esercizi.length).map((block, index, list) => {
    // i blocchi dello stesso gruppo hanno tutti ripetizioni e recupero del primo blocco del gruppo
    if (!block.gruppo) return block;
    const first = list.slice(0, index + 1).reverse().find((other, back) => {
      const position = index - back;
      return other.gruppo?.id === block.gruppo.id && (position === 0 || list[position - 1].gruppo?.id !== block.gruppo.id);
    });
    return first && first !== block ? { ...block, gruppo: { ...first.gruppo } } : block;
  });
}

// Blocchi divisi in parti: blocchi singoli ({ gruppo: null, blocchi: [uno] }) e gruppi ripetuti (blocchi consecutivi
// con lo stesso id). Ogni elemento di blocchi e' { block, index } con l'indice nell'elenco completo.
export function blockSegments(blocks) {
  const segments = [];
  (blocks || []).forEach((block, index) => {
    const last = segments[segments.length - 1];
    if (block.gruppo && last?.gruppo && last.gruppo.id === block.gruppo.id) last.blocchi.push({ block, index });
    else segments.push({ gruppo: block.gruppo ? { ...block.gruppo } : null, blocchi: [{ block, index }] });
  });
  return segments;
}

// ripetizioni del gruppo di un blocco (1 se il blocco non e' in un gruppo)
export const groupRounds = (block) => (block?.gruppo ? Math.max(1, Number(block.gruppo.giri) || 1) : 1);

// titolo del gruppo, es. "Ripeti 4 volte · recupero 2'"
export function groupTitle(gruppo) {
  const giri = Math.max(1, Number(gruppo?.giri) || 1);
  return `Ripeti ${giri} ${giri === 1 ? 'volta' : 'volte'}${gruppo?.recupero ? ` · recupero ${fmtSecondsText(gruppo.recupero)} tra le ripetizioni` : ''}`;
}

export function parseBlocks(json) {
  if (!json) return null;
  try {
    const blocks = normalizeBlocks(typeof json === 'string' ? JSON.parse(json) : json);
    return blocks.length ? blocks : null;
  } catch {
    return null;
  }
}

// righe della tabella esercizi (calendar_workout_exercises / workouttemplateexercises)
export function flattenBlocks(blocks) {
  return blocks.flatMap((block) => block.esercizi.map((exercise) => ({
    nome: exercise.nome,
    // scala crescente: l'esercizio k si fa in tutti i giri dal k-esimo in poi
    serie: (block.tipo === 'scala' ? block.esercizi.length - block.esercizi.indexOf(exercise) : (block.giri || 1)) * groupRounds(block),
    ripetizioni: exercise.unit === 'ripetizioni' ? exercise.amount || null : null,
    carico: SUFFIX[exercise.unit] && exercise.amount ? `${exercise.amount} ${SUFFIX[exercise.unit]}` : null,
    note: exercise.note || null,
  })));
}

// esercizio salvato in tabella -> formato del blocco
export function exerciseFromRow(row) {
  const load = String(row.carico || '');
  const nome = row.nome || row.nomeesercizio || '';
  const note = row.note ?? row.descrizione ?? '';
  const match = (re) => load.match(re);
  const kcal = match(/^([\d.,]+)\s*kcal$/i);
  if (kcal) return { nome, amount: kcal[1], unit: 'calorie', note };
  const meters = match(/^([\d.,]+)\s*m$/i);
  if (meters) return { nome, amount: meters[1], unit: 'metri', note };
  const minutes = match(/^([\d.,]+)\s*min$/i);
  if (minutes) return { nome, amount: minutes[1], unit: 'minuti', note };
  return { nome, amount: row.ripetizioni || '', unit: 'ripetizioni', note };
}

// allenamenti creati prima dei blocchi: un unico circuito con i giri salvati come serie
export function legacyBlocks(rows) {
  const list = (rows || []).filter((row) => row.nome || row.nomeesercizio);
  if (!list.length) return [];
  return [{ ...emptyBlock('circuito'), giri: Math.max(1, ...list.map((row) => Number(row.serie) || 1)), esercizi: list.map(exerciseFromRow) }];
}

export const blocksOf = (json, rows) => parseBlocks(json) || legacyBlocks(rows);

const fmtSecondsText = (seconds) => fmtSeconds(seconds);
const fmtSeconds = (seconds) => (seconds % 60 === 0 ? `${seconds / 60}'` : seconds >= 60 ? `${Math.floor(seconds / 60)}'${String(seconds % 60).padStart(2, '0')}"` : `${seconds}"`);

// titolo del blocco, es. "EMOM 12' · ogni 1'", "AMRAP 20'", "For Time · 3 giri · cap 25'"
export function blockTitle(block) {
  const label = BLOCK_TYPES.find((type) => type.key === block.tipo)?.short || 'Circuito';
  if (block.tipo === 'emom') return `${label} ${block.minuti}'${block.ogni && block.ogni !== 60 ? ` · ogni ${fmtSeconds(block.ogni)}` : ''}`;
  if (block.tipo === 'amrap') return `${label} ${block.minuti}'`;
  if (block.tipo === 'fortime') return `${label}${block.giri > 1 ? ` · ${block.giri} giri` : ''}${block.cap ? ` · cap ${block.cap}'` : ''}`;
  if (block.tipo === 'intervalli') return `${label} · ${block.giri} ${block.giri === 1 ? 'giro' : 'giri'} · ${fmtSeconds(block.lavoro || 30)} lavoro / ${block.pausa ? fmtSeconds(block.pausa) : '0"'} pausa`;
  if (block.tipo === 'scala') {
    const rounds = (block.esercizi || []).length;
    return `${label}${rounds ? ` · ${rounds} ${rounds === 1 ? 'giro' : 'giri'}` : ''}${block.cap ? ` · cap ${block.cap}'` : ''}`;
  }
  return block.giri > 1 ? `${label} · ${block.giri} giri` : `${label} · 1 giro`;
}

// solo la quantita', es. "12 rip", "15 kcal", "100 m"
export const amountText = (exercise) => (exercise?.amount ? `${exercise.amount} ${exercise.unit === 'ripetizioni' ? 'rip' : SUFFIX[exercise.unit]}` : '');

export const exerciseText = (exercise) => {
  const amount = exercise.amount ? `${exercise.amount}${exercise.unit === 'ripetizioni' ? '' : ` ${SUFFIX[exercise.unit]}`}` : '';
  return [amount, exercise.nome].filter(Boolean).join(' ');
};

// scala crescente: "dal giro 3 · 3 volte su 11" per l'esercizio di indice 2
export const ladderText = (block, index) => {
  const n = (block?.esercizi || []).length;
  if (block?.tipo !== 'scala' || !n) return '';
  const times = n - index;
  return `${index === 0 ? 'da subito' : `dal giro ${index + 1}`} · ${times} ${times === 1 ? 'volta' : 'volte'}`;
};

export const restText = (seconds) => (seconds ? `Recupero ${fmtSeconds(seconds)}` : '');

// intervalli: (lavoro + pausa) per ogni esercizio di ogni giro (il recupero del blocco si aggiunge dopo, come per gli altri)
export function intervalSeconds(block) {
  const n = block.esercizi?.length || 0;
  return n ? block.giri * n * ((block.lavoro || 30) + (block.pausa || 0)) : 0;
}

// minuti di un blocco (EMOM/AMRAP/cap esatti, circuiti stimati dagli esercizi) + il suo recupero; null se non stimabile
function blockMinutes(block) {
  let minutes;
  if (block.tipo === 'emom' || block.tipo === 'amrap') minutes = block.minuti || 0;
  else if ((block.tipo === 'fortime' || block.tipo === 'scala') && block.cap) minutes = block.cap;
  else if (block.tipo === 'scala' && block.esercizi.length) {
    const n = block.esercizi.length;
    minutes = block.esercizi.reduce((sum, exercise, index) => sum + (n - index) * functionalExerciseSeconds(exercise), 0) / 60;
  }
  else if (block.tipo === 'intervalli') minutes = intervalSeconds(block) / 60;
  // circuito / For Time senza limite: stima da ripetizioni, metri, calorie e minuti degli esercizi
  else if (block.esercizi.length) minutes = ((block.giri || 1) * block.esercizi.reduce((sum, exercise) => sum + functionalExerciseSeconds(exercise), 0)) / 60;
  else return null;
  return minutes + (block.recupero || 0) / 60;
}

// durata stimata dei blocchi in minuti; un gruppo conta le sue ripetizioni e i recuperi tra una e l'altra
export function blocksMinutes(blocks) {
  let total = 0;
  for (const segment of blockSegments(blocks)) {
    let once = 0;
    for (const { block } of segment.blocchi) {
      const minutes = blockMinutes(block);
      if (minutes === null) return null;
      once += minutes;
    }
    const rounds = segment.gruppo ? Math.max(1, segment.gruppo.giri || 1) : 1;
    total += once * rounds + (segment.gruppo ? ((rounds - 1) * (segment.gruppo.recupero || 0)) / 60 : 0);
  }
  return total ? Math.round(total) : null;
}
