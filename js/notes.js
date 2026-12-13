// Écrans Notes : la liste, et une note ouverte avec ses tâches liées.
// Les tâches affichées ici sont les mêmes objets que dans la to-do : un seul état, partout.

import { $, h } from './ui.js';
import { label } from './dates.js';
import { toISO } from './dates.js';

export function initNotes({ state, store, taskRow, refresh, show }) {
  let current = null; // id de la note ouverte
  let timer = null;
  let dirty = false;

  const tasksOf = (id) => state.tasks.filter((t) => t.note_id === id);
  const byRecent = (a, b) => b.updated_at.localeCompare(a.updated_at);

  // ----- Liste des notes -----

  function renderList() {
    const notes = [...state.notes].sort(byRecent);
    if (!notes.length) {
      $('notes-list').replaceChildren(
        h('div', { class: 'empty' }, h('strong', {}, 'Aucune note'), 'Crée la première avec le bouton + en haut.'),
      );
      return;
    }
    $('notes-list').replaceChildren(
      h('div', { class: 'card' }, notes.map((n) => {
        const tasks = tasksOf(n.id);
        const done = tasks.filter((t) => t.done).length;
        return h('button', { class: 'note-row', onclick: () => open(n.id) },
          h('span', { class: 'title' }, n.title || 'Sans titre'),
          n.body && h('span', { class: 'detail' }, n.body),
          h('span', { class: 'meta' },
            label(toISO(new Date(n.updated_at))),
            tasks.length > 0 && h('span', { class: 'sep' }),
            tasks.length > 0 && h('span', { class: done === tasks.length ? 'all-done' : '' }, `${done}/${tasks.length} tâche${tasks.length > 1 ? 's' : ''}`),
          ),
        );
      })),
    );
  }

  // ----- Une note ouverte -----

  // Le titre et le texte grandissent avec leur contenu, sans barre de défilement interne.
  function grow() {
    for (const el of [$('note-title'), $('note-body')]) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    }
  }

  function open(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    current = id;
    $('note-title').value = note.title;
    $('note-body').value = note.body;
    $('note-saved').textContent = '';
    show('note');
    grow();
    $('note-main').scrollTop = 0;
    if (!note.title && !note.body) $('note-title').focus();
  }

  // Seul le bloc des tâches est redessiné : le texte en cours de saisie n'est jamais touché.
  function renderTasks() {
    if (!current) return;
    const tasks = tasksOf(current).sort((a, b) =>
      Number(a.done) - Number(b.done) || a.created_at.localeCompare(b.created_at));
    const done = tasks.filter((t) => t.done).length;
    $('note-progress').textContent = tasks.length ? `${done}/${tasks.length}` : '';
    $('note-progress').className = tasks.length && done === tasks.length ? 'all-done' : '';
    $('note-tasks').replaceChildren(
      tasks.length
        ? h('div', { class: 'card' }, tasks.map((t) => taskRow(t, { showNote: false, stay: true })))
        : h('div', { class: 'hint' }, 'Pas encore de tâche liée à cette note.'),
    );
  }

  async function save() {
    clearTimeout(timer);
    if (!dirty || !current) return;
    dirty = false;
    const patch = { title: $('note-title').value.replace(/\s+/g, ' ').trim(), body: $('note-body').value };
    const saved = await store.updateNote(current, patch);
    const local = state.notes.find((n) => n.id === current);
    if (local && saved) Object.assign(local, saved);
    $('note-saved').textContent = 'Enregistré';
  }

  function touched() {
    dirty = true;
    $('note-saved').textContent = '';
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  }

  // À appeler avant de quitter l'écran d'une note : enregistre, et jette une note restée vide.
  async function leave() {
    if (state.screen !== 'note' || !current) return;
    await save();
    const note = state.notes.find((n) => n.id === current);
    if (note && !note.title && !note.body.trim() && !tasksOf(current).length) {
      await store.removeNote(current);
    }
    current = null;
    await refresh();
  }

  // ----- Événements -----

  $('note-title').addEventListener('input', () => { grow(); touched(); });
  $('note-body').addEventListener('input', () => { grow(); touched(); });
  $('note-title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('note-body').focus(); }
  });

  $('note-back').addEventListener('click', async () => { await leave(); show('notes'); });

  $('note-new').addEventListener('click', async () => {
    const note = await store.addNote();
    await refresh();
    open(note.id);
  });

  $('note-delete').addEventListener('click', async () => {
    const n = tasksOf(current).length;
    const extra = n ? ` Ses ${n} tâche${n > 1 ? 's' : ''} resteront dans la to-do, sans lien.` : '';
    if (!confirm(`Supprimer cette note ?${extra}`)) return;
    clearTimeout(timer);
    dirty = false;
    await store.removeNote(current);
    current = null;
    await refresh();
    show('notes');
  });

  $('note-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('note-add-input');
    const title = input.value.trim();
    if (!title || !current) return;
    await store.add({ title, note_id: current, domain: 'perso', due: null });
    input.value = '';
    await refresh();
    input.focus();
  });

  // Si on ferme ou met l'app en arrière-plan, on n'attend pas la fin du délai pour enregistrer.
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  return { renderList, renderTasks, open, leave };
}
