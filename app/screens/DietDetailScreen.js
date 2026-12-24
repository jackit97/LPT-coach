import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable, Alert, TextInput } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useAthlete } from '../context/AthleteContext';
import DateField from '../components/DateField';
import { fullName } from '../utils/names';
import MealIcon from '../components/MealIcon';
import ChatThread from '../components/ChatThread';
import { Ionicons } from '@expo/vector-icons';
import MacroSummary, { MacroSplitBar } from '../components/MacroSummary';
import { colors, spacing, radius, typography } from '../theme';
import { openPrintView, closePrintView } from '../utils/printView';
import { buildDietPrint } from '../utils/dietPdf';
import { WEEK_DAYS, MEAL_TYPES, MEAL_COLORS, EMPTY_MACROS, addMacros, mealMacros, foodMacros, parseMealFoods, dayShort, toNumber } from '../utils/nutrition';

const fmtDate = (value) => (value ? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const todayDay = () => WEEK_DAYS[(new Date().getDay() + 6) % 7];

export default function DietDetailScreen({ route, navigation }) {
  const { dietId } = route.params;
  const { isCoach } = useAuth();
  // pulsante in alto che porta ai feedback in fondo alla pagina
  const scrollRef = useRef(null);
  const [feedbackY, setFeedbackY] = useState(0);
  const [diet, setDiet] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeDay, setActiveDay] = useState(todayDay());
  // copia della dieta su un altro atleta (pannello nella pagina) e pubblicazione della bozza
  const { clients, setSelectedAthlete } = useAthlete();
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyTo, setCopyTo] = useState(null);
  const [copyName, setCopyName] = useState('');
  const [copyStart, setCopyStart] = useState('');
  const [copyEnd, setCopyEnd] = useState('');
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [publishing, setPublishing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/diets/${dietId}`);
      setDiet(data);
      // Mostra oggi se ha pasti, altrimenti il primo giorno pianificato
      const days = (data.pasti || []).map((pasto) => pasto.giorno_settimana || 'Lunedi');
      if (days.length && !days.includes(todayDay())) setActiveDay(WEEK_DAYS.find((day) => days.includes(day)));
    } catch {
      Alert.alert('Errore', 'Impossibile caricare la dieta');
    } finally {
      setLoading(false);
    }
  }, [dietId]);

  useFocusEffect(useCallback(() => { load(); return () => closePrintView(); }, [load]));

  const meals = useMemo(() => (diet?.pasti || []).map((pasto) => {
    const parsed = parseMealFoods(pasto);
    return { ...pasto, giorno_settimana: pasto.giorno_settimana || 'Lunedi', manuale: parsed.manuale, alimenti: parsed.alimenti };
  }), [diet]);
  const target = useMemo(() => {
    if (!diet?.fabbisogno_json) return null;
    try { return JSON.parse(diet.fabbisogno_json).target || null; } catch { return null; }
  }, [diet]);
  const dayTotals = useMemo(() => Object.fromEntries(WEEK_DAYS.map((day) => [
    day, meals.filter((meal) => meal.giorno_settimana === day).reduce((total, meal) => addMacros(total, mealMacros(meal)), EMPTY_MACROS),
  ])), [meals]);
  const hasStructured = meals.some((meal) => meal.alimenti.length);
  // calorie nascoste dal coach: l'atleta non le vede (il coach si', con un avviso)
  const kcalHidden = diet?.mostra_calorie === false;
  const showKcal = isCoach || !kcalHidden;
  const plannedDays = WEEK_DAYS.filter((day) => meals.some((meal) => meal.giorno_settimana === day));

  const downloadPdf = () => {
    if (typeof document === 'undefined') return Alert.alert('PDF', 'L\'esportazione PDF è disponibile dalla versione web.');
    // il PDF si consegna all'atleta: rispetta la scelta sulle calorie anche se lo scarica il coach
    const doc = buildDietPrint({ diet, meals, plannedDays, dayTotals, target, showKcal: !kcalHidden, hasStructured });
    openPrintView(doc);
  };

  const deleteDiet = () => {
    Alert.alert('Elimina dieta', 'Sei sicuro?', [
      { text: 'Annulla', style: 'cancel' },
      { text: 'Elimina', style: 'destructive', onPress: async () => { try { await api.delete(`/diets/${dietId}`); navigation.goBack(); } catch (error) { Alert.alert('Errore', error?.response?.data?.message || 'Impossibile eliminare la dieta'); } } },
    ]);
  };

  if (loading || !diet) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;

  const today = new Date().toISOString().slice(0, 10);
  const expired = diet.datafine && String(diet.datafine).slice(0, 10) < today;
  const dayMeals = meals.filter((meal) => meal.giorno_settimana === activeDay).sort((a, b) => MEAL_TYPES.indexOf(a.tipopasto) - MEAL_TYPES.indexOf(b.tipopasto));

  const openCopy = () => {
    setCopyOpen(true); setCopyError(''); setCopyTo(null);
    setCopyName(diet.nome || '');
    setCopyStart(diet.datainizio ? String(diet.datainizio).slice(0, 10) : '');
    setCopyEnd(diet.datafine ? String(diet.datafine).slice(0, 10) : '');
  };
  const doCopy = async () => {
    if (!copyTo) { setCopyError('Scegli l\'atleta'); return; }
    setCopyBusy(true); setCopyError('');
    try {
      const { data } = await api.post(`/diets/${dietId}/copia`, { utenteId: copyTo.utenteid, nome: copyName, datainizio: copyStart || null, datafine: copyEnd || null });
      setCopyOpen(false);
      setSelectedAthlete(copyTo);
      navigation.push('DietDetail', { dietId: data.dietaid });
    } catch (error) {
      setCopyError(error?.response?.data?.message || 'Copia non riuscita');
    } finally {
      setCopyBusy(false);
    }
  };
  const publish = async () => {
    setPublishing(true);
    try { await api.put(`/diets/${dietId}`, { attiva: true }); await load(); } catch (error) { Alert.alert('Errore', error?.response?.data?.message || 'Non è stato possibile pubblicarla'); } finally { setPublishing(false); }
  };

  return (
    <ScrollView ref={scrollRef} style={styles.screen} contentContainerStyle={styles.content}>
      {isCoach && diet.attiva === 0 && (
        <View style={styles.draftBanner}>
          <Ionicons name="eye-off-outline" size={18} color="#92400E" />
          <View style={{ flex: 1 }}>
            <Text style={styles.draftTitle}>Bozza · l'atleta non la vede</Text>
            <Text style={styles.draftText}>Adatta la dieta (grammature, note) e poi rendila visibile: l'atleta riceverà l'avviso.</Text>
          </View>
          <Pressable onPress={publish} disabled={publishing} style={styles.publishBtn}>
            {publishing ? <ActivityIndicator color="#fff" /> : <Text style={styles.publishText}>Rendi visibile</Text>}
          </Pressable>
        </View>
      )}
      <View style={styles.panel}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{diet.nome || 'Dieta'}</Text>
          <Text style={[styles.status, expired ? styles.statusExpired : styles.statusActive, diet.attiva === 0 && styles.statusDraft]}>{diet.attiva === 0 ? 'Bozza' : expired ? 'Scaduta' : 'Attiva'}</Text>
        </View>
        <Text style={typography.caption}>{fmtDate(diet.datainizio)} → {fmtDate(diet.datafine)}{target?.kcal && showKcal ? ` · Obiettivo ${target.kcal} kcal/giorno` : ''}</Text>
        {isCoach && kcalHidden && <Text style={styles.kcalHiddenNote}>Calorie nascoste all'atleta: vede alimenti, grammi e macro.</Text>}
        {!!diet.notegenerali && <Text style={styles.paragraph}>{diet.notegenerali}</Text>}
        <View style={styles.actionsRow}>
          <Pressable style={styles.outlineBtn} onPress={downloadPdf}><Text style={styles.outlineBtnText}>⇩ Scarica PDF</Text></Pressable>
          <Pressable style={[styles.outlineBtn, styles.feedbackBtn]} onPress={() => scrollRef.current?.scrollTo({ y: Math.max(0, feedbackY - spacing.md), animated: true })}>
            <Ionicons name="chatbubbles-outline" size={14} color={colors.primary} />
            <Text style={[styles.outlineBtnText, { color: colors.primary }]}>{isCoach ? 'Feedback atleta' : 'Scrivi al coach'}</Text>
          </Pressable>
          {isCoach && <Pressable style={styles.outlineBtn} onPress={() => navigation.navigate('DietEditor', { dietId })}><Text style={styles.outlineBtnText}>✎ Modifica</Text></Pressable>}
          {isCoach && <Pressable style={styles.outlineBtn} onPress={openCopy}><Text style={styles.outlineBtnText}>⧉ Copia su un altro atleta</Text></Pressable>}
          {isCoach && <Pressable style={[styles.outlineBtn, styles.dangerBtn]} onPress={deleteDiet}><Text style={[styles.outlineBtnText, { color: colors.danger }]}>Elimina</Text></Pressable>}
        </View>
        {isCoach && copyOpen && (
          <View style={styles.copyBox}>
            <Text style={styles.copyTitle}>Copia la dieta su…</Text>
            <View style={styles.copyChips}>
              {clients.map((client) => (
                <Pressable key={client.utenteid} onPress={() => setCopyTo(client)} style={[styles.copyChip, copyTo?.utenteid === client.utenteid && styles.copyChipOn]}>
                  <Text style={[styles.copyChipText, copyTo?.utenteid === client.utenteid && { color: '#fff' }]}>{fullName(client)}{client.utenteid === diet.utenteid ? ' (stesso atleta)' : ''}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.copyLabel}>Nome della nuova dieta</Text>
            <TextInput value={copyName} onChangeText={setCopyName} style={styles.copyInput} />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <View style={{ flex: 1 }}><Text style={styles.copyLabel}>Inizio</Text><DateField value={copyStart} onChange={setCopyStart} /></View>
              <View style={{ flex: 1 }}><Text style={styles.copyLabel}>Fine</Text><DateField value={copyEnd} onChange={setCopyEnd} /></View>
            </View>
            <Text style={styles.copyHint}>Vengono copiati giorni, pasti, alimenti, quantità, note e obiettivi. La copia parte come bozza non visibile all'atleta.</Text>
            {!!copyError && <Text style={styles.copyError}>{copyError}</Text>}
            <View style={styles.copyActions}>
              <Pressable onPress={() => setCopyOpen(false)} style={styles.outlineBtn} disabled={copyBusy}><Text style={styles.outlineBtnText}>Annulla</Text></Pressable>
              <Pressable onPress={doCopy} style={styles.copyConfirm} disabled={copyBusy}>
                {copyBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.copyConfirmText}>Copia</Text>}
              </Pressable>
            </View>
          </View>
        )}
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>Piano settimanale</Text>
        <View style={styles.weekStrip}>
          {WEEK_DAYS.map((day) => (
            <Pressable key={day} style={[styles.dayTab, activeDay === day && styles.dayTabActive]} onPress={() => setActiveDay(day)}>
              <Text style={[styles.dayTabName, activeDay === day && styles.dayTabNameActive]}>{dayShort(day)}</Text>
              {hasStructured && showKcal && <Text style={[styles.dayTabKcal, activeDay === day && styles.dayTabNameActive]}>{Math.round(dayTotals[day].kcal) || '—'}</Text>}
            </Pressable>
          ))}
        </View>

        {hasStructured && (
          <>
            <MacroSummary macros={dayTotals[activeDay]} target={target} hideKcal={!showKcal} />
            <View style={{ marginTop: spacing.sm }}><MacroSplitBar macros={dayTotals[activeDay]} /></View>
          </>
        )}

        {/* schema della giornata: un'icona per pasto unita da una linea sottile */}
        {dayMeals.map((meal, index) => {
          const totals = mealMacros(meal);
          const color = MEAL_COLORS[meal.tipopasto] || colors.primary;
          const last = index === dayMeals.length - 1;
          return (
            <View key={meal.pastoid} style={styles.mealRow}>
              <View style={styles.timeline}>
                <MealIcon type={meal.tipopasto} size={36} />
                {!last && <View style={styles.timelineLine} />}
              </View>
              <View style={[styles.mealCard, { borderLeftColor: color }]}>
                <View style={styles.mealHeader}>
                  <Text style={[styles.mealTitle, { color }]}>{meal.tipopasto}</Text>
                  {meal.alimenti.length > 0 && showKcal && <Text style={styles.mealKcal}>{Math.round(totals.kcal)} kcal</Text>}
                </View>
                {meal.alimenti.map((item, foodIndex) => (
                  <View key={foodIndex} style={styles.foodRow}>
                    <Text style={styles.foodName} numberOfLines={2}>{item.food.product_name}</Text>
                    <Text style={styles.foodGrams}>{toNumber(item.grams)} g</Text>
                    {showKcal && <Text style={styles.foodKcal}>{Math.round(foodMacros(item).kcal)} kcal</Text>}
                  </View>
                ))}
                {!!meal.manuale && <Text style={styles.mealNote}>{meal.manuale}</Text>}
                {meal.alimenti.length > 0 && <Text style={styles.mealMacros}>P {Math.round(totals.proteins)} g · C {Math.round(totals.carbs)} g · G {Math.round(totals.fat)} g</Text>}
              </View>
            </View>
          );
        })}
        {!dayMeals.length && <Text style={styles.empty}>Nessun pasto previsto per {activeDay}.</Text>}
      </View>

      {/* feedback e domande sulla dieta: l'atleta scrive al coach, il coach risponde (e se serve modifica la dieta) */}
      <View style={styles.feedbackCard} onLayout={(event) => setFeedbackY(event.nativeEvent.layout.y)}>
        <View style={styles.feedbackHead}>
          <Ionicons name="chatbubbles-outline" size={18} color={colors.primary} />
          <Text style={styles.feedbackTitle}>Feedback e domande</Text>
        </View>
        <Text style={styles.feedbackIntro}>
          {isCoach
            ? 'Qui l\'atleta ti scrive come si trova con la dieta o ti fa domande: rispondi e, se serve, modifica la dieta.'
            : 'Come ti trovi con questa dieta? Fame, energia, digestione, pasti difficili da seguire o dubbi: scrivilo qui, il coach riceve una notifica e può rispondere o modificare la dieta.'}
        </Text>
        <ChatThread
          reloadKey={`diet-${dietId}`}
          load={async () => {
            const { data } = await api.get(`/diets/${dietId}/messages`);
            return {
              messages: (data.messages || []).map((message) => ({
                key: message.message_id,
                mine: isCoach ? message.da_coach : !message.da_coach,
                author: message.da_coach ? (isCoach ? 'Tu' : 'Coach') : (isCoach ? 'Atleta' : 'Tu'),
                testo: message.testo,
                created_at: message.created_at,
              })),
              otherReadAt: isCoach ? data.feedback_letto_atleta_at : data.feedback_letto_coach_at,
            };
          }}
          send={(testo) => api.post(`/diets/${dietId}/messages`, { testo })}
          placeholder={isCoach ? 'Rispondi all\'atleta' : 'Scrivi al coach'}
          emptyText={isCoach ? 'L\'atleta non ha ancora scritto nulla su questa dieta.' : 'Nessun messaggio ancora.'}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  feedbackBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  feedbackCard: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radius.lg || radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  feedbackHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  feedbackTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  feedbackIntro: { fontSize: 13, color: colors.textMuted, lineHeight: 19, marginTop: 4, marginBottom: spacing.sm },
  kcalHiddenNote: { fontSize: 12, color: '#B45309', marginTop: 4, fontWeight: '600' },
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.md, paddingBottom: 60, maxWidth: 1000, width: '100%', alignSelf: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  draftBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, marginBottom: spacing.md, borderRadius: radius.md, backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#FCD34D' },
  draftTitle: { fontWeight: '800', color: '#92400E' },
  draftText: { fontSize: 12, color: '#92400E', marginTop: 2 },
  publishBtn: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: spacing.md, minWidth: 110, alignItems: 'center' },
  publishText: { color: '#fff', fontWeight: '800' },
  statusDraft: { color: '#92400E', backgroundColor: '#FEF3C7' },
  copyBox: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  copyTitle: { fontWeight: '800', color: colors.text, marginBottom: spacing.sm },
  copyChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  copyChip: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingVertical: 6, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  copyChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  copyChipText: { fontWeight: '700', color: colors.text },
  copyLabel: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: spacing.md, marginBottom: 4 },
  copyInput: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10, backgroundColor: colors.surface, fontSize: 15 },
  copyHint: { fontSize: 12, color: colors.textMuted, marginTop: spacing.md },
  copyError: { color: colors.danger, fontWeight: '600', marginTop: spacing.sm },
  copyActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.md },
  copyConfirm: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: spacing.lg, minWidth: 90, alignItems: 'center' },
  copyConfirmText: { color: '#fff', fontWeight: '800' },
  panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.md },
  panelTitle: { fontSize: 12, fontWeight: '800', letterSpacing: 0.7, color: colors.textMuted, textTransform: 'uppercase', marginBottom: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  title: { ...typography.h1, flexShrink: 1 },
  status: { fontSize: 11, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  statusActive: { backgroundColor: '#ecfdf5', color: '#047857' },
  statusExpired: { backgroundColor: '#fef2f2', color: colors.danger },
  paragraph: { ...typography.body, marginTop: spacing.sm, lineHeight: 20 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  outlineBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 8, backgroundColor: colors.surface },
  outlineBtnText: { color: colors.text, fontWeight: '700', fontSize: 13 },
  dangerBtn: { borderColor: '#fecaca' },
  weekStrip: { flexDirection: 'row', gap: 4, marginBottom: spacing.md },
  dayTab: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: '#f8fafc' },
  dayTabActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayTabName: { fontSize: 12, fontWeight: '800', color: colors.text },
  dayTabNameActive: { color: '#fff' },
  dayTabKcal: { fontSize: 10, fontWeight: '700', color: colors.textMuted, marginTop: 2 },
  mealRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  timeline: { width: 36, alignItems: 'center' },
  timelineLine: { flex: 1, width: 2, backgroundColor: colors.border, marginTop: 4, marginBottom: -spacing.md, borderRadius: 1 },
  mealCard: { flex: 1, borderWidth: 1, borderColor: colors.border, borderLeftWidth: 4, borderRadius: radius.md, padding: spacing.sm },
  mealHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 4, minHeight: 22 },
  mealTitle: { flex: 1, fontSize: 14, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  mealKcal: { fontSize: 14, fontWeight: '800', color: colors.primary },
  foodRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 5, borderTopWidth: 1, borderTopColor: '#f1f3f7' },
  foodName: { flex: 1, fontSize: 13, color: colors.text, fontWeight: '600' },
  foodGrams: { width: 60, textAlign: 'right', fontWeight: '800', color: colors.text },
  foodKcal: { width: 70, textAlign: 'right', fontSize: 12, color: colors.textMuted },
  mealNote: { ...typography.caption, marginTop: 4, fontStyle: 'italic' },
  mealMacros: { fontSize: 11, color: colors.textMuted, marginTop: 4, fontWeight: '700' },
  empty: { ...typography.caption, textAlign: 'center', marginTop: spacing.lg },
});
