import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { colors, spacing, radius } from '../theme';

// Richieste di un coach che vuole seguire l'atleta: senza il suo consenso il coach non vede nessun dato.
export default function CoachRequests({ onChanged }) {
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    api.get('/users/me/coach-requests').then(({ data }) => setRequests(Array.isArray(data) ? data : [])).catch(() => setRequests([]));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const answer = async (coachId, accetta) => {
    setBusy(`${coachId}-${accetta}`);
    setError(null);
    try {
      await api.post(`/users/me/coach-requests/${coachId}`, { accetta });
      setRequests((current) => current.filter((row) => row.coach_id !== coachId));
      onChanged?.();
    } catch (e) {
      setError(e?.response?.data?.message || 'Risposta non inviata, riprova');
    } finally {
      setBusy(null);
    }
  };

  if (!requests.length) return null;
  return (
    <View style={{ marginTop: spacing.md }}>
      {requests.map((row) => (
        <View key={row.coach_id} style={styles.card}>
          <View style={styles.head}>
            <Ionicons name="person-add-outline" size={18} color={colors.primary} />
            <Text style={styles.title}>{row.coach_nome || 'Un coach'} vuole seguirti</Text>
          </View>
          <Text style={styles.text}>Se accetti, vedrà e potrà gestire allenamenti, dieta, anamnesi, check e pagamenti. Se non lo conosci, rifiuta.</Text>
          <View style={styles.actions}>
            <Pressable style={[styles.btn, styles.btnGhost]} disabled={!!busy} onPress={() => answer(row.coach_id, false)}>
              {busy === `${row.coach_id}-false` ? <ActivityIndicator size="small" color={colors.text} /> : <Text style={styles.btnGhostText}>Rifiuta</Text>}
            </Pressable>
            <Pressable style={[styles.btn, styles.btnPrimary]} disabled={!!busy} onPress={() => answer(row.coach_id, true)}>
              {busy === `${row.coach_id}-true` ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.btnPrimaryText}>Accetta</Text>}
            </Pressable>
          </View>
        </View>
      ))}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderLeftWidth: 4, borderLeftColor: colors.primary, marginBottom: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { fontSize: 15, fontWeight: '800', color: colors.text, flex: 1 },
  text: { fontSize: 13, color: colors.textMuted, marginTop: 4, lineHeight: 18 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.sm },
  btn: { paddingHorizontal: spacing.lg, paddingVertical: 8, borderRadius: radius.md, minWidth: 96, alignItems: 'center' },
  btnGhost: { borderWidth: 1, borderColor: colors.border },
  btnGhostText: { fontWeight: '700', color: colors.text },
  btnPrimary: { backgroundColor: colors.primary },
  btnPrimaryText: { fontWeight: '700', color: '#fff' },
  error: { color: colors.danger, marginTop: spacing.xs, fontWeight: '700' },
});
