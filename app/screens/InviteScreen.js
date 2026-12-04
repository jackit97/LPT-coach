import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Pressable, ActivityIndicator, ScrollView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import ConsentChecks from '../components/ConsentChecks';
import { colors, spacing, radius, typography } from '../theme';

// iPhone/iPad: l'app si installa da Safari con Condividi > Aggiungi alla schermata Home
const isIos = () => Platform.OS === 'web' && typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent || '');

// Pagina aperta dal link di invito del coach: l'atleta sceglie la password, accetta i consensi ed entra
export default function InviteScreen({ token, onDone }) {
  const { acceptInvite } = useAuth();
  const [invite, setInvite] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [nome, setNome] = useState('');
  const [cognome, setCognome] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [consents, setConsents] = useState({ privacy: false, datiSalute: false });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/auth/invite', { params: { token } })
      .then(({ data }) => { setInvite(data); setNome(data?.nome || ''); setCognome(data?.cognome || ''); })
      .catch((e) => setLoadError(e?.response?.data?.message || 'Impossibile aprire l\'invito.'));
  }, [token]);

  const submit = async () => {
    setError('');
    if (!nome.trim() || !cognome.trim()) return setError('Scrivi nome e cognome');
    if (password.length < 8) return setError('La password deve avere almeno 8 caratteri');
    if (!consents.privacy || !consents.datiSalute) return setError('Per attivare l\'account devi accettare l\'informativa privacy e il trattamento dei dati sulla salute');
    setSaving(true);
    try {
      await acceptInvite({ token, nome: nome.trim(), cognome: cognome.trim(), password, privacy: true, datiSalute: true });
      onDone?.();
    } catch (e) {
      setError(e?.response?.data?.message || 'Attivazione non riuscita');
    } finally {
      setSaving(false);
    }
  };

  if (!invite && !loadError) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;

  if (loadError) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle" size={40} color={colors.warning} />
        <Text style={[typography.h2, { marginTop: spacing.md, textAlign: 'center' }]}>Invito non disponibile</Text>
        <Text style={styles.centerText}>{loadError}</Text>
        <Pressable style={styles.primaryButton} onPress={onDone}><Text style={styles.primaryButtonText}>Vai all'accesso</Text></Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.brand}>LPT Coach</Text>
      <Text style={typography.h1}>Benvenuto{invite.nome ? `, ${invite.nome}` : ''}!</Text>
      <Text style={styles.intro}>
        {invite.coach ? `${invite.coach} ti ha invitato` : 'Il tuo coach ti ha invitato'} su LPT Coach. Scegli la tua password per attivare l'account: troverai già il tuo coach collegato.
      </Text>

      <Text style={styles.fieldLabel}>Email</Text>
      <View style={[styles.input, styles.inputReadonly]}><Text style={styles.readonlyText}>{invite.email}</Text></View>

      <Text style={styles.fieldLabel}>Nome</Text>
      <TextInput value={nome} onChangeText={setNome} style={styles.input} autoComplete="given-name" accessibilityLabel="Nome" />

      <Text style={styles.fieldLabel}>Cognome</Text>
      <TextInput value={cognome} onChangeText={setCognome} style={styles.input} autoComplete="family-name" accessibilityLabel="Cognome" />

      <Text style={styles.fieldLabel}>Scegli una password (almeno 8 caratteri)</Text>
      <View style={styles.passwordRow}>
        <TextInput value={password} onChangeText={setPassword} secureTextEntry={!showPassword} style={[styles.input, { flex: 1 }]} autoComplete="new-password" accessibilityLabel="Password" />
        <Pressable style={styles.passwordToggle} onPress={() => setShowPassword((current) => !current)}>
          <Text style={styles.passwordToggleText}>{showPassword ? 'Nascondi' : 'Mostra'}</Text>
        </Pressable>
      </View>

      <ConsentChecks value={consents} onChange={setConsents} />

      {!!error && <Text style={styles.error}>{error}</Text>}

      <Pressable style={styles.primaryButton} onPress={submit} disabled={saving}>
        {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryButtonText}>Attiva account ed entra</Text>}
      </Pressable>

      {Platform.OS === 'web' && (
        <View style={styles.installBox}>
          <Ionicons name="phone-portrait" size={18} color={colors.primary} />
          <Text style={styles.installText}>
            {isIos()
              ? 'Per avere LPT Coach come app: in Safari tocca Condividi e poi "Aggiungi alla schermata Home".'
              : 'Per avere LPT Coach come app: apri il menu del browser (⋮) e tocca "Installa app" o "Aggiungi a schermata Home".'}
          </Text>
        </View>
      )}

      <Pressable onPress={onDone} style={styles.linkWrap}>
        <Text style={styles.link}>Hai già attivato l'account? Accedi</Text>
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
  installBox: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', marginTop: spacing.lg, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.primaryLight },
  installText: { flex: 1, fontSize: 13, color: colors.text, lineHeight: 18 },
  linkWrap: { marginTop: spacing.lg, alignItems: 'center' },
  link: { color: colors.accent, fontWeight: '600' },
});
