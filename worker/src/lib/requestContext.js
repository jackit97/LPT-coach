import { AsyncLocalStorage } from 'node:async_hooks';

// Dati della richiesta in corso (es. il metodo HTTP), leggibili dalle funzioni condivise senza passarli a mano.
const storage = new AsyncLocalStorage();

export const runWithRequest = (info, fn) => storage.run(info, fn);
export const currentRequest = () => storage.getStore() || {};
export const isReadRequest = () => ['GET', 'HEAD', 'OPTIONS'].includes(String(currentRequest().method || 'GET').toUpperCase());

// Atleta segnato come non attivo: il coach vede tutto ma non puo' modificare niente finche' non lo riattiva.
export class InactiveAthleteError extends Error {
  constructor() {
    super('Atleta non attivo: riattivalo dalla sua pagina per fare modifiche.');
    this.status = 409;
  }
}
