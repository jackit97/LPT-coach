import React from 'react';
import { View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MEAL_GLYPHS, MEAL_COLORS } from '../utils/nutrition';

// Icona del pasto: tratto sottile nel colore del pasto su un tondo dello stesso colore molto chiaro
export default function MealIcon({ type, size = 34, style }) {
  const color = MEAL_COLORS[type] || '#0B3D91';
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: `${color}1A`, alignItems: 'center', justifyContent: 'center' }, style]}>
      <MaterialCommunityIcons name={MEAL_GLYPHS[type] || 'silverware-fork-knife'} size={Math.round(size * 0.55)} color={color} />
    </View>
  );
}
