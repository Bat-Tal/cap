// Point d'entrée des données. Par défaut : Supabase. Avec ?local dans l'adresse : mode démo.

import { local } from './store-local.js';
import { remote, auth as remoteAuth, push as remotePush } from './store-supabase.js';

export const DOMAINS = [
  { id: 'chomage', label: 'Chômage' },
  { id: 'micro', label: 'Micro-entreprise' },
  { id: 'candidatures', label: 'Candidatures' },
  { id: 'perso', label: 'Perso' },
];

export const isLocal = new URLSearchParams(location.search).has('local');
export const store = isLocal ? local : remote;
export const auth = remoteAuth;
export const push = remotePush;
