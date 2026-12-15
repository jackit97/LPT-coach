import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { colors, spacing, radius, typography } from '../theme';

export default function LoginScreen({ navigation }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // recupero password: 'login' | 'forgot' (form email) | 'sent' (email inviata)
  const [mode, setMode] = useState('login');
  const [forgotMessage, setForgotMessage] = useState('');

  const sendReset = async () => {
    setError('');
    if (!email.trim() || !email.includes('@')) return setError('Scrivi l\'email del tuo account');
    setLoading(true);
    try {
      const { data } = await api.post('/auth/forgot', { email: email.trim() });
      setForgotMessage(data?.message || 'Controlla la tua casella email.');
      setMode('sent');
    } catch (e) {
      setError(e?.response?.data?.message || 'Invio non riuscito, riprova tra poco');
    } finally {
      setLoading(false);
    }
  };

  const goTo = (next) => { setError(''); setMode(next); };

  const onSubmit = async () => {
    setError('');
    if (!email || !password) return setError('Inserisci email e password');
    setLoading(true);
    try {
      await login(email.trim(), password);
    } catch (e) {
      setError(e?.response?.data?.message || 'Credenziali non valide');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>LPT Coach</Text>
        <Text style={styles.heroSubtitle}>Il tuo calendario di allenamento, sempre a portata di mano</Text>
      </View>

      <View style={styles.card}>
        {mode === 'sent' ? (
          <>
            <Text style={typography.h2}>Controlla la tua email</Text>
            <Text style={styles.helpText}>{forgotMessage}</Text>
            <Text style={styles.helpText}>Il link vale 60 minuti. Se non arriva, puoi richiederne un altro tra un paio di minuti.</Text>
            <Pressable style={styles.primaryButton} onPress={() => goTo('login')}>
              <Text style={styles.primaryButtonText}>Torna all'accesso</Text>
            </Pressable>
          </>
        ) : mode === 'forgot' ? (
          <>
            <Text style={typography.h2}>Password dimenticata</Text>
            <Text style={styles.helpText}>Scrivi l'email del tuo account: ti mandiamo un link per scegliere una nuova password.</Text>

            <Text style={styles.fieldLabel}>Email</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              accessibilityLabel="Email"
              style={styles.input}
              onSubmitEditing={sendReset}
            />

            {!!error && <Text style={styles.error}>{error}</Text>}

            <Pressable style={styles.primaryButton} onPress={sendReset} disabled={loading}>
              {loading ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryButtonText}>Invia il link</Text>}
            </Pressable>

            <Pressable onPress={() => goTo('login')} style={styles.linkWrap}>
              <Text style={styles.link}>Torna all'accesso</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={typography.h2}>Accedi</Text>
            <View style={{ height: spacing.lg }} />

            <Text style={styles.fieldLabel}>Email</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="Email"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                placeholder="Password"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, styles.passwordInput]}
              />
              <Pressable style={styles.passwordToggle} onPress={() => setShowPassword((current) => !current)}>
                <Text style={styles.passwordToggleText}>{showPassword ? 'Nascondi' : 'Mostra'}</Text>
              </Pressable>
            </View>

            <Pressable onPress={() => goTo('forgot')} style={styles.forgotWrap}>
              <Text style={styles.forgotLink}>Password dimenticata?</Text>
            </Pressable>

            {!!error && <Text style={styles.error}>{error}</Text>}

            <Pressable style={styles.primaryButton} onPress={onSubmit} disabled={loading}>
              {loading ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryButtonText}>Accedi</Text>}
            </Pressable>

            <Pressable onPress={() => navigation.navigate('Register')} style={styles.linkWrap}>
              <Text style={styles.link}>Non hai un account? Registrati</Text>
            </Pressable>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.primary },
  hero: { paddingHorizontal: spacing.xl, paddingTop: 80, paddingBottom: spacing.xxl },
  heroTitle: { fontSize: 32, fontWeight: '800', color: colors.textInverse },
  heroSubtitle: { fontSize: 14, color: '#C7D6F2', marginTop: spacing.sm },
  card: {
    flex: 1,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg * 1.5,
    borderTopRightRadius: radius.lg * 1.5,
    padding: spacing.xl,
  },
  fieldLabel: { ...typography.caption, marginBottom: spacing.xs, marginTop: spacing.md },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
  },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  passwordInput: { flex: 1 },
  passwordToggle: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  passwordToggleText: { color: colors.accent, fontWeight: '600', fontSize: 13 },
  error: { color: colors.danger, marginTop: spacing.md },
  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  primaryButtonText: { color: colors.textInverse, fontWeight: '700', fontSize: 15 },
  linkWrap: { marginTop: spacing.lg, alignItems: 'center' },
  link: { color: colors.accent, fontWeight: '600' },
  forgotWrap: { alignSelf: 'flex-end', marginTop: spacing.sm, paddingVertical: spacing.xs },
  forgotLink: { color: colors.accent, fontWeight: '600', fontSize: 13 },
  helpText: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginTop: spacing.sm },
});
