import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';

// Icone a linea, monocromatiche, per sport e tipi di allenamento (al posto delle emoji)
export const TYPE_GLYPHS = {
  corsa: 'run',
  ciclismo: 'bike',
  nuoto: 'swim',
  endurance: 'run',
  forza: 'weight-lifter',
  palestra: 'clipboard-text-outline',
  funzionale: 'lightning-bolt-outline',
  mobilita: 'yoga',
  test: 'timer-outline',
  riposo: 'weather-night',
  dieta: 'silverware-fork-knife',
  scadenza_dieta: 'silverware-fork-knife',
  pagamento: 'currency-eur',
  scheda: 'clipboard-text-outline',
  scadenza_scheda: 'clipboard-text-outline',
  strava: 'lightning-bolt',
  libreria: 'bookshelf',
};

// sport dell'allenamento endurance se c'e', altrimenti il tipo
export const workoutIconKey = (workout) => (workout?.external_provider === 'strava' ? 'strava' : (workout?.sport || workout?.tipo));

export default function TypeIcon({ kind, size = 14, color, style }) {
  return <MaterialCommunityIcons name={TYPE_GLYPHS[kind] || 'circle-small'} size={size} color={color} style={style} />;
}
