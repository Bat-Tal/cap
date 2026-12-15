// Mode démo : stockage local du navigateur, avec des données de test.
// S'active en ajoutant ?local à l'adresse. Sert à essayer l'interface sans toucher aux vraies données.

import { today, addDays } from './dates.js';

const TASKS = 'cap.tasks.v5';
const NOTES = 'cap.notes.v3';

const now = () => new Date().toISOString();

function seed() {
  const t = today();
  const mkNote = (title, body, parent_id = null) => ({
    id: crypto.randomUUID(), title, body, parent_id, created_at: now(), updated_at: now(),
  });
  const folder = mkNote('Exemple · Chômage', "Dossier d'exemple. Il contient des sous-pages, comme dans Notion.");
  const note = mkNote(
    'Exemple · Inscription France Travail',
    "# Exemple de note\n\nLes tâches ci-dessous sont les mêmes que dans la to-do : coche-les ici ou là-bas, **l'état suit partout**.\n\n[ ] [Test] S'inscrire sur francetravail.fr\n\nPense à l'attestation employeur. Voir la page Exemple · Candidatures pour la suite.\n\n- Voir aussi [[Exemple · Documents à réunir]]\n- Un lien vers une note qui n'existe pas encore : [[Exemple · Simulation ARE]]",
    folder.id,
  );
  const docs = mkNote('Exemple · Documents à réunir', 'Attestation employeur, bulletins de salaire, RIB.', folder.id);
  const other = mkNote('Exemple · Candidatures', 'Une autre note à la racine.');
  const mk = (title, domain, due, extra = {}) => ({
    id: crypto.randomUUID(),
    title, domain, due,
    notes: '', note_id: null, done: false, done_at: null,
    created_at: now(), updated_at: now(),
    ...extra,
  });
  const tasks = [
    mk('[Test] Rassembler attestation employeur et bulletins de salaire', 'chomage', addDays(t, -1), {
      note_id: note.id,
      notes: 'Attestation à réclamer aux RH si elle n\'arrive pas avec le solde de tout compte.',
    }),
    mk("[Test] S'inscrire sur francetravail.fr", 'chomage', t, { note_id: note.id }),
    mk('[Test] Mettre à jour le CV', 'candidatures', t),
    mk('[Test] Relancer une candidature envoyée la semaine dernière', 'candidatures', addDays(t, 2)),
    mk('[Test] Choisir la périodicité de déclaration URSSAF', 'micro', addDays(t, 5)),
    mk('[Test] Prendre rendez-vous chez le dentiste', 'perso', null),
    mk('[Test] Créer les comptes Supabase et GitHub', 'perso', t, { done: true, done_at: now() }),
    mk('[Test] Rendez-vous conseiller France Travail', 'chomage', addDays(t, 3), { kind: 'rdv', start_time: '09:00', note_id: note.id, notes: 'Apporter une pièce d\'identité et le CV.' }),
    mk('[Test] Dentiste', 'perso', addDays(t, 12), { kind: 'rdv', start_time: '17:30' }),
    mk('[Test] Entretien téléphonique', 'candidatures', t, { kind: 'rdv', start_time: '14:00' }),
  ];
  save(NOTES, [folder, note, docs, other]);
  save(TASKS, tasks);
}

function load(key) {
  if (localStorage.getItem(TASKS) === null) seed();
  try {
    return JSON.parse(localStorage.getItem(key)) ?? [];
  } catch {
    return [];
  }
}

function save(key, rows) {
  localStorage.setItem(key, JSON.stringify(rows));
}

export const local = {
  async sync() {},
  onError() {},
  onChange() {},

  // ----- Tâches -----
  async list() {
    return load(TASKS);
  },

  async add({ title, domain = 'perso', due = null, notes = '', note_id = null, remind_at = null, repeat = null, kind = 'task', start_time = null }) {
    const task = {
      id: crypto.randomUUID(),
      title, domain, due, notes, note_id, remind_at, repeat, reminded_at: null, kind, start_time,
      done: false, done_at: null,
      created_at: now(), updated_at: now(),
    };
    const tasks = load(TASKS);
    tasks.push(task);
    save(TASKS, tasks);
    return task;
  },

  async update(id, patch) {
    const tasks = load(TASKS);
    const task = tasks.find((t) => t.id === id);
    if (!task) return null;
    Object.assign(task, patch, { updated_at: now() });
    if ('done' in patch) task.done_at = patch.done ? now() : null;
    save(TASKS, tasks);
    return task;
  },

  async remove(id) {
    save(TASKS, load(TASKS).filter((t) => t.id !== id));
  },

  // ----- Notes -----
  async listNotes() {
    return load(NOTES).filter((n) => !n.archived_at);
  },

  // Corbeille : la page n'est plus affichée mais reste enregistrée, avec ses tâches liées.
  async listArchived() {
    return load(NOTES).filter((n) => n.archived_at);
  },

  async archiveNote(id) {
    const notes = load(NOTES);
    const note = notes.find((n) => n.id === id);
    if (note) note.archived_at = now();
    save(NOTES, notes);
  },

  async restoreNote(id) {
    const notes = load(NOTES);
    const note = notes.find((n) => n.id === id);
    if (note) note.archived_at = null;
    save(NOTES, notes);
  },

  async addNote({ title = '', body = '', parent_id = null } = {}) {
    const note = { id: crypto.randomUUID(), title, body, parent_id, created_at: now(), updated_at: now() };
    const notes = load(NOTES);
    notes.push(note);
    save(NOTES, notes);
    return note;
  },

  async updateNote(id, patch) {
    const notes = load(NOTES);
    const note = notes.find((n) => n.id === id);
    if (!note) return null;
    Object.assign(note, patch, { updated_at: now() });
    save(NOTES, notes);
    return note;
  },

  // Supprimer une note ne supprime pas ses tâches : elles sont seulement détachées.
  async removeNote(id) {
    save(NOTES, load(NOTES).filter((n) => n.id !== id));
    const tasks = load(TASKS);
    for (const t of tasks) if (t.note_id === id) t.note_id = null;
    save(TASKS, tasks);
  },
};
