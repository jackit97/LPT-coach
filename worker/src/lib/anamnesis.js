// Campi dell'anamnesi (uguali nel worker): una scheda per la palestra e una per la nutrizione.
// L'atleta compila tutti i campi tranne quelli coachOnly, che sono note riservate del coach.
export const ANAMNESIS_SECTIONS = [
  {
    key: 'palestra',
    label: 'Palestra',
    icon: 'barbell',
    fields: [
      { key: 'obiettivi', label: 'Obiettivi' },
      { key: 'infortuni', label: 'Infortuni, dolori e interventi' },
      { key: 'patologie', label: 'Patologie e farmaci' },
      { key: 'esperienza', label: 'Esperienza e livello di allenamento' },
      { key: 'disponibilita', label: 'Disponibilità (giorni, orari, attrezzatura)' },
      { key: 'stile_vita', label: 'Lavoro, sonno e stress' },
      { key: 'preferenze', label: 'Preferenze (esercizi e attività graditi o da evitare)' },
      { key: 'criticita', label: 'Criticità e attenzioni' },
      { key: 'note', label: 'Altre note' },
      { key: 'note_coach', label: 'Note del coach (riservate)', coachOnly: true },
    ],
  },
  {
    key: 'nutrizione',
    label: 'Nutrizione',
    icon: 'restaurant',
    fields: [
      { key: 'obiettivi', label: 'Obiettivi' },
      { key: 'patologie', label: 'Patologie, esami e farmaci' },
      { key: 'allergie', label: 'Allergie e intolleranze' },
      { key: 'abitudini', label: 'Abitudini alimentari (pasti, orari, fuori casa)' },
      { key: 'preferenze', label: 'Preferenze e cibi non graditi' },
      { key: 'idratazione', label: 'Idratazione, alcol e caffè' },
      { key: 'integratori', label: 'Integratori' },
      { key: 'criticita', label: 'Criticità (fame, digestione, sgarri)' },
      { key: 'note', label: 'Altre note' },
      { key: 'note_coach', label: 'Note del coach (riservate)', coachOnly: true },
    ],
  },
];
