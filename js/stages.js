// Date de passage à chaque étape d'une candidature : { spotted: '2026-12-10T…', kept: '…' }.
// La base tient ce relevé à jour toute seule (supabase/etapes.sql) ; ici, la même règle pour l'affichage
// immédiat et pour le mode démo.

export const STAGE_IDS = ['spotted', 'kept', 'ready', 'sent', 'followup', 'interview', 'offer'];

// Relevé d'une offre qui entre dans l'app directement à cette étape.
export const firstDates = (stage, at) => ({ spotted: at, [stage]: at });

// Relevé après un changement d'étape. Retour en arrière : les étapes d'après ne sont plus faites, leur date s'efface.
export function movedDates(dates, stage, at) {
  const rank = STAGE_IDS.indexOf(stage);
  const kept = Object.fromEntries(Object.entries(dates ?? {}).filter(([id]) => STAGE_IDS.indexOf(id) < rank));
  return { ...kept, [stage]: at };
}
