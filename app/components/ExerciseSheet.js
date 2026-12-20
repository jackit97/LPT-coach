import React, { useEffect, useState } from 'react';
import { Modal, View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Image, useWindowDimensions, Platform, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { InlinePlayer } from './VideoPlayer';
import { parseVideo } from '../utils/video';
import { pickExecutionVideo, uploadExecutionVideo, MAX_VIDEO_MB } from '../utils/videoUpload';
import { colors, radius, spacing } from '../theme';
import ExerciseHistory from './ExerciseHistory';
import RestTimerBar from './RestTimerBar';
import { useRestTimer, parseRest, formatClock } from '../context/RestTimerContext';

// Popup dell'esercizio: indicazioni del coach (serie, ripetizioni, carico, recupero, note),
// video tutorial e note personali dell'atleta.
// source: 'scheda' (esercizischeda.esercizioid) | 'workout' (calendar_workout_exercises.exercise_id)
// allowExecution: allenamento di forza del calendario -> video di esecuzione e dubbi per il coach.
// le serie si precompilano con ripetizioni e carico come li ha scritti il coach (es. "4-6", "60-70 kg"):
// niente medie, l'atleta scrive liberamente quello che ha fatto
const plannedText = (value) => String(value ?? '').trim().slice(0, 15);
const readSets = (json) => { try { const list = JSON.parse(json || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };
function initialSets(exercise) {
  const saved = readSets(exercise?.serie_eseguite_json);
  if (saved.length) return saved.map((set) => ({ reps: set.reps === null || set.reps === undefined ? '' : String(set.reps), kg: set.kg === null || set.kg === undefined ? '0' : String(set.kg) }));
  const count = Math.min(12, Math.max(1, Number(exercise?.serie) || 3));
  return Array.from({ length: count }, () => ({ reps: plannedText(exercise?.ripetizioni), kg: plannedText(exercise?.carico).replace(/\s*kg$/i, '') }));
}

// history: { athleteId, before, excludeWorkoutId } -> storico dei carichi dello stesso esercizio nelle sedute precedenti
// allowSkip: seduta di forza -> "segna come saltato" (recuperabile nella scheda di forza successiva);
// un esercizio aggiunto per recupero (recupero_di) si puo' togliere (onRecoveryRemoved)
export default function ExerciseSheet({ visible, exercise, source, isCoach, onClose, onSaved, allowExecution = false, onExecutionChange, onSetsSaved, history = null, allowSkip = false, onRecoveryRemoved }) {
  const { width, height } = useWindowDimensions();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(null);
  // video di esecuzione + dubbi
  const [doubts, setDoubts] = useState('');
  const [doubtsSaved, setDoubtsSaved] = useState(false);
  const [savingDoubts, setSavingDoubts] = useState(false);
  const [execPlaying, setExecPlaying] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [execError, setExecError] = useState(null);
  // serie eseguite (carico e ripetizioni reali) -> analisi dell'allenamento
  const [sets, setSets] = useState([]);
  const [setsSaved, setSetsSaved] = useState(false);
  const [savingSets, setSavingSets] = useState(false);
  const [setsError, setSetsError] = useState(null);
  // esercizio saltato / recuperato
  const [skipBusy, setSkipBusy] = useState(false);
  const [skipError, setSkipError] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // timer del recupero: serie segnate come finite in questa apertura (solo a schermo)
  const rest = useRestTimer();
  const [doneSets, setDoneSets] = useState([]);

  useEffect(() => {
    if (!visible || !exercise) return;
    setNote(exercise.note_atleta || '');
    setSaved(false);
    setPlaying(false);
    setError(null);
    setDoubts(exercise.esecuzione_dubbi || '');
    setDoubtsSaved(false);
    setExecPlaying(false);
    setUploadProgress(null);
    setExecError(null);
    setSets(initialSets(exercise));
    setSetsSaved(!!readSets(exercise.serie_eseguite_json).length);
    setSetsError(null);
    setSkipError(null);
    setSkipBusy(false);
    setConfirmRemove(false);
    setDoneSets([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, exercise?.esercizioid, exercise?.exercise_id]);

  if (!exercise) return null;
  const id = source === 'scheda' ? exercise.esercizioid : exercise.exercise_id;
  const video = parseVideo(exercise.video_url);
  const coachNotes = [exercise.descrizione, exercise.note].filter((text) => String(text || '').trim());
  const stats = [
    ['Serie', exercise.serie],
    ['Ripetizioni', exercise.ripetizioni],
    ['Carico', exercise.carico],
    ['Recupero', exercise.recupero],
  ].filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '');
  const cardWidth = Math.min(width - 24, 640);

  const saveNote = async () => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await api.put('/calendar/exercise-notes', { source, id, note });
      setSaved(true);
      onSaved?.(id, data.note_atleta, data.note_atleta_at);
    } catch (e) {
      setError(e?.response?.data?.message || 'Salvataggio non riuscito');
    } finally {
      setSaving(false);
    }
  };

  const execUrl = exercise.esecuzione_video_url || null;
  const trackSets = source === 'workout' && allowExecution;
  const skipped = exercise?.saltato === true;
  const showSets = trackSets && !skipped;
  // recupero scritto dal coach (null se non l'ha indicato: niente valore preimpostato, timer libero a scelta)
  const restSeconds = parseRest(exercise.recupero);
  const canTime = !isCoach && !skipped;
  const timedSets = canTime && !!restSeconds;
  const startRest = (seconds = restSeconds) => { if (seconds) rest.start(seconds, exercise.nome); };
  const finishSet = (index) => {
    setDoneSets((current) => (current.includes(index) ? current.filter((i) => i !== index) : [...current, index]));
    if (!doneSets.includes(index)) startRest();
  };

  const setSkipped = async (value) => {
    setSkipBusy(true);
    setSkipError(null);
    try {
      const { data } = await api.put(`/calendar/exercises/${exercise.exercise_id}/saltato`, { saltato: value });
      onExecutionChange?.(exercise.exercise_id, { saltato: data.saltato, saltato_at: data.saltato_at });
    } catch (e) {
      setSkipError(e?.response?.data?.message || 'Non è stato possibile salvare');
    } finally {
      setSkipBusy(false);
    }
  };
  const removeRecovery = async () => {
    setSkipBusy(true);
    setSkipError(null);
    try {
      await api.delete(`/calendar/exercises/${exercise.exercise_id}/recupero`);
      onRecoveryRemoved?.(exercise.exercise_id);
    } catch (e) {
      setSkipError(e?.response?.data?.message || 'Non è stato possibile togliere l\'esercizio');
      setSkipBusy(false);
    }
  };
  const hasSavedSets = readSets(exercise.serie_eseguite_json).length > 0;
  const updateSet = (index, key, value) => { setSets((current) => current.map((set, i) => (i === index ? { ...set, [key]: value.slice(0, 15) } : set))); setSetsSaved(false); };
  const addSet = () => { setSets((current) => [...current, { ...(current[current.length - 1] || { reps: '', kg: '' }) }]); setSetsSaved(false); };
  const removeSet = (index) => { setSets((current) => current.filter((_, i) => i !== index)); setSetsSaved(false); };
  const saveSets = async () => {
    setSavingSets(true);
    setSetsError(null);
    try {
      const { data } = await api.put(`/calendar/exercises/${id}/sets`, { serie: sets.map((set) => ({ reps: set.reps, kg: set.kg })) });
      // la nota della seduta (perche' meno carico, sensazioni...) si salva insieme alle serie
      if (!isCoach && note.trim() !== String(exercise.note_atleta || '').trim()) {
        const noteRes = await api.put('/calendar/exercise-notes', { source, id, note });
        setSaved(true);
        onSaved?.(id, noteRes.data.note_atleta, noteRes.data.note_atleta_at);
      }
      setSetsSaved(true);
      onSetsSaved?.(id, data.serie_eseguite_json);
    } catch (e) {
      setSetsError(e?.response?.data?.message || 'Salvataggio non riuscito');
    } finally {
      setSavingSets(false);
    }
  };
  const volume = sets.reduce((sum, set) => sum + (Number(String(set.reps).replace(',', '.')) || 0) * (Number(String(set.kg).replace(',', '.')) || 0), 0);

  const saveDoubts = async () => {
    setSavingDoubts(true);
    setExecError(null);
    try {
      const { data } = await api.put(`/reports/exercises/${id}/dubbi`, { dubbi: doubts });
      setDoubtsSaved(true);
      onExecutionChange?.(id, { esecuzione_dubbi: data.dubbi, esecuzione_video_url: data.video_url });
    } catch (e) {
      setExecError(e?.response?.data?.message || 'Salvataggio non riuscito');
    } finally {
      setSavingDoubts(false);
    }
  };

  const uploadVideo = async (camera = false) => {
    setExecError(null);
    try {
      const video = await pickExecutionVideo({ camera });
      if (!video) return;
      setUploadProgress(0);
      const data = await uploadExecutionVideo(id, video, setUploadProgress);
      setExecPlaying(false);
      onExecutionChange?.(id, { esecuzione_dubbi: data.dubbi, esecuzione_video_url: data.video_url });
    } catch (e) {
      setExecError(e?.response?.data?.message || e?.message || 'Caricamento non riuscito');
    } finally {
      setUploadProgress(null);
    }
  };

  const removeVideo = () => {
    Alert.alert('Elimina video', 'Vuoi eliminare il video di esecuzione?', [
      { text: 'Annulla', style: 'cancel' },
      {
        text: 'Elimina',
        style: 'destructive',
        onPress: async () => {
          try {
            const { data } = await api.delete(`/reports/exercises/${id}/video`);
            setExecPlaying(false);
            onExecutionChange?.(id, { esecuzione_dubbi: data.dubbi, esecuzione_video_url: null });
          } catch (e) {
            setExecError(e?.response?.data?.message || 'Eliminazione non riuscita');
          }
        },
      },
    ]);
  };

  const executionPlayer = execUrl ? (
    execPlaying ? <InlinePlayer url={execUrl} aspectRatio={4 / 5} /> : (
      <Pressable style={[styles.poster, { aspectRatio: 16 / 10 }]} onPress={() => setExecPlaying(true)} accessibilityLabel="Guarda il video di esecuzione">
        <View style={styles.posterShade} />
        <View style={[styles.playCircle, { backgroundColor: colors.primary }]}><Ionicons name="play" size={30} color="#fff" style={{ marginLeft: 3 }} /></View>
        <Text style={styles.posterText}>{isCoach ? 'Guarda l\'esecuzione' : 'Il mio video di esecuzione'}</Text>
      </Pressable>
    )
  ) : null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.card, { width: cardWidth, maxHeight: height - 40 }]}>
          <View style={styles.header}>
            <Ionicons name="barbell" size={22} color={colors.primary} />
            <Text style={styles.title} numberOfLines={2}>{exercise.nome}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Chiudi">
              <Ionicons name="close" size={26} color={colors.textMuted} />
            </Pressable>
          </View>
          {canTime && <View style={{ marginBottom: spacing.sm }}><RestTimerBar /></View>}
          <ScrollView contentContainerStyle={{ paddingBottom: spacing.lg }} keyboardShouldPersistTaps="handled">
            {stats.length > 0 && (
              <View style={styles.stats}>
                {stats.map(([label, value]) => (
                  <View key={label} style={styles.stat}>
                    <Text style={styles.statLabel}>{label}</Text>
                    <Text style={styles.statValue}>{String(value)}</Text>
                    {label === 'Recupero' && timedSets && (
                      <Pressable onPress={() => startRest()} style={styles.restBtn} accessibilityLabel={`Avvia il recupero di ${formatClock(restSeconds)}`}>
                        <Ionicons name="timer-outline" size={16} color="#fff" />
                        <Text style={styles.restBtnText}>Avvia {formatClock(restSeconds)}</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
            )}

            {source === 'workout' && !!exercise.recupero_di && (
              <View style={styles.recoverBox}>
                <View style={styles.skipRow}>
                  <Ionicons name="return-down-forward-outline" size={18} color={colors.primary} />
                  <Text style={[styles.body, { flex: 1 }]}>Aggiunto per recuperare l'esercizio saltato nella scheda precedente.</Text>
                </View>
                {!confirmRemove ? (
                  <Pressable onPress={() => setConfirmRemove(true)} style={styles.skipLink}>
                    <Text style={styles.skipLinkText}>Togli da questa scheda</Text>
                  </Pressable>
                ) : (
                  <View style={styles.confirmRow}>
                    <Text style={[styles.muted, { flex: 1 }]}>Lo togli? Tornerà tra quelli da recuperare.</Text>
                    <Pressable onPress={() => setConfirmRemove(false)} style={styles.confirmBtn}><Text style={styles.confirmBtnText}>Annulla</Text></Pressable>
                    <Pressable onPress={removeRecovery} disabled={skipBusy} style={[styles.confirmBtn, styles.confirmBtnDanger]}>
                      {skipBusy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={[styles.confirmBtnText, { color: '#fff' }]}>Togli</Text>}
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {allowSkip && source === 'workout' && !exercise.recupero_di && (
              skipped ? (
                <View style={styles.skipBox}>
                  <View style={styles.skipRow}>
                    <Ionicons name="play-skip-forward-outline" size={18} color={colors.warning} />
                    <Text style={[styles.body, { flex: 1 }]}>{isCoach ? 'L\'atleta l\'ha segnato come saltato: potrà aggiungerlo alla prossima scheda di forza.' : 'Segnato come saltato: lo trovi da aggiungere nella prossima scheda di forza.'}</Text>
                  </View>
                  <Pressable onPress={() => setSkipped(false)} disabled={skipBusy} style={styles.skipLink}>
                    <Text style={styles.skipLinkText}>{skipBusy ? 'Salvataggio…' : 'Annulla: l\'ho fatto'}</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable onPress={() => setSkipped(true)} disabled={skipBusy} style={({ pressed }) => [styles.skipButton, pressed && { opacity: 0.8 }]}>
                  {skipBusy ? <ActivityIndicator color={colors.textMuted} size="small" /> : (
                    <>
                      <Ionicons name="play-skip-forward-outline" size={16} color={colors.textMuted} />
                      <Text style={styles.skipButtonText}>Non l'ho fatto: segna come saltato</Text>
                    </>
                  )}
                </Pressable>
              )
            )}
            {!!skipError && <Text style={styles.error}>{skipError}</Text>}

            {!!history && (
              <ExerciseHistory
                key={exercise.exercise_id || exercise.esercizioid}
                nome={exercise.nome}
                athleteId={history.athleteId}
                before={history.before}
                excludeWorkoutId={history.excludeWorkoutId}
                isCoach={isCoach}
              />
            )}

            {canTime && !restSeconds && (
              <View style={styles.freeTimer}>
                <Text style={styles.freeTimerLabel}>Recupero non indicato dal coach · timer libero</Text>
                <View style={styles.freeTimerRow}>
                  {[60, 90, 120, 180].map((seconds) => (
                    <Pressable key={seconds} onPress={() => startRest(seconds)} style={styles.freeTimerChip} accessibilityLabel={`Avvia un timer di ${formatClock(seconds)}`}>
                      <Ionicons name="timer-outline" size={14} color={colors.primary} />
                      <Text style={styles.freeTimerText}>{formatClock(seconds)}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
            {showSets && (
              <>
                <Text style={styles.section}>{isCoach ? 'Serie eseguite dall\'atleta' : 'Serie eseguite'}</Text>
                {isCoach && !hasSavedSets && <Text style={styles.muted}>L'atleta non ha ancora registrato le serie: puoi inserirle tu (es. seduta seguita di persona).</Text>}
                {!isCoach && !hasSavedSets && <Text style={styles.muted}>Precompilate con quanto scritto dal coach: scrivi ripetizioni e kg che hai fatto davvero (anche 4-6, 20+20…) e salva.</Text>}
                <View style={styles.setHeader}>
                  <Text style={[styles.setHeadText, { width: 46 }]}>Serie</Text>
                  <Text style={[styles.setHeadText, { flex: 1 }]}>Ripetizioni</Text>
                  <Text style={[styles.setHeadText, { flex: 1 }]}>Kg</Text>
                  {timedSets && <View style={{ width: 40 }} />}
                  <View style={{ width: 30 }} />
                </View>
                {timedSets && <Text style={styles.muted}>Tocca ✓ a fine serie: parte il recupero di {formatClock(restSeconds)}.</Text>}
                {sets.map((set, index) => (
                  <View key={index} style={styles.setRow}>
                    <Text style={styles.setIndex}>{index + 1}</Text>
                    <TextInput value={set.reps} onChangeText={(value) => updateSet(index, 'reps', value)} style={styles.setInput} placeholder="Rip" placeholderTextColor={colors.textMuted} accessibilityLabel={`Ripetizioni serie ${index + 1}`} />
                    <TextInput value={set.kg} onChangeText={(value) => updateSet(index, 'kg', value)} style={styles.setInput} placeholder="Kg" placeholderTextColor={colors.textMuted} accessibilityLabel={`Kg serie ${index + 1}`} />
                    {timedSets && (
                      <Pressable onPress={() => finishSet(index)} hitSlop={6} style={[styles.setDone, doneSets.includes(index) && styles.setDoneOn]} accessibilityLabel={`Serie ${index + 1} finita: avvia il recupero`}>
                        <Ionicons name="checkmark" size={20} color={doneSets.includes(index) ? '#fff' : colors.success || '#15803D'} />
                      </Pressable>
                    )}
                    <Pressable onPress={() => removeSet(index)} hitSlop={8} style={styles.setRemove} accessibilityLabel={`Togli serie ${index + 1}`}>
                      <Ionicons name="close" size={18} color={colors.textMuted} />
                    </Pressable>
                  </View>
                ))}
                <View style={styles.setFooter}>
                  <Pressable onPress={addSet} style={styles.addSet}><Ionicons name="add" size={16} color={colors.primary} /><Text style={styles.addSetText}>Aggiungi serie</Text></Pressable>
                  {volume > 0 && <Text style={styles.volumeText}>Volume {Math.round(volume).toLocaleString('it-IT')} kg</Text>}
                </View>
                {isCoach ? (
                  !!exercise.note_atleta && (
                    <View style={styles.setNoteBox}>
                      <Text style={styles.setNoteLabel}>Nota dell'atleta</Text>
                      <Text style={styles.body}>{exercise.note_atleta}</Text>
                    </View>
                  )
                ) : (
                  <>
                    <Text style={styles.setNoteLabel}>Note su questa seduta</Text>
                    <Text style={styles.setNoteHelp}>Perché hai caricato di più o di meno, sensazioni, dolori: le ritrovi nello storico carichi la prossima volta.</Text>
                    <TextInput
                      value={note}
                      onChangeText={(value) => { setNote(value); setSaved(false); setSetsSaved(false); }}
                      style={[styles.input, { minHeight: 60 }]}
                      multiline
                      accessibilityLabel="Note su questa seduta"
                    />
                  </>
                )}
                <Pressable style={[styles.saveBtn, (savingSets || setsSaved) && { opacity: 0.7 }]} onPress={saveSets} disabled={savingSets}>
                  {savingSets ? <ActivityIndicator color="#fff" /> : (
                    <>
                      <Ionicons name={setsSaved ? 'checkmark' : 'save-outline'} size={18} color="#fff" />
                      <Text style={styles.saveText}>{setsSaved ? 'Serie salvate' : 'Salva serie'}</Text>
                    </>
                  )}
                </Pressable>
                {!!setsError && <Text style={styles.error}>{setsError}</Text>}
              </>
            )}

            <Text style={styles.section}>Indicazioni del coach</Text>
            {coachNotes.length ? coachNotes.map((text, index) => <Text key={index} style={[styles.body, { fontWeight: '700' }]}>{text}</Text>)
              : <Text style={styles.muted}>Nessuna indicazione aggiuntiva.</Text>}

            <Text style={styles.section}>Video</Text>
            {video ? (
              playing ? <InlinePlayer url={exercise.video_url} /> : (
                <Pressable style={styles.poster} onPress={() => setPlaying(true)} accessibilityLabel="Guarda il video">
                  {video.thumbnail ? <Image source={{ uri: video.thumbnail }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
                  <View style={styles.posterShade} />
                  <View style={styles.playCircle}><Ionicons name="play" size={30} color="#fff" style={{ marginLeft: 3 }} /></View>
                  <Text style={styles.posterText}>Guarda il video</Text>
                </Pressable>
              )
            ) : <Text style={styles.muted}>{isCoach ? 'Nessun video: caricalo in Video tutorial scegliendo questo esercizio.' : 'Il coach non ha ancora caricato un video per questo esercizio.'}</Text>}

            {allowExecution && (isCoach ? (
              (execUrl || exercise.esecuzione_dubbi) ? (
                <>
                  <Text style={styles.section}>Esecuzione dell'atleta</Text>
                  {executionPlayer}
                  {!!exercise.esecuzione_dubbi && (
                    <View style={styles.doubtBox}>
                      <Text style={styles.doubtLabel}>Dubbi</Text>
                      <Text style={styles.body}>{exercise.esecuzione_dubbi}</Text>
                    </View>
                  )}
                </>
              ) : null
            ) : (
              <>
                <Text style={styles.section}>Video esecuzione per il coach</Text>
                {executionPlayer}
                {uploadProgress !== null ? (
                  <View style={styles.progressBox}>
                    <ActivityIndicator color={colors.primary} />
                    <Text style={styles.progressText}>Caricamento {Math.round((uploadProgress || 0) * 100)}%</Text>
                    <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.round((uploadProgress || 0) * 100)}%` }]} /></View>
                  </View>
                ) : (
                  <View style={styles.execButtons}>
                    {Platform.OS !== 'web' && (
                      <Pressable style={styles.execBtn} onPress={() => uploadVideo(true)}>
                        <Ionicons name="videocam-outline" size={18} color={colors.primary} />
                        <Text style={styles.execBtnText}>Registra</Text>
                      </Pressable>
                    )}
                    <Pressable style={styles.execBtn} onPress={() => uploadVideo(false)}>
                      <Ionicons name="cloud-upload-outline" size={18} color={colors.primary} />
                      <Text style={styles.execBtnText}>{execUrl ? 'Sostituisci video' : 'Carica video'}</Text>
                    </Pressable>
                    {!!execUrl && (
                      <Pressable style={[styles.execBtn, { borderColor: colors.danger, flexGrow: 0 }]} onPress={removeVideo} accessibilityLabel="Elimina video">
                        <Ionicons name="trash-outline" size={18} color={colors.danger} />
                      </Pressable>
                    )}
                  </View>
                )}
                {!execUrl && uploadProgress === null && <Text style={styles.muted}>Fai vedere al coach come esegui l'esercizio (max {MAX_VIDEO_MB} MB, meglio 30-60 secondi).</Text>}
                <Text style={[styles.section, { marginTop: spacing.md }]}>Dubbi per il coach</Text>
                <TextInput
                  value={doubts}
                  onChangeText={(value) => { setDoubts(value); setDoubtsSaved(false); }}
                  style={[styles.input, { minHeight: 70 }]}
                  multiline
                  placeholder="Cosa vuoi chiedere al coach su questo esercizio?"
                />
                <Pressable style={[styles.saveBtn, styles.saveBtnOutline, (savingDoubts || doubtsSaved) && { opacity: 0.7 }]} onPress={saveDoubts} disabled={savingDoubts}>
                  {savingDoubts ? <ActivityIndicator color={colors.primary} /> : (
                    <>
                      <Ionicons name={doubtsSaved ? 'checkmark' : 'help-circle-outline'} size={18} color={colors.primary} />
                      <Text style={[styles.saveText, { color: colors.primary }]}>{doubtsSaved ? 'Dubbi salvati' : 'Salva dubbi'}</Text>
                    </>
                  )}
                </Pressable>
                {!!execError && <Text style={styles.error}>{execError}</Text>}
              </>
            ))}

            {!showSets && <Text style={styles.section}>{isCoach ? 'Note dell\'atleta' : 'Le mie note'}</Text>}
            {showSets ? null : isCoach ? (
              <Text style={exercise.note_atleta ? styles.body : styles.muted}>{exercise.note_atleta || 'L\'atleta non ha ancora scritto note su questo esercizio.'}</Text>
            ) : (
              <>
                <TextInput
                  value={note}
                  onChangeText={(value) => { setNote(value); setSaved(false); }}
                  style={styles.input}
                  multiline
                  placeholder="Carico usato, sensazioni, domande per il coach"
                />
                <Pressable style={[styles.saveBtn, (saving || saved) && { opacity: 0.7 }]} onPress={saveNote} disabled={saving}>
                  {saving ? <ActivityIndicator color="#fff" /> : (
                    <>
                      <Ionicons name={saved ? 'checkmark' : 'save-outline'} size={18} color="#fff" />
                      <Text style={styles.saveText}>{saved ? 'Nota salvata' : 'Salva nota'}</Text>
                    </>
                  )}
                </Pressable>
                {!!error && <Text style={styles.error}>{error}</Text>}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'flex-end', padding: 12 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  title: { flex: 1, fontSize: 20, fontWeight: '800', color: colors.text },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stat: { flexGrow: 1, minWidth: 110, backgroundColor: colors.primaryLight, borderRadius: radius.md, padding: spacing.sm },
  statLabel: { fontSize: 10, fontWeight: '800', color: colors.primary, textTransform: 'uppercase', letterSpacing: 0.5 },
  statValue: { fontSize: 18, fontWeight: '800', color: colors.text, marginTop: 2 },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.7, color: colors.textMuted, textTransform: 'uppercase', marginTop: spacing.lg, marginBottom: spacing.xs },
  body: { fontSize: 15, color: colors.text, lineHeight: 22 },
  muted: { fontSize: 13, color: colors.textMuted },
  poster: { aspectRatio: 16 / 9, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' },
  posterShade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.3)' },
  playCircle: { width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(220,38,38,0.95)', alignItems: 'center', justifyContent: 'center' },
  posterText: { color: '#fff', fontWeight: '800', marginTop: spacing.sm },
  input: { minHeight: 90, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, backgroundColor: colors.surfaceAlt, textAlignVertical: 'top', fontSize: 15 },
  skipButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed' },
  skipButtonText: { color: colors.textMuted, fontWeight: '700', fontSize: 13 },
  skipBox: { marginTop: spacing.md, padding: spacing.sm, borderRadius: radius.md, backgroundColor: '#FFF7E6', borderWidth: 1, borderColor: '#F5C26B' },
  recoverBox: { marginTop: spacing.md, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  skipRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  skipLink: { alignSelf: 'flex-start', marginTop: spacing.xs, marginLeft: 26, paddingVertical: 2 },
  skipLinkText: { color: colors.accent, fontWeight: '700', fontSize: 13 },
  confirmRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  confirmBtn: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, minWidth: 64, alignItems: 'center' },
  confirmBtnDanger: { backgroundColor: colors.danger, borderColor: colors.danger },
  confirmBtnText: { fontWeight: '700', fontSize: 13, color: colors.text },
  setNoteBox: { marginTop: spacing.sm, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  setNoteLabel: { fontSize: 12, fontWeight: '800', color: colors.text, marginTop: spacing.md, marginBottom: 2 },
  setNoteHelp: { fontSize: 12, color: colors.textMuted, marginBottom: spacing.xs },
  saveBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, marginTop: spacing.sm },
  saveText: { color: '#fff', fontWeight: '800' },
  error: { color: colors.danger, marginTop: spacing.xs, fontWeight: '700' },
  execButtons: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.xs },
  execBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1.5, borderColor: colors.primary, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: spacing.md, flexGrow: 1 },
  execBtnText: { color: colors.primary, fontWeight: '800' },
  saveBtnOutline: { backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.primary },
  progressBox: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.primaryLight, alignItems: 'center', gap: 6 },
  progressText: { fontWeight: '800', color: colors.primary },
  progressTrack: { alignSelf: 'stretch', height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: colors.primary },
  setHeader: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, marginBottom: 4 },
  setHeadText: { fontSize: 11, fontWeight: '700', color: colors.textMuted },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 6 },
  setIndex: { width: 46, fontSize: 15, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  setInput: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 8, backgroundColor: colors.surfaceAlt, fontSize: 16, fontWeight: '700', textAlign: 'center', color: colors.text },
  setRemove: { width: 30, alignItems: 'center' },
  setDone: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: '#15803D', alignItems: 'center', justifyContent: 'center' },
  setDoneOn: { backgroundColor: '#15803D' },
  freeTimer: { marginTop: spacing.sm, marginBottom: spacing.sm },
  freeTimerLabel: { fontSize: 12, color: colors.textMuted, marginBottom: 6 },
  freeTimerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  freeTimerChip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: colors.primary, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 12 },
  freeTimerText: { color: colors.primary, fontWeight: '800', fontSize: 13 },
  restBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 6, backgroundColor: colors.primary, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10 },
  restBtnText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  setFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  addSet: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  addSetText: { color: colors.primary, fontWeight: '800' },
  volumeText: { fontSize: 12, fontWeight: '700', color: colors.textMuted },
  doubtBox: { marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: '#FEF3C7' },
  doubtLabel: { fontSize: 11, fontWeight: '800', color: '#92400E', textTransform: 'uppercase', marginBottom: 2 },
});
