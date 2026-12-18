import React, { useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAthlete } from '../context/AthleteContext';
import { fullName, initials } from './CoachHomeScreen';
import { colors, spacing, radius, typography } from '../theme';

const day = (value) => (value ? new Date(value).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// Atleti segnati come non attivi: fuori dalla Home, consultabili in sola lettura e riattivabili dalla loro pagina
export default function InactiveAthletesScreen({ navigation }) {
  const { inactiveClients, loadClients } = useAthlete();
  useFocusEffect(useCallback(() => { loadClients?.(); }, [loadClients]));
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={typography.h2}>Atleti non attivi</Text>
      <Text style={styles.hint}>Non compaiono nella Home e nelle liste. Puoi vedere i loro dati in sola lettura e riattivarli dalla loro pagina.</Text>
      {!inactiveClients.length && <Text style={styles.empty}>Nessun atleta non attivo.</Text>}
      <View style={styles.list}>
        {inactiveClients.map((client, index) => (
          <Pressable key={client.utenteid} style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && { backgroundColor: colors.surfaceAlt }]} onPress={() => navigation.navigate('AthleteHub', { athleteId: client.utenteid })}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{initials(fullName(client))}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{fullName(client)}</Text>
              {!!client.non_attivo_at && <Text style={styles.since}>Non attivo dal {day(client.non_attivo_at)}</Text>}
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, maxWidth: 820, width: '100%', alignSelf: 'center' },
  hint: { ...typography.caption, marginTop: 4 },
  empty: { ...typography.caption, marginTop: spacing.lg },
  list: { marginTop: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '800', color: colors.textMuted },
  name: { fontSize: 16, fontWeight: '700', color: colors.textMuted },
  since: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
});
