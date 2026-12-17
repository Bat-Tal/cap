// Données dans Supabase.
// Principe : une copie en mémoire sert à l'affichage, donc l'app réagit tout de suite ;
// chaque modification est envoyée à Supabase en arrière-plan, dans l'ordre.

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { firstDates, movedDates } from './stages.js';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let tasks = [];
let notes = [];
let archived = []; // pages mises à la corbeille
let apps = []; // candidatures
let timeProjects = []; // suivi du temps : projets, temps saisi, choix de facturation
let timeEntries = [];
let timeBilling = [];
let errorHandler = () => {};
let changeHandler = () => {};
let queue = Promise.resolve();
let channel = null;

const now = () => new Date().toISOString();

// Envoie une écriture à la suite des précédentes. En cas d'échec, on prévient et on relit la base.
function send(op) {
  queue = queue
    .then(op)
    .then(({ error }) => { if (error) throw error; })
    .catch(async (error) => {
      console.error(error);
      errorHandler(error);
      try { await remote.sync(); changeHandler(); } catch { /* hors ligne : on réessaiera au retour */ }
    });
  return queue;
}

// Écoute les modifications faites depuis un autre appareil.
function listen() {
  if (channel) return;
  let timer = null;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await queue; // on laisse d'abord partir nos propres écritures
      try { await remote.sync(); changeHandler(); } catch { /* sans gravité */ }
    }, 400);
  };
  channel = sb
    .channel('cap-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, changed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notes' }, changed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'applications' }, changed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'time_projects' }, changed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'time_entries' }, changed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'time_billing' }, changed)
    .subscribe();
}

export const auth = {
  async session() {
    const { data } = await sb.auth.getSession();
    return data.session;
  },
  async signIn(email, password) {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    return error;
  },
  async signOut() {
    if (channel) { await sb.removeChannel(channel); channel = null; }
    tasks = [];
    notes = [];
    apps = [];
    timeProjects = [];
    timeEntries = [];
    timeBilling = [];
    await sb.auth.signOut();
  },
};

// Notifications : abonnement de l'appareil, réglages, envoi de test.
export const push = {
  save(sub) {
    const j = sub.toJSON();
    return sb.from('push_subscriptions')
      .upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
  },
  remove(endpoint) {
    return sb.from('push_subscriptions').delete().eq('endpoint', endpoint);
  },
  async settings() {
    const { data, error } = await sb.from('user_settings').select('*').maybeSingle();
    if (error) throw error;
    return data;
  },
  async setDigest(hour) {
    const { data } = await sb.auth.getUser();
    return sb.from('user_settings').upsert({ user_id: data.user.id, digest_hour: hour }, { onConflict: 'user_id' });
  },
  test() {
    return sb.functions.invoke('send-reminders', { body: { test: true } });
  },
  // Clé publique des notifications, fournie par la fonction (sa moitié privée ne quitte pas Supabase).
  async key() {
    const { data, error } = await sb.functions.invoke('send-reminders', { body: { key: true } });
    if (error) throw error;
    if (!data?.key) throw new Error('clé de notification indisponible');
    return data.key;
  },
};

export const remote = {
  onError(fn) { errorHandler = fn; },
  onChange(fn) { changeHandler = fn; },

  // Relit tout depuis Supabase.
  async sync() {
    const [t, n, a, tp, te, tb] = await Promise.all([
      sb.from('tasks').select('*'),
      sb.from('notes').select('*'),
      sb.from('applications').select('*'),
      sb.from('time_projects').select('*'),
      sb.from('time_entries').select('*'),
      sb.from('time_billing').select('*'),
    ]);
    if (t.error) throw t.error;
    if (n.error) throw n.error;
    // Une base pas encore à jour n'a pas cette table : l'app s'ouvre quand même, sans candidatures.
    apps = a.error ? [] : a.data;
    timeProjects = tp.error ? [] : tp.data;
    timeEntries = te.error ? [] : te.data;
    timeBilling = tb.error ? [] : tb.data;
    tasks = t.data;
    notes = n.data.filter((x) => !x.archived_at);
    archived = n.data.filter((x) => x.archived_at);
    listen();
  },

  // ----- Tâches -----
  async list() {
    return tasks;
  },

  async add({ title, domain = 'perso', due = null, notes: detail = '', note_id = null, remind_at = null, repeat = null, kind = 'task', start_time = null }) {
    const row = { id: crypto.randomUUID(), title, domain, due, notes: detail, note_id };
    if (remind_at) row.remind_at = remind_at;
    if (repeat) row.repeat = repeat;
    // Un rendez-vous est une ligne de la même table, rangée à part dans l'agenda.
    if (kind !== 'task') row.kind = kind;
    if (start_time) row.start_time = start_time;
    const task = { ...row, kind, start_time, remind_at, repeat, reminded_at: null, done: false, done_at: null, created_at: now(), updated_at: now() };
    tasks = [...tasks, task];
    send(() => sb.from('tasks').insert(row));
    return task;
  },

  async update(id, patch) {
    const task = tasks.find((t) => t.id === id);
    if (!task) return null;
    const full = { ...patch };
    if ('done' in patch) full.done_at = patch.done ? now() : null;
    Object.assign(task, full, { updated_at: now() });
    send(() => sb.from('tasks').update(full).eq('id', id));
    return task;
  },

  async remove(id) {
    tasks = tasks.filter((t) => t.id !== id);
    send(() => sb.from('tasks').delete().eq('id', id));
  },

  // ----- Notes -----
  async listNotes() {
    return notes;
  },

  async addNote({ title = '', body = '', parent_id = null, app_id = null } = {}) {
    const row = { id: crypto.randomUUID(), title, body };
    if (parent_id) row.parent_id = parent_id;
    // La page d'une candidature : une note rattachée à l'offre, absente de l'onglet Notes.
    if (app_id) row.app_id = app_id;
    const note = { ...row, parent_id, app_id, created_at: now(), updated_at: now() };
    notes = [...notes, note];
    send(() => sb.from('notes').insert(row));
    return note;
  },

  async updateNote(id, patch) {
    const note = notes.find((n) => n.id === id);
    if (!note) return null;
    Object.assign(note, patch, { updated_at: now() });
    send(() => sb.from('notes').update(patch).eq('id', id));
    return note;
  },

  // Corbeille : la page n'est plus affichée mais reste dans la base, avec ses tâches liées.
  async listArchived() {
    return archived;
  },

  async archiveNote(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    note.archived_at = now();
    notes = notes.filter((n) => n.id !== id);
    archived = [...archived, note];
    send(() => sb.from('notes').update({ archived_at: note.archived_at }).eq('id', id));
  },

  async restoreNote(id) {
    const note = archived.find((n) => n.id === id);
    if (!note) return;
    note.archived_at = null;
    archived = archived.filter((n) => n.id !== id);
    notes = [...notes, note];
    send(() => sb.from('notes').update({ archived_at: null }).eq('id', id));
  },

  // Supprimer une note ne supprime pas ses tâches : la base les détache (note_id remis à vide).
  async removeNote(id) {
    notes = notes.filter((n) => n.id !== id);
    archived = archived.filter((n) => n.id !== id);
    for (const t of tasks) if (t.note_id === id) t.note_id = null;
    send(() => sb.from('notes').delete().eq('id', id));
  },

  // ----- Candidatures -----
  async listApps() {
    return apps;
  },

  async addApp({ title, company = '', location = '', salary = '', url = null, source = '', why = '', description = '', referral = false, notes: detail = '', note_id = null, stage = 'kept' }) {
    const row = { id: crypto.randomUUID(), title, company, location, salary, url: url || null, source, why, notes: detail, note_id, stage };
    // Envoyé seulement s'il y a un texte, pour rester compatible avec une base pas encore à jour.
    if (description) row.description = description;
    if (referral) row.referral = true;
    const app = { ...row, description, referral, closed: null, stage_at: now(), stage_dates: firstDates(stage, now()), created_at: now(), updated_at: now() };
    apps = [...apps, app];
    send(() => sb.from('applications').insert(row));
    return app;
  },

  async updateApp(id, patch) {
    const app = apps.find((a) => a.id === id);
    if (!app) return null;
    const full = { ...patch };
    // Changer d'étape, clore ou rouvrir : on note la date, elle sert à savoir depuis quand ça n'a pas bougé.
    if ('stage' in patch || 'closed' in patch) full.stage_at = now();
    // Le relevé des dates d'étape est tenu par la base ; on le reproduit ici pour l'afficher tout de suite.
    if ('stage' in patch && patch.stage !== app.stage) app.stage_dates = movedDates(app.stage_dates, patch.stage, now());
    Object.assign(app, full, { updated_at: now() });
    send(() => sb.from('applications').update(full).eq('id', id));
    return app;
  },

  // La page de la candidature part avec elle (la base la supprime) ; ses tâches restent, détachées.
  async removeApp(id) {
    apps = apps.filter((a) => a.id !== id);
    const pages = new Set(notes.filter((n) => n.app_id === id).map((n) => n.id));
    notes = notes.filter((n) => !pages.has(n.id));
    for (const t of tasks) if (pages.has(t.note_id)) t.note_id = null;
    send(() => sb.from('applications').delete().eq('id', id));
  },

  // ----- Suivi du temps -----
  async listTime() {
    return { projects: timeProjects, entries: timeEntries, billing: timeBilling };
  },

  async addTimeProject({ name, billable = true, day_rate = null }) {
    const row = { id: crypto.randomUUID(), name, billable, day_rate };
    const project = { ...row, archived: false, created_at: now(), updated_at: now() };
    timeProjects = [...timeProjects, project];
    send(() => sb.from('time_projects').insert(row));
    return project;
  },

  async updateTimeProject(id, patch) {
    const project = timeProjects.find((p) => p.id === id);
    if (!project) return null;
    Object.assign(project, patch, { updated_at: now() });
    send(() => sb.from('time_projects').update(patch).eq('id', id));
    return project;
  },

  async addTimeEntry({ day, project_id, category = '', hours, note = '' }) {
    const row = { id: crypto.randomUUID(), day, project_id, category, hours, note };
    const entry = { ...row, created_at: now(), updated_at: now() };
    timeEntries = [...timeEntries, entry];
    send(() => sb.from('time_entries').insert(row));
    return entry;
  },

  async updateTimeEntry(id, patch) {
    const entry = timeEntries.find((e) => e.id === id);
    if (!entry) return null;
    Object.assign(entry, patch, { updated_at: now() });
    send(() => sb.from('time_entries').update(patch).eq('id', id));
    return entry;
  },

  async removeTimeEntry(id) {
    timeEntries = timeEntries.filter((e) => e.id !== id);
    send(() => sb.from('time_entries').delete().eq('id', id));
  },

  // Facturer ou non une ligne de l'analytique du mois (un projet et un type d'action).
  async setTimeBilling({ month, project_id, category = '', bill }) {
    const same = (b) => b.month === month && b.project_id === project_id && b.category === category;
    timeBilling = [...timeBilling.filter((b) => !same(b)), { month, project_id, category, bill }];
    send(() => sb.from('time_billing').upsert({ month, project_id, category, bill }, { onConflict: 'user_id,month,project_id,category' }));
  },
};
