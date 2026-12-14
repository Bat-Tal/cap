// Dates manipulées en texte local "AAAA-MM-JJ" pour éviter tout décalage de fuseau.

const pad = (n) => String(n).padStart(2, '0');

export function toISO(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function today() {
  return toISO(new Date());
}

export function addDays(iso, n) {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function diffDays(a, b) {
  return Math.round((fromISO(a) - fromISO(b)) / 86400000);
}

const fmtShort = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function label(iso) {
  const t = today();
  const n = diffDays(iso, t);
  if (n === 0) return "Aujourd'hui";
  if (n === 1) return 'Demain';
  if (n === -1) return 'Hier';
  const d = fromISO(iso);
  if (d.getFullYear() !== fromISO(t).getFullYear()) return fmtYear.format(d);
  return cap(fmtShort.format(d));
}

export function longLabel(iso) {
  return cap(fmtLong.format(fromISO(iso)));
}

// Prochaine échéance d'une tâche qui se répète.
export function shift(iso, repeat) {
  const d = fromISO(iso);
  if (repeat === 'daily') d.setDate(d.getDate() + 1);
  else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
  else if (repeat === 'biweekly') d.setDate(d.getDate() + 14);
  else {
    const day = d.getDate();
    d.setDate(1);
    if (repeat === 'yearly') d.setFullYear(d.getFullYear() + 1);
    else d.setMonth(d.getMonth() + 1);
    // Un 31 devient le dernier jour du mois quand le mois suivant est plus court.
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
  }
  return toISO(d);
}

// Heure locale « HH:MM » d'un instant enregistré.
export function timeOf(isoDateTime) {
  const d = new Date(isoDateTime);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Instant correspondant à une date et une heure locales.
export const at = (iso, time) => new Date(`${iso}T${time}`).toISOString();
