import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, TextInput, Alert } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { colors, spacing, radius, typography, workoutTypeColors, statusColors } from '../theme';
import RpeSelector from '../components/RpeSelector';
import ExerciseSheet from '../components/ExerciseSheet';
import ZoneChip from '../components/ZoneChip';
import SupersetTag, { inSuperset, renderWithSupersets } from '../components/SupersetTag';
import { Ionicons } from '@expo/vector-icons';
import { ZONE_COLORS, sportInfo, formatHMS, formatKm, performanceStatus, parseTimeValue } from '../utils/endurance';

// ---- testo delle fasi endurance ----
// Nel formato a blocchi (con sottofasi) metri e durata del blocco sono TOTALI, cioe' gia' moltiplicati per le ripetizioni.
const fmtDist = (meters) => (meters >= 1000 ? `${(meters / 1000).toFixed(2).replace(/0$/, '').replace(/\.0$/, '').replace('.', ',')} km` : `${Math.round(meters)} m`);
const shortClock = (seconds) => {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const isTimeUnit = (unit) => unit === 'mm:ss' || unit === 'hh:mm:ss';
// metri stimati (parti a tempo): arrotondati per difetto, senza tilde (1,45 km -> 1,4 km; 723 m -> 720 m)
const floorDist = (meters) => (meters >= 1000
  ? `${(Math.floor(meters / 100) / 10).toFixed(1).replace(/\.0$/, '').replace('.', ',')} km`
  : `${Math.floor(meters / 10) * 10} m`);
// una parte della ripetizione: "400 m", "1 km", "0:30", "1:00"
function piece(child) {
  const value = String(child.value ?? '').trim();
  if (value && child.unit === 'mt') return `${value} m`;
  if (value && child.unit === 'km') return fmtDist(Number(value.replace(',', '.')) * 1000);
  if (value && isTimeUnit(child.unit)) return shortClock(parseTimeValue(value));
  if (child.meters) return fmtDist(Number(child.meters));
  return child.duration || 'libera';
}
const isDistanceUnit = (unit) => unit === 'mt' || unit === 'km';
// Riepilogo minimal del blocco: "8 x (400 m + 0:30) · 3,2 km · 19:50", "3 x 200 m · 600 m · 3:15", "1,4 km · 10:00"
function blockSummary(step) {
  const reps = Math.max(1, Number(step.repeats) || 1);
  const children = step.children || [];
  // vecchio formato senza sottofasi: durata/metri sono della singola ripetizione
  if (!children.length) return `${reps} x ${step.meters ? fmtDist(Number(step.meters)) : (step.duration || 'durata libera')}`;
  const totalMeters = Number(step.meters) || 0;
  const totalSeconds = step.duration ? parseTimeValue(step.duration) : 0;
  const allDistance = children.every((child) => isDistanceUnit(child.unit));
  // i metri delle parti a tempo sono stimati dal passo della zona: per difetto
  const total = totalMeters > 0 ? (allDistance ? fmtDist(totalMeters) : floorDist(totalMeters)) : null;
  const parts = [];
  if (reps > 1 || children.length > 1) {
    const single = allDistance
      ? fmtDist(children.reduce((sum, child) => sum + (Number(child.meters) || 0), 0) || totalMeters / reps)
      : children.length === 1 ? piece(children[0]) : `(${children.map(piece).join(' + ')})`;
    parts.push(reps > 1 ? `${reps} x ${single}` : single);
  }
  if (total) parts.push(total);
  if (totalSeconds > 0) parts.push(shortClock(totalSeconds));
  return parts.filter(Boolean).join(' · ') || 'durata libera';
}
function childSummary(child) {
  const value = String(child.value ?? '').trim();
  if (value && child.unit === 'mt') return `${value} m`;
  if (value && child.unit === 'km') return `${value.replace('.', ',')} km`;
  if (value && isTimeUnit(child.unit)) return `${shortClock(parseTimeValue(value))} min`;
  if (child.meters) return fmtDist(Number(child.meters));
  return child.duration || 'durata libera';
}
import LoadChart from '../components/LoadChart';
import ActivityCharts, { ZoneBars, LapsTable, fmtClock } from '../components/ActivityCharts';
import StrengthAnalysis, { WatchSetsTable } from '../components/StrengthAnalysis';
import ChatThread from '../components/ChatThread';
import DateField from '../components/DateField';
import { parseBlocks, blockTitle, amountText, restText, blockSegments, groupTitle, ladderText } from '../utils/functional';
import TypeIcon from '../components/TypeIcon';

const SENSAZIONI = ['ottimo', 'buono', 'normale', 'difficile', 'pessimo'];
const TRIMP_METHODS = { fc: 'dalla frequenza cardiaca media', fc_campioni: 'dal tempo reale in ogni zona FC', rpe: 'da RPE percepito', pianificato: 'dal pianificato sulla durata reale', stima: 'stimato' };

// record: distanza e tempo leggibili ("1 km", "Mezza maratona", "3:42", "1:32:10")
const recordDistance = (m) => ({ 21097: 'Mezza maratona', 42195: 'Maratona' }[m] || (m >= 1000 ? `${String(m / 1000).replace('.', ',')} km` : `${m} m`));
const recordClock = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

// Passo / velocita' medi da secondi e metri: corsa (e altri) min/km, bici km/h, nuoto /100 m
function paceText(seconds, meters, sport) {
  const s = Number(seconds) || 0;
  const m = Number(meters) || 0;
  if (s <= 0 || m <= 0) return null;
  if (sport === 'ciclismo') return `${((m / 1000) / (s / 3600)).toFixed(1).replace('.', ',')} km/h`;
  const per = sport === 'nuoto' ? 100 : 1000;
  const total = Math.round((s / m) * per);
  if (!Number.isFinite(total) || total <= 0 || total > 99 * 60) return null;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} ${sport === 'nuoto' ? '/100 m' : '/km'}`;
}
const paceLabel = (sport) => (sport === 'ciclismo' ? 'Velocità media' : 'Passo medio');

// Dettaglio carico (CoachPeaking): confronto tra allenamento assegnato ed eseguito.
function LoadDetail({ load, sport }) {
  if (!load) return null;
  const plannedPace = paceText(load.secondi_pianificati, load.metri_pianificati, sport);
  const donePace = paceText(load.secondi_eseguiti, load.metri_eseguiti, sport);
  const rows = [
    { label: 'Tempo', planned: load.secondi_pianificati ? formatHMS(load.secondi_pianificati) : '—', done: load.secondi_eseguiti ? formatHMS(load.secondi_eseguiti) : '—', pct: load.secondi_pianificati ? load.secondi_eseguiti / load.secondi_pianificati : null },
    { label: 'Distanza', planned: load.metri_pianificati ? formatKm(load.metri_pianificati, 2) : '—', done: load.metri_eseguiti ? formatKm(load.metri_eseguiti, 2) : '—', pct: load.metri_pianificati ? load.metri_eseguiti / load.metri_pianificati : null },
    ...(plannedPace || donePace ? [{ label: paceLabel(sport), planned: plannedPace || '—', done: donePace || '—', pct: null }] : []),
    { label: 'TRIMP', planned: load.trimp_pianificato || '—', done: load.trimp_eseguito || '—', pct: load.trimp_pianificato ? load.trimp_eseguito / load.trimp_pianificato : null },
  ];
  return (
    <View style={styles.loadCard}>
      <Text style={typography.h3}>Dettaglio carico</Text>
      <View style={styles.loadHeaderRow}>
        <Text style={[styles.loadCell, styles.loadHead, { flex: 1.2 }]} />
        <Text style={[styles.loadCell, styles.loadHead]}>Assegnato</Text>
        <Text style={[styles.loadCell, styles.loadHead]}>Eseguito</Text>
        <Text style={[styles.loadCell, styles.loadHead]}>%</Text>
      </View>
      {rows.map((row) => (
        <View key={row.label} style={styles.loadRow}>
          <Text style={[styles.loadCell, { flex: 1.2, fontWeight: '700' }]}>{row.label}</Text>
          <Text style={styles.loadCell}>{row.planned}</Text>
          <Text style={[styles.loadCell, { fontWeight: '800' }]}>{row.done}</Text>
          <Text style={[styles.loadCell, { color: row.pct === null ? colors.textMuted : row.pct < 0.7 ? colors.warning : colors.success, fontWeight: '800' }]}>
            {row.pct === null || !row.done || row.done === '—' ? '—' : `${Math.round(row.pct * 100)}%`}
          </Text>
        </View>
      ))}
      {!!load.trimp_metodo && <Text style={styles.loadNote}>TRIMP eseguito {TRIMP_METHODS[load.trimp_metodo] || ''}</Text>}
    </View>
  );
}

const isoAdd = (iso, days) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

// Impatto della seduta su carico acuto, cronico e performance (stesso grafico della home, centrato sul giorno)
function LoadImpact({ workout }) {
  const [data, setData] = useState(null);
  const day = String(workout.data).slice(0, 10);
  useFocusEffect(useCallback(() => {
    let active = true;
    api.get('/endurance/load', { params: { utenteId: workout.utenteid, from: isoAdd(day, -55), to: isoAdd(day, 14) } })
      .then(({ data: result }) => { if (active) setData(result); })
      .catch(() => { if (active) setData(null); });
    return () => { active = false; };
  }, [workout.utenteid, day]));
  if (!data?.series?.length) return null;
  const point = data.series.find((p) => p.data === day);
  const before = data.series.find((p) => p.data === isoAdd(day, -1));
  if (!point) return null;
  const trimp = workout.load?.trimp_eseguito || workout.load?.trimp_pianificato || 0;
  const delta = (key) => (before ? point[key] - before[key] : 0);
  const fmtDelta = (value) => `${value >= 0 ? '+' : ''}${Math.round(value)}`;
  const status = performanceStatus(point.performance);
  const cards = [
    { label: workout.load?.trimp_eseguito ? 'TRIMP seduta' : 'TRIMP previsto', value: trimp, color: colors.text, hint: workout.load?.trimp_eseguito ? 'carico di questo allenamento' : 'non ancora svolto' },
    { label: 'Carico acuto', value: Math.round(point.acuto), color: '#2563eb', hint: `${fmtDelta(delta('acuto'))} rispetto al giorno prima` },
    { label: 'Carico cronico', value: Math.round(point.cronico), color: '#c026d3', hint: `${fmtDelta(delta('cronico'))} rispetto al giorno prima` },
    { label: 'Performance', value: `${point.performance > 0 ? '+' : ''}${Math.round(point.performance)}`, color: status.color, hint: status.label },
  ];
  return (
    <View style={styles.chartSection}>
      <Text style={typography.h3}>Impatto sul carico</Text>
      <Text style={styles.loadNote}>Valori a fine giornata del {day.split('-').reverse().slice(0, 2).join('/')}{point.proiezione ? ' (proiezione sul pianificato)' : ''}</Text>
      <View style={styles.impactGrid}>
        {cards.map((card) => (
          <View key={card.label} style={styles.impactCard}>
            <Text style={styles.impactLabel}>{card.label}</Text>
            <Text style={[styles.impactValue, { color: card.color }]}>{card.value}</Text>
            <Text style={styles.impactHint}>{card.hint}</Text>
          </View>
        ))}
      </View>
      <View style={{ marginTop: spacing.sm }}>
        <LoadChart series={data.series} height={150} markerDate={day} markerLabel="allenamento" />
      </View>
    </View>
  );
}

function formatDuration(workout) {
  const seconds = Number(workout.durata_secondi ?? (Number(workout.durata_minuti) || 0) * 60);
  if (!seconds) return 'durata libera';
  return `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
}

function durationFromSteps(steps) {
  const parse = (value) => { const parts = String(value || '').split(':').map(Number); if (!parts.every(Number.isFinite)) return 0; if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]; return parts.length === 2 ? parts[0] * 60 + parts[1] : 0; };
  return steps.reduce((total, step) => total + parse(step.duration), 0);
}

// titolo di sezione (scheda scritta nell'app / dati dell'orologio)
function SectionHeading({ icon, title, subtitle }) {
  return (
    <View style={styles.sectionHeading}>
      <View style={styles.sectionHeadingIcon}><Ionicons name={icon} size={16} color={colors.primary} /></View>
      <View style={{ flex: 1 }}>
        <Text style={styles.sectionHeadingTitle}>{title}</Text>
        {!!subtitle && <Text style={styles.sectionHeadingSub}>{subtitle}</Text>}
      </View>
    </View>
  );
}

export default function WorkoutDetailScreen({ route, navigation }) {
  const { workoutId } = route.params;
  const { user, isCoach } = useAuth();
  const [workout, setWorkout] = useState(null);
  // tendine delle zone (passo, velocita', FC) aperte tutte insieme dal pulsante in "Dettagli sessione"
  const [showZones, setShowZones] = useState(false);
  const [loading, setLoading] = useState(true);

  const [rpe, setRpe] = useState('');
  const [sensazione, setSensazione] = useState('');
  const [durataEffettiva, setDurataEffettiva] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/calendar/${workoutId}`);
      setWorkout(data);
      if (data.feedback) {
        setRpe(data.feedback.rpe ? String(data.feedback.rpe) : '');
        setSensazione(data.feedback.sensazione ?? '');
        setDurataEffettiva(String(data.feedback.durata_effettiva_minuti ?? ''));
        setNote(data.feedback.note ?? '');
      }
    } catch (e) {
      Alert.alert('Errore', 'Impossibile caricare il workout');
    } finally {
      setLoading(false);
    }
  }, [workoutId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Descrizione sotto il titolo (come su Garmin Connect / Strava): atleta sui propri allenamenti, coach su quelli dei suoi atleti
  const [editingDesc, setEditingDesc] = useState(null);
  const [savingDesc, setSavingDesc] = useState(false);
  const saveDescription = async () => {
    setSavingDesc(true);
    try {
      const { data } = await api.put(`/calendar/${workoutId}/descrizione-attivita`, { testo: editingDesc });
      setWorkout((current) => ({ ...current, descrizione_attivita: data.descrizione_attivita }));
      setEditingDesc(null);
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile salvare la descrizione');
    } finally {
      setSavingDesc(false);
    }
  };

  // Garmin Connect: invio dell'allenamento al calendario Garmin (da oggi a 7 giorni)
  const [garmin, setGarmin] = useState(null);
  const [sendingGarmin, setSendingGarmin] = useState(false);
  const athleteOfWorkout = workout?.utenteid;
  React.useEffect(() => {
    if (!athleteOfWorkout || workout?.external_provider) return;
    let active = true;
    api.get('/garmin/status', isCoach ? { params: { utenteId: athleteOfWorkout } } : undefined)
      .then(({ data }) => { if (active) setGarmin(data); })
      .catch(() => {});
    return () => { active = false; };
  }, [athleteOfWorkout, isCoach, workout?.external_provider]);
  // invio di questo solo allenamento a Garmin, nel giorno scelto (anche oggi): se il giorno e' diverso
  // l'allenamento viene spostato anche nell'app, cosi' l'attivita' svolta si unisce a quello giusto
  const [garminDay, setGarminDay] = useState(null);
  const sendToGarminOn = async (day) => {
    if (day === String(workout?.data || '').slice(0, 10)) { setGarminDay(null); return sendToGarmin(); }
    setSendingGarmin(true);
    try {
      const { data } = await api.put(`/calendar/${workoutId}/sposta`, { data: day });
      setGarminDay(null);
      await load();
      const { data: status } = await api.get('/garmin/status', isCoach ? { params: { utenteId: athleteOfWorkout } } : undefined);
      setGarmin(status);
      const label = new Date(`${day}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
      Alert.alert('Garmin', [`Allenamento programmato per ${label}.`, data?.garmin].filter(Boolean).join('\n\n'));
    } catch (e) {
      Alert.alert('Garmin', e?.response?.data?.message || 'Invio a Garmin non riuscito');
    } finally {
      setSendingGarmin(false);
    }
  };
  const sendToGarmin = async () => {
    setSendingGarmin(true);
    try {
      const { data } = await api.post('/garmin/sync', { workoutId }, isCoach ? { params: { utenteId: athleteOfWorkout } } : undefined);
      Alert.alert('Garmin', data.message || 'Allenamento inviato a Garmin');
      const { data: status } = await api.get('/garmin/status', isCoach ? { params: { utenteId: athleteOfWorkout } } : undefined);
      setGarmin(status);
    } catch (e) {
      Alert.alert('Garmin', e?.response?.data?.message || 'Invio a Garmin non riuscito');
    } finally {
      setSendingGarmin(false);
    }
  };

  // Attivita' importata (Strava/Garmin/file) da associare a mano all'allenamento programmato
  const [mergeList, setMergeList] = useState(null); // null = chiuso, [] = nessun candidato
  const [merging, setMerging] = useState(false);
  const openMerge = async () => {
    setMerging(true);
    try {
      const { data } = await api.get(`/calendar/${workoutId}/associabili`);
      setMergeList(data || []);
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile caricare gli allenamenti programmati');
    } finally {
      setMerging(false);
    }
  };
  // conferma dentro la pagina (i popup di conferma del browser non sempre compaiono nella app installata)
  const [mergeTarget, setMergeTarget] = useState(null);
  const confirmMerge = async () => {
    if (!mergeTarget) return;
    setMerging(true);
    try {
      const { data } = await api.post(`/calendar/${workoutId}/associa`, { plannedId: mergeTarget.workout_id });
      setMergeList(null);
      setMergeTarget(null);
      navigation.replace('WorkoutDetail', { ...(route.params || {}), workoutId: data.workout_id });
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Associazione non riuscita');
    } finally {
      setMerging(false);
    }
  };

  // Record personali battuti in questo allenamento (coppa in cima al dettaglio)
  const [newRecords, setNewRecords] = useState([]);
  const recordsFor = workout?.stato === 'completato' && workout?.external_provider && ['corsa', 'ciclismo', 'nuoto'].includes(workout?.sport)
    ? workout.workout_id : null;
  React.useEffect(() => {
    if (!recordsFor) { setNewRecords([]); return undefined; }
    let alive = true;
    api.get(`/zones/records/workout/${recordsFor}`)
      .then(({ data }) => alive && setNewRecords(Array.isArray(data?.records) ? data.records : []))
      .catch(() => alive && setNewRecords([]));
    return () => { alive = false; };
  }, [recordsFor]);

  // Scollega l'attivita' dell'orologio unita a questo allenamento programmato (conferma dentro la pagina:
  // nella PWA installata le finestre di conferma del browser non funzionano)
  const [unlinkAsk, setUnlinkAsk] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [unlinkDone, setUnlinkDone] = useState(null); // id dell'attivita' separata
  const unlinkActivity = async () => {
    setUnlinking(true);
    try {
      const { data } = await api.post(`/calendar/${workoutId}/scollega`);
      setUnlinkAsk(false);
      setUnlinkDone(data?.activityId || null);
      await load();
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile scollegare l\'attività');
    } finally {
      setUnlinking(false);
    }
  };

  // Spostamento a un altro giorno (anche dall'atleta, es. allenamento saltato da recuperare)
  const [moveDate, setMoveDate] = useState(null);
  const [moving, setMoving] = useState(false);
  const moveWorkout = async () => {
    if (!moveDate) return;
    setMoving(true);
    try {
      const { data } = await api.put(`/calendar/${workoutId}/sposta`, { data: moveDate });
      const day = new Date(`${moveDate}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
      setMoveDate(null);
      await load();
      if (garmin?.connected) api.get('/garmin/status', isCoach ? { params: { utenteId: athleteOfWorkout } } : undefined).then(({ data: status }) => setGarmin(status)).catch(() => {});
      Alert.alert('Allenamento spostato', [`Ora è in programma ${day}.`, !isCoach ? 'Il coach riceve una notifica.' : null, data?.garmin].filter(Boolean).join('\n\n'));
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile spostare l\'allenamento');
    } finally {
      setMoving(false);
    }
  };

  // durata scritta come minuti ("45") o minuti e secondi ("24.05", "24:05", "24'05\"", "24,05") -> minuti interi
  const durationMinutes = (value) => {
    const text = String(value || '').trim();
    if (!text) return null;
    const parts = text.match(/^(\d{1,4})\s*(?:[.,:']\s*(\d{1,2})\s*["”]?)?\s*$/);
    if (!parts) return NaN;
    const minutes = Number(parts[1]) + (parts[2] ? Number(parts[2]) / 60 : 0);
    return Math.max(0, Math.round(minutes));
  };

  const submitFeedback = async (completato) => {
    const minutes = durationMinutes(durataEffettiva);
    if (Number.isNaN(minutes)) {
      Alert.alert('Durata non valida', 'Scrivi i minuti (es. 45) oppure minuti e secondi (es. 24:05).');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/calendar/${workoutId}/feedback`, {
        completato,
        rpe: rpe ? Number(rpe) : null,
        sensazione: sensazione || null,
        durataEffettivaMinuti: minutes,
        note: note || null,
      });
      await load();
      // completato: invito (dentro la pagina) a mandare il report al coach, per ogni tipo di allenamento
      if (completato && !isCoach) setSuggestReport(true);
      else Alert.alert('Fatto', 'Feedback salvato');
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile salvare il feedback');
    } finally {
      setSaving(false);
    }
  };

  // Report per il coach: feedback, note, dati dell'attivita' e (forza) dubbi e video di esecuzione di ogni esercizio
  const [sendingReport, setSendingReport] = useState(false);
  const [suggestReport, setSuggestReport] = useState(false);
  const sendReport = async () => {
    setSendingReport(true);
    try {
      await api.post('/reports', { workoutId });
      await load();
      setSuggestReport(false);
      Alert.alert('Report inviato', 'Il coach riceverà una notifica con il tuo feedback e le note.');
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile inviare il report');
    } finally {
      setSendingReport(false);
    }
  };

  const [openExercise, setOpenExercise] = useState(null);
  const [editingTitle, setEditingTitle] = useState(null);
  const [savingTitle, setSavingTitle] = useState(false);
  const onExerciseNoteSaved = (id, note) => {
    setWorkout((current) => ({ ...current, esercizi: current.esercizi.map((ex) => (ex.exercise_id === id ? { ...ex, note_atleta: note } : ex)) }));
  };
  // serie salvate: aggiorna l'esercizio e ricarica l'analisi
  const onSetsSaved = async (id, json) => {
    setWorkout((current) => ({ ...current, esercizi: current.esercizi.map((ex) => (ex.exercise_id === id ? { ...ex, serie_eseguite_json: json } : ex)) }));
    try {
      const { data } = await api.get(`/calendar/${workoutId}`);
      setWorkout((current) => ({ ...current, analisi_forza: data.analisi_forza, load: data.load }));
    } catch { /* l'analisi si aggiorna alla prossima apertura */ }
  };
  // aggiunge a questa scheda un esercizio saltato nella precedente
  const [recovering, setRecovering] = useState(null);
  const [recoverError, setRecoverError] = useState(null);
  const recoverExercise = async (exerciseId) => {
    setRecovering(exerciseId);
    setRecoverError(null);
    try {
      await api.post(`/calendar/${workoutId}/recupera`, { exerciseId });
      await load();
    } catch (e) {
      setRecoverError(e?.response?.data?.message || 'Non è stato possibile aggiungere l\'esercizio');
    } finally {
      setRecovering(null);
    }
  };
  const openExerciseById = (id) => { const ex = workout?.esercizi?.find((row) => row.exercise_id === id); if (ex) setOpenExercise(ex); };
  const onExecutionChange = (id, changes) => {
    setWorkout((current) => ({ ...current, esercizi: current.esercizi.map((ex) => (ex.exercise_id === id ? { ...ex, ...changes } : ex)) }));
    setOpenExercise((current) => (current && current.exercise_id === id ? { ...current, ...changes } : current));
  };
  const [librarySaved, setLibrarySaved] = useState(false);
  const [savingLibrary, setSavingLibrary] = useState(false);
  const saveToLibrary = async () => {
    setSavingLibrary(true);
    try {
      await api.post(`/workouts/templates/from-workout/${workoutId}`, {});
      setLibrarySaved(true);
      Alert.alert('Libreria', 'Allenamento salvato in libreria');
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile salvare in libreria');
    } finally {
      setSavingLibrary(false);
    }
  };

  // conferma nella pagina (nella PWA installata su Android window.confirm non compare)
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const deleteWorkout = () => { setDeleteError(null); setConfirmDelete(true); };
  const doDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try { await api.delete(`/calendar/${workoutId}`); navigation.goBack(); }
    catch (error) { setDeleteError(error?.response?.data?.message || 'Impossibile eliminare il workout'); }
    finally { setDeleting(false); }
  };
  const deleteText = () => {
    const imported = workout?.external_provider === 'file';
    const done = workout?.stato === 'completato';
    const day = String(workout?.data || '').slice(0, 10).split('-').reverse().slice(0, 2).join('/');
    if (imported) return 'Eliminare questa attività importata? Potrai ricaricare il file con ⤓ Importa.';
    if (done) return `Eliminare "${workout?.titolo}" e i dati registrati (feedback, serie, grafici)? L'operazione non si può annullare.`;
    if (workout?.schedaid) return `Tolgo solo l'allenamento del ${day}: gli altri giorni e le altre settimane della scheda restano in calendario. Per togliere un giorno della scheda in tutte le settimane usa «Modifica scheda».`;
    if (workout?.plan_assignment_id) return `Tolgo solo l'allenamento del ${day}: il resto del piano resta in calendario.`;
    return `Eliminare "${workout?.titolo}" dal calendario?`;
  };
  const deleteConfirmBox = confirmDelete && (
    <View style={styles.unlinkBox}>
      <Text style={styles.unlinkText}>{deleteText()}</Text>
      {!!deleteError && <Text style={[styles.unlinkText, { color: colors.danger }]}>{deleteError}</Text>}
      <View style={styles.unlinkRow}>
        <Pressable style={styles.unlinkCancel} onPress={() => setConfirmDelete(false)} disabled={deleting}><Text style={styles.unlinkCancelText}>Annulla</Text></Pressable>
        <Pressable style={[styles.unlinkConfirm, { backgroundColor: colors.danger }]} onPress={doDelete} disabled={deleting} accessibilityLabel="Conferma eliminazione">
          {deleting ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.unlinkConfirmText}>Elimina</Text>}
        </Pressable>
      </View>
    </View>
  );

  if (loading || !workout) {
    return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;
  }

  // il coach rinomina qualsiasi allenamento; l'atleta le proprie attivita' importate (nome spesso accorciato dall'orologio)
  const canRename = isCoach || !!workout.external_provider;
  const saveTitle = async () => {
    const titolo = String(editingTitle || '').trim();
    if (!titolo) return;
    setSavingTitle(true);
    try {
      const { data } = await api.put(`/calendar/${workoutId}/title`, { titolo });
      setWorkout((current) => ({ ...current, titolo: data.titolo }));
      setEditingTitle(null);
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile rinominare');
    } finally {
      setSavingTitle(false);
    }
  };

  const sport = sportInfo(workout.sport);
  const typeColor = sport?.color || workoutTypeColors[workout.tipo] || colors.primary;

  let structuredSteps = [];
  if (workout.endurance?.steps_json) {
    try { structuredSteps = JSON.parse(workout.endurance.steps_json); } catch { structuredSteps = []; }
  }
  const calculatedStepSeconds = durationFromSteps(structuredSteps);

  const exportFit = async () => {
    if (typeof window === 'undefined' || !window.document) return Alert.alert('Export FIT', 'Il download FIT è disponibile dalla versione web.');
    try {
      const response = await api.get(`/endurance/workouts/${workout.workout_id}/fit`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${String(workout.titolo || 'lpt-workout').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'lpt-workout'}.fit`;
      window.document.body.appendChild(link); link.click(); link.remove(); window.URL.revokeObjectURL(url);
    } catch (error) { Alert.alert('Errore', error?.response?.data?.message || 'Impossibile esportare il workout FIT'); }
  };

  const isoLocal = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const workoutDay = String(workout.data || '').slice(0, 10);
  const onGarmin = (garmin?.synced || []).some((row) => row.workout_id === workout.workout_id && !row.error);
  const garminWindow = onGarmin || (workoutDay >= isoLocal(new Date()) && workoutDay <= isoLocal(new Date(Date.now() + (garmin?.giorni || 7) * 86400000)));
  const canSendGarmin = Boolean(garmin?.connected) && !workout.external_provider && workout.stato !== 'completato' && workout.tipo !== 'riposo';
  const canMove = !workout.external_provider && workout.stato !== 'completato'
    && !['riposo', 'dieta', 'scadenza_dieta', 'scheda', 'scadenza_scheda', 'pagamento'].includes(workout.tipo);
  const skipped = workout.stato === 'saltato';
  // attivita' importata senza nulla di programmato dietro (stessa regola del calcolo del carico)
  const importedOnly = !!workout.external_provider && !workout.endurance_session_id && !workout.schedaid && !workout.plan_assignment_id
    && (workout.rpe_pianificato === null || workout.rpe_pianificato === undefined) && !workout.funzionale_json && !workout.endurance && !(workout.esercizi?.length > 0);

  // allenamento fatto con l'orologio su una scheda dell'app: prima quello scritto nell'app, poi i dati dell'orologio
  const appFirst = !!workout.external_provider && workout.tipo !== 'endurance' && workout.esercizi?.length > 0;
  const watchSets = Array.isArray(workout.streams?.sets) ? workout.streams.sets : [];
  // dati calcolati dall'attivita' anche quando l'orologio non li manda: passo medio da tempo e distanza
  // (tempo preciso dai campioni se ci sono), potenza e velocita' max dai campioni
  const watchStats = (() => {
    if (!workout?.external_provider) return [];
    const stats = [];
    const samples = workout.streams || {};
    const lastT = Array.isArray(samples.t) && samples.t.length ? Number(samples.t[samples.t.length - 1]) : 0;
    const seconds = lastT
      || (importedOnly || !workout.feedback?.durata_effettiva_minuti
        ? Number(workout.durata_secondi) || (Number(workout.durata_minuti) || 0) * 60
        : Number(workout.feedback.durata_effettiva_minuti) * 60);
    const meters = Number(workout.distance_km) * 1000;
    const pace = paceText(seconds, meters, workout.sport);
    if (pace) stats.push({ label: paceLabel(workout.sport), value: pace });
    const average = (list) => {
      const values = (Array.isArray(list) ? list : []).map(Number).filter((value) => Number.isFinite(value) && value > 0);
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    };
    const power = average(samples.pwr);
    if (power) stats.push({ label: 'Potenza media', value: `${Math.round(power)} W` });
    if (workout.sport === 'ciclismo' && meters > 0 && Array.isArray(samples.spd)) {
      const top = Math.max(0, ...samples.spd.map(Number).filter(Number.isFinite));
      if (top > 0) stats.push({ label: 'Velocità max', value: `${(top * 3.6).toFixed(1).replace('.', ',')} km/h` });
    }
    return stats;
  })();

  const activityBanner = (
    ['strava', 'file', 'garmin'].includes(workout.external_provider) && (
      <View style={[styles.stravaBanner, workout.external_provider !== 'strava' && styles.fileBanner]}>
        <View style={styles.stravaBannerHeader}>
          <Text style={{ fontSize: 18 }}>{workout.external_provider === 'strava' ? '⚡' : '⌚'}</Text>
          <View>
            <Text style={[styles.stravaBannerTitle, workout.external_provider !== 'strava' && { color: colors.primary }]}>
              {workout.external_provider === 'strava' ? 'Attività Strava sincronizzata' : workout.external_provider === 'garmin' ? 'Attività sincronizzata da Garmin Connect' : 'Attività importata da file'}
            </Text>
            {workout.external_provider === 'strava' && <Text style={styles.stravaBannerSubtitle}>ID attività: {workout.external_id}</Text>}
          </View>
        </View>
        <View style={styles.stravaMetricGrid}>
          {!!workout.distance_km && (
            <View style={styles.stravaMetricCard}>
              <Text style={styles.stravaMetricLabel}>Distanza</Text>
              <Text style={styles.stravaMetricValue}>{Number(workout.distance_km).toFixed(2)} km</Text>
            </View>
          )}
          {!!(workout.feedback?.durata_effettiva_minuti || workout.durata_secondi || workout.durata_minuti) && (
            <View style={styles.stravaMetricCard}>
              <Text style={styles.stravaMetricLabel}>Tempo</Text>
              {/* attivita' unita a un programmato: il tempo svolto e' nel feedback, la durata del workout e' quella pianificata */}
              <Text style={styles.stravaMetricValue}>{importedOnly || !workout.feedback?.durata_effettiva_minuti ? formatDuration(workout) : formatDuration({ durata_minuti: workout.feedback.durata_effettiva_minuti })}</Text>
            </View>
          )}
          {!!workout.avg_hr && (
            <View style={styles.stravaMetricCard}>
              <Text style={styles.stravaMetricLabel}>FC Media</Text>
              <Text style={styles.stravaMetricValue}>{workout.avg_hr} bpm</Text>
            </View>
          )}
          {!!workout.elev_gain_m && (
            <View style={styles.stravaMetricCard}>
              <Text style={styles.stravaMetricLabel}>Dislivello</Text>
              <Text style={styles.stravaMetricValue}>+{workout.elev_gain_m} m</Text>
            </View>
          )}
          {watchStats.map((stat) => (
            <View key={stat.label} style={styles.stravaMetricCard}>
              <Text style={styles.stravaMetricLabel}>{stat.label}</Text>
              <Text style={styles.stravaMetricValue}>{stat.value}</Text>
            </View>
          ))}
        </View>
        {/* attivita' unita a un allenamento programmato: si puo' separare se non corrispondono */}
        {!importedOnly && (
          unlinkAsk ? (
            <View style={styles.unlinkBox}>
              <Text style={styles.unlinkText}>
                L'attività {workout.external_provider === 'strava' ? 'Strava' : workout.external_provider === 'garmin' ? 'Garmin' : 'importata'} diventa un allenamento svolto a sé, con i suoi dati e il tracciato.
                Questo allenamento torna da fare; note e RPE scritti restano qui.
              </Text>
              <View style={styles.unlinkRow}>
                <Pressable style={styles.unlinkCancel} onPress={() => setUnlinkAsk(false)} disabled={unlinking}><Text style={styles.unlinkCancelText}>Annulla</Text></Pressable>
                <Pressable style={styles.unlinkConfirm} onPress={unlinkActivity} disabled={unlinking}>
                  {unlinking ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.unlinkConfirmText}>Sì, scollega</Text>}
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable style={styles.unlinkLink} onPress={() => setUnlinkAsk(true)} accessibilityLabel="Scollega l'attività da questo allenamento">
              <Ionicons name="unlink-outline" size={16} color={colors.textMuted} />
              <Text style={styles.unlinkLinkText}>Non è questo allenamento? Scollega l'attività</Text>
            </Pressable>
          )
        )}
      </View>
    )
  );
  // dopo lo scollegamento: avviso con il collegamento all'attivita' separata
  const unlinkedBanner = !!unlinkDone && !workout.external_provider && (
    <View style={styles.unlinkBox}>
      <Text style={styles.unlinkText}>Attività scollegata: ora è un allenamento svolto a sé nello stesso giorno del calendario.</Text>
      <View style={styles.unlinkRow}>
        <Pressable style={styles.unlinkCancel} onPress={() => setUnlinkDone(null)}><Text style={styles.unlinkCancelText}>Ok</Text></Pressable>
        <Pressable style={styles.unlinkConfirm} onPress={() => navigation.push('WorkoutDetail', { ...(route.params || {}), workoutId: unlinkDone })}>
          <Text style={styles.unlinkConfirmText}>Apri l'attività</Text>
        </Pressable>
      </View>
    </View>
  );

  const exercisesBlock = (
    workout.esercizi?.length > 0 && (() => {
      // riga di un esercizio (tocco: scheda con video, note, esecuzione)
      const renderExercise = (ex, exIndex, ss) => (
          <Pressable key={ex.exercise_id} style={({ pressed }) => [styles.exerciseRow, ss && inSuperset(ss.first), pressed && { opacity: 0.8 }]} onPress={() => setOpenExercise(ex)}>
            <View style={styles.exerciseHeader}>
              <SupersetTag info={ss} />
              <Text style={[styles.exerciseName, { flex: 1 }, ex.saltato === true && styles.exerciseNameSkipped]}>{ex.nome}</Text>
              {ex.saltato === true && <Text style={styles.skipChip}>Saltato</Text>}
              {!!ex.recupero_di && <Text style={styles.recoverChip}>Recupero</Text>}
              {/* video solo per gli allenamenti di pesistica/forza */}
              {!!ex.video_url && workout.tipo !== 'endurance' && (
                <View style={styles.playBadge}><Ionicons name="play" size={15} color="#fff" style={{ marginLeft: 2 }} /></View>
              )}
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </View>
            <Text style={styles.exerciseMeta}>
              {[ex._fText, workout.tipo !== 'funzionale' && ex.serie && `${ex.serie} serie`, ex.riscaldamento === true && '+1 riscaldamento', ex.ripetizioni && `${ex.ripetizioni} rip`, ex.carico, ex.recupero && `rec ${ex.recupero}`]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {!!ex.serie_eseguite_json && (() => { let list = []; try { list = JSON.parse(ex.serie_eseguite_json) || []; } catch { list = []; } return list.length ? (
              <Text style={styles.setsDone} numberOfLines={1}>✓ Fatte: {list.map((set) => `${set.reps ?? '—'}×${set.kg ?? 0}kg`).join(' · ')}</Text>
            ) : null; })()}
            {!!ex.note && <Text style={[styles.exerciseNote, workout.tipo !== 'endurance' && styles.gymNote]} numberOfLines={2}>{ex.note}</Text>}
            {!!ex.note_atleta && <Text style={styles.athleteNote} numberOfLines={1}>📝 {isCoach ? 'Nota atleta' : 'La mia nota'}: {ex.note_atleta}</Text>}
            {(!!ex.esecuzione_video_url || !!ex.esecuzione_dubbi) && (
              <View style={styles.execChips}>
                {!!ex.esecuzione_video_url && <Text style={styles.execChip}>🎥 Video esecuzione</Text>}
                {!!ex.esecuzione_dubbi && <Text style={[styles.execChip, styles.execChipDoubt]} numberOfLines={1}>❓ {ex.esecuzione_dubbi}</Text>}
              </View>
            )}
          </Pressable>
      );
      const functionalBlocks = workout.tipo === 'funzionale' ? parseBlocks(workout.funzionale_json) : null;
      if (functionalBlocks) {
        // funzionale a blocchi: gli esercizi in tabella sono nello stesso ordine dei blocchi
        let offset = 0;
        return (
          <View style={styles.section}>
            <Text style={typography.h3}>Blocchi</Text>
            {blockSegments(functionalBlocks).map((segment, segmentIndex) => {
              const renderBlock = ({ block, index: blockIndex }) => {
                const rows = workout.esercizi.slice(offset, offset + block.esercizi.length);
                offset += block.esercizi.length;
                const hint = { circuito: 'esercizi in sequenza', emom: block.esercizi.length > 1 ? 'un esercizio per intervallo, a rotazione' : 'all\'inizio di ogni intervallo', amrap: 'più giri possibili', fortime: 'il più veloce possibile', scala: 'a ogni giro si aggiunge un esercizio' }[block.tipo];
                return (
                  <View key={blockIndex} style={styles.fBlock}>
                    <View style={styles.circuitBox}>
                      <View style={styles.fBadge}><Text style={styles.fBadgeText}>{String.fromCharCode(65 + blockIndex)}</Text></View>
                      <Text style={[styles.circuitText, { flexShrink: 1 }]}>{blockTitle(block)}</Text>
                      {!!hint && <Text style={styles.circuitHint}>{hint}</Text>}
                    </View>
                    {!!block.nome && <Text style={styles.fBlockName}>{block.nome}</Text>}
                    {rows.map((ex, index) => renderExercise({ ...ex, carico: null, ripetizioni: null, _fText: [amountText(block.esercizi[index] || {}), ladderText(block, index)].filter(Boolean).join(' · ') }, index, null))}
                    {!!block.recupero && <Text style={styles.fRest}>⏸ {restText(block.recupero)}</Text>}
                  </View>
                );
              };
              if (!segment.gruppo) return renderBlock(segment.blocchi[0]);
              // gruppo ripetuto: i suoi blocchi dentro un riquadro "Ripeti N volte"
              return (
                <View key={`g${segmentIndex}`} style={styles.fGroup}>
                  <View style={styles.fGroupHead}>
                    <Text style={styles.fGroupTimes}>{segment.gruppo.giri}×</Text>
                    <Text style={styles.fGroupTitle}>{groupTitle(segment.gruppo)}</Text>
                  </View>
                  {segment.blocchi.map(renderBlock)}
                </View>
              );
            })}
          </View>
        );
      }
      return (
        <View style={styles.section}>
          <Text style={typography.h3}>{workout.tipo === 'funzionale' ? 'Circuito' : 'Esercizi'}</Text>
          {workout.tipo === 'funzionale' && (() => {
            const rounds = Math.max(1, ...workout.esercizi.map((ex) => Number(ex.serie) || 1));
            return <View style={styles.circuitBox}>
              <Ionicons name="repeat" size={18} color={colors.primary} />
              <Text style={styles.circuitText}>{rounds > 1 ? `Ripeti il circuito ${rounds} volte` : 'Circuito da fare 1 volta'}</Text>
              <Text style={styles.circuitHint}>esercizi in sequenza</Text>
            </View>;
          })()}
          {renderWithSupersets(workout.esercizi, renderExercise)}
        </View>
      );
    })()
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: spacing.lg }}>
      <View style={[styles.typeTag, { backgroundColor: typeColor + '1A', borderColor: typeColor }]}>
        <TypeIcon kind={sport?.key || workout.tipo} size={13} color={typeColor} />
        <Text style={[styles.typeTagText, { color: typeColor }]}>{sport ? sport.label.toUpperCase() : workout.tipo?.toUpperCase()}</Text>
      </View>

      {editingTitle !== null ? (
        <View style={{ marginTop: spacing.sm }}>
          <TextInput value={editingTitle} onChangeText={setEditingTitle} style={styles.titleInput} multiline autoFocus placeholder="Titolo" />
          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
            <Pressable style={styles.titleSave} onPress={saveTitle} disabled={savingTitle}>
              {savingTitle ? <ActivityIndicator color="#fff" /> : <Text style={styles.titleSaveText}>Salva titolo</Text>}
            </Pressable>
            <Pressable style={styles.titleCancel} onPress={() => setEditingTitle(null)}><Text style={styles.titleCancelText}>Annulla</Text></Pressable>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
          <Text style={[styles.title, { flex: 1 }]}>{workout.titolo}</Text>
          {canRename && (
            <Pressable onPress={() => setEditingTitle(workout.titolo || '')} hitSlop={8} style={styles.titleEdit} accessibilityLabel="Rinomina">
              <Ionicons name="create-outline" size={20} color={colors.primary} />
            </Pressable>
          )}
        </View>
      )}
      {editingDesc !== null ? (
        <View style={{ marginTop: spacing.xs }}>
          <TextInput value={editingDesc} onChangeText={setEditingDesc} style={styles.descInput} multiline autoFocus placeholder="Come è andata? Sensazioni, percorso, condizioni…" placeholderTextColor={colors.textMuted} />
          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
            <Pressable style={styles.titleSave} onPress={saveDescription} disabled={savingDesc}>
              {savingDesc ? <ActivityIndicator color="#fff" /> : <Text style={styles.titleSaveText}>Salva descrizione</Text>}
            </Pressable>
            <Pressable style={styles.titleCancel} onPress={() => setEditingDesc(null)}><Text style={styles.titleCancelText}>Annulla</Text></Pressable>
          </View>
        </View>
      ) : workout.descrizione_attivita ? (
        <Pressable onPress={() => setEditingDesc(workout.descrizione_attivita || '')} style={styles.descBox} accessibilityLabel="Modifica descrizione">
          <Text style={styles.descText}>{workout.descrizione_attivita}</Text>
          <Ionicons name="create-outline" size={16} color={colors.primary} />
        </Pressable>
      ) : (
        <Pressable onPress={() => setEditingDesc('')} style={styles.descAdd} hitSlop={6}>
          <Ionicons name="add-circle-outline" size={16} color={colors.primary} />
          <Text style={styles.descAddText}>Aggiungi una descrizione</Text>
        </Pressable>
      )}
      <Text style={styles.date}>{String(workout.data).slice(0, 10)} · {calculatedStepSeconds > 0 ? formatDuration({ durata_secondi: calculatedStepSeconds }) : workout.load?.secondi_pianificati ? formatDuration({ durata_secondi: workout.load.secondi_pianificati }) : formatDuration(workout)}</Text>

      <View style={[styles.statusPill, { backgroundColor: (statusColors[workout.stato] || colors.textMuted) + '1A' }]}>
        <Text style={{ color: statusColors[workout.stato] || colors.textMuted, fontWeight: '700', fontSize: 12 }}>
          {workout.stato}
        </Text>
      </View>

      {newRecords.length > 0 && (
        <View style={styles.recordBanner}>
          <Text style={styles.recordCup}>🏆</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.recordTitle}>{newRecords.length === 1 ? 'Nuovo record personale!' : `${newRecords.length} nuovi record personali!`}</Text>
            {newRecords.map((record) => (
              <Text key={record.distanza} style={styles.recordLine}>
                {recordDistance(record.distanza)} in <Text style={{ fontWeight: '800' }}>{recordClock(record.secondi)}</Text>
                {' '}(prima {recordClock(record.precedente)}, −{recordClock(record.precedente - record.secondi)})
              </Text>
            ))}
          </View>
        </View>
      )}
      {!appFirst && activityBanner}
      {unlinkedBanner}

      {appFirst && (
        <>
          <SectionHeading icon="phone-portrait-outline" title="Scritto nell'app" subtitle="Esercizi, carichi e note salvati nell'app" />
          {exercisesBlock}
          {workout.tipo !== 'funzionale' && workout.stato === 'completato' && (
            <StrengthAnalysis analysis={workout.analisi_forza} onOpenExercise={openExerciseById} />
          )}
          <SectionHeading icon="watch-outline" title={workout.external_provider === 'strava' ? 'Allenamento Strava' : workout.external_provider === 'garmin' ? 'Allenamento Garmin' : 'Allenamento dall\'orologio'} subtitle={workout.external_provider === 'strava' ? 'Dati sincronizzati da Strava' : 'Dati registrati dall\'orologio'} />
          {activityBanner}
          {watchSets.length > 0 && (
            <View style={styles.chartSection}>
              <Text style={typography.h3}>Serie registrate dall'orologio</Text>
              <WatchSetsTable sets={watchSets} />
            </View>
          )}
        </>
      )}

      {workout.load?.zone_profile?.length > 0 && (
        <View style={styles.chartSection}>
          <Text style={typography.h3}>Profilo allenamento</Text>
          <View style={styles.timeline}>
            {workout.load.zone_profile.map((segment, index) => {
              const level = Number(String(segment.zone).replace(/\D/g, '')) || 0;
              return (
                <View key={index} style={{ flex: Math.max(1, segment.seconds), justifyContent: 'flex-end' }}>
                  <View style={{ height: 8 + level * 11, backgroundColor: ZONE_COLORS[segment.zone] || colors.primary, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
                </View>
              );
            })}
          </View>
          <View style={styles.zoneLegend}>
            {Object.entries(workout.load.zone_seconds || {}).filter(([, sec]) => sec > 0).sort().map(([zone, sec]) => (
              <View key={zone} style={styles.zoneLegendItem}>
                <View style={[styles.zoneLegendDot, { backgroundColor: ZONE_COLORS[zone] || colors.primary }]} />
                <Text style={styles.zoneLegendText}>{zone} {formatHMS(sec)}</Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {workout.tipo === 'endurance' && <LoadDetail load={workout.load} sport={workout.sport || workout.load?.sport} />}

      {!appFirst && workout.tipo !== 'endurance' && workout.tipo !== 'funzionale' && workout.stato === 'completato' && (
        <StrengthAnalysis analysis={workout.analisi_forza} onOpenExercise={openExerciseById} />
      )}

      {!!workout.load && <LoadImpact workout={workout} />}

      {Array.isArray(workout.streams?.t) && (
        <View style={styles.chartSection}>
          <Text style={typography.h3}>{workout.tipo === 'endurance' ? 'Analisi attività' : 'Frequenza cardiaca'}</Text>
          <View style={{ marginTop: spacing.sm }}>
            <ActivityCharts streams={workout.streams} sport={workout.sport} />
          </View>
          {Object.keys(workout.streams.secondi_zona_fc || {}).length > 0 && (
            <View style={{ marginTop: spacing.lg }}>
              <Text style={styles.subTitle}>Tempo in zona FC</Text>
              <ZoneBars zoneSeconds={workout.streams.secondi_zona_fc} zones={workout.streams.zone_fc} />
            </View>
          )}
          {!Object.keys(workout.streams.secondi_zona_fc || {}).length && Array.isArray(workout.streams.hr) && (
            <Text style={[styles.loadNote, { marginTop: spacing.sm }]}>Imposta le zone FC dell'atleta (Zone e test) per vedere il tempo in ogni zona.</Text>
          )}
          {workout.streams.laps?.length > 1 && (
            <View style={{ marginTop: spacing.lg }}>
              <Text style={styles.subTitle}>Intertempi ({workout.streams.laps.length} giri)</Text>
              <LapsTable laps={workout.streams.laps} sport={workout.sport} />
            </View>
          )}
        </View>
      )}

      {!!workout.descrizione && (
        <View style={styles.section}>
          <Text style={typography.h3}>Descrizione</Text>
          <Text style={styles.paragraph}>{workout.descrizione}</Text>
        </View>
      )}

      {importedOnly && (
        <View style={styles.moveBox}>
          {mergeList === null ? (
            <>
              <Text style={styles.moveText}>Attività importata{workout.external_provider === 'strava' ? ' da Strava' : workout.external_provider === 'garmin' ? ' da Garmin' : ''}. Se corrisponde a un allenamento programmato, associala: l'allenamento risulta svolto con questi dati.</Text>
              <Pressable style={styles.moveButton} onPress={openMerge} disabled={merging}>
                {merging ? <ActivityIndicator color={colors.primary} size="small" /> : <Ionicons name="link-outline" size={16} color={colors.primary} />}
                <Text style={styles.moveButtonText}>Associa a un allenamento programmato</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.moveLabel}>Allenamenti programmati vicini (±3 giorni)</Text>
              {!mergeList.length && <Text style={styles.moveText}>Nessun allenamento programmato dello stesso tipo nei giorni vicini.</Text>}
              {mergeList.map((planned) => (
                <Pressable key={planned.workout_id} style={[styles.mergeRow, mergeTarget?.workout_id === planned.workout_id && styles.mergeRowOn]} onPress={() => setMergeTarget(planned)} disabled={merging}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mergeTitle} numberOfLines={2}>{planned.titolo}</Text>
                    <Text style={[styles.mergeMeta, planned.stesso_giorno && { textTransform: 'none' }]}>
                      {planned.stesso_giorno ? 'Stesso giorno' : new Date(`${planned.data}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })}
                      {planned.stato === 'completato' ? ' · già segnato come fatto' : planned.stato === 'saltato' ? ' · segnato come saltato' : ''}
                    </Text>
                  </View>
                  <Ionicons name={mergeTarget?.workout_id === planned.workout_id ? 'radio-button-on' : 'radio-button-off'} size={20} color={colors.primary} />
                </Pressable>
              ))}
              {!!mergeTarget && (
                <Text style={[styles.moveText, { marginTop: spacing.sm, marginBottom: 0 }]}>
                  «{mergeTarget.titolo}» diventa svolto con i dati di questa attività{mergeTarget.data !== String(workout.data).slice(0, 10) ? ' e passa al giorno in cui l\'hai fatta' : ''}; l'attività separata viene tolta.
                </Text>
              )}
              <View style={styles.moveActions}>
                <Pressable style={styles.moveCancel} onPress={() => { setMergeList(null); setMergeTarget(null); }} disabled={merging}><Text style={styles.moveCancelText}>Chiudi</Text></Pressable>
                {!!mergeList.length && (
                  <Pressable style={[styles.moveConfirm, (!mergeTarget || merging) && { opacity: 0.5 }]} onPress={confirmMerge} disabled={!mergeTarget || merging}>
                    {merging ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.moveConfirmText}>Associa</Text>}
                  </Pressable>
                )}
              </View>
            </>
          )}
        </View>
      )}

      {canMove && (
        <View style={[styles.moveBox, skipped && styles.moveBoxSkipped]}>
          {moveDate === null ? (
            <>
              <Text style={styles.moveText}>
                {skipped
                  ? 'Segnato come saltato: puoi recuperarlo spostandolo a un altro giorno.'
                  : 'Non riesci a farlo in questo giorno? Spostalo: anche il calendario Garmin si aggiorna.'}
              </Text>
              <Pressable style={styles.moveButton} onPress={() => setMoveDate(isoLocal(new Date()) > workoutDay ? isoLocal(new Date()) : workoutDay)}>
                <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                <Text style={styles.moveButtonText}>{skipped ? 'Recupera in un altro giorno' : 'Sposta a un altro giorno'}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.moveLabel}>Nuovo giorno</Text>
              <DateField value={moveDate} onChange={setMoveDate} />
              <View style={styles.moveActions}>
                <Pressable style={styles.moveCancel} onPress={() => setMoveDate(null)} disabled={moving}><Text style={styles.moveCancelText}>Annulla</Text></Pressable>
                <Pressable style={[styles.moveConfirm, (moving || moveDate === workoutDay) && { opacity: 0.5 }]} onPress={moveWorkout} disabled={moving || moveDate === workoutDay}>
                  {moving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.moveConfirmText}>Sposta</Text>}
                </Pressable>
              </View>
            </>
          )}
        </View>
      )}

      {canSendGarmin && (
        <View style={styles.garminBox}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.garminTitle}>{onGarmin ? '✓ Sul calendario Garmin' : 'Garmin Connect'}</Text>
            <Text style={styles.garminText}>
              {onGarmin
                ? 'Lo trovi sull\'orologio dopo la sincronizzazione con l\'app Garmin Connect. Se cambia, premi Aggiorna.'
                : 'Invia solo questo allenamento al calendario Garmin, nel giorno che vuoi (anche oggi).'}
            </Text>
          </View>
          {garminDay === null && (
            <View style={{ gap: 6 }}>
              {onGarmin && (
                <Pressable style={[styles.garminSend, sendingGarmin && { opacity: 0.6 }]} onPress={sendToGarmin} disabled={sendingGarmin}>
                  {sendingGarmin ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.garminSendText}>Aggiorna</Text>}
                </Pressable>
              )}
              <Pressable
                style={[onGarmin ? styles.garminAlt : styles.garminSend, sendingGarmin && { opacity: 0.6 }]}
                onPress={() => setGarminDay(garminWindow && workoutDay >= isoLocal(new Date()) ? workoutDay : isoLocal(new Date()))}
                disabled={sendingGarmin}
              >
                <Text style={onGarmin ? styles.garminAltText : styles.garminSendText}>{onGarmin ? 'Cambia giorno' : '⌚ Invia a Garmin'}</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
      {canSendGarmin && garminDay !== null && (
        <View style={styles.garminPicker}>
          <Text style={styles.garminPickerTitle}>In che giorno lo vuoi fare?</Text>
          <View style={styles.garminDays}>
            {Array.from({ length: (garmin?.giorni || 7) + 1 }, (_, index) => {
              const date = new Date();
              date.setDate(date.getDate() + index);
              const iso = isoLocal(date);
              const label = index === 0 ? 'Oggi' : index === 1 ? 'Domani' : date.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });
              const selected = garminDay === iso;
              return (
                <Pressable key={iso} style={[styles.garminDay, selected && styles.garminDayOn]} onPress={() => setGarminDay(iso)}>
                  <Text style={[styles.garminDayText, selected && styles.garminDayTextOn]}>{label}</Text>
                  {iso === workoutDay && <Text style={[styles.garminDayHint, selected && styles.garminDayTextOn]}>previsto</Text>}
                </Pressable>
              );
            })}
          </View>
          {garminDay !== workoutDay && (
            <Text style={styles.garminText}>L'allenamento viene spostato a questo giorno anche nell'app{!isCoach ? ' e il coach riceve una notifica' : ''}.</Text>
          )}
          <View style={styles.moveActions}>
            <Pressable style={styles.moveCancel} onPress={() => setGarminDay(null)} disabled={sendingGarmin}><Text style={styles.moveCancelText}>Annulla</Text></Pressable>
            <Pressable style={[styles.moveConfirm, { backgroundColor: '#007cc3' }, sendingGarmin && { opacity: 0.6 }]} onPress={() => sendToGarminOn(garminDay)} disabled={sendingGarmin}>
              {sendingGarmin ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.moveConfirmText}>⌚ Invia a Garmin</Text>}
            </Pressable>
          </View>
        </View>
      )}

      {workout.scheda && (
        <View style={styles.section}>
          <Text style={typography.h3}>Scheda palestra</Text>
          <Text style={styles.detailLine}>
            Periodo: {String(workout.scheda.datainizio).slice(0, 10)} → {workout.scheda.datafine ? String(workout.scheda.datafine).slice(0, 10) : '—'}
          </Text>
          {!!workout.scheda.notegenerali && <Text style={[styles.paragraph, styles.gymNote]}>{workout.scheda.notegenerali}</Text>}
        </View>
      )}

      {workout.endurance && (
        <View style={styles.section}>
          <Text style={typography.h3}>Dettagli sessione</Text>
          <Pressable style={styles.fitButton} onPress={exportFit}><Text style={styles.fitButtonText}>Esporta workout Garmin (.FIT)</Text></Pressable>
          {(structuredSteps.some((step) => step.zone || (step.children || []).some((child) => child.zone))) && (
            <Pressable style={styles.zonesToggle} onPress={() => setShowZones((value) => !value)}>
              <Ionicons name={showZones ? 'chevron-up' : 'speedometer-outline'} size={16} color={colors.primary} />
              <Text style={styles.zonesToggleText}>{showZones ? 'Nascondi passo e velocità' : 'Mostra passo e velocità delle zone'}</Text>
            </Pressable>
          )}
          {!!workout.endurance.target && <Text style={styles.detailLine}>Obiettivo: {workout.endurance.target}</Text>}
          {!!workout.endurance.rpe_target && <Text style={styles.detailLine}>RPE obiettivo: {workout.endurance.rpe_target}</Text>}
          {!!workout.endurance.elevation_m && <Text style={styles.detailLine}>Dislivello: +{workout.endurance.elevation_m} m</Text>}
          {!!workout.endurance.description && <Text style={styles.paragraph}>{workout.endurance.description}</Text>}
          {!!workout.endurance.steps_text && <Text style={styles.paragraph}>{workout.endurance.steps_text}</Text>}
          {structuredSteps.map((step, index) => (
            <View key={index} style={styles.stepRow}>
              <View style={styles.zoneLine}>
                <Text style={styles.stepTitle}>{step.type || `Fase ${index + 1}`} · {blockSummary(step)}</Text>
                <ZoneChip zone={step.zone} subzone={step.subzone} sport={workout.endurance.sport || workout.sport} athleteId={workout.utenteid} expanded={showZones} />
              </View>
              {!!step.notes && <Text style={styles.exerciseNote}>{step.notes}</Text>}
              {(step.children || []).map((child, childIndex) => <View key={childIndex} style={{ marginTop: spacing.xs, marginLeft: spacing.md, paddingLeft: spacing.sm, borderLeftWidth: 2, borderLeftColor: colors.primary }}><View style={styles.zoneLine}><Text style={styles.stepTitle}>{child.type || 'Sottofase'} · {childSummary(child)}</Text><ZoneChip zone={child.zone} subzone={child.subzone} sport={workout.endurance.sport || workout.sport} athleteId={workout.utenteid} expanded={showZones} /></View>{!!child.notes && <Text style={styles.exerciseNote}>{child.notes}</Text>}</View>)}
            </View>
          ))}
        </View>
      )}

      {/* esercizi saltati nella scheda di forza precedente: l'atleta (o il coach) puo' aggiungere solo quelli */}
      {workout.da_recuperare?.esercizi?.length > 0 && (
        <View style={styles.recoverCard}>
          <View style={styles.recoverHead}>
            <Ionicons name="return-down-forward-outline" size={18} color={colors.primary} />
            <Text style={styles.recoverTitle}>{workout.da_recuperare.esercizi.length === 1 ? 'Esercizio saltato la volta scorsa' : 'Esercizi saltati la volta scorsa'}</Text>
          </View>
          <Text style={styles.recoverText}>
            In «{workout.da_recuperare.from?.titolo}» del {String(workout.da_recuperare.from?.data || '').split('-').reverse().slice(0, 2).join('/')}{(() => { const one = workout.da_recuperare.esercizi.length === 1; return isCoach
              ? (one ? ' l\'atleta non l\'ha fatto: può aggiungerlo a questa scheda, oppure puoi farlo tu.' : ' l\'atleta non li ha fatti: può aggiungerli a questa scheda, oppure puoi farlo tu.')
              : (one ? ' non l\'hai fatto: puoi aggiungerlo in fondo a questa scheda.' : ' non li hai fatti: puoi aggiungerli in fondo a questa scheda.'); })()}
          </Text>
          {workout.da_recuperare.esercizi.map((ex) => (
            <View key={ex.exercise_id} style={styles.recoverRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.recoverName}>{ex.nome}</Text>
                <Text style={styles.exerciseMeta}>{[ex.serie && `${ex.serie} serie`, ex.ripetizioni && `${ex.ripetizioni} rip`, ex.carico, ex.recupero && `rec ${ex.recupero}`].filter(Boolean).join(' · ')}</Text>
              </View>
              <Pressable
                style={({ pressed }) => [styles.recoverBtn, (pressed || recovering === ex.exercise_id) && { opacity: 0.7 }]}
                disabled={!!recovering}
                onPress={() => recoverExercise(ex.exercise_id)}
              >
                {recovering === ex.exercise_id ? <ActivityIndicator color="#fff" size="small" /> : (
                  <>
                    <Ionicons name="add" size={16} color="#fff" />
                    <Text style={styles.recoverBtnText}>Aggiungi</Text>
                  </>
                )}
              </Pressable>
            </View>
          ))}
          {!!recoverError && <Text style={styles.errorText}>{recoverError}</Text>}
        </View>
      )}

      {!appFirst && exercisesBlock}

      {/* analisi di carichi e volumi: solo pesistica (nei funzionali metri/kcal non sono kg) */}
      {workout.tipo !== 'endurance' && workout.tipo !== 'funzionale' && workout.stato !== 'completato' && (
        <StrengthAnalysis analysis={workout.analisi_forza} onOpenExercise={openExerciseById} />
      )}

      <ExerciseSheet
        visible={!!openExercise}
        exercise={openExercise ? { ...openExercise, video_url: workout.tipo !== 'endurance' ? openExercise.video_url : null } : null}
        source="workout"
        isCoach={isCoach}
        onClose={() => setOpenExercise(null)}
        onSaved={onExerciseNoteSaved}
        allowExecution={workout.tipo !== 'endurance'}
        onExecutionChange={onExecutionChange}
        onSetsSaved={onSetsSaved}
        history={workout.tipo === 'forza' ? { athleteId: workout.utenteid, before: String(workout.data || '').slice(0, 10), excludeWorkoutId: workout.workout_id } : null}
        allowSkip={workout.tipo === 'forza'}
        onRecoveryRemoved={() => { setOpenExercise(null); load(); }}
      />

      {(workout.report || (!isCoach && workout.stato === 'completato')) && (
        <View style={[styles.reportCard, suggestReport && !workout.report && styles.reportCardHighlight]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons name="document-text-outline" size={20} color={colors.primary} />
            <Text style={[typography.h3, { flex: 1 }]}>Report per il coach</Text>
          </View>
          {workout.report ? (
            <Text style={styles.reportMeta}>
              Inviato il {new Date(workout.report.inviato_at).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })}
              {' · '}{workout.report.letto_at ? 'letto dal coach' : 'non ancora letto'}
            </Text>
          ) : (
            <Text style={styles.reportMeta}>
              {suggestReport ? 'Allenamento completato! ' : ''}Non ancora inviato: il coach riceve sensazione, RPE, note{workout.external_provider || workout.distance_km ? ' e i dati dell\'attività' : ''}
              {workout.tipo !== 'endurance' && workout.esercizi?.length > 0 ? '. Puoi allegare video di esecuzione e dubbi dai singoli esercizi.' : '.'}
            </Text>
          )}
          {!!workout.report && !isCoach && (
            <View style={{ marginTop: spacing.sm }}>
              <Text style={styles.reportReplyLabel}>{workout.report.da_leggere ? 'Nuovo messaggio dal coach' : 'Conversazione con il coach'}</Text>
              <ChatThread
                reloadKey={`report-${workout.report.report_id}`}
                load={async () => {
                  const { data } = await api.get(`/reports/${workout.report.report_id}/messages`);
                  return {
                    messages: (data.messages || []).map((message) => ({
                      key: message.message_id, mine: !message.da_coach, author: message.da_coach ? 'Coach' : 'Tu',
                      testo: message.testo, created_at: message.created_at,
                    })),
                    otherReadAt: data.letto_coach_at,
                  };
                }}
                send={(testo) => api.post(`/reports/${workout.report.report_id}/messages`, { testo })}
                placeholder="Scrivi al coach"
                emptyText="Il coach non ha ancora commentato: puoi scrivergli qui."
              />
            </View>
          )}
          {isCoach && workout.report && (
            <Pressable style={[styles.reportButton, styles.reportButtonSecondary, { marginTop: spacing.sm }]} onPress={() => navigation.navigate('ReportsTab', { screen: 'ReportDetail', params: { reportId: workout.report.report_id }, initial: false })}>
              <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>Apri il report</Text>
            </Pressable>
          )}
          {!isCoach && workout.stato === 'completato' && (
            <Pressable style={[styles.reportButton, { marginTop: spacing.sm }]} onPress={sendReport} disabled={sendingReport}>
              {sendingReport ? <ActivityIndicator color={colors.textInverse} /> : (
                <Text style={styles.primaryButtonText}>{workout.report ? 'Reinvia report aggiornato' : 'Invia report al coach'}</Text>
              )}
            </Pressable>
          )}
        </View>
      )}

      {isCoach && workout.feedback && (workout.feedback.sensazione || workout.feedback.rpe || workout.feedback.note || workout.feedback.durata_effettiva_minuti) && (
        <View style={styles.section}>
          <Text style={typography.h3}>Feedback dell'atleta</Text>
          <View style={styles.athleteFeedbackRow}>
            {!!workout.feedback.sensazione && (
              <View style={[styles.athleteFeedbackChip, ['difficile', 'pessimo'].includes(workout.feedback.sensazione) && styles.athleteFeedbackBad]}>
                <Text style={styles.athleteFeedbackLabel}>Sensazione</Text>
                <Text style={[styles.athleteFeedbackValue, { textTransform: 'capitalize' }]}>{workout.feedback.sensazione}</Text>
              </View>
            )}
            {!!workout.feedback.rpe && (
              <View style={[styles.athleteFeedbackChip, workout.feedback.rpe >= 9 && styles.athleteFeedbackBad]}>
                <Text style={styles.athleteFeedbackLabel}>RPE</Text>
                <Text style={styles.athleteFeedbackValue}>{workout.feedback.rpe}/10</Text>
              </View>
            )}
            {!!workout.feedback.durata_effettiva_minuti && (
              <View style={styles.athleteFeedbackChip}>
                <Text style={styles.athleteFeedbackLabel}>Durata</Text>
                <Text style={styles.athleteFeedbackValue}>{workout.feedback.durata_effettiva_minuti} min</Text>
              </View>
            )}
          </View>
          {!!workout.feedback.note && <Text style={styles.athleteFeedbackNote}>{workout.feedback.note}</Text>}
        </View>
      )}

      {isCoach ? (
        <>
        <View style={styles.coachActions}>
          <Pressable style={styles.secondaryButton} onPress={() => navigation.navigate(workout.tipo === 'endurance' ? 'EnduranceWorkoutEditor' : workout.tipo === 'funzionale' ? 'FunctionalWorkoutEditor' : 'WorkoutEditor', { workoutId: workout.workout_id })}>
            <Text style={styles.secondaryButtonText}>Modifica</Text>
          </Pressable>
          <Pressable style={[styles.secondaryButton, librarySaved && styles.savedButton]} onPress={saveToLibrary} disabled={savingLibrary}>
            <Text style={[styles.secondaryButtonText, librarySaved && { color: colors.success }]}>
              {savingLibrary ? 'Salvataggio…' : librarySaved ? '✓ In libreria' : 'Salva in libreria'}
            </Text>
          </Pressable>
          <Pressable style={styles.dangerButton} onPress={deleteWorkout}>
            <Text style={styles.dangerButtonText}>Elimina</Text>
          </Pressable>
        </View>
        {deleteConfirmBox}
        </>
      ) : (
        <>
        {(workout.external_provider || workout.stato === 'completato') && (
          <Pressable style={[styles.dangerButton, styles.deleteImported]} onPress={deleteWorkout}>
            <Ionicons name="trash-outline" size={16} color={colors.danger} />
            <Text style={styles.dangerButtonText}>{workout.external_provider && workout.stato !== 'completato' ? 'Elimina attività importata' : 'Elimina allenamento svolto'}</Text>
          </Pressable>
        )}
        {deleteConfirmBox}
        <View style={styles.section}>
          <Text style={typography.h3}>Il tuo feedback</Text>

          <Text style={styles.fieldLabel}>Come ti sei sentito?</Text>
          <View style={styles.chipsRow}>
            {SENSAZIONI.map((s) => (
              <Pressable key={s} onPress={() => setSensazione(s)} style={[styles.chip, sensazione === s && styles.chipActive]}>
                <Text style={[styles.chipText, sensazione === s && styles.chipTextActive]}>{s}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.fieldLabel}>Fatica percepita (RPE 1-10)</Text>
          <RpeSelector value={rpe} onChange={setRpe} />

          <Text style={styles.fieldLabel}>Durata effettiva (minuti, oppure minuti:secondi)</Text>
          <TextInput value={durataEffettiva} onChangeText={setDurataEffettiva} keyboardType="numbers-and-punctuation" style={styles.input} accessibilityLabel="Durata effettiva" />

          <Text style={styles.fieldLabel}>Note</Text>
          <TextInput value={note} onChangeText={setNote} style={[styles.input, styles.textArea]} multiline placeholder="Note" />

          <View style={styles.feedbackActions}>
            <Pressable style={styles.secondaryButton} onPress={() => submitFeedback(false)} disabled={saving}>
              <Text style={styles.secondaryButtonText}>Segna come saltato</Text>
            </Pressable>
            <Pressable style={styles.primaryButton} onPress={() => submitFeedback(true)} disabled={saving}>
              {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryButtonText}>Segna completato</Text>}
            </Pressable>
          </View>
        </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  recordBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, marginBottom: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: '#FCD34D', backgroundColor: '#FFFBEB' },
  recordCup: { fontSize: 34 },
  recordTitle: { fontSize: 16, fontWeight: '800', color: '#92400E' },
  recordLine: { fontSize: 14, color: '#78350F', marginTop: 2 },
  unlinkLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm, alignSelf: 'flex-start', paddingVertical: 4 },
  unlinkLinkText: { fontSize: 13, color: colors.textMuted, textDecorationLine: 'underline' },
  unlinkBox: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm },
  unlinkText: { fontSize: 13, color: colors.text, lineHeight: 19 },
  unlinkRow: { flexDirection: 'row', gap: spacing.sm },
  unlinkCancel: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  unlinkCancelText: { fontWeight: '700', color: colors.text },
  unlinkConfirm: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.primary },
  unlinkConfirmText: { fontWeight: '800', color: '#fff' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing.xs, paddingBottom: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.border },
  sectionHeadingIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primary + '1A', alignItems: 'center', justifyContent: 'center' },
  sectionHeadingTitle: { fontSize: 15, fontWeight: '800', color: colors.text, textTransform: 'uppercase', letterSpacing: 0.4 },
  sectionHeadingSub: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  mergeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, marginTop: spacing.xs },
  mergeRowOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  mergeTitle: { fontWeight: '700', color: colors.text, fontSize: 14 },
  mergeMeta: { fontSize: 12, color: colors.textMuted, marginTop: 2, textTransform: 'capitalize' },
  moveBox: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  moveBoxSkipped: { borderColor: '#F59E0B', backgroundColor: '#FFFBEB' },
  moveText: { fontSize: 13, color: colors.textMuted, marginBottom: spacing.sm, lineHeight: 18 },
  moveButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.sm, backgroundColor: colors.surface },
  moveButtonText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  moveLabel: { ...typography.caption, marginBottom: spacing.xs },
  moveActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  moveCancel: { flex: 1, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingVertical: spacing.sm },
  moveCancelText: { color: colors.textMuted, fontWeight: '700' },
  moveConfirm: { flex: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.sm },
  moveConfirmText: { color: '#fff', fontWeight: '700' },
  setsDone: { fontSize: 12, fontWeight: '700', color: colors.success, marginTop: 4 },
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  typeTag: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 4 },
  typeTagText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  title: { ...typography.h1, marginTop: spacing.sm },
  titleEdit: { marginTop: spacing.sm + 6, padding: 4 },
  titleInput: { ...typography.h2, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.md, padding: spacing.sm, backgroundColor: colors.surface, color: colors.text },
  descInput: { borderWidth: 1, borderColor: colors.primary, borderRadius: radius.md, padding: spacing.sm, backgroundColor: colors.surface, color: colors.text, minHeight: 80, textAlignVertical: 'top', fontSize: 15 },
  descBox: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.xs },
  descText: { flex: 1, fontSize: 15, lineHeight: 21, color: colors.text },
  descAdd: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.xs, alignSelf: 'flex-start' },
  descAddText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  titleSave: { backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, alignItems: 'center' },
  titleSaveText: { color: '#fff', fontWeight: '800' },
  titleCancel: { borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  titleCancelText: { color: colors.textMuted, fontWeight: '700' },
  date: { ...typography.caption, marginTop: spacing.xs },
  statusPill: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 4, marginTop: spacing.sm },
  chartSection: { marginTop: spacing.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md },
  timeline: { height: 96, flexDirection: 'row', alignItems: 'stretch', gap: 1, borderBottomWidth: 1, borderBottomColor: colors.border, paddingTop: spacing.md, marginTop: spacing.sm },
  zoneLegend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  zoneLegendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  zoneLegendDot: { width: 10, height: 10, borderRadius: 2 },
  zoneLegendText: { fontSize: 11, color: colors.textMuted, fontWeight: '600' },
  impactGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  impactCard: { flexGrow: 1, flexBasis: '45%', backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: spacing.sm },
  impactLabel: { fontSize: 10, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase' },
  impactValue: { fontSize: 22, fontWeight: '800', marginTop: 2 },
  impactHint: { fontSize: 10, color: colors.textMuted, marginTop: 1 },
  subTitle: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, color: colors.textMuted, textTransform: 'uppercase', marginBottom: spacing.sm },
  deleteImported: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xl, flex: 0, paddingVertical: spacing.md },
  fileBanner: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  execChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  execChip: { fontSize: 11, fontWeight: '700', color: colors.primary, backgroundColor: colors.primaryLight, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', maxWidth: '100%' },
  execChipDoubt: { color: '#92400E', backgroundColor: '#FEF3C7' },
  athleteFeedbackRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  athleteFeedbackChip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border, minWidth: 90 },
  athleteFeedbackBad: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
  athleteFeedbackLabel: { fontSize: 11, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase' },
  athleteFeedbackValue: { fontSize: 16, fontWeight: '800', color: colors.text, marginTop: 2 },
  athleteFeedbackNote: { fontSize: 14, color: colors.text, marginTop: spacing.sm, lineHeight: 20 },
  reportCardHighlight: { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.primaryLight },
  reportCard: { marginTop: spacing.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
  reportMeta: { ...typography.caption },
  reportButton: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', minHeight: 46 },
  reportButtonSecondary: { backgroundColor: colors.surfaceAlt },
  reportReply: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.primaryLight },
  reportReplyLabel: { fontSize: 11, fontWeight: '800', color: colors.primary, textTransform: 'uppercase', marginBottom: 2 },
  loadCard: { marginTop: spacing.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md },
  loadHeaderRow: { flexDirection: 'row', marginTop: spacing.sm, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  loadRow: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 0.5, borderBottomColor: colors.border },
  loadCell: { flex: 1, fontSize: 13, color: colors.text },
  loadHead: { fontSize: 10, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase' },
  loadNote: { fontSize: 11, color: colors.textMuted, marginTop: spacing.xs },
  section: { marginTop: spacing.xl },
  garminBox: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: '#e8f4fb', borderWidth: 1, borderColor: '#b6dcf0' },
  garminTitle: { fontSize: 14, fontWeight: '800', color: '#00578a' },
  garminText: { fontSize: 12, color: colors.textMuted, marginTop: 2, lineHeight: 16 },
  garminSend: { backgroundColor: '#007cc3', borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  garminSendText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  garminAlt: { borderWidth: 1, borderColor: '#007cc3', borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: '#fff' },
  garminAltText: { color: '#007cc3', fontWeight: '700', fontSize: 12 },
  garminPicker: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: '#e8f4fb', borderWidth: 1, borderColor: '#b6dcf0' },
  garminPickerTitle: { fontSize: 14, fontWeight: '800', color: '#00578a', marginBottom: spacing.sm },
  garminDays: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: spacing.sm },
  garminDay: { minWidth: 64, alignItems: 'center', paddingVertical: 6, paddingHorizontal: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: '#b6dcf0', backgroundColor: '#fff' },
  garminDayOn: { backgroundColor: '#007cc3', borderColor: '#007cc3' },
  garminDayText: { fontSize: 13, fontWeight: '700', color: '#00578a', textTransform: 'capitalize' },
  garminDayTextOn: { color: '#fff' },
  garminDayHint: { fontSize: 10, color: colors.textMuted },
  fitButton: { alignSelf: 'flex-start', marginTop: spacing.sm, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  fitButtonText: { color: colors.textInverse, fontWeight: '700', fontSize: 12 },
  paragraph: { ...typography.body, marginTop: spacing.sm, lineHeight: 20 },
  detailLine: { ...typography.caption, marginTop: spacing.xs },
  stepRow: { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: spacing.sm, marginTop: spacing.xs },
  stepTitle: { color: colors.text, fontWeight: '700', fontSize: 13 },
  fGroup: { borderWidth: 2, borderColor: colors.primary, borderRadius: radius.md, padding: spacing.sm, marginTop: spacing.sm, backgroundColor: `${colors.primary}08` },
  fGroupHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 4 },
  fGroupTimes: { fontSize: 20, fontWeight: '900', color: colors.primary },
  fGroupTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: colors.primary },
  fBlock: { marginTop: spacing.sm },
  fBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  fBadgeText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  fBlockName: { fontWeight: '700', color: colors.text, marginTop: spacing.xs },
  fRest: { color: colors.textMuted, fontSize: 13, fontWeight: '600', marginTop: spacing.xs, marginLeft: spacing.xs },
  circuitBox: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap', marginTop: spacing.sm, backgroundColor: colors.primaryLight, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  circuitText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
  circuitHint: { color: colors.textMuted, fontSize: 12 },
  zonesToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: spacing.sm, marginBottom: spacing.xs, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 6, backgroundColor: colors.primaryLight },
  zonesToggleText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  zoneLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  exerciseNameSkipped: { color: colors.textMuted, textDecorationLine: 'line-through' },
  skipChip: { fontSize: 11, fontWeight: '800', color: '#B45309', backgroundColor: '#FFF7E6', borderWidth: 1, borderColor: '#F5C26B', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  recoverChip: { fontSize: 11, fontWeight: '800', color: colors.primary, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  recoverCard: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderLeftWidth: 4, borderLeftColor: colors.primary },
  recoverHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  recoverTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  recoverText: { fontSize: 13, color: colors.textMuted, marginTop: 4, lineHeight: 18 },
  recoverRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  recoverName: { fontSize: 15, fontWeight: '700', color: colors.text },
  recoverBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 8, minWidth: 96, justifyContent: 'center' },
  recoverBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  errorText: { color: colors.danger, marginTop: spacing.sm, fontWeight: '700' },
  exerciseRow: { backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.sm, borderWidth: 1, borderColor: colors.border },
  exerciseHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  savedButton: { backgroundColor: '#ECFDF5' },
  playBadge: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center' },
  athleteNote: { fontSize: 12, color: colors.accent, fontWeight: '600', marginTop: 4 },
  exerciseName: { fontWeight: '700', fontSize: 14, color: colors.text },
  exerciseMeta: { ...typography.caption, marginTop: 2 },
  exerciseNote: { ...typography.caption, marginTop: 4, fontStyle: 'italic' },
  gymNote: { fontWeight: '700', fontStyle: 'normal', color: colors.text },
  coachActions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xxl },
  fieldLabel: { ...typography.caption, marginTop: spacing.md, marginBottom: spacing.xs },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 6 },
  chipActive: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  chipText: { fontSize: 12, color: colors.textMuted, fontWeight: '600' },
  chipTextActive: { color: colors.primary },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  feedbackActions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl },
  primaryButton: { flex: 1, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  primaryButtonText: { color: colors.textInverse, fontWeight: '700' },
  secondaryButton: { flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  secondaryButtonText: { color: colors.text, fontWeight: '700' },
  dangerButton: { flex: 1, backgroundColor: '#FEE2E2', borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  dangerButtonText: { color: colors.danger, fontWeight: '700' },
  stravaBanner: { marginTop: spacing.md, backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FFEDD5', borderRadius: radius.md, padding: spacing.md },
  stravaBannerHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  stravaBannerTitle: { fontSize: 13, fontWeight: '800', color: '#9A3412' },
  stravaBannerSubtitle: { fontSize: 11, color: '#C2410C' },
  stravaMetricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stravaMetricCard: { flex: 1, minWidth: 90, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FED7AA', borderRadius: radius.sm, padding: spacing.sm },
  stravaMetricLabel: { fontSize: 10, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase' },
  stravaMetricValue: { fontSize: 14, fontWeight: '800', color: '#EA580C', marginTop: 2 },
});
