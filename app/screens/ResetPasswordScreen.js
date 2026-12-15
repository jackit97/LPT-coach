import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Pressable, ActivityIndicator, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { colors, spacing, radius, typography } from '../theme';

// Pagina aperta dal link "Reimposta la password" ricevuto via email
export default function ResetPasswordScreen({ token, onDone }) {
  const { resetPassword } = useAuth();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/auth/reset', { params: { token } })
      .then(({ data }) => setInfo(data))
      .catch((e) => setLoadError(e?.response?.data?.message || 'Impossibile aprire il link.'));
  }, [token]);

  const submit = async () => {
    setError('');
    if (password.length < 8) return setError('La password deve avere almeno 8 caratteri');
    if (password !== confirm) return setError('Le due password non coincidono');
    setSaving(true);
    try {
      await resetPassword(token, password);
      onDone?.();
    } catch (e) {
      setError(e?.response?.data?.message || 'Non è stato possibile salvare la nuova password');
    } finally {
      setSaving(false);
    }
  };

  if (!info && !loadError) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;

  if (loadError) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle" size={40} color={colors.warning} />
        <Text style={[typography.h2, { marginTop: spacing.md, textAlign: 'center' }]}>Link non valido</Text>
        <Text style={styles.centerText}>{loadError}</Text>
        <Pressable style={styles.primaryButton} onPress={onDone}><Text style={styles.primaryButtonText}>Vai all'accesso</Text></Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.brand}>LPT Coach</Text>
      <Text style={typography.h1}>Nuova password</Text>
      <Text style={styles.intro}>{info.nome ? `Ciao ${info.nome}, scegli` : 'Scegli'} una nuova password per il tuo account. Dopo il salvataggio entri direttamente nell'app.</Text>

      <Text style={styles.fieldLabel}>Email</Text>
      <View style={[styles.input, styles.inputReadonly]}><Text style={styles.readonlyText}>{info.email}</Text></View>

      <Text style={styles.fieldLabel}>Nuova password (almeno 8 caratteri)</Text>
      <View style={styles.passwordRow}>
        <TextInput value={password} onChangeText={setPassword} secureTextEntry={!showPassword} style={[styles.input, { flex: 1 }]} autoComplete="new-password" accessibilityLabel="Nuova password" />
        <Pressable style={styles.passwordToggle} onPress={() => setShowPassword((current) => !current)}>
          <Text style={styles.passwordToggleText}>{showPassword ? 'Nascondi' : 'Mostra'}</Text>
        </Pressable>
      </View>

      <Text style={styles.fieldLabel}>Ripeti la nuova password</Text>
      <TextInput value={confirm} onChangeText={setConfirm} secureTextEntry={!showPassword} style={styles.input} autoComplete="new-password" accessibilityLabel="Ripeti la nuova password" onSubmitEditing={submit} />

      {!!error && <Text style={styles.error}>{error}</Text>}

      <Pressable style={styles.primaryButton} onPress={submit} disabled={saving}>
        {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryButtonText}>Salva ed entra</Text>}
      </Pressable>

      <Pressable onPress={onDone} style={styles.linkWrap}>
        <Text style={styles.link}>Torna all'accesso</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.xl, paddingTop: spacing.xxl, maxWidth: 520, width: '100%', alignSelf: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.surface },
  centerText: { color: colors.textMuted, textAlign: 'center', marginTop: spacing.sm, maxWidth: 420, lineHeight: 20 },
  brand: { color: colors.primary, fontWeight: '800', fontSize: 14, marginBottom: spacing.sm },
  intro: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginTop: spacing.sm },
  fieldLabel: { ...typography.caption, marginBottom: spacing.xs, marginTop: spacing.md },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, fontSize: 15, color: colors.text, backgroundColor: colors.surfaceAlt },
  inputReadonly: { backgroundColor: colors.bg },
  readonlyText: { fontSize: 15, color: colors.textMuted },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  passwordToggle: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  passwordToggleText: { color: colors.accent, fontWeight: '600', fontSize: 13 },
  error: { color: colors.danger, marginTop: spacing.md },
  primaryButton: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, paddingHorizontal: spacing.xl, alignItems: 'center', marginTop: spacing.xl },
  primaryButtonText: { color: colors.textInverse, fontWeight: '700', fontSize: 15 },
  linkWrap: { marginTop: spacing.lg, alignItems: 'center' },
  link: { color: colors.accent, fontWeight: '600' },
});
