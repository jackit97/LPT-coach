import React, { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, FlatList, Pressable, TextInput, Alert, ActivityIndicator, Switch, Platform, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { useAthlete } from '../context/AthleteContext';
import { colors, spacing, radius, typography } from '../theme';
import { performanceStatus } from '../utils/endurance';
import { fullName } from '../utils/names';

const PRIORITY_COLORS = { alta: '#dc2626', media: '#d97706', bassa: '#64748b' };
const fmtDate = (value) => new Date(value).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });

// Copia negli appunti (web); altrimenti mostra il testo da copiare a mano
async function copyText(text) {
  try {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallback sotto */ }
  Alert.alert('Copia il link', text);
  return false;
}

const inviteMessage = (name, link) => `Ciao ${name || ''}! Ti ho aggiunto su LPT Coach, l'app dove troverai allenamenti e programmi. Apri questo link, scegli la tua password e poi aggiungi l'app alla schermata Home del telefono: ${link}`;

// Condivisione del link: menu di condivisione del telefono se c'e', altrimenti WhatsApp
async function shareInvite(name, link) {
  const text = inviteMessage(name, link);
  try {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.share) { await navigator.share({ title: 'Invito LPT Coach', text }); return; }
  } catch (error) {
    if (error?.name === 'AbortError') return;
  }
  Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(() => copyText(text));
}

// Link appena creato: da copiare o condividere (serve sempre se l'email non parte)
function InviteLinkCard({ invite, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.linkCard}>
      <View style={styles.linkHead}>
        <Ionicons name={invite.emailSent ? 'mail' : 'link'} size={18} color={colors.primary} />
        <Text style={styles.linkTitle}>{invite.message}</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Chiudi"><Ionicons name="close" size={18} color={colors.textMuted} /></Pressable>
      </View>
      <Text style={styles.linkHint}>
        {invite.emailSent
          ? 'Gli arriva un\'email con il link. Puoi mandarglielo anche tu su WhatsApp:'
          : 'Manda questo link all\'atleta: lo apre, sceglie la password ed entra già collegato a te.'}
      </Text>
      <Text style={styles.linkUrl} selectable numberOfLines={2}>{invite.link}</Text>
      <View style={styles.linkActions}>
        <Pressable style={styles.linkBtn} onPress={async () => { if (await copyText(invite.link)) setCopied(true); }}>
          <Ionicons name={copied ? 'checkmark' : 'copy'} size={16} color={colors.primary} />
          <Text style={styles.linkBtnText}>{copied ? 'Copiato' : 'Copia link'}</Text>
        </Pressable>
        <Pressable style={[styles.linkBtn, styles.linkBtnPrimary]} onPress={() => shareInvite(invite.nome, invite.link)}>
          <Ionicons name="share-social" size={16} color="#fff" />
          <Text style={[styles.linkBtnText, { color: '#fff' }]}>Condividi</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function ClientsScreen({ navigation, route }) {
  const { clients, inactiveClients, loadingClients, loadClients, selectedAthlete, setSelectedAthlete } = useAthlete();
  const [enduranceById, setEnduranceById] = useState({});
  const [savingEndurance, setSavingEndurance] = useState(null);

  // Il coach decide per ogni atleta se mostrargli le sezioni endurance
  const toggleAthleteEndurance = async (athlete, visible) => {
    setSavingEndurance(athlete.utenteid);
    setEnduranceById((current) => ({ ...current, [athlete.utenteid]: visible }));
    try {
      await api.put(`/users/clients/${athlete.utenteid}/endurance`, { visible });
      loadClients();
    } catch (e) {
      setEnduranceById((current) => ({ ...current, [athlete.utenteid]: !visible }));
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiornare la sezione endurance');
    } finally {
      setSavingEndurance(null);
    }
  };
  // ...e se mostrargli la sezione dieta (non tutti seguono anche l'alimentazione)
  const [dietById, setDietById] = useState({});
  const [savingDiet, setSavingDiet] = useState(null);
  const toggleAthleteDiet = async (athlete, visible) => {
    setSavingDiet(athlete.utenteid);
    setDietById((current) => ({ ...current, [athlete.utenteid]: visible }));
    try {
      await api.put(`/users/clients/${athlete.utenteid}/dieta`, { visible });
      loadClients();
    } catch (e) {
      setDietById((current) => ({ ...current, [athlete.utenteid]: !visible }));
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiornare la sezione dieta');
    } finally {
      setSavingDiet(null);
    }
  };
  // ...e la sezione forza/palestra (es. atleti che fanno solo endurance)
  const [strengthById, setStrengthById] = useState({});
  const [savingStrength, setSavingStrength] = useState(null);
  const toggleAthleteStrength = async (athlete, visible) => {
    setSavingStrength(athlete.utenteid);
    setStrengthById((current) => ({ ...current, [athlete.utenteid]: visible }));
    try {
      await api.put(`/users/clients/${athlete.utenteid}/forza`, { visible });
      loadClients();
    } catch (e) {
      setStrengthById((current) => ({ ...current, [athlete.utenteid]: !visible }));
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiornare la sezione forza');
    } finally {
      setSavingStrength(null);
    }
  };
  // ...e le sezioni check fotografici + valutazione corporea (un solo interruttore)
  const [progressById, setProgressById] = useState({});
  const [savingProgress, setSavingProgress] = useState(null);
  const toggleAthleteProgress = async (athlete, visible) => {
    setSavingProgress(athlete.utenteid);
    setProgressById((current) => ({ ...current, [athlete.utenteid]: visible }));
    try {
      await api.put(`/users/clients/${athlete.utenteid}/progressi`, { visible });
      loadClients();
    } catch (e) {
      setProgressById((current) => ({ ...current, [athlete.utenteid]: !visible }));
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiornare la sezione');
    } finally {
      setSavingProgress(null);
    }
  };
  const athleteProgress = (athlete) => (athlete.utenteid in progressById ? progressById[athlete.utenteid] : athlete.progressi_visible !== false);
  const athleteStrength = (athlete) => (athlete.utenteid in strengthById ? strengthById[athlete.utenteid] : athlete.forza_visible !== false);
  const athleteDiet = (athlete) => (athlete.utenteid in dietById ? dietById[athlete.utenteid] : athlete.dieta_visible !== false);
  const athleteEndurance = (athlete) => (athlete.utenteid in enduranceById ? enduranceById[athlete.utenteid] : athlete.endurance_visible !== false);
  const [email, setEmail] = useState('');
  const [nome, setNome] = useState('');
  const [cognome, setCognome] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [lastInvite, setLastInvite] = useState(null);
  const [resending, setResending] = useState(null);
  const [statusById, setStatusById] = useState({});

  // Stato atleti dal Coach Assistant (carico, aderenza, alert)
  useFocusEffect(useCallback(() => {
    api.get('/pt/alerts')
      .then(({ data }) => setStatusById(Object.fromEntries((data?.athletes || []).map((athlete) => [athlete.utenteid, athlete]))))
      .catch(() => setStatusById({}));
  }, []));

  // Aggiunge un atleta: se ha gia' un account lo collega, altrimenti lo crea e prepara il link di invito
  const addClient = async () => {
    if (!nome.trim() || !email.trim()) {
      Alert.alert('Aggiungi atleta', 'Scrivi almeno nome ed email dell\'atleta.');
      return;
    }
    setAdding(true);
    try {
      const { data } = await api.post('/users/clients/invite', { nome: nome.trim(), cognome: cognome.trim(), email: email.trim() });
      setEmail(''); setNome(''); setCognome('');
      setFormOpen(false);
      await loadClients();
      if (data?.link) setLastInvite({ ...data, nome: nome.trim() });
      else Alert.alert('Atleti', data?.message || 'Atleta collegato');
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiungere l\u2019atleta');
    } finally {
      setAdding(false);
    }
  };

  const resendInvite = async (athlete) => {
    setResending(athlete.utenteid);
    try {
      const { data } = await api.post(`/users/clients/${athlete.utenteid}/invite`);
      setLastInvite({ ...data, nome: athlete.nome });
      loadClients();
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile creare un nuovo invito');
    } finally {
      setResending(null);
    }
  };

  return (
    <View style={styles.screen}>
      <View style={styles.addPanel}>
        {!formOpen ? (
          <Pressable style={styles.addToggle} onPress={() => setFormOpen(true)}>
            <Ionicons name="person-add" size={18} color={colors.textInverse} />
            <Text style={styles.addBtnText}>Aggiungi atleta</Text>
          </Pressable>
        ) : (
          <View>
            <Text style={styles.formHint}>Se l'atleta non ha ancora l'app gli creiamo l'account e ricevi il link di invito da mandargli. Se si è già registrato da solo, viene solo collegato a te.</Text>
            <View style={styles.formRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.formLabel}>Nome</Text>
                <TextInput value={nome} onChangeText={setNome} style={styles.formInput} autoComplete="off" accessibilityLabel="Nome dell'atleta" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.formLabel}>Cognome</Text>
                <TextInput value={cognome} onChangeText={setCognome} style={styles.formInput} autoComplete="off" accessibilityLabel="Cognome dell'atleta" />
              </View>
            </View>
            <Text style={styles.formLabel}>Email</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCorrect={false}
              autoCapitalize="none"
              onSubmitEditing={addClient}
              style={styles.formInput}
              accessibilityLabel="Email dell'atleta"
            />
            <View style={styles.formActions}>
              <Pressable style={styles.cancelBtn} onPress={() => setFormOpen(false)} disabled={adding}>
                <Text style={styles.cancelText}>Annulla</Text>
              </Pressable>
              <Pressable style={[styles.addBtn, styles.inviteBtn]} onPress={addClient} disabled={adding}>
                {adding ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.addBtnText}>Aggiungi e invita</Text>}
              </Pressable>
            </View>
          </View>
        )}
        {!!lastInvite && <InviteLinkCard invite={lastInvite} onClose={() => setLastInvite(null)} />}
      </View>

      {loadingClients ? (
        <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />
      ) : (
        <FlatList
          data={clients}
          keyExtractor={(item) => String(item.utenteid)}
          contentContainerStyle={{ padding: spacing.lg }}
          ListEmptyComponent={<Text style={styles.empty}>Nessun atleta collegato ancora.</Text>}
          ListFooterComponent={inactiveClients.length > 0 ? (
            <Pressable onPress={() => navigation.navigate('HomeTab', { screen: 'InactiveAthletes', initial: false })} style={styles.inactiveLink} hitSlop={6}>
              <Ionicons name="archive-outline" size={16} color={colors.textMuted} />
              <Text style={styles.inactiveLinkText}>Atleti non attivi ({inactiveClients.length})</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
          ) : null}
          renderItem={({ item }) => (
            <View style={[styles.card, selectedAthlete?.utenteid === item.utenteid && styles.cardActive]}>
            <Pressable
              onPress={() => {
                setSelectedAthlete(item);
                // Tab "Atleti": apre la pagina dell'atleta; aperta da una sezione serve solo a scegliere l'atleta
                if (route?.name === 'ClientsHome') navigation.navigate('HomeTab', { screen: 'AthleteHub', params: { athleteId: item.utenteid }, initial: false });
                else if (navigation.canGoBack()) navigation.goBack();
              }}
            >
              <Text style={typography.h3}>{fullName(item)}</Text>
              {!!statusById[item.utenteid] && (
                <View style={styles.statusRow}>
                  {athleteEndurance(item) && (
                    <Text style={[styles.statusChip, { color: performanceStatus(statusById[item.utenteid].performance).color }]}>
                      Performance {statusById[item.utenteid].performance > 0 ? '+' : ''}{Math.round(statusById[item.utenteid].performance)}
                    </Text>
                  )}
                  {statusById[item.utenteid].aderenza_pct !== null && (
                    <Text style={styles.statusChip}>Aderenza 7gg {statusById[item.utenteid].aderenza_pct}%</Text>
                  )}
                  {statusById[item.utenteid].alerts.map((alert) => (
                    <Text key={alert.type} style={[styles.statusChip, { color: PRIORITY_COLORS[alert.priority], borderColor: PRIORITY_COLORS[alert.priority] }]}>{alert.message}</Text>
                  ))}
                </View>
              )}
              <Text style={typography.caption}>{item.email}</Text>
              {item.invito_in_attesa && (
                <View style={styles.pendingRow}>
                  <Text style={styles.pendingChip}>Invito in attesa{item.invito_inviato_at ? ` · inviato il ${fmtDate(item.invito_inviato_at)}` : ''}</Text>
                  <Pressable style={styles.resendBtn} onPress={() => resendInvite(item)} disabled={resending === item.utenteid}>
                    {resending === item.utenteid ? <ActivityIndicator size="small" color={colors.primary} /> : (
                      <>
                        <Ionicons name="refresh" size={13} color={colors.primary} />
                        <Text style={styles.resendText}>Nuovo link</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              )}
              {!!item.datanascita && <Text style={styles.detail}>Data di nascita: {String(item.datanascita).slice(0, 10)}</Text>}
              {!!item.sesso && <Text style={styles.detail}>Sesso: {item.sesso}</Text>}
              {(item.pesokg || item.altezzacm) && <Text style={styles.detail}>Peso: {item.pesokg || '—'} kg · Altezza: {item.altezzacm || '—'} cm</Text>}
              {!!item.obiettivoallenamento && <Text style={styles.detail}>Obiettivo: {item.obiettivoallenamento}</Text>}
              {!!item.durata_allenamento_minuti && <Text style={styles.detail}>Durata: {item.durata_allenamento_minuti} min</Text>}
              {!!item.giorni_allenamento && <Text style={styles.detail}>Giorni: {item.giorni_allenamento}</Text>}
              {!!item.livellofitness && <Text style={styles.detail}>Livello: {item.livellofitness}</Text>}
            </Pressable>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchLabel}>Sezione pesistica</Text>
                <Text style={styles.switchHint}>{athleteStrength(item) ? 'Visibile all\'atleta' : 'Nascosta all\'atleta'}</Text>
              </View>
              {savingStrength === item.utenteid ? <ActivityIndicator color={colors.primary} /> : (
                <Switch value={athleteStrength(item)} onValueChange={(value) => toggleAthleteStrength(item, value)} trackColor={{ true: colors.primary }} />
              )}
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchLabel}>Sezione endurance</Text>
                <Text style={styles.switchHint}>{athleteEndurance(item) ? 'Visibile all\'atleta' : 'Nascosta all\'atleta'}</Text>
              </View>
              {savingEndurance === item.utenteid ? <ActivityIndicator color={colors.primary} /> : (
                <Switch value={athleteEndurance(item)} onValueChange={(value) => toggleAthleteEndurance(item, value)} trackColor={{ true: colors.primary }} />
              )}
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchLabel}>Sezione dieta</Text>
                <Text style={styles.switchHint}>{athleteDiet(item) ? 'Visibile all\'atleta' : 'Nascosta all\'atleta'}</Text>
              </View>
              {savingDiet === item.utenteid ? <ActivityIndicator color={colors.primary} /> : (
                <Switch value={athleteDiet(item)} onValueChange={(value) => toggleAthleteDiet(item, value)} trackColor={{ true: colors.primary }} />
              )}
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchLabel}>Check fotografici e valutazione corporea</Text>
                <Text style={styles.switchHint}>{athleteProgress(item) ? 'Visibili all\'atleta' : 'Nascosti all\'atleta'}</Text>
              </View>
              {savingProgress === item.utenteid ? <ActivityIndicator color={colors.primary} /> : (
                <Switch value={athleteProgress(item)} onValueChange={(value) => toggleAthleteProgress(item, value)} trackColor={{ true: colors.primary }} />
              )}
            </View>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  inactiveLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.md, alignSelf: 'flex-start', paddingVertical: spacing.xs },
  inactiveLinkText: { color: colors.textMuted, fontWeight: '700' },
  screen: { flex: 1, backgroundColor: colors.bg },
  addPanel: { padding: spacing.lg, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  addToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md },
  formHint: { fontSize: 12, color: colors.textMuted, marginBottom: spacing.sm, lineHeight: 17 },
  formRow: { flexDirection: 'row', gap: spacing.sm },
  formLabel: { ...typography.caption, marginBottom: 2, marginTop: spacing.sm },
  formInput: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 15, color: colors.text, backgroundColor: colors.surfaceAlt },
  formActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  cancelBtn: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.md },
  cancelText: { color: colors.textMuted, fontWeight: '700' },
  inviteBtn: { flex: 2, paddingVertical: spacing.md },
  linkCard: { marginTop: spacing.md, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primaryLight, borderRadius: radius.md, padding: spacing.md },
  linkHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  linkTitle: { flex: 1, fontWeight: '800', color: colors.text, fontSize: 14 },
  linkHint: { fontSize: 12, color: colors.textMuted, marginTop: spacing.xs },
  linkUrl: { fontSize: 12, color: colors.primary, marginTop: spacing.xs },
  linkActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  linkBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.sm, backgroundColor: colors.surface },
  linkBtnPrimary: { backgroundColor: colors.primary },
  linkBtnText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  pendingRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  pendingChip: { fontSize: 11, fontWeight: '700', color: '#B45309', backgroundColor: '#FEF3C7', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  resendBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, borderColor: colors.primary, borderRadius: 999 },
  resendText: { fontSize: 11, fontWeight: '700', color: colors.primary },
  addBtn: { backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  addBtnText: { color: colors.textInverse, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm },
  cardActive: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  detail: { ...typography.caption, marginTop: spacing.xs },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: spacing.xs, marginBottom: spacing.xs },
  statusChip: { fontSize: 10, fontWeight: '700', color: colors.textMuted, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  empty: { ...typography.caption, textAlign: 'center', marginTop: spacing.xl },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  switchLabel: { fontSize: 13, fontWeight: '800', color: colors.text },
  switchHint: { fontSize: 11, color: colors.textMuted, marginTop: 1 },
});
