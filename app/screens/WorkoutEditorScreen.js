import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Pressable, ActivityIndicator, Alert, Switch } from 'react-native';
import api from '../api/client';
import ValuePicker from '../components/ValuePicker';
import DateField from '../components/DateField';
import RpeSelector from '../components/RpeSelector';
import OptionPicker from '../components/OptionPicker';
import { useAthlete } from '../context/AthleteContext';
import DraggableList, { moveItem } from '../components/DraggableList';
import ReorderHandle from '../components/ReorderHandle';
import { Ionicons } from '@expo/vector-icons';
import { linkedToNext, normalizeSupersets, supersetInfo, toggleSupersetLink, SUPERSET_COLOR } from '../utils/superset';
import { EditorSupersetHeader, editorSegment } from '../components/SupersetTag';
import { colors, spacing, radius, typography, workoutTypeColors } from '../theme';
import { trimpFromRpe } from '../utils/endurance';
import ExerciseSuggestions from '../components/ExerciseSuggestions';
import { Modal } from 'react-native';
import { pushPlanSwaps } from '../utils/planSwaps';

const TYPES = [
  { key: 'forza', label: 'Forza' },
  { key: 'mobilita', label: 'Mobilità' },
  { key: 'funzionale', label: 'Funzionale' },
];

let keySeq = 0;
const withKey = (exercise) => ({ ...exercise, _key: `k${Date.now()}-${keySeq += 1}` });

export default function WorkoutEditorScreen({ route, navigation }) {
  const { targetUserId } = useAthlete();
  // Si puo' aprire con l'oggetto workout (vecchio flusso) o solo con workoutId (dal dettaglio)
  const editId = route.params?.workout?.workout_id || route.params?.workoutId || null;
  const isEdit = !!editId;
  const [existing, setExisting] = useState(route.params?.workout || null);
  // giornata di una scheda: la modifica puo' valere anche per le settimane successive
  const [applyFollowing, setApplyFollowing] = useState(false);

  const [data, setData] = useState(route.params?.date || new Date().toISOString().slice(0, 10));
  const [tipo, setTipo] = useState(route.params?.sport === 'funzionale' ? 'funzionale' : 'forza');
  const [titolo, setTitolo] = useState('');
  const [descrizione, setDescrizione] = useState(route.params?.coachNote || '');
  const [durataMinuti, setDurataMinuti] = useState('');
  const [rpePianificato, setRpePianificato] = useState('');
  const [esercizi, setEsercizi] = useState([]);
  const [exerciseSearch, setExerciseSearch] = useState({ index: null, query: '', results: [] });
  const [saving, setSaving] = useState(false);
  // Modalita' libreria: allenamento standard senza atleta ne' data (creazione o modifica di un template)
  const libraryTemplateId = route.params?.libraryTemplateId || null;
  const planOnly = !!route.params?.planOnly; // versione usata solo in un piano: non compare nella libreria
  const libraryMode = !!route.params?.libraryMode || !!libraryTemplateId;
  const [loadingWorkout, setLoadingWorkout] = useState(isEdit || !!libraryTemplateId);

  useEffect(() => {
    if (!libraryTemplateId) return;
    api.get(`/workouts/templates/${libraryTemplateId}`)
      .then(({ data: template }) => {
        setTipo(template.tipo === 'funzionale' ? 'funzionale' : 'forza');
        setTitolo(template.nometemplate || '');
        setDescrizione(template.notegenerali || '');
        const seconds = Number(template.durata_secondi ?? (Number(template.durata_minuti) || 0) * 60);
        setDurataMinuti(seconds ? String(Math.round(seconds / 60)) : '');
        setRpePianificato(template.rpe_pianificato ? String(template.rpe_pianificato) : '');
        setEsercizi((template.esercizi || []).map((e) => withKey({
          nome: e.nomeesercizio, _orig: e.nomeesercizio, serie: e.serie ?? '', ripetizioni: e.ripetizioni ?? '', carico: e.carico ?? '',
          recupero: e.recupero ?? '', note: e.descrizione ?? '', video_url: e.videourl || '', superserie: e.superserie || null, riscaldamento: e.riscaldamento === true,
        })));
      })
      .catch(() => Alert.alert('Errore', 'Impossibile caricare l\'allenamento della libreria'))
      .finally(() => setLoadingWorkout(false));
  }, [libraryTemplateId]);

  useEffect(() => {
    if (!isEdit) return;
    api.get(`/calendar/${editId}`)
      .then(({ data: full }) => {
        setExisting(full);
        setData(String(full.data).slice(0, 10));
        setTipo(full.tipo || 'forza');
        setTitolo(full.titolo || '');
        setDescrizione(full.descrizione || '');
        const seconds = Number(full.durata_secondi ?? (Number(full.durata_minuti) || 0) * 60);
        setDurataMinuti(seconds ? String(Math.round(seconds / 60)) : '');
        setRpePianificato(full.rpe_pianificato ? String(full.rpe_pianificato) : '');
        setEsercizi((full.esercizi || []).map((e) => withKey({ ...e, _orig: e.nome })));
      })
      .catch(() => Alert.alert('Errore', 'Impossibile caricare il workout'))
      .finally(() => setLoadingWorkout(false));
  }, [isEdit, editId]);

  const plannedTrimp = durataMinuti ? trimpFromRpe(durataMinuti, rpePianificato) : 0;

  // Video tutorial del coach da collegare agli esercizi
  const [videos, setVideos] = useState([]);
  useEffect(() => { api.get('/videos').then(({ data }) => setVideos(data || [])).catch(() => setVideos([])); }, []);
  const videoOptions = [
    { value: '', label: 'Nessun video (usa quello con lo stesso nome, se c\'è)' },
    ...videos.map((video) => ({ value: video.videourl, label: video.titolo })),
  ];

  const addExercise = () => setEsercizi((prev) => [...prev, withKey({ nome: '', serie: '', ripetizioni: '', carico: '', recupero: '', note: '' })]);
  const reorderExercise = (from, to) => { setExerciseSearch({ index: null, query: '', results: [] }); setEsercizi((prev) => normalizeSupersets(moveItem(prev, from, to))); };
  const toggleSuperset = (idx) => setEsercizi((prev) => toggleSupersetLink(prev, idx));
  const updateExercise = (idx, field, value) => {
    setEsercizi((prev) => prev.map((ex, i) => (i === idx ? { ...ex, [field]: value } : ex)));
  };
  const removeExercise = (idx) => setEsercizi((prev) => normalizeSupersets(prev.filter((_, i) => i !== idx)));

  useEffect(() => {
    if (exerciseSearch.index === null || exerciseSearch.query.trim().length < 2) {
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
  }, [exerciseSearch.index, exerciseSearch.query]);

  const updateExerciseName = (idx, value) => {
    updateExercise(idx, 'nome', value);
    setExerciseSearch({ index: idx, query: value, results: [] });
  };

  const selectExercise = (idx, exercise) => {
    updateExercise(idx, 'nome', exercise.nome);
    setExerciseSearch({ index: null, query: '', results: [] });
  };

  // ---- esercizio cambiato: solo qui o in tutto il programma (scheda / piano assegnato / piano della libreria) ----
  const exKey = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const renames = () => {
    const list = [];
    esercizi.forEach((exercise) => {
      if (!exercise._orig || !String(exercise.nome || '').trim() || exKey(exercise._orig) === exKey(exercise.nome)) return;
      if (!list.some((pair) => exKey(pair.da) === exKey(exercise._orig))) list.push({ da: exercise._orig, a: String(exercise.nome).trim() });
    });
    return list;
  };
  const planContext = route.params?.planContext || null;
  const programKind = libraryMode
    ? (planContext?.templateIds?.length ? 'piano-libreria' : null)
    : existing?.schedaid ? 'scheda' : existing?.plan_assignment_id ? 'piano' : null;
  const [programPrompt, setProgramPrompt] = useState(null); // elenco dei cambi da confermare
  const askProgram = () => {
    if (!isEdit && !libraryMode) return false;
    if (!programKind) return false;
    const list = renames();
    if (!list.length) return false;
    setProgramPrompt(list);
    return true;
  };
  const programLabel = programKind === 'scheda' ? 'In tutta la scheda' : programKind === 'piano' ? 'In tutto il piano' : 'In tutto il piano';
  const programHint = programKind === 'piano-libreria'
    ? 'Anche negli altri allenamenti del piano dove compare. Gli allenamenti della libreria non cambiano: nel piano ne viene usata una versione a parte.'
    : 'Anche negli altri allenamenti da fare, da questo in poi, dove compare. Carichi, serie e ripetizioni restano quelli di ogni allenamento.';

  const saveToLibrary = async (choice) => {
    if (!titolo.trim()) return Alert.alert('Errore', 'Il titolo è richiesto');
    setSaving(true);
    try {
      const payload = {
        nomeTemplate: titolo.trim(),
        noteGenerali: descrizione || null,
        tipo,
        durataMinuti: durataMinuti ? Number(durataMinuti) : null,
        rpePianificato: rpePianificato ? Number(rpePianificato) : null,
        esercizi: normalizeSupersets(esercizi.filter((e) => e.nome)).map((e) => ({
          nome: e.nome, serie: e.serie, ripetizioni: e.ripetizioni, carico: e.carico, recupero: e.recupero,
          descrizione: e.note, videoUrl: e.video_url, superserie: e.superserie || null, riscaldamento: e.riscaldamento === true,
        })),
      };
      if (libraryTemplateId) await api.put(`/workouts/templates/${libraryTemplateId}`, payload);
      else await api.post('/workouts/templates', payload);
      if (choice === 'tutto' && planContext?.templateIds?.length) {
        // un cambio alla volta: dopo il primo, gli allenamenti copiati hanno un id nuovo
        let ids = [...planContext.templateIds];
        const copies = [];
        const infos = [];
        for (const pair of renames()) {
          const { data: result } = await api.post('/workouts/templates/replace-exercise', { templateIds: ids, da: pair.da, a: pair.a, planId: planContext.planId || null });
          (result?.copie || []).forEach((copy) => {
            ids = ids.map((id) => (id === copy.da ? copy.a : id));
            const chained = copies.find((item) => item.a === copy.da);
            if (chained) chained.a = copy.a; else copies.push({ ...copy });
          });
          (result?.templates || []).forEach((template) => { const at = infos.findIndex((item) => item.templateid === template.templateid); if (at >= 0) infos[at] = template; else infos.push(template); });
        }
        pushPlanSwaps(copies, infos);
      }
      navigation.goBack();
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile salvare in libreria');
    } finally {
      setSaving(false);
    }
  };

  const onSave = async (choice) => {
    if (!choice && askProgram()) return;
    if (libraryMode) return saveToLibrary(choice);
    if (!titolo || !data) return Alert.alert('Errore', 'Titolo e data sono richiesti');
    setSaving(true);
    try {
      const payload = {
        utenteId: existing?.utenteid || route.params?.utenteId || targetUserId,
        data,
        tipo,
        titolo,
        descrizione,
        durataMinuti: durataMinuti ? Number(durataMinuti) : null,
        rpePianificato: rpePianificato ? Number(rpePianificato) : null,
        esercizi: normalizeSupersets(esercizi.filter((e) => e.nome)).map(({ _key, _orig, ...e }) => e),
      };

      let workoutId = editId;
      if (isEdit) {
        await api.put(`/calendar/${workoutId}`, payload);
        const following = applyFollowing && existing?.schedaid && existing?.settimane_successive > 0;
        const { data: result } = await api.put(`/calendar/${workoutId}/exercises`, { esercizi: payload.esercizi, applicaSuccessive: following || undefined });
        if (following && result?.settimaneAggiornate) Alert.alert('Programma aggiornato', `Modifica applicata a questo allenamento e alle ${result.settimaneAggiornate} settimane successive.`);
        if (choice === 'tutto') {
          const { data: replaced } = await api.post(`/calendar/${workoutId}/replace-exercise`, { sostituzioni: renames() });
          if (replaced?.message) Alert.alert('Programma aggiornato', replaced.message);
        }
      } else {
        const { data: created } = await api.post('/calendar', payload);
        workoutId = created.workout_id;
      }
      navigation.replace('WorkoutDetail', { workoutId });
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile salvare il workout');
    } finally {
      setSaving(false);
    }
  };

  if (loadingWorkout) {
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.primary} size="large" /></View>;
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: spacing.lg }}>
      <Text style={typography.h1}>{libraryMode ? (libraryTemplateId ? 'Modifica allenamento' : 'Nuovo allenamento in libreria') : isEdit ? 'Modifica workout' : 'Nuovo workout'}</Text>
      {libraryMode && <Text style={styles.libraryHint}>{planOnly ? 'Versione solo del piano: le modifiche valgono qui e non finiscono nella libreria.' : 'Allenamento standard: lo salvi in libreria e poi lo assegni a uno o più atleti.'}</Text>}

      {!libraryMode && (
        <>
          <Text style={styles.fieldLabel}>Data</Text>
          <DateField value={data} onChange={setData} style={styles.dateField} />
        </>
      )}

      <Text style={styles.fieldLabel}>Tipo</Text>
      <View style={styles.chipsRow}>
        {TYPES.map((t) => (
          <Pressable key={t.key} onPress={() => setTipo(t.key)} style={[styles.chip, tipo === t.key && { backgroundColor: workoutTypeColors[t.key] + '22', borderColor: workoutTypeColors[t.key] }]}>
            <Text style={[styles.chipText, tipo === t.key && { color: workoutTypeColors[t.key] }]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.fieldLabel}>Titolo</Text>
      <TextInput value={titolo} onChangeText={setTitolo} style={styles.input} placeholder="Titolo" />

      <Text style={styles.fieldLabel}>Descrizione</Text>
      <TextInput value={descrizione} onChangeText={setDescrizione} style={[styles.input, styles.textArea]} multiline placeholder="Descrizione" />

      <Text style={styles.fieldLabel}>Durata (min)</Text>
      <TextInput value={durataMinuti} onChangeText={setDurataMinuti} keyboardType="numeric" style={styles.input} placeholder="Durata (min)" />

      <Text style={styles.fieldLabel}>Intensità pianificata (RPE)</Text>
      <RpeSelector value={rpePianificato} onChange={setRpePianificato} />
      <View style={styles.loadPreview}>
        <Text style={styles.loadPreviewLabel}>Carico stimato</Text>
        <Text style={styles.loadPreviewValue}>{plannedTrimp ? `${plannedTrimp} TRIMP` : '—'}</Text>
        <Text style={styles.loadPreviewHint}>Durata × intensità: entra nel carico acuto/cronico come gli allenamenti endurance</Text>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={typography.h3}>Esercizi</Text>
        </View>

        {esercizi.length > 1 && <Text style={styles.dragHint}>Trascina ≡ (o usa le frecce) per cambiare l'ordine</Text>}
        <DraggableList
          data={esercizi}
          keyExtractor={(ex) => ex._key}
          onReorder={reorderExercise}
          renderItem={({ item: ex, index: idx, handleProps, moveUp, moveDown, dragging }) => (
          <View style={[styles.exerciseCard, styles.exerciseRow, editorSegment(supersetInfo(esercizi)[idx]), dragging && styles.exerciseDragging]}>
            <ReorderHandle handleProps={handleProps} moveUp={moveUp} moveDown={moveDown} />
            <View style={{ flex: 1 }}>
            <EditorSupersetHeader info={supersetInfo(esercizi)[idx]} />
            {supersetInfo(esercizi)[idx] && <Text style={styles.ssBadge}>{supersetInfo(esercizi)[idx].label}</Text>}
            <View style={styles.exerciseCardHeader}>
              <TextInput
                value={ex.nome}
                onFocus={() => setExerciseSearch({ index: idx, query: ex.nome || '', results: [] })}
                onChangeText={(v) => updateExerciseName(idx, v)}
                placeholder="Nome esercizio"
                style={[styles.input, { flex: 1 }]}
              />
              <Pressable onPress={() => removeExercise(idx)} style={styles.removeBtn}><Text style={styles.removeBtnText}>✕</Text></Pressable>
            </View>
            {exerciseSearch.index === idx && <ExerciseSuggestions query={exerciseSearch.query} results={exerciseSearch.results} onSelect={(exercise) => selectExercise(idx, exercise)} />}
            <View style={styles.row}>
              <ValuePicker value={String(ex.serie ?? '')} field="serie" label="Serie" onChange={(v) => updateExercise(idx, 'serie', v)} style={styles.quarter} />
              <ValuePicker value={String(ex.ripetizioni ?? '')} field="ripetizioni" label="Rip" onChange={(v) => updateExercise(idx, 'ripetizioni', v)} style={styles.quarter} />
              <TextInput value={String(ex.carico ?? '')} onChangeText={(v) => updateExercise(idx, 'carico', v)} placeholder="Carico" style={[styles.input, styles.quarter]} />
              <TextInput value={String(ex.recupero ?? '')} onChangeText={(v) => updateExercise(idx, 'recupero', v)} placeholder="Recupero" style={[styles.input, styles.quarter]} />
            </View>
            <TextInput value={ex.note ?? ''} onChangeText={(v) => updateExercise(idx, 'note', v)} placeholder="Note" style={styles.input} />
            {tipo !== 'funzionale' && <View style={styles.warmupRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.warmupLabel}>Serie di riscaldamento</Text>
            <Text style={styles.warmupHint}>Aggiunge 1 serie in più prima di quelle di lavoro (anche su Garmin)</Text>
          </View>
          <Switch value={!!ex.riscaldamento} onValueChange={(value) => updateExercise(idx, 'riscaldamento', value)} trackColor={{ true: colors.primary }} />
        </View>}
            <OptionPicker
              title="Video tutorial"
              value={ex.video_url || ''}
              options={videoOptions}
              onChange={(value) => updateExercise(idx, 'video_url', value)}
              style={styles.videoPicker}
              textStyle={styles.videoPickerText}
              renderLabel={(option) => `🎬 ${option?.value ? option.label : 'Video: automatico'}`}
            />
            {idx < esercizi.length - 1 && (
              <Pressable style={[styles.ssToggle, linkedToNext(esercizi, idx) && styles.ssToggleOn]} onPress={() => toggleSuperset(idx)} accessibilityRole="checkbox" accessibilityState={{ checked: linkedToNext(esercizi, idx) }}>
                <Ionicons name={linkedToNext(esercizi, idx) ? 'link' : 'link-outline'} size={16} color={linkedToNext(esercizi, idx) ? '#fff' : SUPERSET_COLOR} />
                <Text style={[styles.ssToggleText, linkedToNext(esercizi, idx) && styles.ssToggleTextOn]}>{linkedToNext(esercizi, idx) ? 'Collegato al successivo · tocca per staccarlo' : 'Metti in superserie con il successivo'}</Text>
              </Pressable>
            )}
            </View>
          </View>
          )}
        />
        <Pressable style={styles.addExerciseBtn} onPress={addExercise}><Text style={styles.addExerciseText}>+ Aggiungi esercizio</Text></Pressable>
      </View>

      {isEdit && !!existing?.schedaid && existing?.settimane_successive > 0 && (
        <View style={styles.applyBox}>
          <Text style={styles.applyTitle}>Questo allenamento fa parte di una programmazione</Text>
          {[
            { value: false, label: 'Solo questa settimana', hint: 'Le altre settimane restano come sono.' },
            { value: true, label: `Anche le settimane successive (${existing.settimane_successive})`, hint: 'Stessi esercizi, ordine, serie, ripetizioni e note negli allenamenti futuri non ancora svolti. Ogni settimana tiene il suo carico sugli esercizi che c\'erano già; aggiornata anche la scheda.' },
          ].map((option) => (
            <Pressable key={String(option.value)} style={[styles.applyOption, applyFollowing === option.value && styles.applyOptionOn]} onPress={() => setApplyFollowing(option.value)} accessibilityRole="radio" accessibilityState={{ checked: applyFollowing === option.value }}>
              <Ionicons name={applyFollowing === option.value ? 'radio-button-on' : 'radio-button-off'} size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.applyLabel}>{option.label}</Text>
                <Text style={styles.applyHint}>{option.hint}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      <Modal visible={!!programPrompt} transparent animationType="fade" onRequestClose={() => setProgramPrompt(null)}>
        <View style={styles.promptOverlay}>
          <View style={styles.promptCard}>
            <Text style={typography.h2}>Esercizio cambiato</Text>
            {(programPrompt || []).map((pair) => (
              <Text key={pair.da} style={styles.promptPair}>{pair.da} → {pair.a}</Text>
            ))}
            <Text style={styles.applyHint}>Lo cambio solo qui o in tutto il programma?</Text>
            <Pressable style={styles.promptOption} onPress={() => { setProgramPrompt(null); onSave('solo'); }} accessibilityLabel="Solo in questo allenamento">
              <Ionicons name="today-outline" size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.applyLabel}>Solo in questo allenamento</Text>
                <Text style={styles.applyHint}>Gli altri restano come sono.</Text>
              </View>
            </Pressable>
            <Pressable style={styles.promptOption} onPress={() => { setProgramPrompt(null); onSave('tutto'); }} accessibilityLabel={programLabel}>
              <Ionicons name="albums-outline" size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.applyLabel}>{programLabel}</Text>
                <Text style={styles.applyHint}>{programHint}</Text>
              </View>
            </Pressable>
            <Pressable style={styles.promptCancel} onPress={() => setProgramPrompt(null)}>
              <Text style={styles.cancelButtonText}>Annulla</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <View style={styles.actions}>
        <Pressable style={styles.cancelButton} onPress={() => navigation.goBack()} disabled={saving}>
          <Text style={styles.cancelButtonText}>Annulla</Text>
        </Pressable>
        <Pressable style={styles.primaryButton} onPress={() => onSave()} disabled={saving}>
          {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryButtonText}>{planOnly ? 'Salva nel piano' : libraryMode ? 'Salva in libreria' : isEdit ? 'Salva modifiche' : 'Crea workout'}</Text>}
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  promptOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  promptCard: { width: '100%', maxWidth: 460, backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  promptPair: { fontSize: 15, fontWeight: '800', color: colors.text },
  promptCancel: { marginTop: spacing.xs, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  promptOption: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  applyBox: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: spacing.sm },
  applyTitle: { fontWeight: '800', color: colors.text, fontSize: 14 },
  applyOption: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  applyOptionOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  applyLabel: { fontWeight: '700', color: colors.text, fontSize: 14 },
  applyHint: { fontSize: 12, color: colors.textMuted, marginTop: 2, lineHeight: 17 },
  warmupRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4, marginBottom: spacing.xs },
  warmupLabel: { fontSize: 13, fontWeight: '700', color: colors.text },
  warmupHint: { ...typography.caption, fontSize: 11 },
  ssBadge: { alignSelf: 'flex-start', color: '#fff', backgroundColor: SUPERSET_COLOR, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, fontSize: 11, fontWeight: '800', marginBottom: 4, overflow: 'hidden' },
  ssToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderWidth: 1, borderColor: SUPERSET_COLOR, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, marginTop: spacing.xs },
  ssToggleOn: { backgroundColor: SUPERSET_COLOR },
  ssToggleText: { color: SUPERSET_COLOR, fontWeight: '700', fontSize: 12 },
  ssToggleTextOn: { color: '#fff' },
  addExerciseBtn: { marginTop: spacing.sm, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center', backgroundColor: colors.primaryLight },
  addExerciseText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
  dragHint: { ...typography.caption, marginBottom: spacing.xs },
  exerciseRow: { flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start' },
  exerciseDragging: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  libraryHint: { ...typography.caption, marginTop: spacing.xs, color: colors.primary },
  screen: { flex: 1, backgroundColor: colors.bg },
  fieldLabel: { ...typography.caption, marginTop: spacing.md, marginBottom: spacing.xs },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface, marginBottom: spacing.xs },
  textArea: { minHeight: 70, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1, minWidth: 0 },
  quarter: { flex: 1, minWidth: 0 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 6 },
  chipText: { fontSize: 12, color: colors.textMuted, fontWeight: '600' },
  section: { marginTop: spacing.xl },
  videoPicker: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surfaceAlt, alignSelf: 'flex-start' },
  videoPickerText: { fontSize: 12, fontWeight: '700', color: colors.text },
  loadPreview: { marginTop: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm },
  loadPreviewLabel: { fontSize: 10, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase' },
  loadPreviewValue: { fontSize: 18, fontWeight: '800', color: colors.text, marginTop: 2 },
  loadPreviewHint: { fontSize: 11, color: colors.textMuted, marginTop: 2 },
  testSection: { marginTop: spacing.lg, padding: spacing.md, backgroundColor: colors.surfaceAlt, borderRadius: radius.md },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  addLink: { color: colors.accent, fontWeight: '700' },
  exerciseCard: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginTop: spacing.sm },
  exerciseCardHeader: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  exerciseSuggestion: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, padding: spacing.sm },
  exerciseSuggestionText: { color: colors.text, fontWeight: '600' },
  removeBtn: { width: 32, height: 32, borderRadius: radius.pill, backgroundColor: '#FEE2E2', alignItems: 'center', justifyContent: 'center' },
  removeBtnText: { color: colors.danger, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xxl, marginBottom: spacing.xxl },
  cancelButton: { flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  cancelButtonText: { color: colors.text, fontWeight: '700' },
  primaryButton: { flex: 1, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  primaryButtonText: { color: colors.textInverse, fontWeight: '700' },
});
