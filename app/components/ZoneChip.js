import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { ZONE_COLORS } from '../utils/endurance';
import { colors, radius, spacing } from '../theme';

// Zona di una fase (es. "Z2"): toccandola si vedono passo (min/km) e velocita' (km/h) dell'atleta,
// oppure watt per la bici e passo /100 m per il nuoto. Le zone vengono caricate una volta per atleta.
const cache = new Map();

async function loadZones(athleteId) {
  const key = athleteId || 'me';
  if (!cache.has(key)) {
    cache.set(key, api.get('/zones', { params: athleteId ? { utenteId: athleteId } : {} })
      .then(({ data }) => data?.zones || {})
      .catch((error) => { cache.delete(key); throw error; }));
  }
  return cache.get(key);
}

const toSeconds = (value) => {
  const match = String(value || '').match(/(\d+):(\d{1,2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
const kmh = (secondsPerKm) => (3600 / secondsPerKm).toFixed(1).replace('.', ',');
const SUBZONES = { bassa: [0, 1 / 3], centrale: [1 / 3, 2 / 3], alta: [2 / 3, 1] };

// [lento, veloce] in secondi, eventualmente ristretto alla parte di zona (bassa / centrale / alta)
function paceRange(zone, subzone) {
  const a = toSeconds(zone?.min);
  const b = toSeconds(zone?.max);
  if (!a || !b) return null;
  let slow = Math.max(a, b);
  let fast = Math.min(a, b);
  const part = SUBZONES[String(subzone || '').toLowerCase()];
  if (part) {
    const span = slow - fast;
    [slow, fast] = [slow - span * part[0], slow - span * part[1]];
  }
  return [slow, fast];
}

function numberRange(zone, subzone) {
  const a = Number(zone?.min);
  const b = Number(zone?.max);
  if (!(a > 0) || !(b > 0)) return null;
  let low = Math.min(a, b);
  let high = Math.max(a, b);
  const part = SUBZONES[String(subzone || '').toLowerCase()];
  if (part) {
    const span = high - low;
    [low, high] = [low + span * part[0], low + span * part[1]];
  }
  return [Math.round(low), Math.round(high)];
}

export default function ZoneChip({ zone, subzone, sport, athleteId }) {
  const [open, setOpen] = useState(false);
  const [zones, setZones] = useState(null);
  const [error, setError] = useState(false);
  if (!zone) return null;
  const key = String(zone).toUpperCase().match(/Z\d/)?.[0] || String(zone);
  const color = ZONE_COLORS[key] || colors.primary;

  const show = () => {
    setOpen(true);
    if (zones) return;
    setError(false);
    loadZones(athleteId).then(setZones).catch(() => setError(true));
  };

  const find = (group) => (zones?.[group] || []).find((item) => item.key === key);
  const isBike = sport === 'ciclismo' || sport === 'bici';
  const isSwim = sport === 'nuoto';
  const main = find(isSwim ? 'swimPace' : isBike ? 'power' : 'pace');
  const hr = numberRange(find('heartRate'), subzone);
  const pace = !isBike ? paceRange(main, subzone) : null;
  const watts = isBike ? numberRange(main, subzone) : null;
  const partLabel = SUBZONES[String(subzone || '').toLowerCase()] ? ` · parte ${String(subzone).toLowerCase()}` : '';

  return <>
    <Pressable onPress={show} hitSlop={6} style={[styles.chip, { borderColor: color, backgroundColor: `${color}22` }]} accessibilityLabel={`Dettagli zona ${key}`}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.chipText}>{key}{subzone && SUBZONES[String(subzone).toLowerCase()] ? ` ${String(subzone).toLowerCase()}` : ''}</Text>
      <Ionicons name="information-circle-outline" size={14} color={colors.textMuted} />
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <Pressable style={styles.overlay} onPress={() => setOpen(false)}>
        <Pressable style={styles.card} onPress={() => {}}>
          <View style={styles.header}>
            <View style={[styles.bigDot, { backgroundColor: color }]} />
            <Text style={styles.title}>{key}{main?.name ? ` · ${main.name}` : ''}{partLabel}</Text>
          </View>
          {!zones && !error && <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.md }} />}
          {error && <Text style={styles.muted}>Impossibile caricare le zone dell'atleta.</Text>}
          {zones && <>
            {pace && !isSwim && <>
              <Row label="Passo" value={`${clock(pace[0])} – ${clock(pace[1])} min/km`} />
              <Row label="Velocità" value={`${kmh(pace[0])} – ${kmh(pace[1])} km/h`} />
            </>}
            {pace && isSwim && <Row label="Passo" value={`${clock(pace[0])} – ${clock(pace[1])} /100 m`} />}
            {watts && <Row label="Potenza" value={`${watts[0]} – ${watts[1]} W`} />}
            {hr && <Row label="Frequenza cardiaca" value={`${hr[0]} – ${hr[1]} bpm`} />}
            {!pace && !watts && !hr && <Text style={styles.muted}>Per questa zona non sono ancora impostati valori: il coach li inserisce in «Zone e test».</Text>}
          </>}
          <Pressable style={styles.close} onPress={() => setOpen(false)}><Text style={styles.closeText}>Chiudi</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  </>;
}

function Row({ label, value }) {
  return <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text style={styles.rowValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { fontSize: 12, fontWeight: '800', color: colors.text },
  overlay: { flex: 1, backgroundColor: '#0006', justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  card: { width: '100%', maxWidth: 360, backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  bigDot: { width: 14, height: 14, borderRadius: 7 },
  title: { fontSize: 17, fontWeight: '800', color: colors.text, flexShrink: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border, gap: spacing.sm },
  rowLabel: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  rowValue: { color: colors.text, fontSize: 15, fontWeight: '800' },
  muted: { color: colors.textMuted, fontSize: 13, marginVertical: spacing.sm },
  close: { marginTop: spacing.md, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.sm, alignItems: 'center' },
  closeText: { color: '#fff', fontWeight: '800' },
});
