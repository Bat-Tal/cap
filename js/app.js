import { store, auth, push, isLocal, DOMAINS } from './store.js';
import { today, addDays, diffDays, fromISO, label, longLabel, shift, timeOf, at } from './dates.js';
import { initSettings } from './settings.js';
import { TASK_RE } from './render.js';
import { confetti, party, surprise, streak, doneDay, winLine } from './fun.js';
import { $, h, CHECK_SVG, HOURGLASS_SVG, NOTE_SVG } from './ui.js';
import { initNotes } from './notes.js';
import { findMarker, stripMarker, domainChoices, dateChoices } from './markers.js';
import { initJobs } from './jobs.js';
import { initTime } from './time.js';
import { initKbd } from './kbd.js';
import { initGraph } from './graph.js';

const domainLabel = (id) => DOMAINS.find((d) => d.id === id)?.label ?? 'Perso';

const state = {
  screen: 'tasks', // home | tasks | agenda | jobs | time | notes | note | settings
  view: 'today', // today | upcoming | all
  domain: 'all',
  tasks: [], // la to-do, sans les rendez-vous
  events: [], // les rendez-vous de l'agenda
  notes: [],
  apps: [], // candidatures
  appNotes: [], // la page de chaque candidature : une note comme les autres, mais absente de l'onglet Notes
  time: { projects: [], entries: [], billing: [] }, // suivi du temps
  archived: [], // pages supprimées, gardées dans la corbeille
  draft: { due: today(), domain: 'perso' },
  editing: null,
  editDomain: 'perso',
};

// Le détail d'une tâche ou d'un rendez-vous, avec ses [[liens]] cliquables (branché une fois les notes prêtes).
let linkify = (text) => text;
let citedIn = () => [];
// Sous une tâche ou un rendez-vous : la note liée, puis les pages citées dans le détail (sans doublon).
// Le détail est coupé à deux lignes : sans ces pastilles, un lien écrit plus loin serait perdu.
function pageChips(note, text) {
  const cited = citedIn(text).filter((c) => !note || c.id !== note.id);
  if (!note && !cited.length) return null;
  const chip = (cls, title, open) => h('button', {
    class: 'note-link' + cls, type: 'button', onclick: (e) => { e.stopPropagation(); open(); },
  }, h('span', { html: NOTE_SVG }), title);
  return h('span', { class: 'note-links' },
    note && chip('', note.title || 'Sans titre', () => notes.open(note.id)),
    cited.map((c) => chip(c.job ? ' to-job' : ' cited', c.title, c.open)));
}
const noteOf = (task) => (task.note_id ? [...state.notes, ...state.appNotes].find((n) => n.id === task.note_id) : null);
// Tâche liée à la page d'une candidature : la société de l'offre, lue sur la candidature (donc toujours à jour).
const companyOf = (task) => {
  const page = noteOf(task);
  return (page?.app_id && state.apps.find((a) => a.id === page.app_id)?.company?.trim()) || '';
};
// La société se glisse dans les métadonnées, juste après le domaine.
const companyMeta = (firm) => (firm ? [h('span', { class: 'sep' }), h('span', { class: 'firm', title: firm }, firm)] : []);

// ---------- Une ligne de tâche (utilisée dans la to-do et dans les notes) ----------

// stay : la ligne reste en place une fois cochée (dans une note), au lieu de partir vers « Terminé ».
// Sous-tâches repliées : tâche par tâche, et retenu sur l'appareil.
const FOLDED_KEY = 'cap.subs.folded';
const folded = new Set((() => { try { return JSON.parse(localStorage.getItem(FOLDED_KEY)) ?? []; } catch { return []; } })());
function toggleFold(id) {
  if (!folded.delete(id)) folded.add(id);
  localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded]));
  // La même tâche peut être affichée à plusieurs endroits (to-do, note, recherche).
  for (const row of document.querySelectorAll('.task')) {
    if (row.dataset.id === id) row.classList.toggle('subs-folded', folded.has(id));
  }
}

// Statut « en cours » : la tâche est commencée, pas finie.
const isDoing = (task) => !task.done && task.status === 'doing';
const doingLast = (a, b) => isDoing(a) - isDoing(b);

async function setDoing(task, on) {
  await store.update(task.id, { status: on ? 'doing' : null });
  toast(on ? 'En cours ⏳' : 'Remise à faire');
  await refresh();
}

const SUB_RE = /^\s*\[( |x|X)?\]\s+(.+)$/;

async function toggleSub(task, index, btn) {
  const lines = (task.notes ?? '').split('\n');
  const done = /\[[xX]\]/.test(lines[index].match(/^\s*\[[ xX]?\]/)[0]);
  lines[index] = lines[index].replace(/\[[ xX]?\]/, done ? '[ ]' : '[x]');
  if (!done && btn) {
    const r = btn.getBoundingClientRect();
    confetti(r.left + 9, r.top + r.height / 2, 8, 40);
  }
  await store.update(task.id, { notes: lines.join('\n') });
  await refresh();
}

// Le titre d'une sous-tâche devient un champ : Entrée ou un clic ailleurs enregistre, Échap annule,
// un titre vidé retire la sous-tâche.
function editSub(task, sub, span) {
  const input = h('input', { type: 'text', class: 'sub-input', value: sub.title, 'aria-label': 'Sous-tâche', autocomplete: 'off' });
  let over = false;
  const finish = async (save) => {
    if (over) return;
    over = true;
    const title = input.value.replace(/\s+/g, ' ').trim();
    if (!save || title === sub.title) return input.replaceWith(span);
    const lines = (task.notes ?? '').split('\n');
    if (title) lines[sub.i] = lines[sub.i].match(/^\s*\[[ xX]?\]\s+/)[0] + title;
    else lines.splice(sub.i, 1);
    await store.update(task.id, { notes: lines.join('\n') });
    await refresh();
  };
  input.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    // Entrée enregistre et ouvre la sous-tâche suivante, comme une liste qui continue.
    if (e.key === 'Enter') { e.preventDefault(); const keep = !!input.value.trim(); await finish(true); if (keep) newSub(task.id, sub.i + 1); }
    else if (e.key === 'Escape') finish(false);
    else if (e.key === 'Tab' && e.shiftKey) {
      // Maj+Tab : la sous-tâche sort de la tâche et devient une tâche de la page, sur la ligne d'après.
      e.preventDefault();
      if (over) return;
      over = true;
      const title = input.value.replace(/\s+/g, ' ').trim();
      const lines = (task.notes ?? '').split('\n');
      lines.splice(sub.i, 1);
      await store.update(task.id, { notes: lines.join('\n') });
      await refresh();
      notes.lineAfterTask(task.title, `[ ] ${title}`);
    }
    else if (e.key === 'Backspace' && input.selectionStart === 0 && input.selectionEnd === 0) {
      // Retour arrière au début du titre : le rond s'en va, la sous-tâche devient une ligne du détail,
      // comme une tâche redevient une ligne ordinaire.
      e.preventDefault();
      if (over) return;
      over = true;
      const title = input.value.replace(/\s+/g, ' ').trim();
      const lines = (task.notes ?? '').split('\n');
      lines.splice(sub.i, 1);
      const detail = lines.filter((l) => !SUB_RE.test(l)).join('\n').trim();
      const notes = [detail, title, ...lines.filter((l) => SUB_RE.test(l))].filter(Boolean).join('\n');
      await store.update(task.id, { notes });
      await refresh();
      openDetail(task.id, title.length);
    }
  });
  input.addEventListener('blur', () => finish(true));
  span.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

// Une sous-tâche vide à remplir, glissée dans la tâche à la ligne « at » de son détail.
// Entrée l'enregistre et ouvre la suivante ; laissée vide, elle disparaît.
function newSub(taskId, at) {
  const row = document.querySelector(`#note-view .task[data-id="${taskId}"]`);
  const task = [...state.tasks, ...state.events].find((t) => t.id === taskId);
  if (!row || !task) return;
  const lines = task.notes ? task.notes.split('\n') : [];
  at = Math.min(at, lines.length);
  let box = row.querySelector('.subs');
  if (!box) row.querySelector('.body').append(box = h('div', { class: 'subs' }));
  const input = h('input', { type: 'text', class: 'sub-input', placeholder: 'Sous-tâche', 'aria-label': 'Nouvelle sous-tâche', autocomplete: 'off' });
  const el = h('div', { class: 'sub', onclick: (e) => e.stopPropagation() }, h('span', { class: 'sub-check' }, h('i')), input);
  box.insertBefore(el, box.children[lines.slice(0, at).filter((l) => SUB_RE.test(l)).length] ?? null);
  let over = false;
  const finish = async (again) => {
    if (over) return;
    over = true;
    const title = input.value.replace(/\s+/g, ' ').trim();
    if (!title) return el.remove();
    lines.splice(at, 0, `[ ] ${title}`);
    await store.update(task.id, { notes: lines.join('\n') });
    await refresh();
    if (again) newSub(taskId, at + 1);
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    // Entrée sur une sous-tâche laissée vide arrête la liste : une ligne ordinaire s'ouvre sous la tâche.
    // Maj+Tab ressort d'un cran : la suite s'écrit comme une tâche de la page.
    if ((e.key === 'Enter' && !input.value.trim()) || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      if (over) return;
      over = true;
      const title = input.value.replace(/\s+/g, ' ').trim();
      el.remove();
      notes.lineAfterTask(task.title, e.key === 'Tab' ? `[ ] ${title}` : '');
    }
    else if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { over = true; el.remove(); }
    // Retour arrière sur une sous-tâche encore vide : le rond s'en va, on écrit dans le détail.
    else if (e.key === 'Backspace' && !input.value) { e.preventDefault(); over = true; el.remove(); openDetail(taskId, 0, true); }
  });
  input.addEventListener('blur', () => finish(false));
  input.focus();
}

// Ouvre en écriture le détail d'une tâche posée dans une page, curseur à « fromEnd » caractères de la fin.
// Sans détail encore, une zone vide s'ouvre au-dessus des sous-tâches ; « fresh » commence une nouvelle ligne.
function openDetail(taskId, fromEnd = 0, fresh = false) {
  const row = document.querySelector(`#note-view .task[data-id="${taskId}"]`);
  const task = [...state.tasks, ...state.events].find((t) => t.id === taskId);
  if (!row || !task) return;
  const text = (task.notes ?? '').split('\n').filter((l) => !SUB_RE.test(l)).join('\n').trim();
  let el = row.querySelector('.inline-detail');
  if (!el) {
    el = h('div', { class: 'detail inline-detail' });
    const body = row.querySelector('.body');
    body.insertBefore(el, body.querySelector('.subs'));
  }
  editDetail(task, text, el, fromEnd, fresh && !!text);
}

// Le détail d'une tâche devient une zone de saisie où Entrée va à la ligne : un clic ailleurs
// enregistre, Échap annule. Les sous-tâches ne bougent pas.
function editDetail(task, text, el, fromEnd = 0, fresh = false) {
  const area = h('textarea', { class: 'detail-input', rows: String(Math.max(1, text.split('\n').length)), 'aria-label': 'Détail de la tâche' });
  area.value = text + (fresh ? '\n' : '');
  area.rows = Math.max(1, area.value.split('\n').length);
  let over = false;
  const finish = async (save) => {
    if (over) return;
    over = true;
    const next = area.value.trim();
    if (!save || next === text) { area.replaceWith(el); if (!text) el.remove(); return; }
    const kept = (task.notes ?? '').split('\n').filter((l) => SUB_RE.test(l));
    await store.update(task.id, { notes: [next, ...kept].filter(Boolean).join('\n') });
    await refresh();
  };
  area.addEventListener('click', (e) => e.stopPropagation());
  area.addEventListener('input', async () => {
    area.rows = Math.max(1, area.value.split('\n').length);
    // « [] » tapé en début de ligne : la ligne quitte le détail et devient tout de suite une sous-tâche
    // avec son rond, où la saisie continue.
    const v = area.value;
    const c = area.selectionStart;
    const from = v.lastIndexOf('\n', c - 1) + 1;
    const to = v.indexOf('\n', c) < 0 ? v.length : v.indexOf('\n', c);
    const m = v.slice(from, to).match(/^\s*\[ ?\]\s?(.*)$/);
    if (!m || over) return;
    over = true;
    const title = m[1].replace(/\s+/g, ' ').trim();
    const detail = (v.slice(0, from) + v.slice(Math.min(v.length, to + 1))).trim();
    const kept = (task.notes ?? '').split('\n').filter((l) => SUB_RE.test(l));
    if (title) kept.push(`[ ] ${title}`);
    const notes = [detail, ...kept].filter(Boolean).join('\n');
    if (notes !== (task.notes ?? '')) await store.update(task.id, { notes });
    await refresh();
    if (!title) return newSub(task.id, Infinity);
    const made = [...document.querySelectorAll(`#note-view .task[data-id="${task.id}"] .sub`)].pop();
    made?.click();
    const input = made?.querySelector('.sub-input');
    input?.setSelectionRange(0, 0);
  });
  area.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return finish(false);
    // Sortir du détail au clavier : Entrée sur une dernière ligne restée vide ouvre une ligne ordinaire
    // sous la tâche ; Maj+Tab y emmène la ligne en cours.
    const v = area.value;
    const c = area.selectionStart;
    const from = v.lastIndexOf('\n', c - 1) + 1;
    const to = v.indexOf('\n', c) < 0 ? v.length : v.indexOf('\n', c);
    const out = e.key === 'Tab' && e.shiftKey;
    const stop = e.key === 'Enter' && !e.shiftKey && c === v.length && !v.slice(from).trim();
    if (!out && !stop) return;
    e.preventDefault();
    if (over) return;
    const moved = out ? v.slice(from, to).trim() : '';
    area.value = (v.slice(0, from) + v.slice(Math.min(v.length, to + (out ? 1 : 0)))).trim();
    finish(true).then(() => notes.lineAfterTask(task.title, moved));
  });
  area.addEventListener('blur', () => finish(true));
  el.replaceWith(area);
  area.focus();
  const at = Math.max(0, area.value.length - fromEnd);
  area.setSelectionRange(at, at);
}

// inline : version dépouillée, posée dans le texte d'une note (le rond suffit à dire que c'est une tâche).
function taskRow(task, { showDate = true, showNote = true, stay = false, inline = false } = {}) {
  const late = !task.done && task.due && task.due < today();
  const note = showNote ? noteOf(task) : null;
  // Tâche d'une candidature : la société s'affiche avec le domaine (sauf dans la page de l'offre, qui la donne déjà en en-tête).
  const firm = showNote ? companyOf(task) : '';
  // Dans le détail d'une tâche, une ligne « [ ] … » est une sous-tâche à cocher ; le reste est du texte.
  const lines = (task.notes ?? '').split('\n');
  const subs = lines.map((l, i) => {
    const m = l.match(SUB_RE);
    return m && { i, done: /x/i.test(m[1] ?? ''), title: m[2] };
  }).filter(Boolean);
  const text = lines.filter((l) => !SUB_RE.test(l)).join('\n').trim();
  const subsDone = subs.filter((s) => s.done).length;
  const meta = [
    h('span', { class: 'dot ' + task.domain }),
    domainLabel(task.domain),
    ...companyMeta(firm),
    // Un rendez-vous placé dans une page : son heure, comme dans l'agenda.
    isEvent(task) && task.start_time && h('span', { class: 'sep' }),
    isEvent(task) && task.start_time && h('strong', { class: 'event-time' }, hourLabel(task.start_time)),
    (task.done ? doneDay(task) : showDate && task.due) && h('span', { class: 'sep' }),
    // Tâche cochée : on montre le jour où elle a été faite, plus son échéance.
    task.done
      ? doneDay(task) && h('span', {}, 'Fait ' + label(doneDay(task)).toLowerCase())
      : showDate && task.due && h('span', { class: late ? 'late' : '' }, label(task.due)),
    !task.done && task.remind_at && h('span', { class: 'bell' }, '🔔 ' + timeOf(task.remind_at)),
    !task.done && task.repeat && h('span', { class: 'bell', title: 'Se répète' }, '↻'),
    // Le compteur replie ou déplie les sous-tâches de cette tâche seulement.
    subs.length > 0 && h('span', {
      class: 'subs-toggle' + (subsDone === subs.length ? ' all-done' : ''),
      role: 'button', tabindex: '0', title: 'Replier ou déplier les sous-tâches',
      onclick: (e) => { e.stopPropagation(); toggleFold(task.id); },
    }, `${subsDone}/${subs.length}`),
  ].filter(Boolean);
  const doing = isDoing(task);
  // Appui long (ou clic droit) sur le rond : la tâche passe « en cours », ou en revient.
  let timer = null;
  let held = false;
  const hold = () => { held = true; navigator.vibrate?.(15); setDoing(task, !doing); };
  return h('div', {
    class: 'task' + (isEvent(task) ? ' is-rdv' : '') + (task.done ? ' done' : '') + (doing ? ' doing' : '') + (inline ? ' inline' : '') + (folded.has(task.id) ? ' subs-folded' : ''),
    'data-id': task.id,
  },
    h('button', {
      class: 'check',
      'aria-label': task.done ? 'Marquer comme à faire' : 'Marquer comme fait',
      title: task.done ? '' : 'Clic : fait. Appui long ou clic droit : en cours.',
      onpointerdown: () => { held = false; if (!task.done) timer = setTimeout(hold, 450); },
      onpointerup: () => clearTimeout(timer),
      onpointerleave: () => clearTimeout(timer),
      onpointercancel: () => clearTimeout(timer),
      oncontextmenu: (e) => { e.preventDefault(); clearTimeout(timer); if (!held && !task.done) hold(); },
      onclick: (e) => { e.stopPropagation(); if (held) { held = false; return; } toggle(task, e.currentTarget, stay); },
    }, h('i', { html: doing ? HOURGLASS_SVG : CHECK_SVG })),
    // Dans le texte d'une note, toucher le titre rouvre la ligne en écriture : la fiche passe par le bouton « ⋯ ».
    h('div', inline ? { class: 'body' } : {
      class: 'body', role: 'button', tabindex: '0',
      onclick: (e) => { e.stopPropagation(); openSheet(task); },
      onkeydown: (e) => { if (e.key === 'Enter') openSheet(task); },
    },
      h('span', { class: 'title' }, linkify(task.title)), // un [[lien]] dans le titre s'affiche et se suit, comme dans le détail
      !inline && text && h('span', { class: 'detail' }, linkify(text)),
      meta.length > 0 && h('span', { class: 'meta' }, meta),
      inline && h('button', {
        type: 'button', class: 'task-more', 'aria-label': 'Ouvrir la fiche de la tâche', title: 'Ouvrir la fiche',
        onclick: (e) => { e.stopPropagation(); openSheet(task); },
      }, '⋯'),
      // Dans une page, le détail s'affiche sous la tâche et se réécrit sur place.
      inline && text && h('div', { class: 'detail inline-detail', title: 'Cliquer pour modifier', onclick: (e) => { e.stopPropagation(); editDetail(task, text, e.currentTarget); } }, linkify(text)),
      subs.length > 0 && h('div', { class: 'subs' }, subs.map((s) => (inline
        // Dans une page : le rond coche, le titre se réécrit sur place, comme pour la tâche.
        ? h('div', {
          class: 'sub' + (s.done ? ' done' : ''),
          // Toute la ligne ouvre l'écriture, pas seulement les lettres du titre.
          onclick: (e) => {
            e.stopPropagation();
            const span = e.currentTarget.querySelector('.sub-title');
            if (span && !e.target.closest('.sub-check')) editSub(task, s, span);
          },
        },
          h('button', {
            type: 'button', class: 'sub-check', 'aria-label': (s.done ? 'Décocher : ' : 'Cocher : ') + s.title,
            onclick: (e) => toggleSub(task, s.i, e.currentTarget.parentNode),
          }, h('i', { html: CHECK_SVG })),
          h('span', { class: 'sub-title', title: 'Cliquer pour modifier' }, s.title))
        : h('button', {
          type: 'button', class: 'sub' + (s.done ? ' done' : ''),
          'aria-label': (s.done ? 'Décocher : ' : 'Cocher : ') + s.title,
          onclick: (e) => { e.stopPropagation(); toggleSub(task, s.i, e.currentTarget); },
        }, h('i', { html: CHECK_SVG }), h('span', {}, s.title))))),
      !inline && pageChips(note, text),
    ),
  );
}

// ---------- Agenda : les rendez-vous, à part de la to-do ----------

const isEvent = (x) => x.kind === 'rdv';
const byWhen = (a, b) =>
  (a.due ?? '9999').localeCompare(b.due ?? '9999')
  || (a.start_time ?? '').localeCompare(b.start_time ?? '')
  || a.created_at.localeCompare(b.created_at);
const upcomingEvents = () => state.events.filter((x) => !x.done && (!x.due || x.due >= today())).sort(byWhen);

// « 09:00 » s'affiche « 9h00 ».
const hourLabel = (t) => (t ? `${Number(t.slice(0, 2))}h${t.slice(3, 5)}` : '');
const fmtDow = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const fmtMon = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// La petite page de calendrier à gauche d'un rendez-vous.
function dateBadge(iso) {
  if (!iso) return h('span', { class: 'cal empty-cal' }, h('b', {}, '?'));
  const d = fromISO(iso);
  return h('span', { class: 'cal' },
    h('small', {}, fmtDow.format(d).replace('.', '')),
    h('b', {}, String(d.getDate())),
    h('small', {}, fmtMon.format(d).replace('.', '')));
}

// compact : version courte pour le widget de l'accueil.
function eventRow(ev, { compact = false, showNote = true } = {}) {
  const note = showNote ? noteOf(ev) : null;
  const firm = companyOf(ev);
  const n = ev.due ? diffDays(ev.due, today()) : null;
  const soon = ev.done || n == null || n < 0 ? '' : n === 0 ? "Aujourd'hui" : n === 1 ? 'Demain' : `J-${n}`;
  const text = (ev.notes ?? '').replace(/^\s*\[[ xX]?\]\s+/gm, '• ').trim();
  const meta = [
    ev.start_time && h('strong', { class: 'event-time' }, hourLabel(ev.start_time)),
    h('span', { class: 'dot ' + ev.domain }),
    // Sur l'accueil la place manque : la pastille de couleur dit le domaine, la société prend sa place.
    ...(compact && firm ? [h('span', { class: 'firm', title: firm }, firm)] : [domainLabel(ev.domain), ...companyMeta(firm)]),
    !ev.done && ev.remind_at && h('span', { class: 'bell' }, '🔔 ' + timeOf(ev.remind_at)),
  ].filter(Boolean);
  return h('div', {
    class: 'event' + (ev.done ? ' past' : '') + (n === 0 && !ev.done ? ' now' : '') + (compact ? ' compact' : ''),
    role: 'button', tabindex: '0',
    onclick: () => openSheet(ev),
    onkeydown: (e) => { if (e.key === 'Enter') openSheet(ev); },
  },
    dateBadge(ev.due),
    h('div', { class: 'event-body' },
      h('span', { class: 'title' }, linkify(ev.title)),
      h('span', { class: 'meta' }, meta),
      !compact && text && h('span', { class: 'detail' }, linkify(text)),
      !compact && pageChips(note, text),
    ),
    soon && h('span', { class: 'soon' }, soon),
    // Le rendez-vous a eu lieu : un toucher le range dans « Passés » et le retire de l'accueil.
    h('button', {
      type: 'button', class: 'event-done' + (ev.done ? ' on' : ''),
      'aria-label': ev.done ? 'Remettre à venir' : 'Marquer comme fait', title: ev.done ? 'Remettre à venir' : "C'est fait",
      onclick: (e) => { e.stopPropagation(); toggle(ev, e.currentTarget); },
    }, h('i', { html: CHECK_SVG })),
  );
}

const newEvent = () => openSheet({ kind: 'rdv', title: '', domain: state.domain === 'all' ? 'perso' : state.domain, due: today(), notes: '' });

function renderAgenda() {
  const next = upcomingEvents();
  const past = state.events.filter((x) => !next.includes(x)).sort((a, b) => byWhen(b, a));
  const nodes = [];
  // Un groupe par mois.
  const months = new Map();
  for (const ev of next) {
    const key = ev.due ? ev.due.slice(0, 7) : '';
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(ev);
  }
  for (const [key, list] of months) {
    nodes.push(h('div', { class: 'group-title' }, key ? capital(fmtMonth.format(fromISO(key + '-01'))) : 'Sans date'));
    nodes.push(h('div', { class: 'card' }, list.map((ev) => eventRow(ev))));
  }
  if (!next.length) {
    nodes.push(h('div', { class: 'empty' }, h('span', { class: 'big' }, '📅'), h('strong', {}, 'Aucun rendez-vous à venir'), 'Ajoute le prochain avec le bouton +.'));
  }
  if (past.length) {
    nodes.push(h('details', { class: 'done-group' },
      h('summary', {}, `Passés (${past.length})`),
      h('div', { class: 'card' }, past.map((ev) => eventRow(ev)))));
  }
  const wasOpen = $('agenda').querySelector('details.done-group')?.open;
  $('agenda').replaceChildren(...nodes);
  if (wasOpen) $('agenda').querySelector('details.done-group')?.setAttribute('open', '');
  $('agenda-sub').textContent = next.length ? `${next.length} à venir` : '';
}

// ---------- Écran Tâches ----------

function group(title, tasks, opts = {}) {
  if (!tasks.length) return [];
  return [
    h('div', { class: 'group-title' + (opts.late ? ' late' : '') }, title),
    h('div', { class: 'card' }, tasks.map((t) => taskRow(t, opts))),
  ];
}

const byDue = (a, b) =>
  (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.created_at.localeCompare(b.created_at);

function renderTasks() {
  const t = today();
  const inDomain = state.tasks.filter((x) => state.domain === 'all' || x.domain === state.domain);
  const open = inDomain.filter((x) => !x.done).sort(byDue);
  const late = open.filter((x) => x.due && x.due < t);
  const todays = open.filter((x) => x.due === t);
  const future = open.filter((x) => x.due && x.due > t);
  const undated = open.filter((x) => !x.due);
  const doneToday = inDomain
    .filter((x) => doneDay(x) === t)
    .sort((a, b) => b.done_at.localeCompare(a.done_at));
  const doneAll = inDomain.filter((x) => x.done).sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''));

  const nodes = [];
  let title = "Aujourd'hui";
  let sub = longLabel(t);
  let done = doneToday;
  let empty = ["Rien pour aujourd'hui", 'Profite, ou ajoute une tâche ci-dessous.'];

  // Les tâches en cours quittent « En retard » et « Aujourd'hui » pour un groupe à part, tout en bas.
  const started = [...late, ...todays].filter(isDoing);
  const lateTodo = late.filter((x) => !isDoing(x));
  const todaysTodo = todays.filter((x) => !isDoing(x));
  future.sort(doingLast);
  undated.sort(doingLast);

  if (state.view === 'today') {
    nodes.push(...group('En retard', lateTodo, { late: true }));
    nodes.push(...group("Aujourd'hui", todaysTodo, { showDate: false }));
    nodes.push(...group('En cours', started));
    const n = late.length + todays.length;
    if (n) sub += ` · ${n} à faire`;
  } else if (state.view === 'upcoming') {
    title = 'À venir';
    sub = future.length ? `${future.length} tâche${future.length > 1 ? 's' : ''}` : '';
    done = [];
    empty = ['Rien de prévu', "Les tâches datées après aujourd'hui apparaîtront ici."];
    const days = new Map();
    for (const x of future) {
      if (!days.has(x.due)) days.set(x.due, []);
      days.get(x.due).push(x);
    }
    for (const [day, list] of days) {
      const head = day === addDays(t, 1) ? 'Demain' : longLabel(day);
      nodes.push(...group(head, list, { showDate: false }));
    }
  } else {
    title = 'Tout';
    sub = `${open.length} à faire`;
    done = doneAll;
    empty = ['Aucune tâche', 'Ajoute la première ci-dessous.'];
    nodes.push(...group('En retard', lateTodo, { late: true }));
    nodes.push(...group("Aujourd'hui", todaysTodo, { showDate: false }));
    nodes.push(...group('En cours', started));
    nodes.push(...group('À venir', future));
    nodes.push(...group('Sans date', undated));
  }

  if (!nodes.length) {
    const won = state.view === 'today' && doneToday.length > 0;
    nodes.push(won
      ? h('div', { class: 'empty party' }, h('span', { class: 'big' }, '🎉'), h('strong', {}, 'Journée bouclée !'), winLine())
      : h('div', { class: 'empty' }, h('strong', {}, empty[0]), empty[1]));
  }
  if (done.length) {
    nodes.push(
      h('details', { class: 'done-group' },
        h('summary', {}, `Terminé (${done.length})`),
        h('div', { class: 'card' }, done.map((x) => taskRow(x))),
      ),
    );
  }

  // On garde l'état ouvert/fermé de la section « Terminé » d'un rendu à l'autre.
  const wasOpen = $('list').querySelector('details.done-group')?.open;
  $('list').replaceChildren(...nodes);
  if (wasOpen) $('list').querySelector('details.done-group')?.setAttribute('open', '');

  $('view-title').textContent = title;
  $('view-sub').textContent = sub;
  for (const b of $('segments').children) b.classList.toggle('on', b.dataset.view === state.view);
  renderFilter();
  renderScore();
}

function domainChips(selected, onPick, withAll) {
  const chips = [];
  if (withAll) {
    chips.push(h('button', { type: 'button', class: 'chip' + (selected === 'all' ? ' on' : ''), onclick: () => onPick('all') }, 'Tous'));
  }
  for (const d of DOMAINS) {
    chips.push(
      h('button', { type: 'button', class: 'chip' + (selected === d.id ? ' on' : ''), onclick: () => onPick(d.id) },
        h('span', { class: 'dot ' + d.id }), d.label),
    );
  }
  return chips;
}

function renderFilter() {
  $('domain-filter').replaceChildren(
    ...domainChips(state.domain, (id) => {
      state.domain = id;
      if (id !== 'all') state.draft.domain = id;
      renderTasks();
      renderAddOptions();
    }, true),
  );
}

// Anneau du jour (tous domaines confondus) et série de jours.
function renderScore() {
  const t = today();
  const left = leftToday();
  const done = state.tasks.filter((x) => doneDay(x) === t).length;
  const total = left + done;
  const C = 100.53;
  $('ring-fg').style.strokeDashoffset = String(C * (1 - (total ? done / total : 0)));
  $('ring').classList.toggle('full', total > 0 && left === 0);
  $('ring-text').textContent = total ? `${done}/${total}` : '';
  $('ring').setAttribute('aria-label', total
    ? `${done} tâche${done > 1 ? 's' : ''} sur ${total} faite${done > 1 ? 's' : ''} aujourd'hui`
    : "Rien de prévu aujourd'hui");
  const n = streak(state.tasks);
  $('streak').hidden = n < 2;
  $('streak').textContent = `🔥 ${n} jours`;
  $('streak').title = `${n} jours d'affilée avec au moins une tâche terminée`;
}

const leftToday = () => state.tasks.filter((x) => !x.done && x.due && x.due <= today()).length;

// ---------- Navigation et rafraîchissement ----------

// L'historique du navigateur suit les écrans : le geste « retour » (swipe depuis le bord sur iPhone,
// bouton Précédent ailleurs) ramène à l'écran ou à la note d'avant.
let restoring = false;

function remember(screen) {
  if (restoring) return;
  const next = { screen, note: screen === 'note' ? notes.current() : null };
  const now = history.state;
  if (now && now.screen === next.screen && now.note === next.note) return;
  history[now ? 'pushState' : 'replaceState'](next, '');
}

window.addEventListener('popstate', async (e) => {
  const s = e.state;
  if (!s || state.screen === 'login') return;
  restoring = true;
  try {
    if ($('sheet').open) $('sheet').close();
    await notes.leave();
    if (s.screen !== 'note') show(s.screen);
    else if (!notes.open(s.note)) show('notes');
  } finally {
    restoring = false;
  }
});

// La carte des notes ; une note ouverte depuis la carte s'affiche à côté d'elle, tout autre écran la referme.
let graph = null;
function show(screen) {
  state.screen = screen;
  if (screen !== 'note') graph?.close();
  for (const s of ['login', 'home', 'tasks', 'agenda', 'jobs', 'time', 'notes', 'note', 'settings']) $('screen-' + s).hidden = s !== screen;
  $('tabbar').hidden = screen === 'login';
  if (screen === 'login') return;
  remember(screen);
  for (const b of $('tabbar').children) {
    // La page d'une candidature fait partie de l'onglet Candidatures.
    b.classList.toggle('on', b.dataset.screen === (screen === 'note' ? (notes.inJobs() ? 'jobs' : 'notes') : screen));
  }
  renderScreen();
}

// Accueil (PC) : les tâches du jour, puis les notes favorites et vues récemment.
// Le titre de chaque section ouvre l'onglet correspondant.
const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;

function renderHome() {
  const t = today();
  const due = state.tasks.filter((x) => !x.done && x.due && x.due <= t).sort((a, b) => doingLast(a, b) || a.due.localeCompare(b.due));
  const { favs, recents } = notes.home();
  const grid = (list, star) => h('div', { class: 'home-grid' }, list.map((n) =>
    h('button', { class: 'home-note card', onclick: () => notes.open(n.id) },
      h('span', { class: 'tree-icon page', html: NOTE_SVG }),
      h('span', { class: 'tree-name' }, n.title || 'Sans titre'),
      star && h('span', { class: 'star' }, '★'),
    )));
  // Widget agenda : les prochains rendez-vous, à côté des tâches du jour.
  const next = upcomingEvents();
  const widget = h('aside', { class: 'widget card' },
    h('button', { class: 'widget-title', onclick: () => show('agenda') }, '📅 Agenda', h('span', { class: 'go' }, '›')),
    next.length
      ? next.slice(0, 4).map((ev) => eventRow(ev, { compact: true }))
      : h('p', { class: 'hint' }, 'Aucun rendez-vous à venir.'),
    next.length > 4 && h('button', { class: 'widget-more', onclick: () => show('agenda') }, `+ ${next.length - 4} de plus`),
    h('button', { class: 'widget-more add', onclick: newEvent }, '+ Nouveau rendez-vous'),
  );
  $('home').replaceChildren(...[
    h('div', { class: 'home-cols' },
      h('div', { class: 'home-main' },
        h('button', { class: 'home-title', onclick: () => show('tasks') }, "Aujourd'hui", h('span', { class: 'go' }, '›')),
        due.length
          ? h('div', { class: 'card' }, due.map((x) => taskRow(x)))
          : h('p', { class: 'hint' }, "Rien à faire aujourd'hui 🎉")),
      h('div', { class: 'home-side' }, widget, jobs.homeWidget({ goJobs: () => show('jobs') }))),
    h('hr', { class: 'home-sep' }),
    h('button', { class: 'home-title', onclick: () => show('notes') }, 'Notes', h('span', { class: 'go' }, '›')),
    favs.length > 0 && h('div', { class: 'group-title' }, 'Favorites'),
    favs.length > 0 && grid(favs, true),
    recents.length > 0 && h('div', { class: 'group-title' }, 'Vues récemment'),
    recents.length > 0 && grid(recents, false),
    !favs.length && !recents.length && h('p', { class: 'hint' }, "Les notes que tu ouvres apparaîtront ici. L'étoile en haut d'une note la garde en favorite."),
  ].filter(Boolean));
}

function renderScreen() {
  if (state.screen === 'tasks') renderTasks();
  else if (state.screen === 'home') renderHome();
  else if (state.screen === 'agenda') renderAgenda();
  else if (state.screen === 'jobs') jobs.render();
  else if (state.screen === 'time') time.render();
  else if (state.screen === 'notes') notes.renderList();
  else if (state.screen === 'settings') settings.render();
  else notes.renderTasks();
  renderSearch();
}

// ---------- Recherche (accueil, tâches, notes) : cherche à la fois dans les notes et dans les tâches ----------

const SEARCH_SCREENS = ['home', 'tasks', 'notes'];
const SEARCH_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2.200" fill="none"/><path d="M16 16l4.500 4.500" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>';
// Sans accents ni majuscules : « chomage » trouve « Chômage ».
const plain = (s) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function setQuery(q) {
  state.query = q;
  for (const s of SEARCH_SCREENS) {
    const input = $('search-' + s);
    if (input.value !== q) input.value = q;
    input.parentElement.classList.toggle('filled', !!q);
  }
  renderSearch();
}

function setupSearch() {
  for (const s of SEARCH_SCREENS) {
    const screen = $('screen-' + s);
    const main = screen.querySelector('main');
    const input = h('input', {
      id: 'search-' + s, type: 'search', placeholder: 'Chercher une note, une tâche, une candidature', enterkeyhint: 'search',
      autocomplete: 'off', 'aria-label': 'Chercher une note, une tâche ou une candidature',
      oninput: (e) => setQuery(e.target.value),
      onkeydown: (e) => { if (e.key === 'Escape') setQuery(''); },
    });
    screen.querySelector('.top-row').after(h('div', { class: 'search' },
      h('span', { class: 'search-icon', html: SEARCH_SVG }),
      input,
      h('button', { type: 'button', class: 'search-clear', 'aria-label': 'Effacer la recherche', onclick: () => { setQuery(''); input.focus(); } }, '✕'),
    ));
    main.before(h('main', { class: 'search-results', id: 'results-' + s, hidden: true }));
  }
}

// Un extrait du texte autour du mot trouvé.
function snippet(text, q) {
  const at = plain(text).indexOf(q);
  if (at < 0) return '';
  const from = Math.max(0, at - 40);
  const cut = text.slice(from, at + q.length + 80).replace(/\[\[|\]\]|^#+\s*|\*\*/gm, '').replace(/\s+/g, ' ').trim();
  return (from > 0 ? '… ' : '') + cut + (at + q.length + 80 < text.length ? ' …' : '');
}

function renderSearch() {
  const q = plain(state.query ?? '').trim();
  for (const s of SEARCH_SCREENS) {
    const on = !!q && s === state.screen;
    const screen = $('screen-' + s);
    $('results-' + s).hidden = !on;
    screen.querySelector('main:not(.search-results)').hidden = on;
    screen.classList.toggle('searching', on);
  }
  if (!q || !SEARCH_SCREENS.includes(state.screen)) return;

  const foundNotes = state.notes
    .map((n) => ({ n, inTitle: plain(n.title).includes(q), inBody: plain(n.body).includes(q) }))
    .filter((x) => x.inTitle || x.inBody)
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || (a.n.title || '').localeCompare(b.n.title || '', 'fr', { numeric: true }));
  const foundTasks = state.tasks
    .filter((t) => plain(t.title).includes(q) || plain(t.notes).includes(q))
    .sort((a, b) => Number(a.done) - Number(b.done) || byDue(a, b));

  const foundEvents = state.events
    .filter((t) => plain(t.title).includes(q) || plain(t.notes).includes(q))
    .sort((a, b) => Number(a.done) - Number(b.done) || byWhen(a, b));

  // Les candidatures : par société, intitulé, lieu, ou par le texte de leur page.
  const foundApps = state.apps
    .map((a) => {
      const page = state.appNotes.find((n) => n.app_id === a.id);
      const inTitle = plain([a.company, a.title, a.location].filter(Boolean).join(' ')).includes(q);
      const text = [page?.body ?? a.notes, a.why].filter(Boolean).join('\n');
      return { a, inTitle, text, inBody: plain(text).includes(q) };
    })
    .filter((x) => x.inTitle || x.inBody)
    .sort((x, y) => Number(!!x.a.closed) - Number(!!y.a.closed) || Number(y.inTitle) - Number(x.inTitle)
      || (x.a.company || x.a.title || '').localeCompare(y.a.company || y.a.title || '', 'fr', { numeric: true }));

  const nodes = [];
  if (foundEvents.length) {
    nodes.push(h('div', { class: 'group-title' }, `Rendez-vous (${foundEvents.length})`));
    nodes.push(h('div', { class: 'card' }, foundEvents.map((ev) => eventRow(ev))));
  }
  // Dans l'ordre : ce qui reste à faire, les candidatures, les notes, et tout en bas ce qui est déjà fait.
  const openTasks = foundTasks.filter((t) => !t.done);
  const doneTasks = foundTasks.filter((t) => t.done);
  if (openTasks.length) {
    nodes.push(h('div', { class: 'group-title' }, `À faire (${openTasks.length})`));
    nodes.push(h('div', { class: 'card' }, openTasks.map((t) => taskRow(t))));
  }
  if (foundApps.length) {
    nodes.push(h('div', { class: 'group-title' }, `Candidatures (${foundApps.length})`));
    nodes.push(h('div', { class: 'card' }, foundApps.map(({ a, inTitle, text }) =>
      h('button', { type: 'button', class: 'found-note found-app' + (a.closed ? ' closed' : ''), onclick: () => jobs.openPage(a) },
        h('span', { class: 'found-app-dot' }),
        h('span', { class: 'found-text' },
          h('strong', {}, [a.company, a.title].filter(Boolean).join(' · ') || 'Candidature'),
          h('small', {}, inTitle ? [a.location, a.closed && 'clôturée'].filter(Boolean).join(' · ') : snippet(text, q)))))));
  }
  if (foundNotes.length) {
    nodes.push(h('div', { class: 'group-title' }, `Notes (${foundNotes.length})`));
    nodes.push(h('div', { class: 'card' }, foundNotes.map(({ n, inTitle }) =>
      h('button', { type: 'button', class: 'found-note', onclick: () => notes.open(n.id) },
        h('span', { class: 'tree-icon page', html: NOTE_SVG }),
        h('span', { class: 'found-text' },
          h('strong', {}, n.title || 'Sans titre'),
          // Page rangée sous une candidature : absente de l'arbre des notes, on dit d'où elle vient.
          ((app) => app && h('small', { class: 'found-from' }, '💼 ' + appLabel(app)))(
            state.apps.find((a) => a.id === state.appNotes.find((p) => p.id === n.parent_id)?.app_id)),
          !inTitle && h('small', {}, snippet(n.body, q)))))));
  }
  if (doneTasks.length) {
    nodes.push(h('div', { class: 'group-title' }, `Tâches terminées (${doneTasks.length})`));
    nodes.push(h('div', { class: 'card' }, doneTasks.map((t) => taskRow(t))));
  }
  if (!nodes.length) nodes.push(h('div', { class: 'empty' }, h('strong', {}, 'Rien trouvé'), `Aucune note, tâche, candidature ni rendez-vous ne contient « ${state.query.trim()} ».`));
  $('results-' + state.screen).replaceChildren(...nodes);
}

// Une seule source de vérité : on relit tout, puis on redessine l'écran affiché.
async function refresh() {
  let all;
  [all, state.notes, state.archived, state.apps, state.time] = await Promise.all([store.list(), store.listNotes(), store.listArchived(), store.listApps(), store.listTime()]);
  // Les pages des candidatures sont mises à part : elles n'apparaissent ni dans l'arbre des notes, ni dans les recherches.
  state.appNotes = state.notes.filter((n) => n.app_id);
  state.notes = state.notes.filter((n) => !n.app_id);
  // Un rendez-vous dont le jour est passé se range tout seul dans « Passés ».
  const gone = all.filter((x) => isEvent(x) && !x.done && x.due && x.due < today());
  if (gone.length) {
    for (const ev of gone) await store.update(ev.id, { done: true });
    all = await store.list();
  }
  state.tasks = all.filter((x) => !isEvent(x));
  state.events = all.filter(isEvent);
  renderScreen();
}

async function toggle(task, btn, stay = false) {
  const finishing = !task.done;
  const before = leftToday();
  await store.update(task.id, finishing && task.status ? { done: true, status: null } : { done: finishing });
  // Une tâche qui se répète : la suivante est créée dès qu'on coche celle-ci.
  if (finishing && task.repeat) {
    const due = shift(task.due ?? today(), task.repeat);
    // La suivante repart de zéro : ses sous-tâches sont décochées.
    const notes = (task.notes ?? '').split('\n')
      .map((line) => (SUB_RE.test(line) ? line.replace(/\[[ xX]?\]/, '[ ]') : line)).join('\n');
    await store.add({
      title: task.title, domain: task.domain, notes, note_id: task.note_id,
      due, repeat: task.repeat,
      remind_at: task.remind_at ? at(due, timeOf(task.remind_at)) : null,
    });
  }
  if (finishing && btn) {
    // On laisse le temps de savourer : coche qui rebondit, confettis, puis la ligne s'en va.
    const r = btn.getBoundingClientRect();
    btn.closest('.task, .event')?.classList.add('done', stay ? 'just-done-stay' : 'just-done');
    confetti(r.left + r.width / 2, r.top + r.height / 2);
    await new Promise((ok) => setTimeout(ok, stay ? 350 : 650));
  }
  await refresh();
  // Journée bouclée : la gerbe habituelle, ou de temps en temps une surprise.
  if (finishing && before > 0 && leftToday() === 0 && !surprise(state.tasks)) party();
}

// ---------- Ajout rapide ----------

function renderAddOptions() {
  const t = today();
  const d = state.draft;
  const quick = [
    { label: "Aujourd'hui", value: t },
    { label: 'Demain', value: addDays(t, 1) },
    { label: 'Dans 1 semaine', value: addDays(t, 7) },
    { label: 'Sans date', value: null },
  ];
  const isCustom = d.due && !quick.some((q) => q.value === d.due);
  const dateInput = h('input', {
    type: 'date', value: isCustom ? d.due : '', 'aria-label': 'Autre date',
    onchange: (e) => { d.due = e.target.value || null; renderAddOptions(); },
  });
  $('add-dates').replaceChildren(
    ...quick.map((q) =>
      h('button', { type: 'button', class: 'chip' + (d.due === q.value ? ' on' : ''), onclick: () => { d.due = q.value; renderAddOptions(); } }, q.label)),
    h('label', { class: 'chip' + (isCustom ? ' on' : '') }, dateInput),
  );
  $('add-domains').replaceChildren(
    ...domainChips(d.domain, (id) => { d.domain = id; renderAddOptions(); }, false),
    // La note choisie avec ## : un tap l'enlève.
    d.note ? h('button', { type: 'button', class: 'chip page', title: 'Retirer la note liée', onclick: () => { d.note = null; renderAddOptions(); } },
      h('span', { class: 'wl-icon', html: NOTE_SVG }), d.note.label + ' ×') : '',
  );
}

// Dans le champ d'ajout : « # » propose les domaines, « ## » les notes, « | » les dates.
function suggestAdd() {
  const input = $('add-input');
  const box = $('add-suggest');
  const d = state.draft;
  const mk = findMarker(input.value, input.selectionStart ?? input.value.length);
  const pick = (fn) => () => {
    fn();
    const r = stripMarker(input.value, mk);
    input.value = r.value;
    input.focus();
    input.setSelectionRange(r.caret, r.caret);
    $('add-btn').disabled = !input.value.trim();
    box.hidden = true;
    renderAddOptions();
  };
  const chip = (cls, onclick, ...kids) => h('button', { type: 'button', class: 'chip' + cls, onclick }, ...kids);
  let chips = [];
  if (mk?.kind === 'domain') {
    chips = domainChoices(mk.q).map((x) => chip('', pick(() => { d.domain = x.id; }), h('span', { class: 'dot ' + x.id }), x.label));
  } else if (mk?.kind === 'date') {
    chips = dateChoices(mk.q).map((c) => chip('', pick(() => { d.due = c.value; }), c.label));
  } else if (mk?.kind === 'note') {
    const q = mk.q.toLowerCase();
    chips = [
      ...noteMatches(q).map((n) => chip(' page', pick(() => { d.note = { label: n.title, id: n.id }; }), h('span', { class: 'wl-icon', html: NOTE_SVG }), n.title)),
      ...appMatches(q).map((a) => chip(' job', pick(() => { d.note = { label: appLabel(a), app: a.id }; d.domain = 'candidatures'; }), '💼 ' + appLabel(a))),
      mk.q && !noteNamed(mk.q) ? chip(' create', pick(() => { d.note = { label: mk.q }; }), `+ Créer « ${mk.q} »`) : '',
    ].filter(Boolean);
  }
  // « [[ » cite une page dans le titre, comme dans une note.
  const caret = input.selectionStart ?? input.value.length;
  const before = input.value.slice(0, caret);
  const link = before.match(/\[\[([^\[\]|]*)$/);
  if (link) {
    chips = notes.linkChoices(link[1].trim().toLowerCase()).map((x) => chip(' page' + (x.job ? ' is-job' : ''), () => {
      let rest = input.value.slice(caret);
      const close = rest.match(/^[^\[\]]*\]\]/);
      if (close) rest = rest.slice(close[0].length);
      const head = before.slice(0, link.index) + `[[${x.title}]]`;
      input.value = head + rest;
      input.focus();
      input.setSelectionRange(head.length, head.length);
      box.hidden = true;
    }, h('span', { class: 'wl-icon', html: NOTE_SVG }), x.title));
  }
  box.replaceChildren(...chips);
  box.hidden = !chips.length;
}

function setupAdd() {
  const form = $('add-form');
  const input = $('add-input');
  const opts = $('add-options');

  input.addEventListener('focus', () => { opts.hidden = false; renderAddOptions(); });
  input.addEventListener('input', () => { $('add-btn').disabled = !input.value.trim(); suggestAdd(); });
  input.addEventListener('keyup', (e) => { if (e.key !== 'Enter') suggestAdd(); });
  input.addEventListener('click', suggestAdd);
  // Entrée valide la première proposition tant que des puces sont ouvertes.
  input.addEventListener('keydown', (e) => {
    const first = !$('add-suggest').hidden && $('add-suggest').querySelector('button');
    if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
    else if (e.key === 'Escape') $('add-suggest').hidden = true;
  });
  $('add-suggest').addEventListener('pointerdown', (e) => e.preventDefault());

  // Les options se referment quand on quitte la zone d'ajout, champ vide.
  document.addEventListener('pointerdown', (e) => {
    if (!form.contains(e.target) && !input.value.trim()) opts.hidden = true;
  });
  // Un tap sur une puce ne doit pas faire perdre le focus (le clavier se refermerait sur iPhone).
  opts.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    // La note choisie avec ## : une page, celle d'une candidature (créée au besoin), ou une page à créer.
    const n = state.draft.note;
    const app = n?.app && state.apps.find((a) => a.id === n.app);
    const note_id = !n ? null : app ? (await jobs.ensurePage(app)).id : n.id ?? (n.app ? null : (await store.addNote({ title: n.label })).id);
    await store.add({ title, domain: state.draft.domain, due: state.draft.due, ...(note_id ? { note_id } : {}) });
    state.draft.note = null;
    $('add-suggest').hidden = true;
    renderAddOptions();
    input.value = '';
    $('add-btn').disabled = true;
    await refresh();
    input.focus(); // on enchaîne les ajouts sans refermer le clavier
  });
}

// ---------- Fiche d'édition ----------

function renderSheetDomains() {
  $('e-domains').replaceChildren(
    ...domainChips(state.editDomain, (id) => { state.editDomain = id; renderSheetDomains(); }, false),
  );
}

function renderSheetStatus() {
  const pick = (value, label) => h('button', {
    type: 'button', class: 'chip' + (state.editStatus === value ? ' on' : ''),
    onclick: () => { state.editStatus = value; renderSheetStatus(); },
  }, label);
  $('e-status').replaceChildren(pick('', 'À faire'), pick('doing', '⏳ En cours'));
}

// Sous-tâches de la fiche : une case à cocher, un titre qu'on peut réécrire, une croix pour l'enlever.
function renderSheetSubs(focus = null) {
  const subs = state.editSubs;
  $('e-subs').replaceChildren(...subs.map((s, i) => Object.assign(h('div', { class: 'e-sub' + (s.done ? ' done' : '') },
    h('button', {
      type: 'button', class: 'e-sub-grip', 'aria-label': 'Déplacer : ' + s.title, title: 'Glisser pour réordonner',
      onpointerdown: dragSub,
    }, '⠿'),
    h('button', {
      type: 'button', class: 'sub' + (s.done ? ' done' : ''), 'aria-label': (s.done ? 'Décocher : ' : 'Cocher : ') + s.title,
      onclick: () => { s.done = !s.done; renderSheetSubs(); },
    }, h('i', { html: CHECK_SVG })),
    h('input', {
      type: 'text', value: s.title, 'aria-label': 'Sous-tâche', autocomplete: 'off',
      oninput: (e) => { s.title = e.target.value; },
      // Entrée passe à la suivante (ou au champ d'ajout) sans enregistrer la fiche.
      onkeydown: (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        ($('e-subs').querySelectorAll('input')[i + 1] ?? $('e-sub-add')).focus();
      },
    }),
    h('button', { type: 'button', class: 'e-sub-del', 'aria-label': 'Retirer : ' + s.title, onclick: () => { subs.splice(i, 1); renderSheetSubs(); } }, '×'),
  ), { sub: s })));
  if (focus != null) $('e-subs').querySelectorAll('input')[focus]?.focus();
}

// Glisser une sous-tâche par sa poignée : la ligne, à demi transparente, suit le doigt (ou la souris)
// en continu. Dès que son milieu passe celui d'une voisine, celle-ci glisse à sa nouvelle place.
function dragSub(e) {
  e.preventDefault();
  const box = $('e-subs');
  const row = e.currentTarget.closest('.e-sub');
  const top = (r) => box.getBoundingClientRect().top + r.offsetTop; // place dans la liste, sans le décalage en cours
  const grab = e.clientY - top(row);
  row.classList.add('dragging');
  const follow = (y) => { row.style.transform = `translateY(${y - grab - top(row)}px)`; };
  const move = (ev) => {
    // La ligne prend la place d'une voisine dès qu'elle la recouvre à moitié : son bord haut passe
    // le milieu de celle du dessus, ou son bord bas le milieu de celle du dessous.
    const edge = ev.clientY - grab;
    const kids = [...box.children];
    const at = kids.indexOf(row);
    const half = (r) => top(r) + r.offsetHeight / 2;
    const above = kids.slice(0, at).find((r) => edge < half(r));
    const below = kids.slice(at + 1).filter((r) => edge + row.offsetHeight > half(r)).pop();
    const next = above ?? (below ? below.nextElementSibling : row.nextElementSibling);
    if (next !== row.nextElementSibling) {
      // Les voisines partent de leur ancienne place et glissent jusqu'à la nouvelle.
      const others = [...box.children].filter((r) => r !== row);
      const before = others.map((r) => r.offsetTop);
      box.insertBefore(row, next);
      others.forEach((r, n) => {
        const delta = before[n] - r.offsetTop;
        if (!delta) return;
        r.style.transition = 'none';
        r.style.transform = `translateY(${delta}px)`;
        r.getBoundingClientRect(); // prend en compte le point de départ avant d'animer
        r.style.transition = '';
        r.style.transform = '';
      });
    }
    follow(ev.clientY);
  };
  const end = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', end);
    document.removeEventListener('pointercancel', end);
    // La ligne se pose à sa place, puis l'ordre est retenu.
    row.classList.add('dropping');
    row.style.transform = '';
    setTimeout(() => {
      state.editSubs = [...box.children].map((r) => r.sub);
      renderSheetSubs();
    }, 160);
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}

// Ce qui sera enregistré : les sous-tâches titrées, plus celle encore dans le champ d'ajout.
function sheetSubs() {
  const typing = $('e-sub-add').value.trim();
  return [...state.editSubs, ...(typing ? [{ done: false, title: typing }] : [])]
    .map((s) => ({ ...s, title: s.title.replace(/\s+/g, ' ').trim() }))
    .filter((s) => s.title);
}

// « Note liée » : on tape pour chercher une page, ou pour en créer une du nom saisi.
const noteMatches = (q) => state.notes
  .filter((n) => n.title && n.title.toLowerCase().includes(q))
  .sort((a, b) => Number(!a.title.toLowerCase().startsWith(q)) - Number(!b.title.toLowerCase().startsWith(q))
    || a.title.localeCompare(b.title, 'fr', { numeric: true }))
  .slice(0, 6);
// Les candidatures en cours se proposent aussi : la tâche est alors liée à la page de l'offre.
const appLabel = (a) => [a.title, a.company].filter(Boolean).join(' · ');
const appMatches = (q) => {
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return state.apps
    .filter((a) => !a.closed && words.every((w) => appLabel(a).toLowerCase().includes(w)))
    .slice(0, 4);
};
const noteNamed = (text) => state.notes.find((n) => n.title.trim().toLowerCase() === text.trim().toLowerCase());

// Le champ prend la couleur des pages quand il désigne une page existante,
// et le gris pointillé des pages pas encore créées quand il va en créer une.
function paintNote() {
  const input = $('e-note');
  const text = input.value.trim();
  const page = !!text && (!!state.editNote || !!state.editApp || !!noteNamed(text));
  const ghost = !!text && !page && (state.editNoteCreate || !noteMatches(text.toLowerCase()).length);
  input.classList.toggle('is-page', page);
  input.classList.toggle('is-ghost', ghost);
}

function suggestNote() {
  const input = $('e-note');
  const box = $('e-note-suggest');
  const text = input.value.trim();
  state.editNote = null;
  state.editApp = null;
  state.editNoteCreate = false;
  const pick = (label, cls, fn) => h('button', { type: 'button', class: 'chip' + cls, onclick: () => { fn(); box.hidden = true; paintNote(); } },
    cls.includes('page') && h('span', { class: 'wl-icon', html: NOTE_SVG }), label);
  const chips = noteMatches(text.toLowerCase()).map((n) =>
    pick(n.title, ' page', () => { input.value = n.title; state.editNote = n.id; }));
  for (const a of appMatches(text.toLowerCase())) {
    chips.push(pick('💼 ' + appLabel(a), ' job', () => {
      input.value = appLabel(a);
      state.editApp = a.id;
      state.editDomain = 'candidatures';
      renderSheetDomains();
    }));
  }
  if (text && !noteNamed(text)) chips.push(pick(`+ Créer « ${text} »`, ' create', () => { state.editNoteCreate = true; }));
  box.replaceChildren(...chips);
  box.hidden = !chips.length;
  paintNote();
}

// La page choisie à l'enregistrement : celle qu'on a touchée, sinon celle du même nom,
// sinon la plus proche ; s'il n'y en a aucune (ou si on l'a demandé), elle est créée.
async function resolveNote() {
  const text = $('e-note').value.trim();
  if (!text) return null;
  // Une candidature choisie : sa page est créée au besoin, comme à sa première ouverture.
  const app = state.editApp && state.apps.find((a) => a.id === state.editApp);
  if (app) return (await jobs.ensurePage(app)).id;
  if (state.editNote && [...state.notes, ...state.appNotes].some((n) => n.id === state.editNote)) return state.editNote;
  const same = noteNamed(text);
  if (same) return same.id;
  const close = noteMatches(text.toLowerCase())[0];
  if (close && !state.editNoteCreate) return close.id;
  const created = await store.addNote({ title: text });
  toast('Page créée ✨');
  return created.id;
}

// Tâche ou rendez-vous : le type choisi adapte la fiche (heure à la place du statut et de la répétition).
function renderSheetKind() {
  const rdv = state.editKind === 'rdv';
  const pick = (value, text) => h('button', {
    type: 'button', class: 'chip' + (state.editKind === value ? ' on' : ''),
    onclick: () => { state.editKind = value; renderSheetKind(); },
  }, text);
  $('e-kind').replaceChildren(pick('task', '✓ Tâche'), pick('rdv', '📅 Rendez-vous'));
  $('e-title-label').textContent = rdv ? 'Rendez-vous' : 'Tâche';
  $('e-due-label').textContent = rdv ? 'Date' : 'Échéance';
  $('e-status-field').hidden = rdv;
  $('e-repeat-field').hidden = rdv;
  $('e-start-field').hidden = !rdv;
  $('e-notes').placeholder = rdv
    ? 'Lieu, personne à voir, choses à apporter… [[ pour citer une page'
    : 'Précisions, référence… [[ pour citer une page';
  $('e-notes-suggest').hidden = true;
  detailMode(true);
  $('e-subs-field').hidden = false; // un rendez-vous a ses sous-tâches aussi (choses à préparer, à apporter)
}

// Sans identifiant, la fiche crée un nouvel élément à l'enregistrement.
function openSheet(task) {
  state.editing = task.id ?? null;
  state.editKind = isEvent(task) ? 'rdv' : 'task';
  $('e-start').value = task.start_time ?? '';
  $('e-delete').hidden = !task.id;
  renderSheetKind();
  state.editDomain = task.domain;
  $('e-title').value = task.title;
  $('e-due').value = task.due ?? '';
  // Le détail est du texte libre ; ses lignes « [ ] … » sont les sous-tâches, montrées à part avec leur case.
  const noteLines = (task.notes ?? '').split('\n');
  state.editSubs = noteLines.map((l) => l.match(SUB_RE)).filter(Boolean).map((m) => ({ done: /x/i.test(m[1] ?? ''), title: m[2].trim() }));
  $('e-notes').value = noteLines.filter((l) => !SUB_RE.test(l)).join('\n').trim();
  detailMode(true);
  $('e-sub-add').value = '';
  renderSheetSubs();
  $('e-time').value = task.remind_at ? timeOf(task.remind_at) : '';
  $('e-repeat').value = task.repeat ?? '';
  state.editStatus = task.status === 'doing' ? 'doing' : '';
  renderSheetStatus();
  const linkedNote = noteOf(task);
  state.editNote = linkedNote?.id ?? null;
  state.editApp = null;
  $('e-note').value = linkedNote ? linkedNote.title || 'Sans titre' : '';
  $('e-note-suggest').hidden = true;
  state.editNoteCreate = false;
  paintNote();
  renderSheetDomains();
  $('sheet').showModal();
  titleMode(!!task.id);
  if (task.id) $('e-title').blur();
  else $('e-title').focus();
}

function setupSheet() {
  const sheet = $('sheet');
  $('e-due-clear').addEventListener('click', () => { $('e-due').value = ''; });
  // Entrée ajoute la sous-tâche et laisse le champ prêt pour la suivante.
  $('e-sub-add').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const title = e.target.value.trim();
    if (!title) return;
    state.editSubs.push({ done: false, title });
    e.target.value = '';
    renderSheetSubs();
  });
  $('e-note').addEventListener('input', suggestNote);
  $('e-note').addEventListener('focus', () => { $('e-note').select(); });
  $('e-note').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('e-note-suggest').querySelector('button')?.click(); } });
  $('e-cancel').addEventListener('click', () => sheet.close());
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

  $('e-delete').addEventListener('click', async () => {
    if (!confirm(state.editKind === 'rdv' ? 'Supprimer ce rendez-vous ?' : 'Supprimer cette tâche ?')) return;
    const gone = [...state.tasks, ...state.events].find((x) => x.id === state.editing);
    await store.remove(state.editing);
    // Sa ligne quitte aussi le texte de sa note, sinon la tâche y renaîtrait.
    if (gone?.note_id) await notes.moveTaskLine(gone.note_id, gone.title, null);
    sheet.close();
    await refresh();
  });

  $('sheet-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('e-title').value.trim();
    if (!title) return;
    // Un rappel a besoin d'un jour : sans échéance, on prend aujourd'hui.
    const time = $('e-time').value;
    const due = $('e-due').value || (time ? today() : null);
    const remind_at = time ? at(due, time) : null;
    const before = [...state.tasks, ...state.events].find((x) => x.id === state.editing);
    const rdv = state.editKind === 'rdv';
    const kind = rdv ? 'rdv' : 'task';
    const start_time = rdv ? $('e-start').value || null : null;
    const patch = {
      title,
      domain: state.editDomain,
      due,
      notes: [$('e-notes').value.trim(), ...sheetSubs().map((s) => `[${s.done ? 'x' : ' '}] ${s.title}`)].filter(Boolean).join('\n'),
      note_id: await resolveNote(),
    };
    // Ces champs ne sont envoyés que s'ils changent, pour rester compatible avec une base pas encore à jour.
    if ((before?.remind_at ?? null) !== remind_at && !(before?.remind_at && remind_at && +new Date(before.remind_at) === +new Date(remind_at))) {
      patch.remind_at = remind_at;
      patch.reminded_at = null;
    }
    const repeat = rdv ? null : $('e-repeat').value || null;
    if (!state.editing) {
      await store.add({ ...patch, remind_at, repeat, kind, start_time });
      sheet.close();
      toast(rdv ? "Rendez-vous ajouté à l'agenda 📅" : 'Tâche ajoutée');
      await refresh();
      return;
    }
    if ((before?.repeat ?? null) !== repeat) patch.repeat = repeat;
    const status = rdv ? null : state.editStatus || null;
    if ((before?.status ?? null) !== status) patch.status = status;
    if ((before?.kind ?? 'task') !== kind) patch.kind = kind;
    if ((before?.start_time ?? null) !== start_time) patch.start_time = start_time;
    // Un rendez-vous passé qu'on reporte à une date à venir revient dans l'agenda.
    if (rdv && before?.done && due && due >= today()) patch.done = false;
    await store.update(state.editing, patch);
    // Tâche renommée : la ligne « [ ] … » qui la place dans le texte de sa note suit.
    // Tâche rattachée à une autre note : la ligne quitte l'ancienne.
    if (before?.note_id) {
      const moved = patch.note_id !== before.note_id;
      // Tâche devenue rendez-vous (ou l'inverse) : sa case dans le texte change avec elle, « [ ] » ↔ « ( ) ».
      const retyped = (before.kind ?? 'task') !== kind;
      if (moved || retyped || before.title.trim() !== title) await notes.moveTaskLine(before.note_id, before.title, moved ? null : title, rdv);
    }
    sheet.close();
    await refresh();
  });
}

// ---------- Démarrage ----------

setupSearch();

const notes = initNotes({ state, store, taskRow, eventRow, openTask: openSheet, toggleTask: toggle, refresh, show, toast, appHead: (note) => jobs.pageHead(note) });
linkify = (text) => notes.detail(text);
citedIn = (text) => notes.citedPages(text);

// Le détail de la fiche se lit d'abord (liens cliquables), un toucher le passe en saisie, où les [[liens]]
// gardent leur couleur. Comme le commentaire d'une tâche dans une page.
// id : celui du champ ; autour de lui « id-view » (lecture), « id-field » et « id-hl » (saisie colorée), « id-suggest » (propositions).
function linkField(id) {
  const el = $(id);
  const view = $(id + '-view');
  const field = $(id + '-field');
  const layer = $(id + '-hl');
  const box = $(id + '-suggest');
  const paint = () => {
    const out = [];
    let last = 0;
    for (const m of el.value.matchAll(/\[\[([^\[\]\n|]*)(?:\|[^\[\]\n]*)?\]\]/g)) {
      if (m.index > last) out.push(el.value.slice(last, m.index));
      out.push(h('span', { class: 'hl-' + notes.linkKind(m[1]) }, m[0]));
      last = m.index + m[0].length;
    }
    out.push(el.value.slice(last) + '\u200b'); // garde la hauteur de la dernière ligne vide
    layer.replaceChildren(...out);
    layer.scrollTop = el.scrollTop;
  };
  const mode = (read) => {
    const text = el.value.trim();
    const on = read && !!text;
    view.hidden = !on;
    field.hidden = on;
    box.hidden = true;
    if (on) view.replaceChildren(...[].concat(linkify(text)));
    else paint();
  };
  view.addEventListener('click', (e) => {
    if (e.target.closest('.wikilink, a')) return;
    mode(false);
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
  // Un lien suivi depuis la fiche : elle s'enregistre et se ferme d'abord, pour laisser la place à la page.
  view.addEventListener('click', (e) => {
    if (!e.target.closest('.wikilink')) return;
    const form = $('sheet-form');
    if (form.checkValidity()) form.requestSubmit(); else $('sheet').close();
  }, true);
  el.addEventListener('input', paint);
  el.addEventListener('scroll', () => { layer.scrollTop = el.scrollTop; });
  el.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== el) mode(true); }, 120));
  // « [[ » propose les pages et les candidatures, comme dans une note.
  const suggest = () => {
    const before = el.value.slice(0, el.selectionStart);
    const m = before.match(/\[\[([^\[\]\n|]*)$/);
    const found = m ? notes.linkChoices(m[1].trim().toLowerCase()) : [];
    box.hidden = !found.length;
    box.replaceChildren(...found.map((x) => h('button', {
      type: 'button', class: 'chip page' + (x.job ? ' is-job' : ''),
      onclick: (e) => {
        e.preventDefault();
        // Le lien remplace tout ce qui se trouve entre [[ et ]].
        let rest = el.value.slice(el.selectionEnd);
        const close = rest.match(/^[^\[\]\n]*\]\]/);
        if (close) rest = rest.slice(close[0].length);
        const head = before.slice(0, m.index) + `[[${x.title}]]`;
        el.value = head + rest;
        el.focus();
        el.setSelectionRange(head.length, head.length);
        box.hidden = true;
        paint(); // le texte saisi est transparent : c'est le calque coloré qui le montre
      },
    }, h('span', { class: 'wl-icon', html: NOTE_SVG }), x.title)));
  };
  for (const type of ['input', 'keyup', 'click']) el.addEventListener(type, suggest);
  box.addEventListener('pointerdown', (e) => e.preventDefault()); // le champ garde le curseur
  return mode;
}
const detailMode = linkField('e-notes');
const titleMode = linkField('e-title'); // le titre d'une tâche ou d'un rendez-vous cite des pages comme le détail
initKbd(h);
graph = initGraph({
  state, h,
  openNote: (id) => notes.open(id),
  openApp: async (id) => {
    const app = state.apps.find((a) => a.id === id);
    if (app) await jobs.openPage(app);
  },
});
$('note-graph').addEventListener('click', () => graph.open());
$('note-map').addEventListener('click', () => graph.focusOn(notes.current()));
const settings = initSettings({ push, isLocal, toast });
const jobs = initJobs({ state, store, refresh, toast, show, openNote: (id) => notes.open(id), currentNote: () => notes.current(), forgetNote: () => notes.forget() });
const time = initTime({ state, store, refresh, toast });

$('segments').addEventListener('click', (e) => {
  const view = e.target.closest('button')?.dataset.view;
  if (!view) return;
  state.view = view;
  state.draft.due = view === 'today' ? today() : view === 'upcoming' ? addDays(today(), 1) : null;
  renderTasks();
  renderAddOptions();
});

$('agenda-new').addEventListener('click', newEvent);

$('tabbar').addEventListener('click', async (e) => {
  const screen = e.target.closest('button')?.dataset.screen;
  if (!screen) return;
  await notes.leave();
  show(screen);
});

// ---------- Connexion et démarrage ----------

let toastTimer = null;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}

// Charge les données puis affiche la to-do.
async function enter() {
  try {
    await store.sync();
  } catch (error) {
    console.error(error);
    toast('Impossible de charger tes données. Vérifie ta connexion.');
  }
  $('logout').hidden = isLocal;
  show(isDesktop() ? 'home' : 'tasks');
  await refresh();
}

function setupLogin() {
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').hidden = true;
    $('login-btn').disabled = true;
    $('login-btn').textContent = 'Connexion…';
    const error = await auth.signIn($('login-email').value.trim(), $('login-password').value);
    $('login-btn').disabled = false;
    $('login-btn').textContent = 'Se connecter';
    if (error) {
      $('login-error').textContent = /invalid login/i.test(error.message)
        ? 'Adresse mail ou mot de passe incorrect.'
        : 'Connexion impossible pour le moment. Réessaie dans un instant.';
      $('login-error').hidden = false;
      return;
    }
    $('login-password').value = '';
    await enter();
  });

  $('logout').addEventListener('click', async () => {
    if (!confirm('Te déconnecter de cet appareil ?')) return;
    await auth.signOut();
    state.tasks = [];
    state.notes = [];
    state.appNotes = [];
    state.apps = [];
    state.time = { projects: [], entries: [], billing: [] };
    show('login');
  });
}

async function start() {
  store.onError(() => toast("Une modification n'a pas pu être enregistrée. Réessaie."));
  store.onChange(() => { if (state.screen !== 'login') refresh(); });
  if (isLocal || (await auth.session())) await enter();
  else show('login');
}

// Au retour dans l'app (changement de jour, autre appareil entre-temps), on relit la base.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || state.screen === 'login') return;
  try { await store.sync(); } catch { /* hors ligne : on garde l'affichage actuel */ }
  refresh();
});

setupAdd();
setupSheet();
setupLogin();
start();

// Copie hors ligne des fichiers de l'app (pas en local, pour ne pas gêner le développement).
if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
