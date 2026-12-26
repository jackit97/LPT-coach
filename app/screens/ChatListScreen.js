import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import PushToggle from '../components/PushToggle';
import { colors, spacing, radius, typography } from '../theme';

const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?';

const when = (value) => {
  if (!value) return '';
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'ieri';
  return date.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
};

// Elenco delle conversazioni: il coach vede i suoi atleti, l'atleta i suoi coach.
// Se l'atleta ha un solo coach si apre direttamente la conversazione.
export default function ChatListScreen({ navigation }) {
  const { isCoach } = useAuth();
  const { refresh } = useNotifications();
  const [threads, setThreads] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/chat/threads');
      const list = data?.threads || [];
      setThreads(list);
      setError('');
      if (!isCoach && list.length === 1) {
        navigation.replace('Chat', { withId: list[0].other_id, nome: list[0].nome });
      }
    } catch (e) {
      setThreads((current) => current || []);
      setError(e?.response?.data?.message || 'Chat non disponibile');
    }
    refresh();
  }, [isCoach, navigation, refresh]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  if (!threads) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      <Text style={typography.h2}>Chat</Text>
      <Text style={styles.hint}>{isCoach ? 'Scrivi ai tuoi atleti. I messaggi non letti sono evidenziati.' : 'Scrivi al tuo coach.'}</Text>
      <PushToggle compact />
      {!!error && <Text style={styles.error}>{error}</Text>}
      {!threads.length && !error && (
        <Text style={styles.empty}>{isCoach ? 'Non hai ancora atleti collegati.' : 'Non sei ancora collegato a un coach.'}</Text>
      )}
      {threads.length > 0 && (
        <View style={styles.list}>
          {threads.map((thread, index) => {
            const unread = thread.non_letti > 0;
            return (
              <Pressable
                key={thread.other_id}
                style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && { backgroundColor: colors.surfaceAlt }]}
                onPress={() => navigation.navigate('Chat', { withId: thread.other_id, nome: thread.nome })}
              >
                <View style={[styles.avatar, unread && { backgroundColor: colors.primaryLight }]}>
                  <Text style={[styles.avatarText, unread && { color: colors.primary }]}>{initials(thread.nome)}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.topLine}>
                    <Text style={[styles.name, thread.non_attivo && { color: colors.textMuted }]} numberOfLines={1}>{thread.nome}</Text>
                    {!!thread.ultimo_at && <Text style={[styles.time, unread && { color: colors.primary, fontWeight: '700' }]}>{when(thread.ultimo_at)}</Text>}
                  </View>
                  <View style={styles.topLine}>
                    <Text style={[styles.preview, unread && styles.previewUnread]} numberOfLines={1}>
                      {thread.ultimo_testo ? `${thread.ultimo_mio ? 'Tu: ' : ''}${thread.ultimo_testo}` : 'Nessun messaggio'}
                      {thread.non_attivo ? ' · non attivo' : ''}
                    </Text>
                    {unread && <View style={styles.badge}><Text style={styles.badgeText}>{thread.non_letti > 99 ? '99+' : thread.non_letti}</Text></View>}
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, maxWidth: 820, width: '100%', alignSelf: 'center' },
  hint: { ...typography.caption, marginTop: 4 },
  empty: { ...typography.caption, marginTop: spacing.lg },
  error: { color: colors.danger, marginTop: spacing.md },
  list: { marginTop: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '800', color: colors.textMuted },
  topLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.text },
  time: { fontSize: 12, color: colors.textMuted },
  preview: { flex: 1, fontSize: 13, color: colors.textMuted, marginTop: 2 },
  previewUnread: { color: colors.text, fontWeight: '600' },
  badge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
