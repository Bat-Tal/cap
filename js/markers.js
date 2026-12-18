// Marqueurs tapés dans le titre d'une tâche : « # » choisit le domaine, « ## » la note liée, « | » la date.
// Chacun ouvre de petites puces sous la saisie ; une fois le choix fait, le marqueur quitte le texte.

import { DOMAINS } from './store.js';
import { today, addDays, toISO, label } from './dates.js';

const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Le marqueur en cours juste avant le curseur, ou null. Il doit suivre un espace (ou ouvrir le texte)
// et être collé à ce qu'on cherche : « # titre » ou « a | b » restent du texte ordinaire.
export function findMarker(value, caret, { note = true } = {}) {
  const before = value.slice(0, caret);
  if (/\[\[[^\]]*$/.test(before)) return null; // dans un [[lien|alias]] en cours
  const m = before.match(/(^|\s)(##?|\|)([^#|\n]*)$/);
  if (!m || /^\s/.test(m[3])) return null;
  const kind = m[2] === '##' ? 'note' : m[2] === '#' ? 'domain' : 'date';
  if (kind === 'note' && !note) return null;
  return { kind, start: m.index + m[1].length, end: caret, q: m[3].trim() };
}

// Le texte sans le marqueur, et où reposer le curseur.
export function stripMarker(value, mk) {
  const head = value.slice(0, mk.start);
  let tail = value.slice(mk.end);
  if (/\s$/.test(head) && tail.startsWith(' ')) tail = tail.slice(1);
  return { value: head + tail, caret: head.length };
}

export function domainChoices(q) {
  const p = plain(q);
  return DOMAINS.filter((d) => plain(d.label).includes(p) || d.id.includes(p));
}

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

// Les mêmes raccourcis que l'ajout rapide, plus un jour de la semaine ou une date tapée « 25/12 » ou « 25/12/2027 ».
export function dateChoices(q) {
  const t = today();
  const p = plain(q);
  const out = [
    { label: "Aujourd'hui", value: t },
    { label: 'Demain', value: addDays(t, 1) },
    { label: 'Dans 1 semaine', value: addDays(t, 7) },
    { label: 'Sans date', value: null },
  ].filter((c) => plain(c.label).includes(p));
  // Un jour de la semaine, même abrégé (« ven », « vendredi ») : le prochain, jamais aujourd'hui.
  if (p.length >= 2) {
    const now = new Date(t + 'T12:00').getDay();
    const days = DAYS.map((name, i) => ({ name, value: addDays(t, ((i - now + 7) % 7) || 7) }))
      .filter((d) => d.name.startsWith(p))
      .sort((a, b) => (a.value < b.value ? -1 : 1));
    out.unshift(...days.map((d) => ({ label: label(d.value), value: d.value })));
  }
  const m = p.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/);
  if (m) {
    const now = new Date();
    let year = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : now.getFullYear();
    const make = (y) => new Date(y, Number(m[2]) - 1, Number(m[1]));
    let d = make(year);
    // Sans année, une date déjà passée désigne l'an prochain.
    if (!m[3] && toISO(d) < t) d = make(++year);
    if (d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[1])) out.unshift({ label: label(toISO(d)), value: toISO(d) });
  }
  return out;
}
