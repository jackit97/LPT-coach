import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useAthlete } from '../context/AthleteContext';
import AthletePicker from '../components/AthletePicker';
import { colors, spacing, radius, typography } from '../theme';
import { fullName } from '../utils/names';
import { clock } from './RecordsScreen';

const SPORTS = [
  { key: 'corsa', label: 'Corsa', icon: 'walk' },
  { key: 'ciclismo', label: 'Bici', icon: 'bicycle' },
  { key: 'nuoto', label: 'Nuoto', icon: 'water' },
];

const km = (meters) => `${(meters / 1000).toFixed(meters >= 100000 ? 0 : 2).replace('.', ',')} km`;
// passo /km per la corsa, km/h per la bici, /100 m per il nuoto
const paceOf = (sport, meters, seconds) => {
  if (!meters || !seconds) return null;
  if (sport === 'ciclismo') return `${((meters / seconds) * 3.6).toFixed(1).replace('.', ',')} km/h`;
  if (sport === 'nuoto') return `${clock((seconds / meters) * 100)} /100 m`;
  return `${clock((seconds / meters) * 1000)} /km`;
};
const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
const monthLabel = (iso) => {
  const text = new Date(`${iso.slice(0, 7)}-15T12:00:00`).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// Storico delle uscite di corsa, bici e nuoto: distanza, tempo, passo, FC e intertempi, raggruppate per mese.
// Toccando un'uscita si apre il dettaglio con grafici e tabella degli intertempi.
export default function ActivityHistoryScreen({ navigation }) {
  const { isCoach } = useAuth();
  const { selectedAthlete, targetUserId } = useAthlete();
  const [sport, setSport] = useState('corsa');
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    let alive = true;
    if (!targetUserId) { setItems([]); return undefined; }
    setItems(null); setError('');
    api.get('/zones/history', { params: { utenteId: targetUserId, sport } })
      .then(({ data }) => alive && setItems(data?.items || []))
      .catch((err) => { if (alive) { setItems([]); setError(err?.response?.data?.message || 'Storico non disponibile'); } });
    return () => { alive = false; };
  }, [targetUserId, sport]));

  const months = useMemo(() => {
    const groups = [];
    for (const item of items || []) {
      const key = item.data.slice(0, 7);
      let group = groups[groups.length - 1];
      if (!group || group.key !== key) { group = { key, items: [], metri: 0, secondi: 0 }; groups.push(group); }
      group.items.push(item);
      group.metri += item.metri || 0;
      group.secondi += item.secondi || 0;
    }
    return groups;
  }, [items]);

  return (
    <View style={styles.screen}>
      {isCoach && <AthletePicker />}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={typography.h2}>{isCoach ? `Uscite di ${fullName(selectedAthlete)}` : 'Le mie uscite'}</Text>
        <Text style={styles.hint}>Distanza, tempo e passo di ogni uscita. Tocca un'uscita per grafici e intertempi.</Text>
        <View style={styles.tabs}>
          {SPORTS.map((item) => (
            <Pressable key={item.key} onPress={() => setSport(item.key)} style={[styles.tab, sport === item.key && styles.tabOn]}>
              <Ionicons name={item.icon} size={16} color={sport === item.key ? '#fff' : colors.textMuted} />
              <Text style={[styles.tabText, sport === item.key && styles.tabTextOn]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        {items === null && <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />}
        {!!error && <Text style={styles.error}>{error}</Text>}
        {items && !items.length && !error && <Text style={styles.empty}>Ancora nessuna uscita con distanza registrata.</Text>}
        {months.map((month) => (
          <View key={month.key} style={styles.month}>
            <View style={styles.monthHead}>
              <Text style={styles.monthTitle}>{monthLabel(month.key)}</Text>
              <Text style={styles.monthTotals}>
                {month.items.length} {month.items.length === 1 ? 'uscita' : 'uscite'} · {km(month.metri)}{month.secondi ? ` · ${clock(month.secondi)}` : ''}
              </Text>
            </View>
            {month.items.map((item, index) => {
              const pace = paceOf(sport, item.metri, item.secondi);
              return (
                <Pressable
                  key={item.workout_id}
                  style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && { backgroundColor: colors.surfaceAlt }]}
                  onPress={() => navigation.navigate('WorkoutDetail', { workoutId: item.workout_id })}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowDate}>{dayLabel(item.data)}</Text>
                    <Text style={styles.rowTitle} numberOfLines={1}>{item.titolo}</Text>
                    <View style={styles.metrics}>
                      <Text style={styles.metricStrong}>{km(item.metri)}</Text>
                      {!!item.secondi && <Text style={styles.metric}>{clock(item.secondi)}</Text>}
                      {!!pace && <Text style={styles.metric}>{pace}</Text>}
                      {!!item.fc_media && <Text style={styles.metric}>♥ {item.fc_media}</Text>}
                      {!!item.dislivello && <Text style={styles.metric}>+{item.dislivello} m</Text>}
                    </View>
                  </View>
                  {item.intertempi > 1 && (
                    <View style={styles.lapsChip}><Text style={styles.lapsText}>{item.intertempi} giri</Text></View>
                  )}
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </Pressable>
              );
            })}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, maxWidth: 820, width: '100%', alignSelf: 'center' },
  hint: { ...typography.caption, marginTop: 4 },
  error: { color: colors.danger, marginTop: spacing.md },
  empty: { ...typography.caption, marginTop: spacing.lg },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontWeight: '700', color: colors.textMuted },
  tabTextOn: { color: '#fff' },
  month: { marginTop: spacing.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  monthHead: { padding: spacing.md, backgroundColor: colors.surfaceAlt },
  monthTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  monthTotals: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowDate: { fontSize: 12, color: colors.textMuted, textTransform: 'capitalize' },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 1 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 2, marginTop: 4 },
  metricStrong: { fontSize: 14, fontWeight: '800', color: colors.primary },
  metric: { fontSize: 13, color: colors.text },
  lapsChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.primaryLight },
  lapsText: { fontSize: 11, fontWeight: '700', color: colors.primary },
});
