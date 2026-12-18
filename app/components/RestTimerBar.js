import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRestTimer, formatClock } from '../context/RestTimerContext';
import { colors, spacing, radius } from '../theme';

// Barra del recupero in corso: tempo che manca, -15 / +15 secondi, stop. Diventa verde a recupero finito.
export default function RestTimerBar({ floating = false }) {
  const { timer, remaining, add, stop } = useRestTimer();
  if (!timer) return null;
  const progress = timer.done ? 1 : 1 - remaining / timer.total;
  return (
    <View style={[styles.bar, timer.done && styles.barDone, floating && styles.floating]} accessibilityLiveRegion="polite">
      <View style={[styles.fill, { width: `${Math.min(100, Math.max(0, progress * 100))}%` }, timer.done && styles.fillDone]} />
      <Ionicons name={timer.done ? 'checkmark-circle' : 'timer-outline'} size={22} color="#fff" />
      <View style={{ flex: 1 }}>
        <Text style={styles.time}>{timer.done ? 'Recupero finito' : formatClock(remaining)}</Text>
        {!!timer.label && <Text style={styles.label} numberOfLines={1}>{timer.done ? `Pronto per la prossima serie · ${timer.label}` : `Recupero · ${timer.label}`}</Text>}
      </View>
      {!timer.done && (
        <Pressable onPress={() => add(-15)} style={styles.btn} hitSlop={6} accessibilityLabel="Togli 15 secondi">
          <Text style={styles.btnText}>−15</Text>
        </Pressable>
      )}
      <Pressable onPress={() => add(15)} style={styles.btn} hitSlop={6} accessibilityLabel="Aggiungi 15 secondi">
        <Text style={styles.btnText}>+15</Text>
      </Pressable>
      <Pressable onPress={stop} style={styles.close} hitSlop={8} accessibilityLabel="Ferma il recupero">
        <Ionicons name="close" size={20} color="#fff" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: spacing.md, overflow: 'hidden' },
  barDone: { backgroundColor: '#15803D' },
  floating: { position: 'absolute', left: spacing.md, right: spacing.md, bottom: 84, zIndex: 50, elevation: 8, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, maxWidth: 520, alignSelf: 'center' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.18)' },
  fillDone: { backgroundColor: 'rgba(255,255,255,0.12)' },
  time: { color: '#fff', fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  label: { color: 'rgba(255,255,255,0.85)', fontSize: 12 },
  btn: { backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: radius.sm, paddingVertical: 6, paddingHorizontal: 10 },
  btnText: { color: '#fff', fontWeight: '800' },
  close: { padding: 4 },
});
