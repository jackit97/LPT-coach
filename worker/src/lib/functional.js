// Allenamento funzionale a blocchi (uguale in app e worker: app/utils/functional.js = worker/src/lib/functional.js).
// Ogni allenamento ha uno o piu' blocchi, come nei WOD Hyrox/CrossFit:
//   circuito: la sequenza di esercizi ripetuta N giri
//   emom:     ogni X secondi (di solito 1 minuto) si fa l'esercizio successivo, per M minuti in tutto
//   amrap:    piu' giri possibili della sequenza in M minuti
//   fortime:  N giri il prima possibile, con un tempo limite (cap) facoltativo
//   intervalli: ogni esercizio per X secondi di lavoro e Y di pausa, N giri (stile Tabata)
// Gli esercizi vengono anche "appiattiti" nella tabella esercizi (statistiche, compatibilita'), con serie = giri del blocco.

export const BLOCK_TYPES = [
  { key: 'circuito', label: 'Circuito', short: 'Circuito', hint: 'La sequenza di esercizi ripetuta per un numero di giri.' },
  { key: 'emom', label: 'EMOM', short: 'EMOM', hint: 'Ogni minuto (o l\'intervallo scelto) parte l\'esercizio successivo: il tempo che avanza è recupero.' },
  { key: 'amrap', label: 'AMRAP', short: 'AMRAP', hint: 'Più giri possibili della sequenza nel tempo indicato.' },
  { key: 'fortime', label: 'For Time', short: 'For Time', hint: 'I giri indicati il più velocemente possibile, entro il tempo limite.' },
  { key: 'intervalli', label: 'Intervalli', short: 'Intervalli', hint: 'Ogni esercizio a tempo: lavoro e pausa fissi (es. 30" + 10"), per i giri indicati. Stile Tabata.' },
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
      cap: tipo === 'fortime' ? int(block?.cap, 1, 180, null) : null,
      recupero: int(block?.recupero, 0, 1800, 0),
      // intervalli: secondi di lavoro per esercizio e di pausa tra un esercizio e l'altro
      lavoro: tipo === 'intervalli' ? int(block?.lavoro, 5, 600, 30) : null,
      pausa: tipo === 'intervalli' ? int(block?.pausa, 0, 600, 10) : null,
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
  }).filter((block) => block.esercizi.length);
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
    serie: block.giri || 1,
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

const fmtSeconds = (seconds) => (seconds % 60 === 0 ? `${seconds / 60}'` : seconds >= 60 ? `${Math.floor(seconds / 60)}'${String(seconds % 60).padStart(2, '0')}"` : `${seconds}"`);

// titolo del blocco, es. "EMOM 12' · ogni 1'", "AMRAP 20'", "For Time · 3 giri · cap 25'"
export function blockTitle(block) {
  const label = BLOCK_TYPES.find((type) => type.key === block.tipo)?.short || 'Circuito';
  if (block.tipo === 'emom') return `${label} ${block.minuti}'${block.ogni && block.ogni !== 60 ? ` · ogni ${fmtSeconds(block.ogni)}` : ''}`;
  if (block.tipo === 'amrap') return `${label} ${block.minuti}'`;
  if (block.tipo === 'fortime') return `${label}${block.giri > 1 ? ` · ${block.giri} giri` : ''}${block.cap ? ` · cap ${block.cap}'` : ''}`;
  if (block.tipo === 'intervalli') return `${label} · ${block.giri} ${block.giri === 1 ? 'giro' : 'giri'} · ${fmtSeconds(block.lavoro || 30)} lavoro / ${block.pausa ? fmtSeconds(block.pausa) : '0"'} pausa`;
  return block.giri > 1 ? `${label} · ${block.giri} giri` : `${label} · 1 giro`;
}

// solo la quantita', es. "12 rip", "15 kcal", "100 m"
export const amountText = (exercise) => (exercise?.amount ? `${exercise.amount} ${exercise.unit === 'ripetizioni' ? 'rip' : SUFFIX[exercise.unit]}` : '');

export const exerciseText = (exercise) => {
  const amount = exercise.amount ? `${exercise.amount}${exercise.unit === 'ripetizioni' ? '' : ` ${SUFFIX[exercise.unit]}`}` : '';
  return [amount, exercise.nome].filter(Boolean).join(' ');
};

export const restText = (seconds) => (seconds ? `Recupero ${fmtSeconds(seconds)}` : '');

// intervalli: (lavoro + pausa) per ogni esercizio di ogni giro (il recupero del blocco si aggiunge dopo, come per gli altri)
export function intervalSeconds(block) {
  const n = block.esercizi?.length || 0;
  return n ? block.giri * n * ((block.lavoro || 30) + (block.pausa || 0)) : 0;
}

// durata stimata dei blocchi a tempo (EMOM/AMRAP/cap) + recuperi, in minuti; null se non stimabile
export function blocksMinutes(blocks) {
  let total = 0;
  for (const block of blocks) {
    if (block.tipo === 'emom' || block.tipo === 'amrap') total += block.minuti || 0;
    else if (block.tipo === 'fortime' && block.cap) total += block.cap;
    else if (block.tipo === 'intervalli') total += intervalSeconds(block) / 60;
    // circuito fatto solo di esercizi a minuti (es. 5' di riscaldamento): durata nota
    else if (block.esercizi.length && block.esercizi.every((exercise) => exercise.unit === 'minuti' && Number(String(exercise.amount).replace(',', '.')) > 0)) {
      total += (block.giri || 1) * block.esercizi.reduce((sum, exercise) => sum + Number(String(exercise.amount).replace(',', '.')), 0);
    } else return null;
    total += (block.recupero || 0) / 60;
  }
  return total ? Math.round(total) : null;
}
