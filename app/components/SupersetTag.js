import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { groupSupersets, SUPERSET_COLOR, SUPERSET_BG } from '../utils/superset';

// Etichetta piccola "A1" accanto al nome dell'esercizio dentro il blocco della superserie
export default function SupersetTag({ info }) {
  if (!info) return null;
  return <Text style={styles.badge}>{info.label}</Text>;
}

// Blocco unico che contiene tutti gli esercizi della stessa superserie
export function SupersetBlock({ letter, count, children, style }) {
  return <View style={[styles.block, style]}>
    <View style={styles.blockHeader}>
      <Ionicons name="link" size={16} color={SUPERSET_COLOR} />
      <Text style={styles.blockTitle}>Superserie {letter}</Text>
      <Text style={styles.blockHint}>· {count} esercizi di seguito</Text>
    </View>
    {children}
  </View>;
}

// Esercizio dentro il blocco: niente bordo/card propria, solo un divisore tra uno e l'altro
export const inSuperset = (first) => [{ borderWidth: 0, borderLeftWidth: 0, borderRadius: 0, marginTop: 0, backgroundColor: 'transparent' }, !first && styles.divider];

// Disegna la lista: gli esercizi singoli con render(item, index, null),
// quelli in superserie dentro un unico SupersetBlock con render(item, index, { label, first })
export function renderWithSupersets(list = [], render, blockStyle) {
  return groupSupersets(list).map((group) => (group.type === 'single'
    ? render(group.item, group.index, null)
    : <SupersetBlock key={`ss-${group.letter}-${group.items[0].index}`} letter={group.letter} count={group.items.length} style={blockStyle}>
      {group.items.map(({ item, index }, position) => render(item, index, { label: `${group.letter}${position + 1}`, first: position === 0 }))}
    </SupersetBlock>));
}

// Editor del PT: gli esercizi collegati restano elementi separati (per trascinarli e modificarli)
// ma vengono disegnati attaccati, come un unico blocco con bordo viola. info = supersetInfo(list)[index]
export function editorSegment(info) {
  if (!info) return null;
  return [
    { backgroundColor: SUPERSET_BG, borderLeftWidth: 2, borderRightWidth: 2, borderColor: SUPERSET_COLOR },
    info.first ? { borderTopWidth: 2, borderTopLeftRadius: 12, borderTopRightRadius: 12 } : { marginTop: 0, borderTopWidth: 1, borderTopColor: '#E9D5FF', borderTopLeftRadius: 0, borderTopRightRadius: 0 },
    info.last ? { borderBottomWidth: 2, borderBottomLeftRadius: 12, borderBottomRightRadius: 12 } : { borderBottomWidth: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  ];
}

// Intestazione del blocco nell'editor (solo sul primo esercizio della superserie)
export function EditorSupersetHeader({ info }) {
  if (!info?.first) return null;
  return <View style={styles.editorHeader}>
    <Ionicons name="link" size={15} color={SUPERSET_COLOR} />
    <Text style={styles.blockTitle}>Superserie {info.letter}</Text>
    <Text style={styles.blockHint}>· esercizi da fare di seguito</Text>
  </View>;
}

// compatibilita': prima l'esercizio in superserie aveva un bordo laterale
export const supersetBorder = { borderLeftWidth: 4, borderLeftColor: SUPERSET_COLOR };

const styles = StyleSheet.create({
  badge: { alignSelf: 'flex-start', color: '#fff', backgroundColor: SUPERSET_COLOR, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1, fontSize: 11, fontWeight: '800', overflow: 'hidden' },
  block: { marginTop: 8, borderWidth: 1.5, borderColor: SUPERSET_COLOR, borderRadius: 12, backgroundColor: SUPERSET_BG, overflow: 'hidden' },
  blockHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#F3E8FF', borderBottomWidth: 1, borderBottomColor: '#E9D5FF', flexWrap: 'wrap' },
  blockTitle: { color: SUPERSET_COLOR, fontWeight: '800', fontSize: 14 },
  blockHint: { color: '#7E22CE', fontSize: 12, fontWeight: '600' },
  divider: { borderTopWidth: 1, borderTopColor: '#E9D5FF' },
  editorHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' },
});
