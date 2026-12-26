import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Switch, ActivityIndicator, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { pushStatus, enablePush, disablePush } from '../utils/push';
import { colors, spacing, radius } from '../theme';

const HINTS = {
  install: 'Su iPhone le notifiche arrivano solo con l\'app installata: in Safari tocca Condividi → "Aggiungi alla schermata Home", poi apri LPT Coach dall\'icona.',
  unsupported: 'Questo browser non supporta le notifiche sul telefono.',
  denied: 'Le notifiche sono bloccate: riattivale dalle impostazioni del telefono (o del browser) per LPT Coach.',
  unconfigured: 'Le notifiche sul telefono non sono ancora attive sul server.',
};

// compact: riquadro di invito (es. nella Chat), visibile solo se le notifiche si possono attivare e sono spente.
// Altrimenti: riga con interruttore e spiegazione (Profilo).
export default function PushToggle({ compact = false }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => { setStatus(await pushStatus().catch(() => 'unsupported')); }, []);
  useEffect(() => { load(); }, [load]);

  const toggle = async (on) => {
    setBusy(true); setError('');
    try {
      if (on) await enablePush(); else await disablePush();
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || 'Operazione non riuscita');
    }
    await load();
    setBusy(false);
  };

  if (Platform.OS !== 'web' || !status || status === 'native') return null;

  if (compact) {
    if (status !== 'off' && status !== 'install') return null;
    return (
      <View style={styles.invite}>
        <Ionicons name="notifications" size={20} color={colors.primary} />
        <View style={{ flex: 1 }}>
          <Text style={styles.inviteTitle}>Ricevi i messaggi sul telefono</Text>
          <Text style={styles.hint}>{status === 'install' ? HINTS.install : 'Attiva le notifiche per sapere subito quando ti scrivono, anche ad app chiusa.'}</Text>
          {!!error && <Text style={styles.error}>{error}</Text>}
        </View>
        {status === 'off' && (
          <Pressable style={styles.inviteBtn} onPress={() => toggle(true)} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.inviteBtnText}>Attiva</Text>}
          </Pressable>
        )}
      </View>
    );
  }

  const canToggle = status === 'on' || status === 'off';
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.title}>Notifiche sul telefono</Text>
        {busy ? <ActivityIndicator color={colors.primary} /> : (
          <Switch value={status === 'on'} onValueChange={toggle} disabled={!canToggle} trackColor={{ true: colors.primary }} />
        )}
      </View>
      <Text style={styles.hint}>
        {HINTS[status] || 'Avvisi immediati per i nuovi messaggi in chat, anche con l\'app chiusa. Vale per questo dispositivo.'}
      </Text>
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.md, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  hint: { fontSize: 13, color: colors.textMuted, lineHeight: 18 },
  error: { fontSize: 12, color: colors.danger, marginTop: 4 },
  invite: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.primaryLight, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.md },
  inviteTitle: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 2 },
  inviteBtn: { backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 8, minWidth: 70, alignItems: 'center' },
  inviteBtnText: { color: '#fff', fontWeight: '800' },
});
