import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Pressable, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { colors, spacing, radius, typography } from '../theme';
import { ANAMNESIS_SECTIONS } from '../utils/anamnesis';
import { useAuth } from '../context/AuthContext';

const emptyData = () => Object.fromEntries(ANAMNESIS_SECTIONS.map((section) => [section.key, {}]));
const fmtUpdated = (value) => new Date(value).toLocaleString('it-IT', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const filledCount = (values, fields) => fields.filter((field) => String(values?.[field.key] || '').trim()).length;

// Anamnesi del cliente (palestra e nutrizione): l'atleta compila la sua, il coach la integra
// e ha in piu' le note riservate (campi coachOnly) che l'atleta non vede.
export default function AnamnesisScreen({ route, navigation }) {
  const { user } = useAuth();
  const isCoach = user?.ruolo !== 'cliente';
  const athleteId = isCoach ? Number(route.params?.athleteId) : user?.id;
  const [data, setData] = useState(emptyData);
  const [saved, setSaved] = useState(emptyData);
  const [meta, setMeta] = useState({ updated_at: null, updated_by: null });
  const [section, setSection] = useState(route.params?.section || 'palestra');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(data) !== JSON.stringify(saved);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await api.get('/anamnesi', { params: isCoach ? { utenteId: athleteId } : {} });
      const values = { ...emptyData(), ...(res?.dati || {}) };
      setData(values);
      setSaved(values);
      setMeta({ updated_at: res?.updated_at, updated_by: res?.updated_by });
      setLoadError(null);
    } catch (e) {
      setLoadError(e?.response?.data?.message || 'Impossibile caricare l\'anamnesi.');
    } finally {
      setLoading(false);
    }
  }, [athleteId, isCoach]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (route.params?.athleteName) navigation.setOptions({ title: `Anamnesi · ${route.params.athleteName}` });
  }, [navigation, route.params?.athleteName]);

  // uscendo con modifiche non salvate chiede conferma
  useEffect(() => navigation.addListener('beforeRemove', (event) => {
    if (!dirtyRef.current) return;
    event.preventDefault();
    Alert.alert('Modifiche non salvate', 'Vuoi uscire senza salvare l\'anamnesi?', [
      { text: 'Resta', style: 'cancel' },
      { text: 'Esci senza salvare', style: 'destructive', onPress: () => navigation.dispatch(event.data.action) },
    ]);
  }), [navigation]);

  const setField = (sectionKey, fieldKey, value) => setData((prev) => ({ ...prev, [sectionKey]: { ...prev[sectionKey], [fieldKey]: value } }));

  const save = async () => {
    setSaving(true);
    try {
      const { data: res } = await api.put('/anamnesi', isCoach ? { utenteId: athleteId, dati: data } : { dati: data });
      const values = { ...emptyData(), ...(res?.dati || {}) };
      setData(values);
      setSaved(values);
      setMeta({ updated_at: res?.updated_at, updated_by: res?.updated_by });
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile salvare l\'anamnesi.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;
  if (loadError) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{loadError}</Text>
        <Pressable style={styles.retry} onPress={load}><Text style={styles.retryText}>Riprova</Text></Pressable>
      </View>
    );
  }

  const current = ANAMNESIS_SECTIONS.find((item) => item.key === section) || ANAMNESIS_SECTIONS[0];

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.tabs}>
        {ANAMNESIS_SECTIONS.map((item) => {
          const active = item.key === current.key;
          const fields = item.fields.filter((field) => isCoach || !field.coachOnly);
          const count = filledCount(data[item.key], fields);
          return (
            <Pressable key={item.key} style={[styles.tab, active && styles.tabActive]} onPress={() => setSection(item.key)} accessibilityRole="tab" accessibilityState={{ selected: active }}>
              <Ionicons name={item.icon} size={16} color={active ? '#fff' : colors.primary} />
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text>
              {count > 0 && <Text style={[styles.tabCount, active && styles.tabCountActive]}>{count}/{fields.length}</Text>}
            </Pressable>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.privacy}>
          <Ionicons name="lock-closed" size={14} color={colors.textMuted} />
          <Text style={styles.privacyText}>{isCoach
            ? 'L\'atleta può compilare e modificare questi campi. Le note del coach sono visibili solo a te.'
            : 'Queste informazioni le vede solo il tuo coach: servono per impostare allenamenti e alimentazione su misura per te.'}</Text>
        </View>
        {current.fields.filter((field) => isCoach || !field.coachOnly).map((field) => (
          <View key={field.key} style={styles.field}>
            <View style={styles.labelRow}>
              {field.coachOnly && <Ionicons name="lock-closed" size={12} color="#B45309" />}
              <Text style={[styles.label, field.coachOnly && styles.labelCoach]}>{field.label}</Text>
            </View>
            <TextInput
              style={[styles.input, field.coachOnly && styles.inputCoach]}
              value={data[current.key]?.[field.key] || ''}
              onChangeText={(value) => setField(current.key, field.key, value)}
              multiline
              textAlignVertical="top"
              accessibilityLabel={`${current.label}: ${field.label}`}
            />
          </View>
        ))}
        {!!meta.updated_at && (
          <Text style={styles.updated}>Ultimo aggiornamento {fmtUpdated(meta.updated_at)}{meta.updated_by ? ` · ${meta.updated_by}` : ''}</Text>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable style={[styles.save, (!dirty || saving) && styles.saveDisabled]} onPress={save} disabled={!dirty || saving}>
          {saving ? <ActivityIndicator color="#fff" /> : (
            <>
              <Ionicons name={dirty ? 'save' : 'checkmark-circle'} size={18} color="#fff" />
              <Text style={styles.saveText}>{dirty ? 'Salva anamnesi' : 'Salvata'}</Text>
            </>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.bg },
  error: { ...typography.body, color: colors.danger, textAlign: 'center' },
  retry: { marginTop: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radius.pill, backgroundColor: colors.primary },
  retryText: { color: '#fff', fontWeight: '700' },
  tabs: { flexDirection: 'row', gap: spacing.sm, padding: spacing.md, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: spacing.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary },
  tabActive: { backgroundColor: colors.primary },
  tabText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  tabTextActive: { color: '#fff' },
  tabCount: { fontSize: 11, color: colors.primary, fontWeight: '600' },
  tabCountActive: { color: '#fff' },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, maxWidth: 820, width: '100%', alignSelf: 'center' },
  privacy: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.md },
  privacyText: { color: colors.textMuted, fontSize: 12 },
  field: { marginBottom: spacing.md },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '700', color: colors.text },
  labelCoach: { color: '#B45309' },
  inputCoach: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  input: { minHeight: 72, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, padding: spacing.md, fontSize: 15, color: colors.text, lineHeight: 21 },
  updated: { color: colors.textMuted, fontSize: 12, textAlign: 'center', marginTop: spacing.sm },
  footer: { padding: spacing.md, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  save: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, maxWidth: 820, width: '100%', alignSelf: 'center' },
  saveDisabled: { opacity: 0.55 },
  saveText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
