import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator, RefreshControl, ScrollView, Alert, Platform, Linking, useWindowDimensions, TextInput } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../api/client';
import { Ionicons } from '@expo/vector-icons';
import { pickFile, userTimeZone } from '../utils/files';
import { useAuth } from '../context/AuthContext';
import { useAthlete } from '../context/AthleteContext';
import MonthCalendarGrid from '../components/MonthCalendarGrid';
import CalendarAgenda from '../components/CalendarAgenda';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AthletePicker from '../components/AthletePicker';
import LoadChart from '../components/LoadChart';
import { colors, spacing, radius, typography, workoutTypeColors } from '../theme';
import { toISODate, startOfWeek, addDays } from '../utils/dates';
import { performanceStatus, formatShortDuration } from '../utils/endurance';
import { fullName } from '../utils/names';

const ALERT_ICONS = { inattivita: '⏸', aderenza: '📉', carico: '⚠', commenti: '💬' };
const PRIORITY_COLORS = { alta: '#dc2626', media: '#d97706', bassa: '#64748b' };

const WEEKS_SHOWN = 5;
const VIEW_KEY = 'lptcoach_calendar_view'; // 'griglia' | 'elenco' (scelta salvata sul dispositivo)
const EVENT_TYPES = ['dieta', 'scadenza_dieta', 'scheda', 'scadenza_scheda', 'pagamento'];

const fmtSearchDay = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const searchWords = (text) => String(text || '').toLowerCase().split(/\s+/).filter((word) => word.length >= 2);

// testo con le parole cercate in grassetto
function Highlighted({ text, words, style, numberOfLines }) {
  const value = String(text || '');
  if (!words.length || !value) return <Text style={style} numberOfLines={numberOfLines}>{value}</Text>;
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = value.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((part, index) => (words.includes(part.toLowerCase())
        ? <Text key={index} style={styles.searchMatch}>{part}</Text>
        : part))}
    </Text>
  );
}

// parte della descrizione attorno alla prima parola trovata
function snippet(text, words) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  const lower = value.toLowerCase();
  const at = words.map((word) => lower.indexOf(word)).filter((index) => index >= 0).sort((a, b) => a - b)[0];
  if (at === undefined || at < 60) return value;
  return `…${value.slice(at - 40)}`;
}

const fmtDay = (d) => d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });

export default function CalendarScreen({ navigation }) {
  const { isCoach, enduranceEnabled, strengthEnabled, profileComplete } = useAuth();
  const { selectedAthlete, targetUserId, clients, allClients, setSelectedAthlete } = useAthlete();

  const [weekStart, setWeekStart] = useState(() => addDays(startOfWeek(new Date()), -7));
  const [workouts, setWorkouts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingStrava, setSyncingStrava] = useState(false);
  const [mode, setMode] = useState('normal'); // normal | move | copy
  const [selected, setSelected] = useState(null);
  const [loadData, setLoadData] = useState(null);
  const [assistant, setAssistant] = useState(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [statsOpen, setStatsOpen] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Ricerca degli allenamenti svolti per parole chiave (titolo e descrizione)
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const words = useMemo(() => searchWords(searchText), [searchText]);
  const searchActive = words.length > 0;
  useEffect(() => {
    if (!searchActive || !targetUserId) { setSearchResults([]); setSearching(false); setSearchError(null); return undefined; }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/calendar/search', { params: { utenteId: targetUserId, q: words.join(' ') } });
        if (cancelled) return;
        setSearchResults((data || []).filter((w) => (enduranceEnabled || w.tipo !== 'endurance') && (strengthEnabled || !['forza', 'funzionale'].includes(w.tipo))));
        setSearchError(null);
      } catch (e) {
        if (!cancelled) setSearchError(e?.response?.data?.message || 'Ricerca non riuscita.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [words, searchActive, targetUserId, enduranceEnabled, strengthEnabled]);
  useEffect(() => { setSearchText(''); }, [targetUserId]);

  // Vista del calendario: griglia (mese) o elenco (giorni in verticale). Senza scelta salvata:
  // elenco sugli schermi stretti (telefono), griglia sugli schermi larghi.
  const { width } = useWindowDimensions();
  const [view, setView] = useState(null);
  useEffect(() => {
    AsyncStorage.getItem(VIEW_KEY).then((saved) => setView(saved === 'griglia' || saved === 'elenco' ? saved : null)).catch(() => {});
  }, []);
  const calendarView = view || (width < 700 ? 'elenco' : 'griglia');
  const chooseView = (next) => {
    setView(next);
    AsyncStorage.setItem(VIEW_KEY, next).catch(() => {});
    scrolledFor.current = null; // in elenco si torna su oggi
    if (next === 'griglia') setTimeout(() => scrollRef.current?.scrollTo({ y: 0, animated: false }), 0);
  };

  // in elenco si apre gia' posizionato su oggi
  const scrollRef = useRef(null);
  const [agendaY, setAgendaY] = useState(null);
  const [todayY, setTodayY] = useState(null);
  const scrolledFor = useRef(null);
  useEffect(() => {
    if (calendarView !== 'elenco' || agendaY === null || todayY === null) return;
    const key = `${toISODate(weekStart)}-${calendarView}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, agendaY + todayY - 60), animated: false }), 50);
  }, [calendarView, agendaY, todayY, weekStart]);

  const rangeEnd = addDays(weekStart, WEEKS_SHOWN * 7 - 1);
  const fromISO = toISODate(weekStart);
  const toISO = toISODate(rangeEnd);

  const load = useCallback(async () => {
    if (!targetUserId) {
      setWorkouts([]);
      setLoading(false);
      return;
    }
    const from = fromISO;
    const to = toISO;
    try {
      const { data } = await api.get('/calendar', { params: { utenteId: targetUserId, from, to } });
      // sezioni nascoste dal coach: niente allenamenti endurance o di forza/palestra nel calendario dell'atleta
      setWorkouts((data || []).filter((w) => (enduranceEnabled || w.tipo !== 'endurance') && (strengthEnabled || !['forza', 'funzionale'].includes(w.tipo))));
      setLoadError(null);
    } catch (e) {
      setLoadError(e?.response?.data?.detail || e?.response?.data?.message || 'Impossibile caricare il calendario.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [targetUserId, fromISO, toISO, enduranceEnabled, strengthEnabled]);

  // Carico acuto/cronico/performance: ultime 8 settimane + 2 di proiezione sul pianificato
  const loadTrainingLoad = useCallback(async () => {
    if (!targetUserId || !enduranceEnabled) { setLoadData(null); return; }
    const today = new Date();
    try {
      const { data } = await api.get('/endurance/load', {
        params: { utenteId: targetUserId, from: toISODate(addDays(today, -55)), to: toISODate(addDays(today, 14)) },
      });
      setLoadData(data);
    } catch {
      setLoadData(null);
    }
  }, [targetUserId, enduranceEnabled]);

  // Il Coach Assistant ora e' nella Home del coach: nel calendario dell'atleta non serve
  const loadAssistant = useCallback(async () => {
    if (!isCoach || true) return;
    try {
      const { data } = await api.get('/pt/alerts');
      setAssistant(data);
    } catch {
      setAssistant(null);
    }
  }, [isCoach]);

  useFocusEffect(useCallback(() => { load(); loadTrainingLoad(); }, [load, loadTrainingLoad]));
  useFocusEffect(useCallback(() => { loadAssistant(); }, [loadAssistant]));

  const workoutsByDate = useMemo(() => {
    const map = {};
    for (const w of workouts) {
      const iso = String(w.data).slice(0, 10);
      if (!map[iso]) map[iso] = [];
      map[iso].push(w);
    }
    return map;
  }, [workouts]);

  const goToDetail = (workout) => {
    if (EVENT_TYPES.includes(workout.tipo)) {
      Alert.alert(workout.titolo, workout.descrizione || 'Evento calendario');
      return;
    }
    navigation.navigate('WorkoutDetail', { workoutId: workout.workout_id });
  };

  const setModeAndReset = (next) => { setMode(next); setSelected(null); };

  const onWorkoutPress = (workout) => {
    if (isCoach && mode !== 'normal') {
      if (EVENT_TYPES.includes(workout.tipo)) return;
      setSelected(workout);
      return;
    }
    goToDetail(workout);
  };

  const dropSelected = async (iso) => {
    if (!selected) return;
    try {
      if (mode === 'move') await api.put(`/calendar/${selected.workout_id}`, { data: iso });
      else await api.post(`/workouts/duplicate/${selected.workout_id}`, { data: iso });
      setSelected(null);
      await load();
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Operazione non riuscita');
    }
  };

  const onDayPress = (iso, dayWorkouts) => {
    if (isCoach && mode !== 'normal') {
      dropSelected(iso);
      return;
    }
    if (dayWorkouts.length === 1) {
      goToDetail(dayWorkouts[0]);
    } else if (dayWorkouts.length > 1) {
      navigation.navigate('DayWorkouts', { date: iso, workouts: dayWorkouts });
    } else if (isCoach && targetUserId) {
      navigation.navigate('NewActivity', { date: iso, utenteId: targetUserId });
    }
  };

  const shiftWeeks = (n) => setWeekStart((current) => addDays(current, n * 7));

  // stesso collegamento del Profilo: app Strava (se installata) o pagina di accesso, poi ritorno in LPT Coach
  const connectStrava = async () => {
    try {
      const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';
      const { data } = await api.post('/strava/authorize', { platform: isWeb ? 'web' : 'native', origin: isWeb ? window.location.origin : undefined });
      if (isWeb) { window.location.href = data.url; return; }
      try { await Linking.openURL(data.appUrl); } catch { await Linking.openURL(data.url); }
    } catch (err) {
      Alert.alert('Strava', err?.response?.data?.message || 'Non è stato possibile avviare il collegamento: riprova dal Profilo.');
    }
  };

  const syncStrava = async () => {
    setSyncingStrava(true);
    try {
      const { data } = await api.post('/strava/sync', null, {
        params: isCoach && targetUserId ? { utenteId: targetUserId } : {},
      });
      Alert.alert('Strava', data.message || 'Attività Strava sincronizzate');
      await load();
    } catch (e) {
      const code = e?.response?.data?.code;
      if (!isCoach && (code === 'STRAVA_NOT_CONNECTED' || code === 'STRAVA_RECONNECT' || /non collegato/i.test(e?.response?.data?.message || ''))) {
        // non collegato (o collegamento scaduto): si collega direttamente da qui
        Alert.alert(
          code === 'STRAVA_RECONNECT' ? 'Ricollega Strava' : 'Strava non collegato',
          code === 'STRAVA_RECONNECT'
            ? 'Il collegamento con Strava è scaduto. Vuoi ricollegarlo adesso? Si apre Strava: accedi, autorizza LPT Coach e verrai riportato qui.'
            : 'Il tuo account Strava non è ancora collegato a LPT Coach. Vuoi collegarlo adesso? Si apre Strava: accedi, autorizza LPT Coach e verrai riportato qui.',
          [
            { text: 'Annulla', style: 'cancel' },
            { text: 'Collega Strava', onPress: connectStrava },
          ],
        );
        return;
      }
      Alert.alert(
        'Strava',
        (e?.response?.data?.message === 'Server error' ? `Errore del server: ${e?.response?.data?.detail || 'sconosciuto'}` : e?.response?.data?.message)
          || 'Impossibile sincronizzare Strava. Verifica il collegamento nella sezione Profilo.'
      );
    } finally {
      setSyncingStrava(false);
    }
  };

  // Import manuale di un'attivita' (.fit/.tcx/.gpx) esportata da Garmin Connect, Apple Health, ecc.
  const [importing, setImporting] = useState(false);
  const importActivity = async () => {
    const file = await pickFile({ accept: '.fit,.tcx,.gpx,.zip,application/zip,application/octet-stream,application/gpx+xml,application/vnd.garmin.tcx+xml' });
    if (!file) return;
    if (file.unsupported) {
      Alert.alert('Importa attività', 'L\'import dei file è disponibile dalla versione web dell\'app (lpt-coach.pages.dev).');
      return;
    }
    setImporting(true);
    try {
      const { data } = await api.post('/activities/import', file, {
        headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || ''), 'X-Timezone': userTimeZone() },
        transformRequest: [(body) => body],
      });
      const day = String(data?.workout?.data || '').slice(0, 10);
      if (day) setWeekStart(addDays(startOfWeek(new Date(`${day}T12:00:00`)), -7));
      await load();
      Alert.alert('Attività importata', data?.message || 'Attività aggiunta al calendario');
    } catch (e) {
      Alert.alert('Importa attività', e?.response?.data?.message || 'Impossibile importare il file. Usa un .fit, .tcx, .gpx (o lo .zip di Garmin) di un\'attività svolta.');
    } finally {
      setImporting(false);
    }
  };

  const condition = useMemo(() => {
    if (!loadData?.current) return null;
    const mondayISO = toISODate(startOfWeek(new Date()));
    const week = (loadData.weeks || []).find((item) => item.settimana === mondayISO);
    const adherence = week && week.secondi_pianificati > 0 ? Math.round((week.secondi_eseguiti / week.secondi_pianificati) * 100) : null;
    const ratio = loadData.current.cronico > 1 ? loadData.current.acuto / loadData.current.cronico : null;
    return { ...loadData.current, week, adherence, ratio, status: performanceStatus(loadData.current.performance) };
  }, [loadData]);

  const athletesWithAlerts = (assistant?.athletes || []).filter((athlete) => athlete.alerts.length);
  const visibleAlerts = showAllAlerts ? athletesWithAlerts : athletesWithAlerts.slice(0, 3);
  const openAthlete = (athleteId) => {
    const client = allClients.find((item) => item.utenteid === athleteId);
    if (client) setSelectedAthlete(client);
  };

  if (isCoach && !selectedAthlete) {
    return (
      <View style={styles.center}>
        <Text style={typography.h2}>Seleziona un atleta</Text>
        <View style={{ height: spacing.md }} />
        <Pressable style={styles.primaryButton} onPress={() => navigation.navigate('Clients')}>
          <Text style={styles.primaryButtonText}>Vai ai tuoi atleti</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {isCoach && <AthletePicker />}
      {!isCoach && !profileComplete && (
        <Pressable style={styles.profileWarning} onPress={() => navigation.navigate('Profile')}>
          <Text style={styles.profileWarningText}>Completa il tuo profilo per essere aggiunto tra gli atleti del coach. Tocca qui.</Text>
        </Pressable>
      )}
      {!!loadError && (
        <Pressable style={styles.profileWarning} onPress={() => { setLoading(true); load(); }}>
          <Text style={styles.profileWarningText}>Errore nel caricamento: {loadError} · Tocca per riprovare</Text>
        </Pressable>
      )}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>{isCoach ? fullName(selectedAthlete) : 'Il mio calendario'}</Text>
          <Text style={styles.headerSubtitle}>{fmtDay(weekStart)} – {fmtDay(rangeEnd)} {rangeEnd.getFullYear()}</Text>
        </View>
        <View style={styles.headerActions}>
          {!isCoach && (
            <Pressable
              onPress={syncStrava}
              disabled={syncingStrava}
              style={[styles.stravaSyncHeaderBtn, syncingStrava && { opacity: 0.6 }]}
            >
              {syncingStrava ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.stravaSyncHeaderText}>⚡ Sync Strava</Text>
              )}
            </Pressable>
          )}
          {!isCoach && (
          <Pressable
            onPress={importActivity}
            disabled={importing}
            style={[styles.importHeaderBtn, importing && { opacity: 0.6 }]}
            accessibilityLabel="Importa attività da file"
          >
            {importing ? <ActivityIndicator size="small" color={colors.primary} /> : (
              <Text style={styles.importHeaderText}>⤓ Importa</Text>
            )}
          </Pressable>
          )}
          <View style={styles.viewToggle} accessibilityRole="radiogroup" accessibilityLabel="Visualizzazione calendario">
            {[['griglia', 'grid-outline', 'Griglia'], ['elenco', 'list-outline', 'Elenco']].map(([key, icon, label]) => (
              <Pressable key={key} onPress={() => chooseView(key)} style={[styles.viewBtn, calendarView === key && styles.viewBtnOn]} accessibilityLabel={`Vista ${label}`}>
                <Ionicons name={icon} size={14} color={calendarView === key ? colors.textInverse : colors.primary} />
                <Text style={[styles.viewBtnText, calendarView === key && { color: colors.textInverse }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={() => shiftWeeks(-WEEKS_SHOWN)} style={styles.navBtn}><Text style={styles.navBtnText}>«</Text></Pressable>
          <Pressable onPress={() => shiftWeeks(-1)} style={styles.navBtn}><Text style={styles.navBtnText}>‹</Text></Pressable>
          <Pressable onPress={() => { setWeekStart(addDays(startOfWeek(new Date()), -7)); scrolledFor.current = null; if (calendarView === 'elenco' && agendaY !== null && todayY !== null) scrollRef.current?.scrollTo({ y: Math.max(0, agendaY + todayY - 60), animated: true }); }} style={styles.navBtnToday}><Text style={styles.navBtnTodayText}>Oggi</Text></Pressable>
          <Pressable onPress={() => shiftWeeks(1)} style={styles.navBtn}><Text style={styles.navBtnText}>›</Text></Pressable>
          <Pressable onPress={() => shiftWeeks(WEEKS_SHOWN)} style={styles.navBtn}><Text style={styles.navBtnText}>»</Text></Pressable>
        </View>
      </View>

      <View style={styles.searchBar}>
        <Ionicons name="search" size={16} color={colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={searchText}
          onChangeText={setSearchText}
          placeholder="Cerca negli allenamenti svolti"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Cerca negli allenamenti svolti per titolo o descrizione"
        />
        {!!searchText && (
          <Pressable onPress={() => setSearchText('')} hitSlop={8} accessibilityLabel="Cancella ricerca">
            <Ionicons name="close-circle" size={18} color={colors.textMuted} />
          </Pressable>
        )}
      </View>

      {isCoach && !searchActive && (
        <View style={styles.modeBar}>
          {[['normal', 'Normale'], ['move', 'Sposta'], ['copy', 'Duplica']].map(([key, label]) => (
            <Pressable key={key} onPress={() => setModeAndReset(key)} style={[styles.modeBtn, mode === key && styles.modeBtnActive]}>
              <Text style={[styles.modeBtnText, mode === key && styles.modeBtnTextActive]}>{label}</Text>
            </Pressable>
          ))}
          {mode !== 'normal' && (
            <Text style={styles.modeHint} numberOfLines={1}>
              {selected ? `Tocca il giorno di destinazione per "${selected.titolo}"` : 'Seleziona un allenamento'}
            </Text>
          )}
        </View>
      )}

      {searchActive ? (
        <ScrollView contentContainerStyle={styles.calendarWrap} keyboardShouldPersistTaps="handled">
          <Text style={styles.searchSummary}>
            {searching ? 'Ricerca in corso…' : searchError || (searchResults.length
              ? (searchResults.length === 1 ? '1 allenamento svolto trovato' : `${searchResults.length}${searchResults.length === 100 ? '+' : ''} allenamenti svolti trovati`)
              : 'Nessun allenamento svolto contiene queste parole nel titolo o nella descrizione.')}
          </Text>
          {!searching && searchResults.map((workout) => {
            const description = [workout.descrizione_attivita, workout.descrizione].filter(Boolean).join(' · ');
            const seconds = workout.durata_effettiva_minuti ? workout.durata_effettiva_minuti * 60 : (workout.durata_secondi || (workout.durata_minuti || 0) * 60);
            const meta = [
              seconds ? formatShortDuration(seconds) : null,
              Number(workout.distance_km) ? `${String(Number(workout.distance_km)).replace('.', ',')} km` : null,
            ].filter(Boolean).join(' · ');
            return (
              <Pressable key={workout.workout_id} style={styles.searchRow} onPress={() => goToDetail(workout)}>
                <View style={[styles.searchDot, { backgroundColor: workoutTypeColors[workout.tipo] || colors.textMuted }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.searchDate}>{fmtSearchDay(workout.data)}{meta ? ` · ${meta}` : ''}</Text>
                  <Highlighted text={workout.titolo} words={words} style={styles.searchTitle} numberOfLines={2} />
                  {!!description && <Highlighted text={snippet(description, words)} words={words} style={styles.searchDesc} numberOfLines={2} />}
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
              </Pressable>
            );
          })}
          {searching && <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.md }} />}
        </ScrollView>
      ) : loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>
      ) : (
        <ScrollView
          ref={scrollRef}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); loadTrainingLoad(); loadAssistant(); }} />}
          contentContainerStyle={styles.calendarWrap}
        >
          {isCoach && assistant && (
            <View style={styles.panel}>
              <View style={styles.panelHeader}>
                <Text style={styles.panelTitle}>Coach Assistant</Text>
                <Text style={[styles.panelBadge, !athletesWithAlerts.length && styles.panelBadgeOk]}>
                  {athletesWithAlerts.length ? `${athletesWithAlerts.length} atleti da seguire` : 'Tutto in ordine'}
                </Text>
              </View>
              {visibleAlerts.map((athlete) => (
                <Pressable key={athlete.utenteid} style={[styles.alertRow, athlete.utenteid === targetUserId && styles.alertRowActive]} onPress={() => openAthlete(athlete.utenteid)}>
                  <Text style={styles.alertName} numberOfLines={1}>{athlete.nome}</Text>
                  <View style={styles.alertChips}>
                    {athlete.alerts.map((alert) => (
                      <Text key={alert.type} style={[styles.alertChip, { color: PRIORITY_COLORS[alert.priority], borderColor: PRIORITY_COLORS[alert.priority] }]} numberOfLines={1}>
                        {ALERT_ICONS[alert.type]} {alert.message}
                      </Text>
                    ))}
                  </View>
                </Pressable>
              ))}
              {athletesWithAlerts.length > 3 && (
                <Pressable onPress={() => setShowAllAlerts((value) => !value)}>
                  <Text style={styles.linkText}>{showAllAlerts ? 'Mostra meno' : `Mostra tutti (${athletesWithAlerts.length})`}</Text>
                </Pressable>
              )}
            </View>
          )}

          {enduranceEnabled && condition && (
            <View style={styles.panel}>
              <Pressable style={styles.panelHeader} onPress={() => setStatsOpen((value) => !value)}>
                <Text style={styles.panelTitle}>Condizione atletica</Text>
                <Text style={styles.linkText}>{statsOpen ? 'Nascondi ▴' : 'Mostra ▾'}</Text>
              </Pressable>
              <View style={styles.statsGrid}>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Carico acuto</Text>
                  <Text style={[styles.statValue, { color: '#2563eb' }]}>{Math.round(condition.acuto)}</Text>
                  <Text style={styles.statHint}>Quanto si sta allenando (7 gg)</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Carico cronico</Text>
                  <Text style={[styles.statValue, { color: '#c026d3' }]}>{Math.round(condition.cronico)}</Text>
                  <Text style={styles.statHint}>Condizione di forma (42 gg)</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Performance</Text>
                  <Text style={[styles.statValue, { color: condition.status.color }]}>{condition.performance > 0 ? '+' : ''}{Math.round(condition.performance)}</Text>
                  <Text style={styles.statHint}>{condition.status.label}</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Settimana</Text>
                  <Text style={styles.statValue}>{condition.adherence !== null ? `${condition.adherence}%` : '—'}</Text>
                  <Text style={styles.statHint}>
                    {condition.week ? `${formatShortDuration(condition.week.secondi_eseguiti)} di ${formatShortDuration(condition.week.secondi_pianificati)} · ${condition.week.trimp_eseguito} TRIMP` : 'Nessun allenamento'}
                  </Text>
                </View>
              </View>
              {statsOpen && (
                <View style={styles.chartWrap}>
                  <LoadChart series={loadData.series || []} />
                  {condition.ratio !== null && (condition.ratio > 1.5 || condition.ratio < 0.5) && (
                    <Text style={styles.ratioWarning}>
                      Rapporto acuto/cronico {condition.ratio.toFixed(2)}: {condition.ratio > 1.5 ? 'aumento di carico troppo rapido' : 'carico in forte calo'}
                    </Text>
                  )}
                </View>
              )}
            </View>
          )}

          {calendarView === 'elenco' ? (
            <View onLayout={(event) => setAgendaY(event.nativeEvent.layout.y)}>
              <CalendarAgenda
                startDate={weekStart}
                weeks={WEEKS_SHOWN}
                workoutsByDate={workoutsByDate}
                onDayPress={onDayPress}
                onWorkoutPress={onWorkoutPress}
                selectedWorkoutId={selected?.workout_id}
                onTodayLayout={setTodayY}
                emptyLabel={isCoach ? (mode !== 'normal' && selected ? 'Tocca per spostare qui' : 'Riposo · tocca per aggiungere') : 'Riposo'}
              />
              <Pressable style={styles.moreWeeks} onPress={() => shiftWeeks(WEEKS_SHOWN)}>
                <Text style={styles.moreWeeksText}>Settimane successive ›</Text>
              </Pressable>
            </View>
          ) : (
            <MonthCalendarGrid
              startDate={weekStart}
              weeks={WEEKS_SHOWN}
              workoutsByDate={workoutsByDate}
              onDayPress={onDayPress}
              onWorkoutPress={onWorkoutPress}
              selectedWorkoutId={selected?.workout_id}
            />
          )}
        </ScrollView>
      )}

      {isCoach && targetUserId && (
        <Pressable
          style={styles.fab}
          onPress={() => navigation.navigate('NewActivity', { date: toISODate(new Date()), utenteId: targetUserId })}
        >
          <Text style={styles.fabText}>+</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  profileWarning: { backgroundColor: '#FEF3C7', borderBottomWidth: 1, borderBottomColor: '#F59E0B', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  profileWarningText: { color: '#92400E', fontWeight: '600' },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTitle: { ...typography.h2 },
  headerSubtitle: { ...typography.caption, marginTop: 2 },
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, flexShrink: 1, maxWidth: '100%' },
  stravaSyncHeaderBtn: { backgroundColor: '#FC4C02', paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  stravaSyncHeaderText: { color: '#ffffff', fontSize: 11, fontWeight: '800', letterSpacing: 0.2 },
  importHeaderBtn: { borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  importHeaderText: { color: colors.primary, fontSize: 11, fontWeight: '800', letterSpacing: 0.2 },
  navBtn: { width: 32, height: 32, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  navBtnText: { fontSize: 18, fontWeight: '700', color: colors.primary },
  navBtnToday: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill, backgroundColor: colors.primaryLight },
  navBtnTodayText: { color: colors.primary, fontWeight: '700', fontSize: 12 },
  calendarWrap: { padding: spacing.md, paddingBottom: 96 },
  viewToggle: { flexDirection: 'row', borderWidth: 1, borderColor: colors.primary, borderRadius: radius.pill, overflow: 'hidden' },
  viewBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 5 },
  viewBtnOn: { backgroundColor: colors.primary },
  viewBtnText: { fontSize: 11, fontWeight: '800', color: colors.primary },
  moreWeeks: { alignSelf: 'center', marginTop: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radius.pill, backgroundColor: colors.primaryLight },
  moreWeeksText: { color: colors.primary, fontWeight: '800', fontSize: 13 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 6, outlineStyle: 'none' },
  searchSummary: { color: colors.textMuted, fontSize: 13, marginBottom: spacing.sm },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.sm },
  searchDot: { width: 10, height: 10, borderRadius: 5 },
  searchDate: { color: colors.textMuted, fontSize: 12, marginBottom: 2 },
  searchTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  searchDesc: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  searchMatch: { fontWeight: '800', color: colors.primary, backgroundColor: '#FEF3C7' },
  modeBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  modeBtn: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt },
  modeBtnActive: { backgroundColor: colors.primary },
  modeBtnText: { fontSize: 12, fontWeight: '700', color: colors.textMuted },
  modeBtnTextActive: { color: colors.textInverse },
  modeHint: { ...typography.caption, flex: 1, marginLeft: spacing.xs },
  panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.md },
  panelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
  panelTitle: { fontSize: 12, fontWeight: '800', letterSpacing: 0.7, color: colors.textMuted, textTransform: 'uppercase' },
  panelBadge: { backgroundColor: '#fef3c7', color: '#92400e', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, fontSize: 10, fontWeight: '700', overflow: 'hidden' },
  panelBadgeOk: { backgroundColor: '#ecfdf5', color: '#047857' },
  alertRow: { paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  alertRowActive: { backgroundColor: colors.primaryLight, marginHorizontal: -spacing.md, paddingHorizontal: spacing.md },
  alertName: { fontSize: 13, fontWeight: '800', color: colors.text },
  alertChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  alertChip: { fontSize: 10, fontWeight: '700', borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, maxWidth: '100%' },
  linkText: { color: colors.accent, fontSize: 12, fontWeight: '700', marginTop: 4 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  statCard: { flexBasis: '22%', minWidth: 140, flexGrow: 1, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: radius.md, padding: spacing.sm },
  statLabel: { fontSize: 10, fontWeight: '800', color: colors.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' },
  statValue: { fontSize: 22, fontWeight: '800', color: colors.text, marginTop: 4 },
  statHint: { fontSize: 10, color: colors.textMuted, marginTop: 4 },
  chartWrap: { marginTop: spacing.md },
  ratioWarning: { marginTop: spacing.xs, color: colors.danger, fontSize: 11, fontWeight: '700' },
  fab: {
    position: 'absolute',
    right: spacing.xl,
    bottom: spacing.xl,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  fabText: { color: colors.textInverse, fontSize: 28, fontWeight: '700', marginTop: -2 },
  primaryButton: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, paddingHorizontal: spacing.xl },
  primaryButtonText: { color: colors.textInverse, fontWeight: '700' },
});
