import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, ActivityIndicator } from 'react-native';
import api from '../api/client';
import { colors, spacing, radius } from '../theme';

// Atleta: elimina definitivamente il proprio account (password + scrivere ELIMINA, conferma nella pagina)
export default function DeleteAccount({ onDeleted }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = password.length > 0 && word.trim().toUpperCase() === 'ELIMINA';

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true); setError('');
    try {
      await api.post('/users/me/delete', { password, conferma: 'ELIMINA' });
      onDeleted?.();
    } catch (err) {
      setError(err?.response?.data?.message || 'Non è stato possibile eliminare l\'account');
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} style={styles.link}>
        <Text style={styles.linkText}>Elimina il mio account</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.box}>
      <Text style={styles.title}>Eliminare definitivamente l'account?</Text>
      <Text style={styles.text}>
        Verranno cancellati per sempre allenamenti, carichi, diete, check e foto, valutazioni, pagamenti, messaggi e il collegamento con Garmin e Strava. Il coach non vedrà più niente. Non si può annullare.
      </Text>
      <Text style={styles.label}>La tua password</Text>
      <TextInput value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" style={styles.input} editable={!busy} />
      <Text style={styles.label}>Scrivi ELIMINA per confermare</Text>
      <TextInput value={word} onChangeText={setWord} autoCapitalize="characters" autoCorrect={false} style={styles.input} editable={!busy} />
      {!!error && <Text style={styles.error}>{error}</Text>}
      <View style={styles.actions}>
        <Pressable onPress={() => { setOpen(false); setPassword(''); setWord(''); setError(''); }} style={styles.cancel} disabled={busy}>
          <Text style={styles.cancelText}>Annulla</Text>
        </Pressable>
        <Pressable onPress={submit} style={[styles.confirm, !ready && styles.confirmOff]} disabled={!ready || busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.confirmText}>Elimina account</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  link: { marginTop: spacing.lg, paddingVertical: spacing.sm },
  linkText: { color: colors.danger, fontWeight: '600', textDecorationLine: 'underline' },
  box: { marginTop: spacing.xl, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: '#FECACA', backgroundColor: '#FEF2F2', width: '100%', maxWidth: 520 },
  title: { fontSize: 15, fontWeight: '800', color: colors.danger },
  text: { fontSize: 13, color: colors.text, marginTop: 4, lineHeight: 18 },
  label: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: spacing.md, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10, backgroundColor: '#fff', fontSize: 15 },
  error: { color: colors.danger, marginTop: spacing.sm, fontWeight: '600' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.md },
  cancel: { paddingVertical: 10, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  cancelText: { fontWeight: '700', color: colors.text },
  confirm: { paddingVertical: 10, paddingHorizontal: spacing.lg, borderRadius: radius.md, backgroundColor: colors.danger, minWidth: 140, alignItems: 'center' },
  confirmOff: { opacity: 0.4 },
  confirmText: { fontWeight: '800', color: '#fff' },
});
