import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api from '../api/client';
import { useAuth } from './AuthContext';

// Holds which athlete a coach is currently viewing across all tabs
// (Calendario, Diete, Pagamenti, Endurance). Athletes just use their own id.
const AthleteContext = createContext(null);

export function AthleteProvider({ children }) {
  const { user, isCoach } = useAuth();
  const [allClients, setClients] = useState([]);
  // atleti non attivi: fuori dalle liste principali, consultabili dalla schermata Non attivi
  const clients = useMemo(() => allClients.filter((row) => !row.non_attivo), [allClients]);
  const inactiveClients = useMemo(() => allClients.filter((row) => row.non_attivo), [allClients]);
  const [selectedAthlete, setSelectedAthlete] = useState(null);
  const [loadingClients, setLoadingClients] = useState(false);

  const loadClients = useCallback(async () => {
    if (!isCoach) return;
    setLoadingClients(true);
    try {
      const { data } = await api.get('/users/clients');
      setClients(data || []);
      setSelectedAthlete((prev) => {
        const fresh = prev && (data || []).find((row) => row.utenteid === prev.utenteid);
        return fresh || (data || []).find((row) => !row.non_attivo) || null;
      });
    } finally {
      setLoadingClients(false);
    }
  }, [isCoach]);

  useEffect(() => {
    if (isCoach) loadClients();
    else setSelectedAthlete(null);
  }, [isCoach, loadClients]);

  const targetUserId = isCoach ? selectedAthlete?.utenteid : user?.id;

  const value = useMemo(
    () => ({ clients, allClients, inactiveClients, selectedAthlete, setSelectedAthlete, loadingClients, loadClients, targetUserId }),
    [clients, allClients, inactiveClients, selectedAthlete, loadingClients, loadClients, targetUserId]
  );

  return <AthleteContext.Provider value={value}>{children}</AthleteContext.Provider>;
}

export function useAthlete() {
  const ctx = useContext(AthleteContext);
  if (!ctx) throw new Error('useAthlete must be used within AthleteProvider');
  return ctx;
}
