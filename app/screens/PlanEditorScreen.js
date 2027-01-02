import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert, Modal, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { colors, spacing, radius, typography, workoutTypeColors } from '../theme';
import { sportInfo } from '../utils/endurance';
import { takePlanSwaps } from '../utils/planSwaps';

const DAY_NAMES = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const sportOf = (template) => {
  if (template.sport) return template.sport;
  try { return JSON.parse(template.endurance_json || '{}')?.sport || null; } catch { return null; }
};
const colorOf = (template) => sportInfo(sportOf(template))?.color || workoutTypeColors[template.tipo] || colors.primary;

// Editor di un piano della libreria: per ogni settimana e giorno si scelgono gli allenamenti della libreria
export default function PlanEditorScreen({ route, navigation }) {
  const planId = route.params?.planId || null;
  const [nome, setNome] = useState('');
  const [descrizione, setDescrizione] = useState('');
  const [weeks, setWeeks] = useState(4);
  const [items, setItems] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState(null); // { settimana, giorno }
  const [query, setQuery] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [{ data: list }, plan] = await Promise.all([
          api.get('/workouts/templates/mine'),
          planId ? api.get(`/workouts/plans/${planId}`).then((r) => r.data) : Promise.resolve(null),
        ]);
        setTemplates(list || []);
        if (plan) {
          setNome(plan.nome);
          setDescrizione(plan.descrizione || '');
          setWeeks(plan.settimane);
          setItems(plan.items.map((item) => ({ ...item, key: `${item.item_id}` })));
        }
      } catch (e) {
        Alert.alert('Errore', e?.response?.data?.message || 'Impossibile caricare il piano');
      } finally {
        setLoading(false);
      }
    })();
  }, [planId]);

  // tornando dall'editor dell'allenamento: nomi e tipi aggiornati
  const focusedOnce = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useFocusEffect(useCallback(() => {
    if (focusedOnce.current) {
      // esercizio cambiato "in tutto il piano" dall'editor dell'allenamento: versioni nuove negli elementi del piano
      const swaps = takePlanSwaps();
      if (swaps.length) {
        setItems((current) => current.map((row) => {
          const swap = swaps.find((item) => item.da === row.templateid);
          if (!swap) return row;
          return {
            ...row, templateid: swap.a,
            nometemplate: swap.template?.nometemplate ?? row.nometemplate, tipo: swap.template?.tipo ?? row.tipo,
            solo_piano: swap.template ? !!swap.template.solo_piano : row.solo_piano,
          };
        }));
      }
      api.get('/workouts/templates/mine').then(({ data }) => setTemplates(data || [])).catch(() => {});
      // le versioni "solo piano" non sono in libreria: nome e tipo si rileggono una per una
      const soloIds = [...new Set(itemsRef.current.filter((item) => item.solo_piano).map((item) => item.templateid))];
      soloIds.forEach((id) => {
        api.get(`/workouts/templates/${id}`).then(({ data }) => {
          if (!data) return;
          setItems((current) => current.map((row) => (row.templateid === id ? { ...row, nometemplate: data.nometemplate, tipo: data.tipo } : row)));
        }).catch(() => {});
      });
    }
    focusedOnce.current = true;
  }, []));
  const [itemMenu, setItemMenu] = useState(null); // elemento del piano toccato
  const [busy, setBusy] = useState(false);
  const editorFor = (template) => (template?.tipo === 'endurance' ? 'EnduranceWorkoutEditor' : template?.tipo === 'funzionale' ? 'FunctionalWorkoutEditor' : 'WorkoutEditor');
  // gli altri allenamenti del piano: l'editor puo' chiedere se un esercizio cambiato va cambiato anche li'
  const planContext = (templateId) => ({ planId, templateIds: [...new Set(items.map((row) => row.templateid).filter((id) => id !== templateId))] });
  const editTemplate = (item) => {
    const template = byTemplate.get(item.templateid) || item;
    setItemMenu(null);
    navigation.navigate(editorFor(template), { libraryTemplateId: item.templateid, planOnly: !!item.solo_piano, planContext: planContext(item.templateid) });
  };
  // versione dell'allenamento usata solo in questo giorno del piano (non compare nella libreria), poi apre l'editor
  const editCopy = async (item) => {
    setBusy(true);
    try {
      const { data: copy } = await api.post(`/workouts/templates/${item.templateid}/duplicate`, { soloPiano: true });
      setItems((current) => current.map((row) => (row.key === item.key ? { ...row, templateid: copy.templateid, nometemplate: copy.nometemplate, tipo: copy.tipo, solo_piano: true } : row)));
      setItemMenu(null);
      navigation.navigate(editorFor(copy), { libraryTemplateId: copy.templateid, planOnly: true, planContext: { planId, templateIds: [...new Set(items.filter((row) => row.key !== item.key).map((row) => row.templateid))] } });
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile creare la copia');
    } finally {
      setBusy(false);
    }
  };

  // una versione "solo piano" diventa un allenamento della libreria
  const toLibrary = async (item) => {
    setBusy(true);
    try {
      await api.post(`/workouts/templates/${item.templateid}/to-library`);
      setItems((current) => current.map((row) => (row.templateid === item.templateid ? { ...row, solo_piano: false } : row)));
      api.get('/workouts/templates/mine').then(({ data }) => setTemplates(data || [])).catch(() => {});
      setItemMenu(null);
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiungere alla libreria');
    } finally {
      setBusy(false);
    }
  };
  const usesOf = (item) => items.filter((row) => row.templateid === item.templateid).length;

  const byTemplate = useMemo(() => new Map(templates.map((t) => [t.templateid, t])), [templates]);
  const pickable = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter((t) => !q || String(t.nometemplate).toLowerCase().includes(q));
  }, [templates, query]);

  const addItem = (template) => {
    setItems((current) => [...current, { key: `n${Date.now()}${Math.random()}`, templateid: template.templateid, settimana: picker.settimana, giorno: picker.giorno, nometemplate: template.nometemplate, tipo: template.tipo, sport: sportOf(template) }]);
    setPicker(null);
    setQuery('');
  };
  const removeItem = (key) => setItems((current) => current.filter((item) => item.key !== key));
  // svuota un giorno: solo in quella settimana o lo stesso giorno in tutte le settimane
  const [clearDay, setClearDay] = useState(null); // { settimana, giorno }
  const clearDayItems = (allWeeks) => {
    const { settimana, giorno } = clearDay;
    setItems((current) => current.filter((item) => !(item.giorno === giorno && (allWeeks || item.settimana === settimana))));
    setClearDay(null);
  };
  const copyPreviousWeek = (week) => {
    const previous = items.filter((item) => item.settimana === week - 1);
    if (!previous.length) return;
    setItems((current) => [
      ...current.filter((item) => item.settimana !== week),
      ...previous.map((item) => ({ ...item, key: `c${week}-${item.key}-${Math.random()}`, settimana: week })),
    ]);
  };
  const changeWeeks = (value) => {
    const next = Math.min(52, Math.max(1, value));
    if (next < weeks && items.some((item) => item.settimana > next)) {
      Alert.alert('Ridurre le settimane?', `Gli allenamenti dalla settimana ${next + 1} in poi verranno tolti dal piano.`, [
        { text: 'Annulla', style: 'cancel' },
        { text: 'Riduci', style: 'destructive', onPress: () => { setWeeks(next); setItems((current) => current.filter((item) => item.settimana <= next)); } },
      ]);
      return;
    }
    setWeeks(next);
  };

  const save = async () => {
    if (!nome.trim()) return Alert.alert('Errore', 'Dai un nome al piano');
    setSaving(true);
    try {
      const payload = { nome: nome.trim(), descrizione: descrizione || null, settimane: weeks, items: items.map(({ templateid, settimana, giorno }) => ({ templateid, settimana, giorno })) };
      if (planId) await api.put(`/workouts/plans/${planId}`, payload);
      else await api.post('/workouts/plans', payload);
      navigation.goBack();
    } catch (e) {
      Alert.alert('Errore', e?.response?.data?.message || 'Impossibile salvare il piano');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: 100 }} keyboardShouldPersistTaps="handled">
        <Text style={typography.h1}>{planId ? 'Modifica piano' : 'Nuovo piano'}</Text>
        <Text style={styles.label}>Nome</Text>
        <TextInput value={nome} onChangeText={setNome} style={styles.input} placeholder="Nome del piano" />
        <Text style={styles.label}>Descrizione</Text>
        <TextInput value={descrizione} onChangeText={setDescrizione} style={[styles.input, { minHeight: 60 }]} multiline accessibilityLabel="Descrizione del piano" />
        <View style={styles.weeksRow}>
          <Text style={[styles.label, { marginTop: 0, flex: 1 }]}>Settimane</Text>
          <Pressable style={styles.stepBtn} onPress={() => changeWeeks(weeks - 1)}><Ionicons name="remove" size={18} color={colors.primary} /></Pressable>
          <Text style={styles.weeksValue}>{weeks}</Text>
          <Pressable style={styles.stepBtn} onPress={() => changeWeeks(weeks + 1)}><Ionicons name="add" size={18} color={colors.primary} /></Pressable>
        </View>
        {!templates.length && <Text style={styles.warning}>La libreria è vuota: crea prima qualche allenamento nella sezione «Allenamenti».</Text>}

        {Array.from({ length: weeks }, (_, w) => w + 1).map((week) => {
          const weekItems = items.filter((item) => item.settimana === week);
          return (
            <View key={week} style={styles.weekCard}>
              <View style={styles.weekHeader}>
                <Text style={styles.weekTitle}>Settimana {week}</Text>
                <Text style={styles.weekCount}>{weekItems.length} allenament{weekItems.length === 1 ? 'o' : 'i'}</Text>
                {week > 1 && (
                  <Pressable onPress={() => copyPreviousWeek(week)} hitSlop={6}>
                    <Text style={styles.copyLink}>Copia sett. {week - 1}</Text>
                  </Pressable>
                )}
              </View>
              {DAY_NAMES.map((day, d) => {
                const dayItems = weekItems.filter((item) => item.giorno === d + 1);
                return (
                  <View key={day} style={styles.dayRow}>
                    <Text style={styles.dayName}>{day.slice(0, 3)}</Text>
                    <View style={styles.dayItems}>
                      {dayItems.map((item) => {
                        const template = byTemplate.get(item.templateid) || item;
                        return (
                          <View key={item.key} style={[styles.itemChip, { borderColor: colorOf(template), backgroundColor: `${colorOf(template)}14` }, item.solo_piano && styles.itemChipSolo]}>
                            <Pressable onPress={() => setItemMenu(item)} style={{ flexShrink: 1 }} accessibilityLabel={`Apri ${template.nometemplate}`}>
                              <Text style={[styles.itemText, { color: colorOf(template) }]} numberOfLines={1}>{template.nometemplate} ✎</Text>
                            </Pressable>
                            <Pressable onPress={() => removeItem(item.key)} hitSlop={6}><Ionicons name="close" size={14} color={colorOf(template)} /></Pressable>
                          </View>
                        );
                      })}
                      <Pressable style={styles.addChip} onPress={() => setPicker({ settimana: week, giorno: d + 1 })} disabled={!templates.length}>
                        <Ionicons name="add" size={14} color={colors.textMuted} />
                      </Pressable>
                      {dayItems.length > 0 && (
                        <Pressable style={styles.clearChip} onPress={() => setClearDay({ settimana: week, giorno: d + 1 })} hitSlop={4} accessibilityLabel={`Svuota ${day} della settimana ${week}`}>
                          <Ionicons name="trash-outline" size={13} color={colors.danger} />
                        </Pressable>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          );
        })}
      </ScrollView>
      <View style={styles.footer}>
        <Pressable style={styles.cancel} onPress={() => navigation.goBack()}><Text style={styles.cancelText}>Annulla</Text></Pressable>
        <Pressable style={styles.save} onPress={save} disabled={saving}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveText}>Salva piano</Text>}
        </Pressable>
      </View>

      <Modal visible={!!itemMenu} transparent animationType="fade" onRequestClose={() => setItemMenu(null)}>
        <Pressable style={styles.menuOverlay} onPress={() => setItemMenu(null)}>
          <View style={styles.menuCard}>
            {itemMenu && (
              <>
                <Text style={typography.h3} numberOfLines={2}>{(byTemplate.get(itemMenu.templateid) || itemMenu).nometemplate}</Text>
                <Text style={[typography.caption, { marginBottom: spacing.sm }]}>Settimana {itemMenu.settimana} · {DAY_NAMES[itemMenu.giorno - 1]}</Text>
                {itemMenu.solo_piano ? (
                  <>
                    <Text style={styles.soloNote}>Versione solo di questo piano: non compare nella libreria.</Text>
                    <Pressable style={styles.menuRow} onPress={() => editTemplate(itemMenu)}>
                      <Ionicons name="create-outline" size={20} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.menuTitle}>Modifica</Text>
                        <Text style={styles.menuHint}>{usesOf(itemMenu) > 1 ? `Vale per i ${usesOf(itemMenu)} giorni del piano che usano questa versione` : 'Vale solo per questo giorno del piano'}</Text>
                      </View>
                    </Pressable>
                    {usesOf(itemMenu) > 1 && (
                      <Pressable style={styles.menuRow} onPress={() => editCopy(itemMenu)} disabled={busy}>
                        {busy ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="copy-outline" size={20} color={colors.primary} />}
                        <View style={{ flex: 1 }}>
                          <Text style={styles.menuTitle}>Modifica solo in questo giorno</Text>
                          <Text style={styles.menuHint}>Una versione a parte per settimana {itemMenu.settimana}, gli altri giorni restano così</Text>
                        </View>
                      </Pressable>
                    )}
                    <Pressable style={styles.menuRow} onPress={() => toLibrary(itemMenu)} disabled={busy}>
                      <Ionicons name="library-outline" size={20} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.menuTitle}>Aggiungi alla libreria</Text>
                        <Text style={styles.menuHint}>Per usarla anche in altri piani o assegnarla da sola</Text>
                      </View>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <Pressable style={styles.menuRow} onPress={() => editCopy(itemMenu)} disabled={busy}>
                      {busy ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="create-outline" size={20} color={colors.primary} />}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.menuTitle}>Modifica solo in questo piano</Text>
                        <Text style={styles.menuHint}>Es. carichi più alti in settimana {itemMenu.settimana}: la modifica vale per questo giorno e non finisce in libreria</Text>
                      </View>
                    </Pressable>
                    <Pressable style={styles.menuRow} onPress={() => editTemplate(itemMenu)}>
                      <Ionicons name="library-outline" size={20} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.menuTitle}>Modifica in libreria</Text>
                        <Text style={styles.menuHint}>Cambia l'allenamento originale: vale per tutti i piani che lo usano</Text>
                      </View>
                    </Pressable>
                  </>
                )}
                <Pressable style={styles.menuRow} onPress={() => { removeItem(itemMenu.key); setItemMenu(null); }}>
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <View style={{ flex: 1 }}><Text style={[styles.menuTitle, { color: colors.danger }]}>Togli da questo giorno</Text></View>
                </Pressable>
              </>
            )}
          </View>
        </Pressable>
      </Modal>

      <Modal visible={!!clearDay} transparent animationType="fade" onRequestClose={() => setClearDay(null)}>
        <Pressable style={styles.menuOverlay} onPress={() => setClearDay(null)}>
          <View style={styles.menuCard}>
            {clearDay && (() => {
              const inWeek = items.filter((item) => item.settimana === clearDay.settimana && item.giorno === clearDay.giorno).length;
              const inAll = items.filter((item) => item.giorno === clearDay.giorno).length;
              const dayName = DAY_NAMES[clearDay.giorno - 1];
              return (
                <>
                  <Text style={typography.h3}>Elimina il giorno</Text>
                  <Text style={[typography.caption, { marginBottom: spacing.sm }]}>{dayName} · settimana {clearDay.settimana} · vale quando salvi il piano</Text>
                  <Pressable style={styles.menuRow} onPress={() => clearDayItems(false)}>
                    <Ionicons name="calendar-outline" size={20} color={colors.danger} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.menuTitle, { color: colors.danger }]}>Solo nella settimana {clearDay.settimana}</Text>
                      <Text style={styles.menuHint}>Tolgo {inWeek} allenament{inWeek === 1 ? 'o' : 'i'} di {dayName.toLowerCase()}</Text>
                    </View>
                  </Pressable>
                  {inAll > inWeek && (
                    <Pressable style={styles.menuRow} onPress={() => clearDayItems(true)}>
                      <Ionicons name="albums-outline" size={20} color={colors.danger} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.menuTitle, { color: colors.danger }]}>Il {dayName.toLowerCase()} di tutte le settimane</Text>
                        <Text style={styles.menuHint}>Tolgo {inAll} allenamenti in tutto il piano</Text>
                      </View>
                    </Pressable>
                  )}
                  <Pressable style={styles.menuRow} onPress={() => setClearDay(null)}>
                    <Ionicons name="close" size={20} color={colors.textMuted} />
                    <View style={{ flex: 1 }}><Text style={styles.menuTitle}>Annulla</Text></View>
                  </Pressable>
                </>
              );
            })()}
          </View>
        </Pressable>
      </Modal>

      <Modal visible={!!picker} transparent animationType="slide" onRequestClose={() => setPicker(null)}>
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPicker(null)} />
          <View style={styles.pickerCard}>
            <Text style={typography.h2}>{picker ? `Settimana ${picker.settimana} · ${DAY_NAMES[picker.giorno - 1]}` : ''}</Text>
            <TextInput value={query} onChangeText={setQuery} placeholder="Cerca allenamento" style={[styles.input, { marginTop: spacing.sm }]} />
            <FlatList
              data={pickable}
              keyExtractor={(t) => String(t.templateid)}
              style={{ maxHeight: 380, marginTop: spacing.sm }}
              renderItem={({ item }) => (
                <Pressable style={styles.pickRow} onPress={() => addItem(item)}>
                  <View style={[styles.pickDot, { backgroundColor: colorOf(item) }]} />
                  <Text style={styles.pickName} numberOfLines={1}>{item.nometemplate}</Text>
                  <Ionicons name="add-circle" size={22} color={colors.primary} />
                </Pressable>
              )}
              ListEmptyComponent={<Text style={typography.caption}>Nessun allenamento trovato.</Text>}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  label: { ...typography.caption, marginTop: spacing.md, marginBottom: spacing.xs },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm, backgroundColor: colors.surface, textAlignVertical: 'top' },
  weeksRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  stepBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  weeksValue: { fontSize: 18, fontWeight: '800', minWidth: 28, textAlign: 'center', color: colors.text },
  warning: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '600' },
  weekCard: { marginTop: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md },
  weekHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  weekTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  weekCount: { flex: 1, ...typography.caption },
  copyLink: { color: colors.primary, fontWeight: '700', fontSize: 12 },
  dayRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 5, borderTopWidth: 1, borderTopColor: '#f1f3f7' },
  dayName: { width: 40, fontSize: 12, fontWeight: '800', color: colors.textMuted, paddingTop: 4 },
  dayItems: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  itemChip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3, maxWidth: '100%' },
  itemText: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  itemChipSolo: { borderStyle: 'dashed' },
  soloNote: { fontSize: 12, color: colors.textMuted, marginBottom: spacing.xs },
  clearChip: { width: 28, height: 24, borderRadius: radius.pill, borderWidth: 1, borderColor: '#FCA5A5', alignItems: 'center', justifyContent: 'center' },
  addChip: { width: 28, height: 24, borderRadius: radius.pill, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: spacing.sm, padding: spacing.md, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  cancel: { flex: 1, alignItems: 'center', padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
  cancelText: { fontWeight: '700', color: colors.text },
  save: { flex: 2, alignItems: 'center', padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.primary },
  saveText: { color: '#fff', fontWeight: '800' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end', alignItems: 'center' },
  pickerCard: { width: '100%', maxWidth: 640, backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg },
  menuOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  menuCard: { width: '100%', maxWidth: 440, backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  menuTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  menuHint: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickDot: { width: 10, height: 10, borderRadius: 5 },
  pickName: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
});
