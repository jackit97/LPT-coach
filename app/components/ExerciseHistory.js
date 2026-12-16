import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { colors, radius, spacing } from '../theme';

// Storico dei carichi di un esercizio nelle sedute precedenti dell'atleta:
// serie fatte (rip × kg), carico massimo, confronto con la seduta prima (meglio / uguale / meno)
// e la nota scritta dall'atleta in quella seduta (perche' ha caricato meno, sensazioni...).
// Lo vedono l'atleta mentre scrive i pesi e il coach (dettaglio e creazione della nuova scheda).

const fmtDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
const fmtKg = (value) => (value === null || value === undefined ? '—' : `${String(Math.round(value * 10) / 10).replace('.', ',')} kg`);
const agoText = (iso, before) => {
  const from = before ? new Date(`${before}T12:00:00`) : new Date();
  const days = Math.round((from - new Date(`${iso}T12:00:00`)) / 86400000);
  if (days < 7) return days <= 1 ? 'ieri' : `${days} giorni fa`;
  const weeks = Math.round(days / 7);
  return weeks === 1 ? '1 settimana fa' : `${weeks} settimane fa`;
};
const setsText = (sets) => sets.map((set) => `${set.reps ?? '—'}×${set.kg ?? '—'}`).join(' · ');

function Trend({ current, previous }) {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  const diff = Math.round((current - previous) * 10) / 10;
  if (diff === 0) return <Text style={[styles.trend, { color: colors.textMuted }]}>= {fmtKg(current)}</Text>;
  const up = diff > 0;
  return (
    <Text style={[styles.trend, { color: up ? '#15803D' : '#B91C1C' }]}>
      {up ? '▲' : '▼'} {up ? '+' : ''}{String(diff).replace('.', ',')} kg
    </Text>
  );
}

export default function ExerciseHistory({ athleteId, nome, before, excludeWorkoutId, defaultOpen = true, isCoach = false, limit = 4 }) {
  const [open, setOpen] = useState(defaultOpen);
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState(null);
  const name = String(nome || '').trim();

  useEffect(() => {
    if (!open || name.length < 2) return undefined;
    let cancelled = false;
    setSessions(null);
    setError(null);
    const timer = setTimeout(() => {
      api.get('/calendar/exercise-history', { params: { nome: name, utenteId: isCoach ? athleteId : undefined, before: before || undefined, exclude: excludeWorkoutId || undefined } })
        .then(({ data }) => { if (!cancelled) setSessions(data || []); })
        .catch((e) => { if (!cancelled) setError(e?.response?.data?.message || 'Storico non disponibile'); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, name, athleteId, before, excludeWorkoutId, isCoach]);

  if (name.length < 2 || (isCoach && !athleteId)) return null;

  const shown = (sessions || []).slice(0, limit);
  return (
    <View style={styles.box}>
      <Pressable style={styles.head} onPress={() => setOpen((value) => !value)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Ionicons name="trending-up" size={16} color={colors.primary} />
        <Text style={styles.title}>Storico carichi</Text>
        {!!shown.length && open && shown[0].top_kg !== null && <Text style={styles.last}>ultima volta {fmtKg(shown[0].top_kg)}</Text>}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
      </Pressable>
      {open && (
        sessions === null && !error ? <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.sm }} />
          : error ? <Text style={styles.muted}>{error}</Text>
            : !shown.length ? <Text style={styles.muted}>Prima volta: nessuna seduta precedente con questo esercizio.</Text>
              : shown.map((session, index) => (
                <View key={session.workout_id} style={[styles.row, index > 0 && styles.rowBorder]}>
                  <View style={styles.rowHead}>
                    <Text style={styles.when}>{agoText(session.data, before)} · {fmtDay(session.data)}</Text>
                    <Trend current={session.top_kg} previous={shown[index + 1]?.top_kg ?? (sessions[index + 1]?.top_kg)} />
                  </View>
                  {session.serie.length ? (
                    <Text style={styles.sets}>{setsText(session.serie)}</Text>
                  ) : (
                    <Text style={styles.planned}>
                      Da programma: {[session.pianificato.serie && `${session.pianificato.serie} serie`, session.pianificato.ripetizioni && `${session.pianificato.ripetizioni} rip`, session.pianificato.carico].filter(Boolean).join(' · ') || '—'}
                    </Text>
                  )}
                  {!!session.nota && (
                    <View style={styles.noteRow}>
                      <Ionicons name="chatbubble-ellipses-outline" size={13} color={colors.textMuted} style={{ marginTop: 2 }} />
                      <Text style={styles.note}>{session.nota}</Text>
                    </View>
                  )}
                  {(session.top_kg !== null || session.volume > 0) && (
                    <Text style={styles.meta}>
                      {session.top_kg !== null ? `max ${fmtKg(session.top_kg)}` : ''}
                      {session.volume > 0 ? `${session.top_kg !== null ? ' · ' : ''}volume ${session.volume.toLocaleString('it-IT')} kg` : ''}
                    </Text>
                  )}
                </View>
              ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginTop: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontWeight: '800', color: colors.text, fontSize: 13, flex: 1 },
  last: { fontSize: 12, color: colors.textMuted, fontWeight: '600' },
  muted: { fontSize: 12, color: colors.textMuted, marginTop: spacing.xs },
  row: { paddingVertical: spacing.xs + 2 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: 2 },
  when: { fontSize: 12, fontWeight: '700', color: colors.text },
  trend: { fontSize: 12, fontWeight: '800' },
  sets: { fontSize: 13, color: colors.text, marginTop: 2 },
  planned: { fontSize: 12, color: colors.textMuted, fontStyle: 'italic', marginTop: 2 },
  noteRow: { flexDirection: 'row', gap: 5, marginTop: 3 },
  note: { flex: 1, fontSize: 12, color: colors.text, fontStyle: 'italic', lineHeight: 17 },
  meta: { fontSize: 11, color: colors.textMuted, marginTop: 1 },
});
