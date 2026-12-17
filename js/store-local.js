// Mode démo : stockage local du navigateur, avec des données de test.
// S'active en ajoutant ?local à l'adresse. Sert à essayer l'interface sans toucher aux vraies données.

import { today, addDays } from './dates.js';
import { firstDates, movedDates, STAGE_IDS } from './stages.js';

const TASKS = 'cap.tasks.v5';
const NOTES = 'cap.notes.v3';
const APPS = 'cap.apps.v2';
const TIME = 'cap.time.v1';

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

// Candidatures d'exemple : une à chaque moment du parcours.
function seedApps() {
  const ago = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const mk = (title, company, stage, days, extra = {}) => ({
    id: crypto.randomUUID(), title, company, stage,
    location: 'Paris', salary: '', url: 'https://example.com/offre', source: 'LinkedIn',
    why: '', description: '', notes: '', note_id: null, closed: null,
    stage_at: ago(days), created_at: ago(days + 2), updated_at: ago(days),
    // Une étape franchie tous les deux jours, la dernière à la date de stage_at.
    stage_dates: Object.fromEntries(STAGE_IDS.slice(0, STAGE_IDS.indexOf(stage) + 1).reverse().map((id, i) => [id, ago(days + i * 2)])),
    ...extra,
  });
  save(APPS, [
    mk('[Test] Product Owner IA', 'Maison Exemple', 'spotted', 0, { why: 'Luxe et produit IA : deux de tes priorités.', salary: '65 - 75 K€', description: "[Test] À propos du poste\n\nVous pilotez la feuille de route d'un assistant IA interne.\n\nMissions\n- Tenir le backlog et rédiger les User Stories.\n- Animer les rituels agiles avec une équipe de 6 personnes.\n\nProfil\n5 ans d'expérience en gestion de produit, anglais courant." }),
    mk('[Test] Lead Product Owner', 'Marque Exemple', 'spotted', 1, { location: 'Puteaux', why: 'Niveau lead, marque premium.', source: 'Indeed' }),
    mk('[Test] Product Manager', 'Média Exemple', 'kept', 2, { location: 'Paris, hybride' }),
    mk('[Test] Chef de produit innovation', 'Hôpital Exemple', 'sent', 9, { source: 'APEC' }),
    mk('[Test] Senior Product Manager', 'Sport Exemple', 'interview', 3, { notes: 'Entretien avec la responsable produit.' }),
    mk('[Test] Product Owner paiement', 'Banque Exemple', 'spotted', 6, { closed: 'dropped' }),
  ]);
}

// Suivi du temps d'exemple : une semaine en partie remplie.
function seedTime() {
  const t = today();
  const monday = addDays(t, -((new Date(t + 'T12:00').getDay() + 6) % 7));
  const interne = { id: crypto.randomUUID(), name: '[Test] Interne', billable: false, day_rate: null, archived: false, created_at: now(), updated_at: now() };
  const client = { id: crypto.randomUUID(), name: '[Test] Client Exemple', billable: true, day_rate: 600, archived: false, created_at: now(), updated_at: now() };
  const mk = (offset, project, category, hours, note = '') => ({
    id: crypto.randomUUID(), day: addDays(monday, offset), project_id: project.id, category, hours, note,
    created_at: now(), updated_at: now(),
  });
  save(TIME, {
    projects: [interne, client],
    entries: [
      mk(0, interne, 'commercial', 4), mk(0, client, '', 4, 'Atelier de cadrage'),
      mk(1, interne, 'application', 4), mk(1, interne, 'vie', 1),
      mk(2, client, '', 1), mk(2, interne, 'technique', 3),
      mk(-7, interne, 'commercial', 8), mk(-6, client, '', 8),
    ],
    billing: [],
  });
}

function loadTime() {
  if (localStorage.getItem(TIME) === null) seedTime();
  try { return JSON.parse(localStorage.getItem(TIME)); } catch { return { projects: [], entries: [], billing: [] }; }
}

function load(key) {
  if (localStorage.getItem(TASKS) === null) seed();
  if (key === APPS && localStorage.getItem(APPS) === null) seedApps();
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

  async addNote({ title = '', body = '', parent_id = null, app_id = null } = {}) {
    const note = { id: crypto.randomUUID(), title, body, parent_id, app_id, created_at: now(), updated_at: now() };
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

  // ----- Candidatures -----
  async listApps() {
    return load(APPS);
  },

  async addApp({ title, company = '', location = '', salary = '', url = null, source = '', why = '', description = '', referral = false, notes = '', note_id = null, stage = 'kept' }) {
    const app = {
      id: crypto.randomUUID(),
      title, company, location, salary, url: url || null, source, why, description, referral, notes, note_id, stage, closed: null,
      stage_at: now(), stage_dates: firstDates(stage, now()), created_at: now(), updated_at: now(),
    };
    const apps = load(APPS);
    apps.push(app);
    save(APPS, apps);
    return app;
  },

  async updateApp(id, patch) {
    const apps = load(APPS);
    const app = apps.find((a) => a.id === id);
    if (!app) return null;
    if ('stage' in patch && patch.stage !== app.stage) app.stage_dates = movedDates(app.stage_dates, patch.stage, now());
    Object.assign(app, patch, { updated_at: now() });
    if ('stage' in patch || 'closed' in patch) app.stage_at = now();
    save(APPS, apps);
    return app;
  },

  // La page de la candidature part avec elle ; ses tâches restent, détachées.
  async removeApp(id) {
    save(APPS, load(APPS).filter((a) => a.id !== id));
    const notes = load(NOTES);
    const pages = new Set(notes.filter((n) => n.app_id === id).map((n) => n.id));
    save(NOTES, notes.filter((n) => !pages.has(n.id)));
    const tasks = load(TASKS);
    for (const t of tasks) if (pages.has(t.note_id)) t.note_id = null;
    save(TASKS, tasks);
  },

  // ----- Suivi du temps -----
  async listTime() {
    return loadTime();
  },

  async addTimeProject({ name, billable = true, day_rate = null }) {
    const data = loadTime();
    const project = { id: crypto.randomUUID(), name, billable, day_rate, archived: false, created_at: now(), updated_at: now() };
    data.projects.push(project);
    save(TIME, data);
    return project;
  },

  async updateTimeProject(id, patch) {
    const data = loadTime();
    const project = data.projects.find((p) => p.id === id);
    if (!project) return null;
    Object.assign(project, patch, { updated_at: now() });
    save(TIME, data);
    return project;
  },

  async addTimeEntry({ day, project_id, category = '', hours, note = '' }) {
    const data = loadTime();
    const entry = { id: crypto.randomUUID(), day, project_id, category, hours, note, created_at: now(), updated_at: now() };
    data.entries.push(entry);
    save(TIME, data);
    return entry;
  },

  async updateTimeEntry(id, patch) {
    const data = loadTime();
    const entry = data.entries.find((e) => e.id === id);
    if (!entry) return null;
    Object.assign(entry, patch, { updated_at: now() });
    save(TIME, data);
    return entry;
  },

  async removeTimeEntry(id) {
    const data = loadTime();
    data.entries = data.entries.filter((e) => e.id !== id);
    save(TIME, data);
  },

  async setTimeBilling({ month, project_id, category = '', bill }) {
    const data = loadTime();
    data.billing = data.billing.filter((b) => !(b.month === month && b.project_id === project_id && b.category === category));
    data.billing.push({ month, project_id, category, bill });
    save(TIME, data);
  },
};
