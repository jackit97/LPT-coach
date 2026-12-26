import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../api/client';
import ChatThread from '../components/ChatThread';
import { useNotifications } from '../context/NotificationsContext';
import { colors, spacing } from '../theme';

const POLL_MS = 10 * 1000;

// Conversazione coach-atleta. Si aggiorna da sola ogni 10 secondi mentre e' aperta.
export default function ChatScreen({ route, navigation }) {
  const withId = route.params?.withId;
  const { refresh } = useNotifications();
  const [tick, setTick] = useState(0);
  const [readOnly, setReadOnly] = useState(false);
  const last = useRef(null);
  const scroller = useRef(null);
  const count = useRef(0);

  useFocusEffect(useCallback(() => {
    setTick((value) => value + 1);
    const timer = setInterval(() => {
      const hidden = Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (!hidden) setTick((value) => value + 1);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, []));

  useEffect(() => { last.current = null; count.current = 0; }, [withId]);

  const load = async () => {
    try {
      const { data } = await api.get(`/chat/${withId}/messages`);
      if (data?.nome && data.nome !== route.params?.nome) navigation.setParams({ nome: data.nome });
      setReadOnly(Boolean(data?.non_attivo));
      const thread = {
        otherReadAt: data?.altro_letto_at || null,
        messages: (data?.messages || []).map((m) => ({ key: m.message_id, mine: m.mio, testo: m.testo, created_at: m.created_at })),
      };
      last.current = thread;
      refresh();
      return thread;
    } catch (e) {
      // durante l'aggiornamento automatico un errore di rete non cancella i messaggi gia' visti
      if (last.current) return last.current;
      throw e;
    }
  };

  const send = async (testo) => {
    await api.post(`/chat/${withId}/messages`, { testo });
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView
        ref={scroller}
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          const n = last.current?.messages.length || 0;
          if (n !== count.current) { count.current = n; scroller.current?.scrollToEnd({ animated: false }); }
        }}
      >
        {readOnly && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>Atleta non attivo: puoi leggere la conversazione ma non scrivere.</Text>
          </View>
        )}
        <ChatThread
          load={load}
          send={send}
          reloadKey={`${withId}-${tick}`}
          readOnly={readOnly}
          emptyText="Nessun messaggio. Scrivi il primo!"
          onChanged={() => setTick((value) => value + 1)}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xl, maxWidth: 820, width: '100%', alignSelf: 'center', flexGrow: 1, justifyContent: 'flex-end' },
  banner: { backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: spacing.md, marginBottom: spacing.sm },
  bannerText: { color: colors.textMuted, fontSize: 13 },
});
