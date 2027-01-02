import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Switch } from 'react-native';
import { View, Text, StyleSheet, ScrollView, TextInput, Pressable, ActivityIndicator, Alert, Modal, FlatList } from 'react-native';
import { sportInfo } from '../utils/endurance';

// giorni con un allenamento della libreria al posto degli esercizi: tipo del giorno -> tipo dell'allenamento
const TEMPLATE_DAYS = {
  cardio: { template: 'endurance', label: 'cardio', editor: 'EnduranceWorkoutEditor', calendarHint: 'In calendario questo giorno diventa un allenamento endurance (fasi, zone, invio a Garmin).' },
  funzionale: { template: 'funzionale', label: 'funzionale', editor: 'FunctionalWorkoutEditor', calendarHint: 'In calendario questo giorno diventa un allenamento funzionale a blocchi (circuiti, EMOM, AMRAP…).' },
};
import api from '../api/client';
import DateField from '../components/DateField';
import ValuePicker from '../components/ValuePicker';
import DraggableList, { moveItem } from '../components/DraggableList';
import ReorderHandle from '../components/ReorderHandle';
import { linkedToNext, normalizeSupersets, supersetInfo, toggleSupersetLink, SUPERSET_COLOR } from '../utils/superset';
import { strengthSeconds } from '../utils/duration';
import { EditorSupersetHeader, editorSegment } from '../components/SupersetTag';
import { Ionicons } from '@expo/vector-icons';
import { useAthlete } from '../context/AthleteContext';
import { colors, spacing, radius, typography } from '../theme';
import ExerciseHistory from '../components/ExerciseHistory';
import ExerciseSuggestions from '../components/ExerciseSuggestions';

const addDays = (value, days) => { const date = new Date(`${value}T12:00:00`); date.setDate(date.getDate() + Number(days || 0)); return date.toISOString().slice(0, 10); };
let exerciseSeq = 0;
const newExercise = (fields = {}) => ({ nome: '', serie: '', ripetizioni: '', recupero: '', descrizione: '', note: '', riscaldamento: false, ...fields, key: `ex${Date.now()}-${exerciseSeq += 1}` });
const createDay = (index, data = '', daysAfter = index === 0 ? 0 : 2) => ({ data, daysAfter, note: '', esercizi: [newExercise()], index });
const distributedDate = (start, index, count) => addDays(start, Math.floor((index * 7) / Math.max(1, count)));

const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const WEEKDAY_KEYS = { lun: 1, mar: 2, mer: 3, gio: 4, ven: 5, sab: 6, dom: 7 };
// "Lunedi, Mercoledi" (profilo atleta) -> [1, 3]
const parseWeekdays = (value) => [...new Set(String(value || '').split(',').map((item) => WEEKDAY_KEYS[item.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 3)]).filter(Boolean))].sort();
const isoWeekday = (value) => { const day = new Date(`${value}T12:00:00`).getDay(); return day === 0 ? 7 : day; };
// Stessa regola del server: i giorni della scheda si susseguono sui giorni disponibili, max un ciclo a settimana
export function autoSchedule(start, end, weekdays, dayCount) {
  const out = [];
  if (!start || !end || !weekdays.length || !dayCount) return out;
  const cap = Math.min(dayCount, weekdays.length);
  let next = 0; let weekKey = null; let inWeek = 0;
  for (let day = start; day <= end && out.length < 400; day = addDays(day, 1)) {
    const weekday = isoWeekday(day);
    const monday = addDays(day, -(weekday - 1));
    if (monday !== weekKey) { weekKey = monday; inWeek = 0; }
    if (!weekdays.includes(weekday) || inWeek >= cap) continue;
    out.push({ data: day, giorno: next });
    next = (next + 1) % dayCount;
    inWeek += 1;
  }
  return out;
}

export default function StrengthSheetEditorScreen({ route, navigation }) {
  const { targetUserId, selectedAthlete } = useAthlete();
  // Programmazione automatica sui giorni di allenamento indicati dall'atleta nel profilo
  const profileDays = parseWeekdays(selectedAthlete?.giorni_allenamento);
  const [auto, setAuto] = useState(!route.params?.editSheet && !route.params?.templateMode && profileDays.length > 0);
  const [weekdays, setWeekdays] = useState(profileDays);
  const toggleWeekday = (day) => setWeekdays((current) => (current.includes(day) ? current.filter((x) => x !== day) : [...current, day].sort()));
  // Modifica di una scheda gia' assegnata (dal dettaglio scheda): stessi campi, salvataggio con PUT
  const editSheet = route.params?.editSheet || null;
  const isEdit = !!editSheet;
  const editAuto = editSheet?.programmazione === 'auto';
  // in modifica: giorno nuovo (senza schedaid) aggiunto in coda, con la data del primo allenamento se la scheda non e' automatica
  const addEditDay = () => setGiorni((current) => (current.length >= 7 ? current : [...current, { ...createDay(current.length, ''), nomeGiorno: `Giorno ${current.length + 1} (nuovo)` }]));
  const removeNewDay = (index) => setGiorni((current) => current.filter((day, i) => i !== index || day.schedaid));
  // giorno gia' salvato: segnato da togliere, sparisce al salvataggio (con i suoi allenamenti da fare)
  const savedLeft = (list) => list.filter((day) => day.schedaid && !day.rimosso).length;
  const toggleRemoveSaved = (index) => setGiorni((current) => {
    const day = current[index];
    if (!day?.rimosso && savedLeft(current) <= 1) return current;
    return current.map((item, i) => (i === index ? { ...item, rimosso: !item.rimosso } : item));
  });
  // scheda nuova o della libreria: il giorno si toglie subito
  const removeDay = (index) => setGiorni((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index).map((day, i) => ({ ...day, index: i, ...(i === 0 ? { daysAfter: 0 } : {}) }))));
  // Libreria: templateMode = modifica/creazione di una scheda salvata in libreria (senza date ne' atleta);
  // fromLibrary = nuova scheda per l'atleta partendo da una scheda della libreria
  const templateMode = !!route.params?.templateMode;
  const librarySource = route.params?.librarySheet || route.params?.fromLibrary || null;
  const [nome, setNome] = useState(editSheet?.nome || librarySource?.nome || '');
  const [datainizio, setDatainizio] = useState(editSheet ? String(editSheet.datainizio || '').slice(0, 10) : (route.params?.date || ''));
  const [datafine, setDatafine] = useState(editSheet ? String(editSheet.datafine || '').slice(0, 10) : '');
  const [giorni, setGiorni] = useState(() => (editSheet
    ? editSheet.giorni.map((day, index) => ({
      schedaid: day.schedaid, nomeGiorno: day.nome, data: '', daysAfter: 0, note: day.note || '', index,
      tipo: TEMPLATE_DAYS[day.tipo] && day.cardio ? day.tipo : 'forza', cardio: TEMPLATE_DAYS[day.tipo] ? day.cardio || null : null,
      esercizi: day.esercizi.map((exercise) => newExercise({
        esercizioid: exercise.esercizioid, nome: exercise.nome || '', orig: exercise.nome || '', serie: exercise.serie ?? '', ripetizioni: exercise.ripetizioni ?? '',
        recupero: exercise.recupero ?? '', descrizione: exercise.descrizione ?? '', note: exercise.note ?? '', videoUrl: exercise.legacy_video_url || null, superserie: exercise.superserie || null, riscaldamento: exercise.riscaldamento === true,
      })),
    }))
    : librarySource?.giorni?.length
      ? librarySource.giorni.map((day, index) => ({
        nomeGiorno: day.nome, data: '', daysAfter: index === 0 ? 0 : 2, note: day.note || '', index,
        tipo: TEMPLATE_DAYS[day.tipo] && day.cardioTemplateId ? day.tipo : 'forza',
        cardio: TEMPLATE_DAYS[day.tipo] && day.cardioTemplateId ? { ...(day.cardio || {}), templateid: day.cardioTemplateId } : null,
        esercizi: (day.esercizi?.length ? day.esercizi : [{}]).map((exercise) => newExercise({
          nome: exercise.nome || '', orig: exercise.nome || '', serie: exercise.serie ?? '', ripetizioni: exercise.ripetizioni ?? '', recupero: exercise.recupero ?? '',
          descrizione: exercise.descrizione ?? '', note: exercise.note ?? '', videoUrl: exercise.videoUrl || null, superserie: exercise.superserie || null, riscaldamento: exercise.riscaldamento === true,
        })),
      }))
      : [createDay(0, route.params?.date || '')]));
  const [exerciseSearch, setExerciseSearch] = useState({ dayIndex: null, exerciseIndex: null, query: '', results: [] });
  const [saving, setSaving] = useState(false);
  const addDay = () => giorni.length < 7 && setGiorni((current) => { const count = current.length + 1; return [...current, createDay(current.length, current[0]?.data ? distributedDate(current[0].data, current.length, count) : '', 2)].map((day, index) => ({ ...day, data: current[0]?.data ? distributedDate(current[0].data, index, count) : '' })); });
  const updateDay = (index, field, value) => setGiorni((current) => current.map((day, i) => i === index ? { ...day, [field]: value } : day));
  const updateStartDate = (value) => { setDatainizio(value); setGiorni((current) => current.map((day, index) => ({ ...day, data: value ? distributedDate(value, index, current.length) : '' }))); };
  const updateDayInterval = (index, value) => setGiorni((current) => current.map((day, i) => {
    if (i !== index) return day;
    const updated = { ...day, daysAfter: value };
    if (i > 0 && current[0]?.data) updated.data = addDays(current[0].data, current.slice(1, i + 1).reduce((sum, item, itemIndex) => sum + Number(itemIndex === i - 1 ? value : item.daysAfter || 0), 0));
    return updated;
  }));
  const updateExercise = (dayIndex, exerciseIndex, field, value) => setGiorni((current) => current.map((day, i) => i === dayIndex ? { ...day, esercizi: day.esercizi.map((exercise, j) => j === exerciseIndex ? { ...exercise, [field]: value } : exercise) } : day));
  // ---- giorni cardio: allenamento endurance "solo scheda" (non compare nella libreria) ----
  const [cardioPicker, setCardioPicker] = useState(null); // indice del giorno
  const [enduranceLibrary, setEnduranceLibrary] = useState([]);
  const [cardioBusy, setCardioBusy] = useState(null);
  const ownCopies = useRef(new Set()); // versioni create in questa modifica: si possono cambiare senza toccare altre schede
  const cardioInfo = (template) => {
    let endurance = {};
    if (template.tipo === 'endurance') {
      try { endurance = JSON.parse(template.endurance_json || '{}') || {}; } catch { endurance = {}; }
    }
    return {
      templateid: template.templateid, nome: template.nometemplate, tipo: template.tipo,
      sport: template.tipo === 'endurance' ? endurance.sport || 'corsa' : null,
      durata_minuti: template.durata_minuti || Number(endurance.duration_minutes) || null,
    };
  };
  // cambiando tipo, l'allenamento scelto resta solo se e' del tipo giusto
  const setDayType = (dayIndex, tipo) => setGiorni((current) => current.map((day, i) => {
    if (i !== dayIndex) return day;
    const keep = day.cardio && TEMPLATE_DAYS[tipo] && (day.cardio.tipo || 'endurance') === TEMPLATE_DAYS[tipo].template;
    return { ...day, tipo, cardio: keep ? day.cardio : null };
  }));
  const openCardioPicker = async (dayIndex) => {
    setCardioPicker(dayIndex);
    setEnduranceLibrary([]);
    const wanted = TEMPLATE_DAYS[giorni[dayIndex]?.tipo]?.template || 'endurance';
    try {
      const { data } = await api.get('/workouts/templates/mine');
      setEnduranceLibrary((data || []).filter((template) => template.tipo === wanted));
    } catch { setEnduranceLibrary([]); }
  };
  const editCardioTemplate = (templateid, tipo = 'endurance') => navigation.navigate(
    tipo === 'funzionale' ? 'FunctionalWorkoutEditor' : 'EnduranceWorkoutEditor',
    { libraryTemplateId: templateid, planOnly: true, ownerLabel: 'scheda' },
  );
  const chooseCardio = async (dayIndex, template) => {
    setCardioBusy(dayIndex);
    try {
      const { data: copy } = await api.post(`/workouts/templates/${template.templateid}/duplicate`, { soloPiano: true });
      ownCopies.current.add(copy.templateid);
      setGiorni((current) => current.map((day, i) => (i === dayIndex ? { ...day, cardio: cardioInfo(copy) } : day)));
      setCardioPicker(null);
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile usare questo allenamento');
    } finally { setCardioBusy(null); }
  };
  const createCardio = async (dayIndex) => {
    setCardioBusy(dayIndex);
    try {
      const day = giorni[dayIndex];
      const functional = day.tipo === 'funzionale';
      const { data: created } = await api.post('/workouts/templates', {
        nomeTemplate: `${nome.trim() || 'Scheda'} · ${day.nomeGiorno || `Giorno ${dayIndex + 1}`} ${functional ? 'funzionale' : 'cardio'}`,
        tipo: functional ? 'funzionale' : 'endurance', soloPiano: true,
        ...(functional ? { blocchi: [] } : { endurance: { sport: 'corsa', duration_minutes: 30, steps_json: [] } }),
      });
      ownCopies.current.add(created.templateid);
      setGiorni((current) => current.map((item, i) => (i === dayIndex ? { ...item, cardio: cardioInfo(created) } : item)));
      setCardioPicker(null);
      editCardioTemplate(created.templateid, created.tipo);
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile creare l\'allenamento cardio');
    } finally { setCardioBusy(null); }
  };
  // modifica: se la versione arriva da un'altra scheda (o dalla libreria delle schede) se ne fa prima una copia
  const editCardio = async (dayIndex) => {
    const cardio = giorni[dayIndex]?.cardio;
    if (!cardio?.templateid) return;
    if (ownCopies.current.has(cardio.templateid)) { editCardioTemplate(cardio.templateid, cardio.tipo); return; }
    setCardioBusy(dayIndex);
    try {
      const { data: copy } = await api.post(`/workouts/templates/${cardio.templateid}/duplicate`, { soloPiano: true });
      ownCopies.current.add(copy.templateid);
      setGiorni((current) => current.map((day, i) => (i === dayIndex ? { ...day, cardio: cardioInfo(copy) } : day)));
      editCardioTemplate(copy.templateid, copy.tipo);
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile modificare l\'allenamento cardio');
    } finally { setCardioBusy(null); }
  };
  // tornando dall'editor endurance: nome, sport e durata aggiornati
  const giorniRef = useRef(giorni);
  giorniRef.current = giorni;
  const focusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focusedOnce.current) {
      giorniRef.current.forEach((day, dayIndex) => {
        if (!TEMPLATE_DAYS[day.tipo] || !day.cardio?.templateid) return;
        api.get(`/workouts/templates/${day.cardio.templateid}`).then(({ data }) => {
          if (data) setGiorni((current) => current.map((item, i) => (i === dayIndex && item.cardio?.templateid === data.templateid ? { ...item, cardio: cardioInfo(data) } : item)));
        }).catch(() => {});
      });
    }
    focusedOnce.current = true;
  }, []));
  const dayPayload = (day) => (TEMPLATE_DAYS[day.tipo]
    ? { tipo: day.tipo, cardioTemplateId: day.cardio?.templateid || null, esercizi: [] }
    : { tipo: 'forza', cardioTemplateId: null, esercizi: normalizeSupersets(day.esercizi.filter((exercise) => exercise.nome.trim())).map(({ key, orig, ...exercise }) => exercise) });
  const missingCardio = (days = giorni) => days.some((day) => !day.rimosso && TEMPLATE_DAYS[day.tipo] && !day.cardio?.templateid);
  // ---- esercizio cambiato: solo in quel giorno o in tutta la scheda ----
  const exKey = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const [renamePrompt, setRenamePrompt] = useState(null); // { list: [{ dayIndex, exerciseIndex, da, a, altrove: [nomi giorni], tutti }] }
  const findRenames = (days) => {
    const list = [];
    days.forEach((day, dayIndex) => {
      if (day.rimosso || TEMPLATE_DAYS[day.tipo]) return;
      day.esercizi.forEach((exercise, exerciseIndex) => {
        if (!exercise.orig || !exercise.nome.trim() || exKey(exercise.orig) === exKey(exercise.nome)) return;
        const altrove = days
          .map((other, otherIndex) => ({ other, otherIndex }))
          .filter(({ other, otherIndex }) => otherIndex !== dayIndex && !other.rimosso && !TEMPLATE_DAYS[other.tipo] && other.esercizi.some((item) => exKey(item.nome) === exKey(exercise.orig)))
          .map(({ other, otherIndex }) => other.nomeGiorno || `Giorno ${otherIndex + 1}`);
        if (altrove.length && !list.some((item) => exKey(item.da) === exKey(exercise.orig) && exKey(item.a) === exKey(exercise.nome))) {
          list.push({ dayIndex, exerciseIndex, da: exercise.orig, a: exercise.nome.trim(), giorno: day.nomeGiorno || `Giorno ${dayIndex + 1}`, altrove, tutti: false });
        }
      });
    });
    return list;
  };
  // applica le scelte: "tutta la scheda" cambia il nome anche negli altri giorni; poi non si chiede piu'
  const applyRenames = (days, list) => days.map((day) => ({
    ...day,
    esercizi: day.esercizi.map((exercise) => {
      const pair = list.find((item) => item.tutti && exKey(item.da) === exKey(exercise.nome) && !day.rimosso && !TEMPLATE_DAYS[day.tipo]);
      const nome = pair ? pair.a : exercise.nome;
      return { ...exercise, nome, orig: nome, videoUrl: pair ? null : exercise.videoUrl };
    }),
  }));

  const addExercise = (dayIndex) => setGiorni((current) => current.map((day, i) => i === dayIndex ? { ...day, esercizi: [...day.esercizi, newExercise()] } : day));
  const removeExercise = (dayIndex, exerciseIndex) => setGiorni((current) => current.map((day, i) => i === dayIndex ? { ...day, esercizi: normalizeSupersets(day.esercizi.filter((_, j) => j !== exerciseIndex)) } : day));
  const reorderExercise = (dayIndex, from, to) => {
    setExerciseSearch({ dayIndex: null, exerciseIndex: null, query: '', results: [] });
    setGiorni((current) => current.map((day, i) => (i === dayIndex ? { ...day, esercizi: normalizeSupersets(moveItem(day.esercizi, from, to)) } : day)));
  };
  const toggleSuperset = (dayIndex, exerciseIndex) => {
    setGiorni((current) => current.map((day, i) => (i === dayIndex ? { ...day, esercizi: toggleSupersetLink(day.esercizi, exerciseIndex) } : day)));
  };

  React.useEffect(() => {
    if (exerciseSearch.dayIndex === null || exerciseSearch.query.trim().length < 2) {
      setExerciseSearch((current) => ({ ...current, results: [] }));
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/exercises', { params: { q: exerciseSearch.query.trim() } });
        if (!cancelled) setExerciseSearch((current) => ({ ...current, results: data || [] }));
      } catch {
        if (!cancelled) setExerciseSearch((current) => ({ ...current, results: [] }));
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [exerciseSearch.dayIndex, exerciseSearch.exerciseIndex, exerciseSearch.query]);

  const updateExerciseName = (dayIndex, exerciseIndex, value) => {
    updateExercise(dayIndex, exerciseIndex, 'nome', value);
    setExerciseSearch({ dayIndex, exerciseIndex, query: value, results: [] });
  };

  const selectExercise = (dayIndex, exerciseIndex, exercise) => {
    updateExercise(dayIndex, exerciseIndex, 'nome', exercise.nome);
    setExerciseSearch({ dayIndex: null, exerciseIndex: null, query: '', results: [] });
  };
  const preview = useMemo(() => (auto ? autoSchedule(datainizio, datafine, weekdays, giorni.length) : []), [auto, datainizio, datafine, weekdays, giorni.length]);
  const saveEdit = async (days) => {
    if (!nome.trim() || !datafine) return Alert.alert('Errore', 'Inserisci nome e data di scadenza');
    if (missingCardio(days)) return Alert.alert('Errore', 'Scegli l\'allenamento di ogni giorno cardio o funzionale');
    if (datainizio && datafine < datainizio) return Alert.alert('Errore', 'La data scadenza deve essere successiva alla data inizio');
    if (!editAuto && days.some((day) => !day.schedaid && !day.data)) return Alert.alert('Errore', 'Indica la data del primo allenamento per ogni giorno nuovo');
    setSaving(true);
    try {
      const { data } = await api.put('/calendar/strength-sheets', {
        schedaIds: editSheet.giorni.map((day) => day.schedaid),
        nome: nome.trim(),
        datafine,
        // giorni aggiunti in modifica (senza schedaid)
        rimuoviGiorni: days.filter((day) => day.schedaid && day.rimosso).map((day) => day.schedaid),
        nuoviGiorni: days.filter((day) => !day.schedaid).map((day) => ({
          data: day.data || null,
          note: day.note,
          ...dayPayload(day),
        })),
        giorni: days.filter((day) => day.schedaid && !day.rimosso).map((day) => ({
          schedaid: day.schedaid,
          note: day.note,
          ...dayPayload(day),
        })),
      });
      Alert.alert('Scheda aggiornata', data?.message || 'Modifiche salvate');
      navigation.goBack();
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile salvare le modifiche');
    } finally {
      setSaving(false);
    }
  };
  // scheda della libreria: solo nome, giornate ed esercizi
  const saveTemplate = async (days) => {
    if (!nome.trim()) return Alert.alert('Errore', 'Dai un nome alla scheda');
    if (missingCardio(days)) return Alert.alert('Errore', 'Scegli l\'allenamento di ogni giorno cardio o funzionale');
    setSaving(true);
    try {
      const body = {
        nome: nome.trim(),
        giorni: days.map((day, index) => ({
          nome: day.nomeGiorno || `Giorno ${index + 1}`,
          note: day.note,
          ...dayPayload(day),
          cardio: TEMPLATE_DAYS[day.tipo] ? day.cardio : null,
        })),
      };
      if (route.params?.librarySheet?.sheet_id) await api.put(`/library-sheets/${route.params.librarySheet.sheet_id}`, body);
      else await api.post('/library-sheets', body);
      navigation.goBack();
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile salvare la scheda in libreria');
    } finally {
      setSaving(false);
    }
  };
  const save = async (daysArg) => {
    const days = daysArg || giorni;
    if (!daysArg) {
      const renames = findRenames(days);
      if (renames.length) { setRenamePrompt({ list: renames, days }); return; }
    }
    if (daysArg) setGiorni(days);
    if (templateMode) return saveTemplate(days);
    if (isEdit) return saveEdit(days);
    if (!nome.trim() || !datainizio || !datafine || (!auto && !days.some((day) => day.data))) return Alert.alert('Errore', 'Inserisci nome scheda, data inizio e data scadenza');
    if (auto && !weekdays.length) return Alert.alert('Errore', 'Scegli i giorni della settimana in cui l\'atleta si allena');
    if (datafine < datainizio) return Alert.alert('Errore', 'La data scadenza deve essere successiva alla data inizio');
    if (missingCardio(days)) return Alert.alert('Errore', 'Scegli l\'allenamento di ogni giorno cardio o funzionale');
    setSaving(true);
    try {
      const payloadDays = days.map(({ cardio, ...day }) => ({ ...day, ...dayPayload({ ...day, cardio }) }));
      const { data } = await api.post('/calendar/strength-sheets', { utenteId: targetUserId, nome: nome.trim(), dataInizio: datainizio, datafine, giorni: payloadDays, ...(auto ? { programmazione: 'auto', giorniSettimana: weekdays } : {}) });
      if (auto) Alert.alert('Scheda creata', `${data?.occorrenze || 0} allenamenti inseriti in calendario sui giorni scelti.`);
      navigation.goBack();
    }
    catch (error) { Alert.alert('Errore', error?.response?.data?.message || 'Impossibile creare la scheda'); }
    finally { setSaving(false); }
  };
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={typography.h1}>{templateMode ? (route.params?.librarySheet?.sheet_id ? 'Scheda in libreria' : 'Nuova scheda in libreria') : isEdit ? 'Modifica scheda' : 'Nuova scheda pesistica'}</Text>
    {templateMode && <Text style={styles.editHint}>Le schede della libreria non hanno date: le scegli quando la assegni a un atleta.</Text>}
    {!!route.params?.fromLibrary && <Text style={styles.editHint}>Scheda presa dalla libreria: scegli le date, cambia quello che serve per questo atleta e salva.</Text>}
    {isEdit && <Text style={styles.editHint}>Le modifiche valgono per gli allenamenti in programma da domani in poi; quelli già svolti restano com'erano.</Text>}
    <Text style={styles.label}>Nome scheda</Text><TextInput value={nome} onChangeText={setNome} style={styles.input} placeholder="Nome scheda" />
    {templateMode ? null : isEdit
      ? <Text style={styles.label}>Inizio scheda: {datainizio ? datainizio.split('-').reverse().join('/') : '—'}{editSheet.programmazione === 'auto' ? ' · programmazione automatica' : ''}</Text>
      : <><Text style={styles.label}>Data inizio scheda</Text><DateField value={datainizio} onChange={updateStartDate} placeholder="Seleziona data inizio" /></>}
    {!templateMode && <><Text style={styles.label}>Data scadenza scheda</Text><DateField value={datafine} onChange={setDatafine} placeholder="Seleziona scadenza" /></>}
    {!isEdit && !templateMode && <View style={styles.autoCard}>
      <View style={styles.autoRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.autoTitle}>Programmazione automatica</Text>
          <Text style={styles.autoHint}>{profileDays.length ? `Giorni indicati da ${selectedAthlete?.nome || 'l\'atleta'}: ${profileDays.map((d) => WEEKDAY_LABELS[d - 1]).join(', ')}` : 'L\'atleta non ha indicato i giorni nel profilo: sceglili tu.'}</Text>
        </View>
        <Switch value={auto} onValueChange={setAuto} trackColor={{ true: colors.primary }} />
      </View>
      {auto && (
        <>
          <View style={styles.weekdays}>
            {WEEKDAY_LABELS.map((label, index) => {
              const active = weekdays.includes(index + 1);
              return (
                <Pressable key={label} onPress={() => toggleWeekday(index + 1)} style={[styles.weekday, active && styles.weekdayActive]}>
                  <Text style={[styles.weekdayText, active && styles.weekdayTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.autoHint}>I giorni della scheda si susseguono sui giorni scelti (max {Math.min(giorni.length, weekdays.length || giorni.length)} a settimana), dalla data di inizio alla scadenza.</Text>
          {preview.length > 0 && (
            <View style={styles.preview}>
              <Text style={styles.previewTitle}>{preview.length} allenamenti in calendario · prime settimane:</Text>
              {preview.slice(0, 10).map((entry) => (
                <Text key={entry.data} style={styles.previewRow}>
                  {new Date(`${entry.data}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: '2-digit' })} · Giorno {entry.giorno + 1}
                </Text>
              ))}
              {preview.length > 10 && <Text style={styles.previewRow}>…</Text>}
            </View>
          )}
        </>
      )}
    </View>}
    {giorni.map((day, dayIndex) => <View key={dayIndex} style={styles.dayCard}>
      <View style={styles.dayTitleRow}>
        <View style={{ flex: 1 }}>
          <Text style={typography.h2}>{day.nomeGiorno || `Giorno ${dayIndex + 1}`}</Text>
          {(() => {
            if (TEMPLATE_DAYS[day.tipo] || day.rimosso) return null;
            const seconds = strengthSeconds(day.esercizi);
            return seconds > 0 ? <Text style={styles.durationHint}>⏱ Durata stimata ~{Math.max(5, Math.round(seconds / 300) * 5)} min (serie × lavoro + recupero)</Text> : null;
          })()}
        </View>
        {isEdit && !day.schedaid && <Pressable onPress={() => removeNewDay(dayIndex)} hitSlop={8} accessibilityLabel="Togli il giorno nuovo"><Ionicons name="close-circle-outline" size={22} color={colors.danger} /></Pressable>}
        {isEdit && !!day.schedaid && !day.rimosso && savedLeft(giorni) > 1 && (
          <Pressable onPress={() => toggleRemoveSaved(dayIndex)} hitSlop={8} style={styles.removeDayBtn} accessibilityLabel={`Elimina ${day.nomeGiorno || `Giorno ${dayIndex + 1}`}`}>
            <Ionicons name="trash-outline" size={16} color={colors.danger} /><Text style={styles.removeDayText}>Elimina giorno</Text>
          </Pressable>
        )}
        {!isEdit && giorni.length > 1 && (
          <Pressable onPress={() => removeDay(dayIndex)} hitSlop={8} style={styles.removeDayBtn} accessibilityLabel={`Elimina ${day.nomeGiorno || `Giorno ${dayIndex + 1}`}`}>
            <Ionicons name="trash-outline" size={16} color={colors.danger} /><Text style={styles.removeDayText}>Elimina giorno</Text>
          </Pressable>
        )}
      </View>
      {day.rimosso ? (
        <View style={styles.removedBox}>
          <Text style={styles.removedText}>Questo giorno verrà tolto dalla scheda quando salvi: spariscono i suoi allenamenti da fare da oggi in poi{editAuto ? ' e il calendario viene riprogrammato con i giorni rimasti' : ''}. Quelli già svolti restano nel calendario.</Text>
          <Pressable onPress={() => toggleRemoveSaved(dayIndex)} style={styles.cardioBtn} accessibilityLabel="Tieni il giorno"><Text style={styles.cardioBtnText}>Tienilo</Text></Pressable>
        </View>
      ) : <>
      {isEdit && !day.schedaid && (editAuto
        ? <Text style={styles.editHint}>Giorno nuovo: dal primo allenamento in programma dopo oggi il calendario viene riprogrammato con tutti i giorni della scheda sui giorni della settimana scelti.</Text>
        : <><Text style={styles.label}>Primo allenamento di questo giorno</Text><DateField value={day.data} onChange={(value) => updateDay(dayIndex, 'data', value)} /><Text style={styles.editHint}>Poi si ripete ogni settimana fino alla scadenza della scheda.</Text></>)}
      {!auto && !isEdit && !templateMode && <><Text style={styles.label}>Data calcolata</Text><DateField value={day.data} onChange={(value) => updateDay(dayIndex, 'data', value)} /></>}
      {!auto && !isEdit && !templateMode && dayIndex > 0 && <><Text style={styles.label}>Dopo quanti giorni dal giorno precedente?</Text><TextInput value={String(day.daysAfter)} onChangeText={(value) => updateDayInterval(dayIndex, value)} keyboardType="numeric" style={styles.input} placeholder="Giorni" /></>}
      <View style={styles.typeSwitch}>
        {[['forza', 'Forza', 'barbell-outline'], ['cardio', 'Cardio', 'heart-outline'], ['funzionale', 'Funzionale', 'flash-outline']].map(([key, label, icon]) => {
          const active = (day.tipo || 'forza') === key;
          return (
            <Pressable key={key} style={[styles.typeOption, active && styles.typeOptionActive]} onPress={() => setDayType(dayIndex, key)} accessibilityRole="radio" accessibilityState={{ checked: active }}>
              <Ionicons name={icon} size={16} color={active ? '#fff' : colors.textMuted} />
              <Text style={[styles.typeOptionText, active && styles.typeOptionTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.label}>Note giornata</Text><TextInput value={day.note} onChangeText={(value) => updateDay(dayIndex, 'note', value)} style={styles.input} accessibilityLabel="Note giornata" />
      {TEMPLATE_DAYS[day.tipo] ? (
        <View style={styles.cardioCard}>
          {day.cardio?.templateid ? (
            <>
              <View style={styles.cardioHead}>
                <Ionicons name={day.tipo === 'funzionale' ? 'flash' : 'pulse'} size={20} color={day.tipo === 'funzionale' ? colors.primary : sportInfo(day.cardio.sport)?.color || colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardioName} numberOfLines={2}>{day.cardio.nome}</Text>
                  <Text style={styles.cardioMeta}>{day.tipo === 'funzionale' ? 'Funzionale' : sportInfo(day.cardio.sport)?.label || day.cardio.sport}{day.cardio.durata_minuti ? ` · ${day.cardio.durata_minuti} min` : ''}</Text>
                </View>
              </View>
              <View style={styles.cardioActions}>
                <Pressable style={styles.cardioBtn} onPress={() => editCardio(dayIndex)} disabled={cardioBusy === dayIndex}>
                  {cardioBusy === dayIndex ? <ActivityIndicator color={colors.primary} size="small" /> : <Text style={styles.cardioBtnText}>{day.tipo === 'funzionale' ? 'Modifica blocchi' : 'Modifica fasi'}</Text>}
                </Pressable>
                <Pressable style={styles.cardioBtn} onPress={() => openCardioPicker(dayIndex)}><Text style={styles.cardioBtnText}>Cambia</Text></Pressable>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.cardioMeta}>{TEMPLATE_DAYS[day.tipo].calendarHint}</Text>
              <View style={styles.cardioActions}>
                <Pressable style={styles.cardioBtn} onPress={() => openCardioPicker(dayIndex)}><Text style={styles.cardioBtnText}>Scegli dalla libreria</Text></Pressable>
                <Pressable style={styles.cardioBtn} onPress={() => createCardio(dayIndex)} disabled={cardioBusy === dayIndex}>
                  {cardioBusy === dayIndex ? <ActivityIndicator color={colors.primary} size="small" /> : <Text style={styles.cardioBtnText}>Crea nuovo</Text>}
                </Pressable>
              </View>
            </>
          )}
          <Text style={styles.cardioNote}>È una versione solo di questa scheda: le modifiche non cambiano la libreria.</Text>
        </View>
      ) : <>
      {day.esercizi.length > 1 && <Text style={styles.dragHint}>Trascina ≡ (o usa le frecce) per cambiare l'ordine degli esercizi</Text>}
      <DraggableList
        data={day.esercizi}
        keyExtractor={(exercise) => exercise.key}
        onReorder={(from, to) => reorderExercise(dayIndex, from, to)}
        renderItem={({ item: exercise, index: exerciseIndex, handleProps, moveUp, moveDown, dragging }) => <View style={[styles.exercise, styles.exerciseRow, editorSegment(supersetInfo(day.esercizi)[exerciseIndex]), dragging && styles.exerciseDragging]}>
        <ReorderHandle handleProps={handleProps} moveUp={moveUp} moveDown={moveDown} />
        <View style={{ flex: 1 }}>
        <EditorSupersetHeader info={supersetInfo(day.esercizi)[exerciseIndex]} />
        {supersetInfo(day.esercizi)[exerciseIndex] && <Text style={styles.ssBadge}>{supersetInfo(day.esercizi)[exerciseIndex].label}</Text>}
        <View style={styles.exerciseTop}><Text style={styles.exerciseNumber}>{exerciseIndex + 1}</Text><View style={{ flex: 1 }}>
<TextInput value={exercise.nome} onFocus={() => setExerciseSearch({ dayIndex, exerciseIndex, query: exercise.nome || '', results: [] })} onChangeText={(value) => updateExerciseName(dayIndex, exerciseIndex, value)} style={styles.input} placeholder="Cerca esercizio o scrivi manualmente" /></View><Pressable onPress={() => removeExercise(dayIndex, exerciseIndex)} hitSlop={8} style={styles.removeBtn} accessibilityLabel="Elimina esercizio"><Ionicons name="trash-outline" size={18} color={colors.danger} /></Pressable></View>
        {exerciseSearch.dayIndex === dayIndex && exerciseSearch.exerciseIndex === exerciseIndex && <ExerciseSuggestions query={exerciseSearch.query} results={exerciseSearch.results} onSelect={(result) => selectExercise(dayIndex, exerciseIndex, result)} />}
        <View style={styles.row}><ValuePicker value={exercise.serie} field="serie" label="Serie" onChange={(value) => updateExercise(dayIndex, exerciseIndex, 'serie', value)} style={styles.small} /><ValuePicker value={exercise.ripetizioni} field="ripetizioni" label="Rip" onChange={(value) => updateExercise(dayIndex, exerciseIndex, 'ripetizioni', value)} style={styles.small} /><TextInput value={exercise.recupero} onChangeText={(value) => updateExercise(dayIndex, exerciseIndex, 'recupero', value)} style={[styles.input, styles.medium]} placeholder="Recupero" /></View>
        <TextInput value={exercise.descrizione} onChangeText={(value) => updateExercise(dayIndex, exerciseIndex, 'descrizione', value)} style={styles.input} placeholder="Descrizione" />
        {!templateMode && !!targetUserId && <ExerciseHistory nome={exercise.nome} athleteId={targetUserId} isCoach defaultOpen={false} />}
        <View style={styles.warmupRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.warmupLabel}>Serie di riscaldamento</Text>
            <Text style={styles.warmupHint}>Aggiunge 1 serie in più prima di quelle di lavoro (anche su Garmin)</Text>
          </View>
          <Switch value={!!exercise.riscaldamento} onValueChange={(value) => updateExercise(dayIndex, exerciseIndex, 'riscaldamento', value)} trackColor={{ true: colors.primary }} />
        </View>
        {exerciseIndex < day.esercizi.length - 1 && <Pressable style={[styles.ssToggle, linkedToNext(day.esercizi, exerciseIndex) && styles.ssToggleOn]} onPress={() => toggleSuperset(dayIndex, exerciseIndex)} accessibilityRole="checkbox" accessibilityState={{ checked: linkedToNext(day.esercizi, exerciseIndex) }}>
          <Ionicons name={linkedToNext(day.esercizi, exerciseIndex) ? 'link' : 'link-outline'} size={16} color={linkedToNext(day.esercizi, exerciseIndex) ? '#fff' : SUPERSET_COLOR} />
          <Text style={[styles.ssToggleText, linkedToNext(day.esercizi, exerciseIndex) && styles.ssToggleTextOn]}>{linkedToNext(day.esercizi, exerciseIndex) ? 'Collegato al successivo · tocca per staccarlo' : 'Metti in superserie con il successivo'}</Text>
        </Pressable>}
        </View>
      </View>}
      />
<Pressable style={styles.addExerciseBtn} onPress={() => addExercise(dayIndex)}><Text style={styles.addExerciseText}>+ Aggiungi esercizio</Text></Pressable>
      </>}
      </>}
    </View>)}
    {isEdit && giorni.length < 7 && <Pressable style={styles.addDay} onPress={addEditDay}><Text style={styles.addDayText}>+ Aggiungi giorno ({giorni.length}/7)</Text></Pressable>}
    {!isEdit && giorni.length < 7 && <Pressable style={styles.addDay} onPress={addDay}><Text style={styles.addDayText}>+ Aggiungi giorno ({giorni.length}/7)</Text></Pressable>}
    <Modal visible={cardioPicker !== null} transparent animationType="slide" onRequestClose={() => setCardioPicker(null)}>
      <View style={styles.pickerOverlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setCardioPicker(null)} />
        <View style={styles.pickerCard}>
          <Text style={typography.h2}>{giorni[cardioPicker]?.tipo === 'funzionale' ? 'Allenamento funzionale' : 'Allenamento cardio'}</Text>
          <Text style={styles.cardioMeta}>Scegli un allenamento {giorni[cardioPicker]?.tipo === 'funzionale' ? 'funzionale' : 'endurance'} della libreria: nella scheda ne viene usata una copia.</Text>
          <FlatList
            data={enduranceLibrary}
            keyExtractor={(item) => String(item.templateid)}
            style={{ maxHeight: 380, marginTop: spacing.sm }}
            renderItem={({ item }) => {
              const info = cardioInfo(item);
              return (
                <Pressable style={styles.pickRow} onPress={() => chooseCardio(cardioPicker, item)} disabled={cardioBusy !== null}>
                  <View style={[styles.pickDot, { backgroundColor: (info.sport && sportInfo(info.sport)?.color) || colors.primary }]} />
                  <Text style={styles.pickName} numberOfLines={1}>{item.nometemplate}</Text>
                  {!!info.durata_minuti && <Text style={styles.cardioMeta}>{info.durata_minuti} min</Text>}
                </Pressable>
              );
            }}
            ListEmptyComponent={<Text style={styles.cardioMeta}>Nessun allenamento {giorni[cardioPicker]?.tipo === 'funzionale' ? 'funzionale' : 'endurance'} in libreria.</Text>}
          />
          <Pressable style={[styles.cardioBtn, { marginTop: spacing.md, alignSelf: 'stretch' }]} onPress={() => createCardio(cardioPicker)} disabled={cardioBusy !== null}>
            <Text style={styles.cardioBtnText}>+ Crea un allenamento nuovo</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
    <Modal visible={!!renamePrompt} transparent animationType="fade" onRequestClose={() => setRenamePrompt(null)}>
      <View style={styles.renameOverlay}>
        <View style={styles.renameCard}>
          <Text style={typography.h2}>Esercizio cambiato</Text>
          <Text style={styles.cardioMeta}>Lo cambio solo in quel giorno o in tutta la scheda?</Text>
          <ScrollView style={{ maxHeight: 360 }}>
            {(renamePrompt?.list || []).map((item, index) => (
              <View key={`${item.da}-${index}`} style={styles.renameRow}>
                <Text style={styles.renameTitle}>{item.da} → {item.a}</Text>
                <Text style={styles.cardioMeta}>Cambiato nel {item.giorno} · c'è anche in: {item.altrove.join(', ')}</Text>
                <View style={styles.renameChoices}>
                  {[[false, `Solo nel ${item.giorno}`], [true, 'In tutta la scheda']].map(([value, label]) => (
                    <Pressable key={label} style={[styles.typeOption, item.tutti === value && styles.typeOptionActive]} accessibilityRole="radio" accessibilityState={{ checked: item.tutti === value }}
                      onPress={() => setRenamePrompt((current) => ({ ...current, list: current.list.map((row, i) => (i === index ? { ...row, tutti: value } : row)) }))}>
                      <Text style={[styles.typeOptionText, item.tutti === value && styles.typeOptionTextActive]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
          <View style={styles.actions}>
            <Pressable style={styles.cancel} onPress={() => setRenamePrompt(null)}><Text>Annulla</Text></Pressable>
            <Pressable style={styles.save} onPress={() => { const prompt = renamePrompt; setRenamePrompt(null); save(applyRenames(prompt.days, prompt.list)); }}>
              <Text style={styles.saveText}>{templateMode ? 'Salva in libreria' : isEdit ? 'Salva modifiche' : 'Salva scheda'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
    <View style={styles.actions}><Pressable style={styles.cancel} onPress={() => navigation.goBack()} disabled={saving}><Text>Annulla</Text></Pressable><Pressable style={styles.save} onPress={() => save()} disabled={saving}>{saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveText}>{templateMode ? 'Salva in libreria' : isEdit ? 'Salva modifiche' : 'Salva scheda'}</Text>}</Pressable></View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  typeSwitch: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  typeOption: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  typeOptionActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeOptionText: { fontWeight: '700', color: colors.textMuted },
  typeOptionTextActive: { color: '#fff' },
  cardioCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, gap: spacing.sm },
  cardioHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardioName: { fontSize: 16, fontWeight: '800', color: colors.text },
  cardioMeta: { fontSize: 13, color: colors.textMuted },
  cardioActions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  cardioBtn: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface, alignItems: 'center' },
  cardioBtnText: { color: colors.primary, fontWeight: '700' },
  cardioNote: { fontSize: 12, color: colors.textMuted },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end', alignItems: 'center' },
  pickerCard: { width: '100%', maxWidth: 640, backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickDot: { width: 10, height: 10, borderRadius: 5 },
  pickName: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  dayTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  removeDayBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 8, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.danger },
  removeDayText: { color: colors.danger, fontWeight: '700', fontSize: 12 },
  removedBox: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: '#FEF2F2', gap: spacing.sm, alignItems: 'flex-start' },
  removedText: { fontSize: 13, color: colors.text, lineHeight: 19 },
  renameOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  renameCard: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  renameRow: { paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 },
  renameTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  renameChoices: { flexDirection: 'row', gap: spacing.sm, marginTop: 4 },
  durationHint: { fontSize: 13, color: colors.primary, fontWeight: '700', marginTop: 2 }, warmupRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4, marginBottom: spacing.xs }, warmupLabel: { fontSize: 13, fontWeight: '700', color: colors.text }, warmupHint: { ...typography.caption, fontSize: 11 }, ssBadge: { alignSelf: 'flex-start', color: '#fff', backgroundColor: SUPERSET_COLOR, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, fontSize: 11, fontWeight: '800', marginBottom: 4, overflow: 'hidden' }, ssToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderWidth: 1, borderColor: SUPERSET_COLOR, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, marginTop: 2 }, ssToggleOn: { backgroundColor: SUPERSET_COLOR }, ssToggleText: { color: SUPERSET_COLOR, fontWeight: '700', fontSize: 12 }, ssToggleTextOn: { color: '#fff' }, addExerciseBtn: { marginTop: spacing.sm, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center', backgroundColor: colors.primaryLight },   addExerciseText: { color: colors.primary, fontWeight: '800', fontSize: 15 },  editHint: { ...typography.caption, marginTop: spacing.xs, color: colors.primary }, dragHint: { ...typography.caption, marginTop: spacing.sm }, exerciseRow: { flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start' }, exerciseDragging: { borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primaryLight }, exerciseTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs }, exerciseNumber: { width: 20, fontWeight: '800', color: colors.primary, textAlign: 'center' }, removeBtn: { padding: 6 }, autoCard: { marginTop: spacing.lg, backgroundColor: colors.primaryLight, borderRadius: radius.md, padding: spacing.md }, autoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm }, autoTitle: { fontSize: 15, fontWeight: '800', color: colors.primary }, autoHint: { ...typography.caption, marginTop: 4 }, weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm }, weekday: { borderWidth: 1, borderColor: colors.primary, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.surface }, weekdayActive: { backgroundColor: colors.primary }, weekdayText: { color: colors.primary, fontWeight: '700' }, weekdayTextActive: { color: '#fff' }, preview: { marginTop: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.sm, padding: spacing.sm }, previewTitle: { fontSize: 12, fontWeight: '800', color: colors.text, marginBottom: 4 }, previewRow: { fontSize: 12, color: colors.textMuted, textTransform: 'capitalize' }, screen: { flex: 1, backgroundColor: colors.bg }, content: { padding: spacing.lg, paddingBottom: spacing.xxl }, label: { ...typography.caption, marginTop: spacing.md, marginBottom: spacing.xs }, input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm, backgroundColor: colors.surface, marginBottom: spacing.xs }, dayCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.lg }, exercise: { backgroundColor: colors.surfaceAlt, padding: spacing.sm, borderRadius: radius.sm, marginTop: spacing.sm }, suggestion: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.sm }, suggestionText: { color: colors.text, fontWeight: '600' }, row: { flexDirection: 'row', gap: spacing.xs }, small: { flex: 1, minWidth: 64 }, medium: { flex: 2, minWidth: 0 }, addLink: { color: colors.primary, fontWeight: '700', marginTop: spacing.sm }, addDay: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.primary, borderRadius: radius.md, padding: spacing.md, alignItems: 'center', marginTop: spacing.lg }, addDayText: { color: colors.primary, fontWeight: '700' }, actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl }, cancel: { flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: spacing.md, alignItems: 'center' }, save: { flex: 1, backgroundColor: colors.primary, borderRadius: radius.md, padding: spacing.md, alignItems: 'center' }, saveText: { color: '#fff', fontWeight: '700' } });