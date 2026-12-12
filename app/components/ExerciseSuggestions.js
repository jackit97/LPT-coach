import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { colors, spacing } from '../theme';

const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();

// Suggerimenti dal catalogo esercizi mentre il coach scrive il nome; se l'esercizio non c'e'
// l'ultima voce lo aggiunge al catalogo (tabella esercizifull) e lo usa subito.
export default function ExerciseSuggestions({ query, results = [], onSelect }) {
  const [adding, setAdding] = useState(false);
  const name = String(query || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return null;
  const exists = results.some((result) => normalize(result.nome) === normalize(name));

  const add = async () => {
    setAdding(true);
    try {
      const { data } = await api.post('/exercises', { nome: name });
      onSelect({ id: data.id, nome: data.nome });
    } catch (e) {
      // gia' nel catalogo (scritto in modo leggermente diverso): si usa quello
      if (e?.response?.status === 409 && e.response.data?.nome) onSelect({ id: e.response.data.id, nome: e.response.data.nome });
      else Alert.alert('Errore', e?.response?.data?.message || 'Impossibile aggiungere l\'esercizio al catalogo');
    } finally {
      setAdding(false);
    }
  };

  return (
    <View>
      {results.map((result) => (
        <Pressable key={result.id} style={styles.suggestion} onPress={() => onSelect(result)}>
          <Text style={styles.suggestionText}>{result.nome}</Text>
        </Pressable>
      ))}
      {!exists && (
        <Pressable style={[styles.suggestion, styles.add]} onPress={add} disabled={adding} accessibilityLabel={`Aggiungi ${name} al catalogo esercizi`}>
          {adding ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="add-circle" size={18} color={colors.primary} />}
          <Text style={styles.addText} numberOfLines={2}>
            Aggiungi «{name}» agli esercizi
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  suggestion: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.sm },
  suggestionText: { color: colors.text, fontWeight: '600' },
  add: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, backgroundColor: colors.primaryLight, borderColor: colors.primary },
  addText: { color: colors.primary, fontWeight: '800', flex: 1 },
});
