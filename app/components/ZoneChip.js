import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { ZONE_COLORS } from '../utils/endurance';
import { colors, radius, spacing } from '../theme';

// Zona di una fase (es. "Z2"): toccandola si apre sotto una tendina con passo (min/km) e velocita' (km/h) dell'atleta,
// oppure watt per la bici e passo /100 m per il nuoto. expanded=true la apre dall'esterno (pulsante "mostra tutte").
// Le zone vengono caricate una volta per atleta.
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

export default function ZoneChip({ zone, subzone, sport, athleteId, expanded = false }) {
  const [open, setOpen] = useState(false);
  const [zones, setZones] = useState(null);
  const [error, setError] = useState(false);
  const visible = open || expanded;

  React.useEffect(() => {
    if (!visible || zones || !zone) return;
    setError(false);
    loadZones(athleteId).then(setZones).catch(() => setError(true));
  }, [visible, zones, zone, athleteId]);

  if (!zone) return null;
  const key = String(zone).toUpperCase().match(/Z\d/)?.[0] || String(zone);
  const color = ZONE_COLORS[key] || colors.primary;
  const find = (group) => (zones?.[group] || []).find((item) => item.key === key);
  const isBike = sport === 'ciclismo' || sport === 'bici';
  const isSwim = sport === 'nuoto';
  const main = find(isSwim ? 'swimPace' : isBike ? 'power' : 'pace');
  const hr = numberRange(find('heartRate'), subzone);
  const pace = !isBike ? paceRange(main, subzone) : null;
  const watts = isBike ? numberRange(main, subzone) : null;
  const part = SUBZONES[String(subzone || '').toLowerCase()] ? String(subzone).toLowerCase() : null;

  return <>
    <Pressable onPress={() => setOpen((value) => !value)} hitSlop={6} style={[styles.chip, { borderColor: color, backgroundColor: `${color}22` }]} accessibilityLabel={`Dettagli zona ${key}`}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.chipText}>{key}{part ? ` ${part}` : ''}</Text>
      <Ionicons name={visible ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textMuted} />
    </Pressable>
    {visible && <View style={[styles.panel, { borderLeftColor: color }]}>
      <Text style={styles.panelTitle}>{key}{main?.name ? ` · ${main.name}` : ''}{part ? ` · parte ${part}` : ''}</Text>
      {!zones && !error && <ActivityIndicator color={colors.primary} size="small" style={{ alignSelf: 'flex-start', marginVertical: 4 }} />}
      {error && <Text style={styles.muted}>Impossibile caricare le zone dell'atleta.</Text>}
      {zones && <View style={styles.values}>
        {pace && !isSwim && <>
          <Value label="Passo" value={`${clock(pace[0])} – ${clock(pace[1])} min/km`} />
          <Value label="Velocità" value={`${kmh(pace[0])} – ${kmh(pace[1])} km/h`} />
        </>}
        {pace && isSwim && <Value label="Passo" value={`${clock(pace[0])} – ${clock(pace[1])} /100 m`} />}
        {watts && <Value label="Potenza" value={`${watts[0]} – ${watts[1]} W`} />}
        {hr && <Value label="FC" value={`${hr[0]} – ${hr[1]} bpm`} />}
        {!pace && !watts && !hr && <Text style={styles.muted}>Valori della zona non ancora impostati (Zone e test).</Text>}
      </View>}
    </View>}
  </>;
}

function Value({ label, value }) {
  return <View style={styles.value}><Text style={styles.valueLabel}>{label}</Text><Text style={styles.valueText}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { fontSize: 12, fontWeight: '800', color: colors.text },
  panel: { flexBasis: '100%', width: '100%', marginTop: 6, backgroundColor: colors.surface, borderRadius: radius.sm, borderLeftWidth: 3, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  panelTitle: { fontSize: 12, fontWeight: '800', color: colors.textMuted, marginBottom: 2 },
  values: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 2 },
  value: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  valueLabel: { fontSize: 12, color: colors.textMuted },
  valueText: { fontSize: 14, fontWeight: '800', color: colors.text },
  muted: { color: colors.textMuted, fontSize: 12 },
});
