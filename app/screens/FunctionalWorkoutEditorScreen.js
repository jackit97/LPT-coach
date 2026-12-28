import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Pressable, ActivityIndicator, Alert, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import DateField from '../components/DateField';
import ValuePicker from '../components/ValuePicker';
import RpeSelector from '../components/RpeSelector';
import { trimpFromRpe } from '../utils/endurance';
import { useAthlete } from '../context/AthleteContext';
import { BLOCK_TYPES, UNITS, emptyBlock, blocksOf, flattenBlocks, blockTitle, blocksMinutes, blockSegments, groupTitle } from '../utils/functional';
import { colors, spacing, radius, typography } from '../theme';
import ExerciseSuggestions from '../components/ExerciseSuggestions';

// Intervalli EMOM e recuperi tra i blocchi (secondi)
// intervalli (stile Tabata): secondi di lavoro e di pausa per esercizio
const INTERVAL_WORK = [10, 15, 20, 30, 40, 45, 60, 90, 120];
const INTERVAL_PAUSE = [0, 5, 10, 15, 20, 30, 45, 60];
const EMOM_EVERY = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 420, 480, 540, 600];
const BLOCK_REST = [0, 60, 90, 120, 180, 300];
const fmtSec = (seconds) => (!seconds ? 'Nessuno' : seconds % 60 === 0 ? `${seconds / 60}'` : seconds > 60 ? `${Math.floor(seconds / 60)}'${seconds % 60}"` : `${seconds}"`);

let keySeq = 0;
const newKey = () => `f${Date.now()}-${keySeq += 1}`;
const emptyExercise = () => ({ _key: newKey(), nome: '', amount: '', unit: 'ripetizioni', note: '' });
const withKeys = (block) => ({ ...block, _key: newKey(), esercizi: (block.esercizi?.length ? block.esercizi : [{}]).map((exercise) => ({ ...emptyExercise(), ...exercise, _key: newKey() })) });
const newBlock = (tipo) => withKeys({ ...emptyBlock(tipo), esercizi: [] });
const GROUP_REST = [0, 30, 60, 90, 120, 180, 300];
let groupSeq = 0;
const newGroupId = () => `g${Date.now().toString(36)}${groupSeq += 1}`;
// gruppi sempre consecutivi: un blocco finito in mezzo a un gruppo ne entra a far parte,
// un blocco rimasto da solo con il suo gruppo esce dal gruppo
const tidyGroups = (list) => {
  const joined = list.map((block, index) => {
    const before = list[index - 1]?.gruppo;
    const after = list[index + 1]?.gruppo;
    if (!block.gruppo && before && after && before.id === after.id) return { ...block, gruppo: { ...before } };
    return block;
  });
  return joined.map((block, index) => {
    if (!block.gruppo) return block;
    const near = [joined[index - 1], joined[index + 1]].some((other) => other?.gruppo?.id === block.gruppo.id);
    return near ? block : { ...block, gruppo: null };
  });
};

// Allenamento funzionale a blocchi: circuiti, EMOM, AMRAP e For Time come nei WOD Hyrox
export default function FunctionalWorkoutEditorScreen({ route, navigation }) {
  const { targetUserId } = useAthlete();
  const workoutId = route.params?.workoutId || null;
  const libraryTemplateId = route.params?.libraryTemplateId || null;
  const planOnly = !!route.params?.planOnly; // versione usata solo in un piano (o in una scheda): non compare nella libreria
  const ownerLabel = route.params?.ownerLabel === 'scheda' ? 'scheda' : 'piano';
  const libraryMode = !!route.params?.libraryMode || !!libraryTemplateId;
  const [date, setDate] = useState(route.params?.date || new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState(route.params?.coachNote || '');
  const [rpe, setRpe] = useState('');
  const [duration, setDuration] = useState('');
  const [blocks, setBlocks] = useState(() => [newBlock('circuito')]);
  const [loading, setLoading] = useState(!!(workoutId || libraryTemplateId));
  const [search, setSearch] = useState({ key: null, query: '', results: [] });
  const [saving, setSaving] = useState(false);
  const [unitPicker, setUnitPicker] = useState(null); // { block, exercise }

  // caricamento: allenamento del calendario (modifica) o della libreria
  useEffect(() => {
    if (!workoutId && !libraryTemplateId) return;
    const request = workoutId ? api.get(`/calendar/${workoutId}`) : api.get(`/workouts/templates/${libraryTemplateId}`);
    request.then(({ data }) => {
      setTitle((workoutId ? data.titolo : data.nometemplate) || '');
      setDescription((workoutId ? data.descrizione : data.notegenerali) || '');
      if (workoutId && data.data) setDate(String(data.data).slice(0, 10));
      setRpe(data.rpe_pianificato ? String(data.rpe_pianificato) : '');
      const minutes = data.durata_minuti || (data.durata_secondi ? Math.round(data.durata_secondi / 60) : null);
      // durata uguale alla stima dei blocchi (o vuota) = automatica: si aggiorna mentre si modificano i blocchi
      const loadedBlocks = blocksOf(data.funzionale_json, data.esercizi);
      setDuration(minutes && minutes !== blocksMinutes(loadedBlocks) ? String(minutes) : '');
      const loaded = blocksOf(data.funzionale_json, data.esercizi);
      setBlocks(loaded.length ? loaded.map(withKeys) : [newBlock('circuito')]);
    }).catch(() => Alert.alert('Errore', 'Impossibile caricare l\'allenamento'))
      .finally(() => setLoading(false));
  }, [workoutId, libraryTemplateId]);

  useEffect(() => {
    if (search.key === null || search.query.trim().length < 2) { setSearch((current) => ({ ...current, results: [] })); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try { const { data } = await api.get('/exercises', { params: { q: search.query.trim() } }); if (!cancelled) setSearch((current) => ({ ...current, results: data || [] })); }
      catch { if (!cancelled) setSearch((current) => ({ ...current, results: [] })); }
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search.key, search.query]);

  // ---- modifiche ----
  const updateBlock = (bi, patch) => setBlocks((current) => current.map((block, index) => (index === bi ? { ...block, ...patch } : block)));
  const changeType = (bi, tipo) => setBlocks((current) => current.map((block, index) => {
    if (index !== bi) return block;
    const defaults = emptyBlock(tipo);
    return { ...block, tipo, minuti: block.minuti || defaults.minuti, ogni: block.ogni || 60, giri: block.giri || 1, lavoro: block.lavoro || defaults.lavoro, pausa: block.pausa ?? defaults.pausa };
  }));
  const moveBlock = (bi, delta) => setBlocks((current) => {
    const to = bi + delta;
    if (to < 0 || to >= current.length) return current;
    const next = [...current];
    [next[bi], next[to]] = [next[to], next[bi]];
    return tidyGroups(next);
  });
  const removeBlock = (bi) => setBlocks((current) => (current.length > 1 ? tidyGroups(current.filter((_, index) => index !== bi)) : current));
  // gruppi ripetuti: il blocco bi e il successivo si ripetono insieme (se uno dei due e' gia' in un gruppo, il gruppo si allarga)
  const linkNext = (bi) => setBlocks((current) => {
    if (bi >= current.length - 1) return current;
    const mine = current[bi].gruppo;
    const theirs = current[bi + 1].gruppo;
    const gruppo = mine || theirs || { id: newGroupId(), giri: 2, recupero: 0 };
    const absorb = new Set([mine?.id, theirs?.id].filter(Boolean));
    return current.map((block, index) => (index === bi || index === bi + 1 || absorb.has(block.gruppo?.id) ? { ...block, gruppo: { ...gruppo } } : block));
  });
  const updateGroup = (id, patch) => setBlocks((current) => current.map((block) => (block.gruppo?.id === id ? { ...block, gruppo: { ...block.gruppo, ...patch } } : block)));
  const ungroup = (id) => setBlocks((current) => current.map((block) => (block.gruppo?.id === id ? { ...block, gruppo: null } : block)));
  const duplicateBlock = (bi) => setBlocks((current) => [...current.slice(0, bi + 1), withKeys(JSON.parse(JSON.stringify(current[bi]))), ...current.slice(bi + 1)]);
  const updateExercise = (bi, ei, patch) => setBlocks((current) => current.map((block, index) => (index !== bi ? block : {
    ...block, esercizi: block.esercizi.map((exercise, exerciseIndex) => (exerciseIndex === ei ? { ...exercise, ...patch } : exercise)),
  })));
  const addExercise = (bi) => setBlocks((current) => current.map((block, index) => (index === bi ? { ...block, esercizi: [...block.esercizi, emptyExercise()] } : block)));
  const removeExercise = (bi, ei) => setBlocks((current) => current.map((block, index) => (index === bi ? { ...block, esercizi: block.esercizi.filter((_, exerciseIndex) => exerciseIndex !== ei) } : block)));
  const moveExercise = (bi, ei, delta) => setBlocks((current) => current.map((block, index) => {
    if (index !== bi) return block;
    const to = ei + delta;
    if (to < 0 || to >= block.esercizi.length) return block;
    const list = [...block.esercizi];
    [list[ei], list[to]] = [list[to], list[ei]];
    return { ...block, esercizi: list };
  }));

  // blocchi da salvare (senza chiavi interne ed esercizi vuoti)
  const cleanBlocks = () => blocks
    .map(({ _key, esercizi, ...block }) => ({ ...block, esercizi: esercizi.filter((exercise) => exercise.nome.trim()).map(({ _key: key, ...exercise }) => ({ ...exercise, nome: exercise.nome.trim() })) }))
    .filter((block) => block.esercizi.length);
  const estimated = blocksMinutes(cleanBlocks());

  const save = async () => {
    const blocchi = cleanBlocks();
    if (!title.trim()) return Alert.alert('Errore', 'Il titolo è obbligatorio');
    if (!blocchi.length) return Alert.alert('Errore', 'Aggiungi almeno un esercizio');
    const minutes = duration ? Number(duration) : estimated;
    setSaving(true);
    try {
      if (libraryMode) {
        const payload = {
          nomeTemplate: title.trim(), noteGenerali: description || null, tipo: 'funzionale', durataMinuti: minutes || null, rpePianificato: rpe ? Number(rpe) : null,
          blocchi, esercizi: flattenBlocks(blocchi).map((exercise) => ({ ...exercise, descrizione: exercise.note })),
        };
        if (libraryTemplateId) await api.put(`/workouts/templates/${libraryTemplateId}`, payload);
        else await api.post('/workouts/templates', payload);
        navigation.goBack();
        return;
      }
      if (!date) return Alert.alert('Errore', 'Scegli la data');
      const payload = { data: date, titolo: title.trim(), descrizione: description, durataMinuti: minutes || null, rpePianificato: rpe ? Number(rpe) : null, blocchi };
      if (workoutId) {
        const { data } = await api.put(`/calendar/${workoutId}/functional`, payload);
        if (data?.garmin) Alert.alert('Allenamento aggiornato', data.garmin);
      } else {
        if (!targetUserId) return Alert.alert('Errore', 'Seleziona un atleta');
        await api.post('/calendar/functional', { ...payload, utenteId: targetUserId });
      }
      navigation.goBack();
    } catch (error) {
      Alert.alert('Errore', error?.response?.data?.message || 'Impossibile salvare l\'allenamento funzionale');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;

  const renderBlock = (block, bi) => {
    const type = BLOCK_TYPES.find((item) => item.key === block.tipo) || BLOCK_TYPES[0];
    return (
      <View key={block._key} style={styles.block}>
        <View style={styles.blockHead}>
          <View style={styles.blockBadge}><Text style={styles.blockBadgeText}>{String.fromCharCode(65 + bi)}</Text></View>
          <Text style={styles.blockTitle} numberOfLines={1}>{blockTitle(block)}</Text>
          <Pressable onPress={() => moveBlock(bi, -1)} disabled={bi === 0} hitSlop={6} accessibilityLabel="Sposta blocco su"><Ionicons name="chevron-up" size={20} color={bi === 0 ? colors.border : colors.textMuted} /></Pressable>
          <Pressable onPress={() => moveBlock(bi, 1)} disabled={bi === blocks.length - 1} hitSlop={6} accessibilityLabel="Sposta blocco giù"><Ionicons name="chevron-down" size={20} color={bi === blocks.length - 1 ? colors.border : colors.textMuted} /></Pressable>
          <Pressable onPress={() => duplicateBlock(bi)} hitSlop={6} accessibilityLabel="Duplica blocco"><Ionicons name="copy-outline" size={18} color={colors.textMuted} /></Pressable>
          {blocks.length > 1 && <Pressable onPress={() => removeBlock(bi)} hitSlop={6} accessibilityLabel="Elimina blocco"><Ionicons name="trash-outline" size={18} color={colors.danger} /></Pressable>}
        </View>

        <View style={styles.typeRow}>
          {BLOCK_TYPES.map((item) => (
            <Pressable key={item.key} style={[styles.typeChip, block.tipo === item.key && styles.typeChipActive]} onPress={() => changeType(bi, item.key)}>
              <Text style={[styles.typeChipText, block.tipo === item.key && styles.typeChipTextActive]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.typeHint}>{type.hint}</Text>

        <Text style={styles.label}>Nome del blocco (facoltativo)</Text>
        <TextInput value={block.nome} onChangeText={(value) => updateBlock(bi, { nome: value })} style={styles.input} accessibilityLabel="Nome del blocco" />

        <View style={styles.paramsRow}>
          {(block.tipo === 'circuito' || block.tipo === 'fortime' || block.tipo === 'intervalli') && (
            <View style={styles.param}>
              <Text style={styles.label}>Giri</Text>
              <ValuePicker value={String(block.giri || 1)} field="repeats" label="Giri" onChange={(value) => updateBlock(bi, { giri: Math.max(1, Number(value) || 1) })} />
            </View>
          )}
          {(block.tipo === 'emom' || block.tipo === 'amrap') && (
            <View style={styles.param}>
              <Text style={styles.label}>Minuti totali</Text>
              <ValuePicker value={String(block.minuti || '')} field="repeats" label="Minuti totali" onChange={(value) => updateBlock(bi, { minuti: Math.max(1, Number(value) || 1) })} />
            </View>
          )}
          {(block.tipo === 'fortime' || block.tipo === 'scala') && (
            <View style={styles.param}>
              <Text style={styles.label}>Tempo limite (min)</Text>
              <ValuePicker value={block.cap ? String(block.cap) : ''} field="repeats" label="Tempo limite in minuti" onChange={(value) => updateBlock(bi, { cap: Number(value) || null })} />
            </View>
          )}
        </View>
        {block.tipo === 'emom' && (
          <>
            <Text style={styles.label}>Ogni</Text>
            <View style={styles.chipsRow}>
              {EMOM_EVERY.map((seconds) => (
                <Pressable key={seconds} style={[styles.smallChip, block.ogni === seconds && styles.smallChipActive]} onPress={() => updateBlock(bi, { ogni: seconds })}>
                  <Text style={[styles.smallChipText, block.ogni === seconds && styles.smallChipTextActive]}>{fmtSec(seconds)}</Text>
                </Pressable>
              ))}
            </View>
            {/* E2MOM, E3MOM...: il totale dovrebbe essere un multiplo dell'intervallo */}
            {!!block.minuti && !!block.ogni && (block.minuti * 60) % block.ogni !== 0 && (() => {
              const lower = Math.floor((block.minuti * 60) / block.ogni) * block.ogni / 60;
              const upper = Math.ceil((block.minuti * 60) / block.ogni) * block.ogni / 60;
              return (
                <Text style={styles.typeHint}>
                  Con un intervallo di {fmtSec(block.ogni)} su {block.minuti}' l'ultimo giro resta incompleto: conviene {lower >= 1 && Number.isInteger(lower) ? `${lower}' o ` : ''}{Number.isInteger(upper) ? `${upper}'` : 'un multiplo dell\'intervallo'}.
                </Text>
              );
            })()}
            {block.esercizi.filter((exercise) => exercise.nome.trim()).length > 1 && (
              <Text style={styles.typeHint}>Gli esercizi si alternano: {fmtSec(block.ogni)} il primo, {fmtSec(block.ogni)} il secondo e così via.</Text>
            )}
          </>
        )}

        {block.tipo === 'intervalli' && (
          <>
            <Text style={styles.label}>Lavoro per esercizio</Text>
            <View style={styles.chipsRow}>
              {INTERVAL_WORK.map((seconds) => (
                <Pressable key={seconds} style={[styles.smallChip, block.lavoro === seconds && styles.smallChipActive]} onPress={() => updateBlock(bi, { lavoro: seconds })}>
                  <Text style={[styles.smallChipText, block.lavoro === seconds && styles.smallChipTextActive]}>{fmtSec(seconds)}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.label}>Pausa tra un esercizio e l'altro</Text>
            <View style={styles.chipsRow}>
              {INTERVAL_PAUSE.map((seconds) => (
                <Pressable key={seconds} style={[styles.smallChip, (block.pausa || 0) === seconds && styles.smallChipActive]} onPress={() => updateBlock(bi, { pausa: seconds })}>
                  <Text style={[styles.smallChipText, (block.pausa || 0) === seconds && styles.smallChipTextActive]}>{fmtSec(seconds)}</Text>
                </Pressable>
              ))}
            </View>
            {(() => {
              const n = block.esercizi.filter((exercise) => exercise.nome.trim()).length;
              if (!n) return null;
              const total = (block.giri || 1) * n * ((block.lavoro || 30) + (block.pausa || 0));
              return <Text style={styles.typeHint}>{block.giri || 1} giri × {n} esercizi × ({fmtSec(block.lavoro || 30)} + {block.pausa ? fmtSec(block.pausa) : '0"'}) = {fmtSec(total)}. Il valore dell'esercizio è facoltativo (es. ripetizioni da raggiungere).</Text>;
            })()}
          </>
        )}

        <Text style={[styles.label, { marginTop: spacing.md }]}>Esercizi</Text>
        {block.esercizi.map((exercise, ei) => {
          const searchKey = `${block._key}:${exercise._key}`;
          return (
            <View key={exercise._key} style={styles.exercise}>
              <View style={styles.exerciseHeader}>
                <View style={styles.reorder}>
                  <Pressable onPress={() => moveExercise(bi, ei, -1)} disabled={ei === 0} hitSlop={4} accessibilityLabel="Sposta su"><Ionicons name="chevron-up" size={16} color={ei === 0 ? colors.border : colors.textMuted} /></Pressable>
                  <Pressable onPress={() => moveExercise(bi, ei, 1)} disabled={ei === block.esercizi.length - 1} hitSlop={4} accessibilityLabel="Sposta giù"><Ionicons name="chevron-down" size={16} color={ei === block.esercizi.length - 1 ? colors.border : colors.textMuted} /></Pressable>
                </View>
                <TextInput
                  value={exercise.nome}
                  onFocus={() => setSearch({ key: searchKey, query: exercise.nome || '', results: [] })}
                  onChangeText={(value) => { updateExercise(bi, ei, { nome: value }); setSearch({ key: searchKey, query: value, results: [] }); }}
                  style={[styles.input, styles.exerciseName]}
                  accessibilityLabel="Esercizio"
                />
                <Pressable onPress={() => removeExercise(bi, ei)} hitSlop={6} accessibilityLabel="Elimina esercizio"><Ionicons name="close" size={18} color={colors.danger} /></Pressable>
              </View>
              {search.key === searchKey && <ExerciseSuggestions query={search.query} results={search.results} onSelect={(result) => { updateExercise(bi, ei, { nome: result.nome }); setSearch({ key: null, query: '', results: [] }); }} />}
              <View style={styles.row}>
                <ValuePicker value={exercise.amount} unit={exercise.unit} field={exercise.unit === 'ripetizioni' ? 'ripetizioni' : undefined} label="Valore" onChange={(value) => updateExercise(bi, ei, { amount: value })} style={styles.amount} />
                <Pressable style={[styles.unit, styles.unitButton]} onPress={() => setUnitPicker({ bi, ei })}><Text>{exercise.unit}</Text></Pressable>
              </View>
              <Text style={styles.noteLabel}>Note</Text>
              <TextInput value={exercise.note} onChangeText={(value) => updateExercise(bi, ei, { note: value })} style={styles.input} accessibilityLabel="Note dell'esercizio" />
            </View>
          );
        })}
        <Pressable style={styles.addExerciseBtn} onPress={() => addExercise(bi)}><Text style={styles.addExerciseText}>+ Esercizio</Text></Pressable>

        <Text style={styles.label}>Recupero dopo il blocco</Text>
        <View style={styles.chipsRow}>
          {BLOCK_REST.map((seconds) => (
            <Pressable key={seconds} style={[styles.smallChip, (block.recupero || 0) === seconds && styles.smallChipActive]} onPress={() => updateBlock(bi, { recupero: seconds })}>
              <Text style={[styles.smallChipText, (block.recupero || 0) === seconds && styles.smallChipTextActive]}>{fmtSec(seconds)}</Text>
            </Pressable>
          ))}
        </View>
        {bi < blocks.length - 1 && !(block.gruppo && blocks[bi + 1].gruppo?.id === block.gruppo.id) && (
          <Pressable style={styles.linkBtn} onPress={() => linkNext(bi)} accessibilityLabel="Ripeti insieme al blocco successivo">
            <Ionicons name="repeat" size={16} color={colors.primary} />
            <Text style={styles.linkText}>{block.gruppo ? `Aggiungi il blocco ${String.fromCharCode(66 + bi)} al gruppo` : `Ripeti insieme al blocco ${String.fromCharCode(66 + bi)}`}</Text>
          </Pressable>
        )}
      </View>
    );
  };

  // gruppo ripetuto: riquadro con le ripetizioni e il recupero tra una ripetizione e l'altra
  const renderSegment = (segment) => {
    if (!segment.gruppo) return renderBlock(segment.blocchi[0].block, segment.blocchi[0].index);
    const { id, giri, recupero } = segment.gruppo;
    const letters = segment.blocchi.map(({ index }) => String.fromCharCode(65 + index)).join(' + ');
    return (
      <View key={`group-${id}-${segment.blocchi[0].index}`} style={styles.group}>
        <View style={styles.groupHead}>
          <Ionicons name="repeat" size={20} color={colors.primary} />
          <Text style={styles.groupTitle}>Gruppo ripetuto · {giri} × ({letters})</Text>
          <Pressable onPress={() => ungroup(id)} hitSlop={6} accessibilityLabel="Sciogli il gruppo"><Text style={styles.groupUnlink}>Sciogli</Text></Pressable>
        </View>
        <View style={styles.paramsRow}>
          <View style={styles.param}>
            <Text style={styles.label}>Ripetizioni del gruppo</Text>
            <ValuePicker value={String(giri || 2)} field="repeats" label="Ripetizioni del gruppo" onChange={(value) => updateGroup(id, { giri: Math.max(1, Number(value) || 1) })} />
          </View>
        </View>
        <Text style={styles.label}>Recupero tra le ripetizioni</Text>
        <View style={styles.chipsRow}>
          {GROUP_REST.map((seconds) => (
            <Pressable key={seconds} style={[styles.smallChip, (recupero || 0) === seconds && styles.smallChipActive]} onPress={() => updateGroup(id, { recupero: seconds })}>
              <Text style={[styles.smallChipText, (recupero || 0) === seconds && styles.smallChipTextActive]}>{fmtSec(seconds)}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.typeHint}>{groupTitle(segment.gruppo)}: i blocchi {letters} si fanno in fila e poi si ricomincia.</Text>
        {segment.blocchi.map(({ block, index }) => renderBlock(block, index))}
      </View>
    );
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={typography.h1}>{workoutId ? 'Modifica funzionale' : libraryTemplateId ? 'Modifica allenamento funzionale' : libraryMode ? 'Nuovo funzionale in libreria' : 'Nuovo allenamento funzionale'}</Text>
      {libraryMode ? <Text style={[styles.loadHint, { color: colors.primary, fontWeight: '600' }]}>{planOnly ? `Versione solo ${ownerLabel === 'scheda' ? 'della scheda' : 'del piano'}: le modifiche valgono qui e non finiscono nella libreria.` : 'Allenamento standard: lo salvi in libreria e poi lo assegni a uno o più atleti.'}</Text>
        : <><Text style={styles.label}>Data</Text><DateField value={date} onChange={setDate} /></>}
      <Text style={styles.label}>Titolo</Text><TextInput value={title} onChangeText={setTitle} style={styles.input} accessibilityLabel="Titolo" />
      <Text style={styles.label}>Durata totale</Text>
      {!!estimated && <Text style={styles.autoDuration}>⏱ {duration ? `Stima dai blocchi: ${estimated} min` : `${estimated} min, calcolata dai blocchi`}</Text>}
      <TextInput value={duration} onChangeText={setDuration} keyboardType="numeric" style={styles.input} accessibilityLabel="Durata diversa in minuti" />
      <Text style={styles.loadHint}>{duration ? 'Durata scritta a mano: cancellala per tornare a quella calcolata.' : 'Si aggiorna da sola mentre aggiungi esercizi. Scrivi un numero solo se vuoi una durata diversa.'}</Text>
      <Text style={styles.label}>Intensità pianificata (RPE)</Text><RpeSelector value={rpe} onChange={setRpe} />
      {!!(duration || estimated) && <Text style={styles.loadHint}>Carico stimato: {trimpFromRpe(duration || estimated, rpe)} TRIMP</Text>}
      <Text style={styles.label}>Descrizione</Text><TextInput value={description} onChangeText={setDescription} style={[styles.input, styles.area]} multiline accessibilityLabel="Descrizione" />

      <View style={styles.sectionHeader}><Text style={typography.h3}>Blocchi</Text><Text style={typography.caption}>{blocks.length} blocc{blocks.length === 1 ? 'o' : 'hi'}</Text></View>
      {blockSegments(blocks).map(renderSegment)}
      <View style={styles.addBlockRow}>
        {BLOCK_TYPES.map((item) => (
          <Pressable key={item.key} style={styles.addBlockBtn} onPress={() => setBlocks((current) => [...current, newBlock(item.key)])}>
            <Text style={styles.addBlockText}>+ {item.label}</Text>
          </Pressable>
        ))}
      </View>

      <Modal visible={!!unitPicker} transparent animationType="fade" onRequestClose={() => setUnitPicker(null)}>
        <Pressable style={styles.modalOverlay} onPress={() => setUnitPicker(null)}>
          <View style={styles.modalCard}>
            {UNITS.map((unit) => (
              <Pressable key={unit} style={styles.option} onPress={() => { updateExercise(unitPicker.bi, unitPicker.ei, { unit }); setUnitPicker(null); }}>
                <Text style={styles.optionText}>{unit}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      <View style={styles.actions}>
        <Pressable style={styles.cancel} onPress={() => navigation.goBack()} disabled={saving}><Text>Annulla</Text></Pressable>
        <Pressable style={styles.save} onPress={save} disabled={saving}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveText}>{planOnly ? `Salva ${ownerLabel === 'scheda' ? 'nella scheda' : 'nel piano'}` : libraryMode ? 'Salva in libreria' : workoutId ? 'Salva modifiche' : 'Salva allenamento'}</Text>}
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  group: { borderWidth: 2, borderColor: colors.primary, borderRadius: radius.lg, padding: spacing.sm, marginTop: spacing.md, backgroundColor: `${colors.primary}08` },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  groupTitle: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.primary },
  groupUnlink: { color: colors.danger, fontWeight: '700', fontSize: 13 },
  linkBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: spacing.md, paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary, borderStyle: 'dashed' },
  linkText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  autoDuration: { fontSize: 16, fontWeight: '800', color: colors.primary, marginBottom: spacing.xs },
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  label: { ...typography.caption, marginTop: spacing.md, marginBottom: spacing.xs },
  noteLabel: { ...typography.caption, marginTop: spacing.xs, marginBottom: 2 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm, backgroundColor: colors.surface },
  area: { minHeight: 70, textAlignVertical: 'top' },
  loadHint: { ...typography.caption, marginTop: spacing.xs, fontWeight: '700' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.xl, marginBottom: spacing.sm },
  block: { backgroundColor: colors.surface, borderRadius: radius.lg || radius.md, borderWidth: 1, borderColor: colors.border, borderLeftWidth: 4, borderLeftColor: '#0EA5E9', padding: spacing.md, marginBottom: spacing.md },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  blockBadge: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#0EA5E9', alignItems: 'center', justifyContent: 'center' },
  blockBadgeText: { color: '#fff', fontWeight: '800' },
  blockTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.text },
  typeRow: { flexDirection: 'row', gap: 6, marginTop: spacing.sm, flexWrap: 'wrap' },
  typeChip: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt },
  typeChipActive: { backgroundColor: '#0EA5E9', borderColor: '#0EA5E9' },
  typeChipText: { fontWeight: '700', color: colors.text, fontSize: 13 },
  typeChipTextActive: { color: '#fff' },
  typeHint: { ...typography.caption, marginTop: spacing.xs },
  paramsRow: { flexDirection: 'row', gap: spacing.sm },
  param: { flex: 1 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  smallChip: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, minWidth: 48, alignItems: 'center' },
  smallChipActive: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  smallChipText: { fontSize: 13, fontWeight: '600', color: colors.text },
  smallChipTextActive: { color: colors.primary, fontWeight: '800' },
  exercise: { backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: spacing.sm, marginBottom: spacing.sm },
  exerciseHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  reorder: { alignItems: 'center' },
  exerciseName: { flex: 1, minWidth: 0 },
  suggestion: { padding: spacing.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  suggestionText: { color: colors.text, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  amount: { flex: 1, minWidth: 0 },
  unitButton: { width: 110 },
  unit: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm, backgroundColor: colors.surface },
  addExerciseBtn: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#0EA5E9', borderRadius: radius.md, paddingVertical: spacing.sm, alignItems: 'center' },
  addExerciseText: { color: '#0369A1', fontWeight: '800' },
  addBlockRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  addBlockBtn: { flexGrow: 1, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, paddingHorizontal: spacing.md, alignItems: 'center', backgroundColor: colors.primaryLight },
  addBlockText: { color: colors.primary, fontWeight: '800' },
  modalOverlay: { flex: 1, backgroundColor: '#0006', justifyContent: 'center', padding: spacing.xl },
  modalCard: { backgroundColor: colors.surface, borderRadius: radius.md, overflow: 'hidden' },
  option: { padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  optionText: { color: colors.text, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  cancel: { flex: 1, padding: spacing.md, alignItems: 'center', backgroundColor: colors.surfaceAlt, borderRadius: radius.md },
  save: { flex: 1, padding: spacing.md, alignItems: 'center', backgroundColor: colors.primary, borderRadius: radius.md },
  saveText: { color: '#fff', fontWeight: '700' },
});
