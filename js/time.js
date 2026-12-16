// Suivi du temps : ce qui est passé sur chaque projet, jour par jour, avec un récap par semaine et par mois.
// Le temps interne porte un type d'action ; au récap du mois, on choisit ligne par ligne ce qui est facturé.

import { $, h } from './ui.js';
import { today, addDays, fromISO, toISO } from './dates.js';
import { confetti } from './fun.js';

export const DAY_HOURS = 8; // une journée = 8 heures

// Types d'action du temps interne.
export const CATEGORIES = [
  { id: 'commercial', label: 'Commercial', color: '#ff8a00' },
  { id: 'application', label: 'Application', color: '#2f6fd8' },
  { id: 'technique', label: 'Technique', color: '#1f9d6b' },
  { id: 'vie', label: 'Vie de la boîte', color: '#c0267f' },
];
const NO_CATEGORY = { id: '', label: 'À préciser', color: '#8b8d95' };
const categoryOf = (id) => CATEGORIES.find((c) => c.id === id) ?? NO_CATEGORY;
// Couleurs des projets vendus, dans l'ordre de leur création.
const PROJECT_COLORS = ['#8a4fd6', '#12a5b5', '#e8a200', '#ff4f7b', '#5b6ee1', '#7a9a2e'];

const DURATIONS = [
  { hours: 1, label: '1 h' },
  { hours: 2, label: '2 h' },
  { hours: 4, label: '½ journée' },
  { hours: 8, label: 'Journée' },
];

const LAST_KEY = 'cap.time.last'; // dernier projet et dernier type choisis, repris à la saisie suivante

const num = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const fmtDays = (hours) => `${num.format(hours / DAY_HOURS)} j`;
function fmtHours(hours) {
  const whole = Math.floor(hours);
  const min = Math.round((hours - whole) * 60);
  return min ? `${whole} h ${String(min).padStart(2, '0')}` : `${whole} h`;
}
// Une demi-journée ou plus s'écrit en jours, le reste en heures.
const fmtDuration = (hours) => (hours >= 4 && hours % 4 === 0 ? fmtDays(hours) : fmtHours(hours));

const fmtDow = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const fmtDayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const mondayOf = (iso) => addDays(iso, -((fromISO(iso).getDay() + 6) % 7));
// Numéro de semaine ISO : la semaine 1 est celle du premier jeudi de l'année.
function weekNumber(iso) {
  const d = fromISO(addDays(mondayOf(iso), 3));
  const first = new Date(d.getFullYear(), 0, 1);
  return Math.floor((d - first) / 86400000 / 7) + 1;
}

export function initTime({ state, store, refresh, toast }) {
  let view = 'week'; // week | month
  let anchor = today(); // un jour de la période affichée
  let editing = null; // saisie ouverte dans la fiche (null : nouvelle)
  let draft = { project_id: null, category: '', hours: 4 };
  let editingProject = null;
  let projectBillable = true;

  const data = () => state.time ?? { projects: [], entries: [], billing: [] };
  const project = (id) => data().projects.find((p) => p.id === id);
  const sum = (entries) => entries.reduce((n, e) => n + Number(e.hours), 0);

  function projectColor(p) {
    const sold = data().projects.filter((x) => x.billable).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return PROJECT_COLORS[Math.max(0, sold.findIndex((x) => x.id === p.id)) % PROJECT_COLORS.length];
  }
  // Une saisie se range sur une « ligne » : le projet s'il est vendu, sinon son type d'action.
  function lineOf(entry) {
    const p = project(entry.project_id);
    if (!p) return { key: 'gone', label: 'Projet supprimé', color: NO_CATEGORY.color };
    if (p.billable) return { key: p.id, label: p.name, color: projectColor(p), project: p, category: '' };
    const c = categoryOf(entry.category);
    return { key: p.id + '|' + c.id, label: c.label, color: c.color, project: p, category: c.id };
  }

  // Les saisies regroupées par ligne, les plus longues d'abord.
  function lines(entries) {
    const map = new Map();
    for (const e of entries) {
      const line = lineOf(e);
      if (!map.has(line.key)) map.set(line.key, { ...line, hours: 0 });
      map.get(line.key).hours += Number(e.hours);
    }
    return [...map.values()].sort((a, b) => b.hours - a.hours);
  }

  // ----- Le résumé d'une période : total, barre découpée par couleur, légende -----

  function summary(entries, title) {
    const total = sum(entries);
    const parts = lines(entries);
    return h('div', { class: 'card time-summary' },
      h('div', { class: 'time-total' },
        h('span', { class: 'time-big' }, total ? num.format(total / DAY_HOURS) : '0'),
        h('span', { class: 'time-unit' }, total / DAY_HOURS > 1 ? 'jours' : 'jour'),
        h('span', { class: 'time-hours' }, total ? `${fmtHours(total)} · ${title}` : title)),
      total > 0 && h('div', { class: 'time-bar', role: 'img', 'aria-label': 'Répartition du temps' },
        parts.map((p) => h('i', { style: `flex:${p.hours};background:${p.color}`, title: `${p.label} : ${fmtDays(p.hours)}` }))),
      total > 0 && h('div', { class: 'time-legend' }, parts.map((p) =>
        h('span', {}, h('i', { style: `background:${p.color}` }), p.label, h('b', {}, fmtDays(p.hours))))),
    );
  }

  // ----- Vue semaine : une ligne par jour -----

  function entryChip(entry) {
    const line = lineOf(entry);
    const p = project(entry.project_id);
    return h('button', {
      type: 'button', class: 'time-chip', style: `--c:${line.color}`,
      title: entry.note || '', onclick: () => openEntry(entry),
    },
      h('i', {}),
      h('span', { class: 'time-chip-text' },
        h('strong', {}, line.label),
        // Pour du temps interne, on rappelle le projet sous le type d'action.
        p && !p.billable && h('small', {}, p.name)),
      h('b', {}, fmtDuration(Number(entry.hours))));
  }

  function dayRow(iso, entries) {
    const d = fromISO(iso);
    const total = sum(entries);
    const isToday = iso === today();
    return h('div', { class: 'time-day' + (isToday ? ' now' : '') + (total >= DAY_HOURS ? ' full' : '') },
      h('div', { class: 'time-date' },
        h('small', {}, fmtDow.format(d).replace('.', '')),
        h('b', {}, String(d.getDate()))),
      h('div', { class: 'time-entries' },
        entries.map(entryChip),
        h('button', { type: 'button', class: 'time-add', 'aria-label': `Ajouter du temps le ${fmtDayMonth.format(d)}`, onclick: () => openEntry({ day: iso }) },
          entries.length ? '+' : '+ Ajouter')),
      h('span', { class: 'time-day-total' }, total ? fmtDuration(total) : ''));
  }

  function renderWeek() {
    const monday = mondayOf(anchor);
    const days = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(monday, n));
    const inWeek = data().entries.filter((e) => e.day >= days[0] && e.day <= days[6]);
    const byDay = (iso) => inWeek.filter((e) => e.day === iso).sort((a, b) => a.created_at.localeCompare(b.created_at));
    // Le week-end ne s'affiche que s'il contient du temps.
    const shown = days.filter((iso, i) => i < 5 || byDay(iso).length);
    $('time-period').textContent = `Semaine ${weekNumber(anchor)} · ${fmtDayMonth.format(fromISO(days[0]))} au ${fmtDayMonth.format(fromISO(days[4]))}`;
    return [
      summary(inWeek, monday === mondayOf(today()) ? 'cette semaine' : `semaine ${weekNumber(anchor)}`),
      h('div', { class: 'card time-week' }, shown.map((iso) => dayRow(iso, byDay(iso)))),
    ];
  }

  // ----- Vue mois : l'analytique, et le choix de ce qui est facturé -----

  const billed = (month, line) => {
    const choice = data().billing.find((b) => b.month === month && b.project_id === line.project?.id && b.category === line.category);
    return choice ? choice.bill : !!line.project?.billable;
  };

  function renderMonth() {
    const month = anchor.slice(0, 7);
    const inMonth = data().entries.filter((e) => e.day.startsWith(month));
    $('time-period').textContent = capital(fmtMonth.format(fromISO(month + '-01')));
    const nodes = [summary(inMonth, 'ce mois')];
    if (!inMonth.length) {
      nodes.push(h('div', { class: 'empty' }, h('strong', {}, 'Rien de noté ce mois-ci'), 'Passe en vue Semaine pour ajouter du temps.'));
      return [...nodes, ...projectsBlock()];
    }

    let billHours = 0;
    let billAmount = 0;
    let unpriced = 0;
    const all = lines(inMonth);
    const blocks = [];
    const projects = [...new Set(all.map((l) => l.project).filter(Boolean))]
      .sort((a, b) => Number(b.billable) - Number(a.billable) || a.name.localeCompare(b.name, 'fr'));
    for (const p of projects) {
      const rate = p.day_rate == null ? null : Number(p.day_rate);
      const rows = all.filter((l) => l.project === p).map((line) => {
        const on = billed(month, line);
        const days = line.hours / DAY_HOURS;
        if (on) {
          billHours += line.hours;
          if (rate == null) unpriced += line.hours; else billAmount += days * rate;
        }
        return h('label', { class: 'time-line' + (on ? ' on' : '') },
          h('i', { class: 'time-dot', style: `background:${line.color}` }),
          h('span', { class: 'time-line-name' }, p.billable ? 'Prestation' : line.label),
          h('span', { class: 'time-line-days' }, fmtDays(line.hours)),
          h('span', { class: 'time-line-amount' }, rate == null ? '' : euro.format(days * rate)),
          h('input', {
            type: 'checkbox', class: 'switch', checked: on, 'aria-label': `Facturer ${line.label}`,
            onchange: async (e) => {
              await store.setTimeBilling({ month, project_id: p.id, category: line.category, bill: e.target.checked });
              await refresh();
            },
          }));
      });
      blocks.push(h('div', { class: 'card time-block' },
        h('button', { type: 'button', class: 'time-block-head', onclick: () => openProject(p) },
          h('strong', {}, p.name),
          h('span', { class: 'badge' }, p.billable ? 'Vendu' : 'Interne'),
          h('span', { class: 'time-rate' + (rate == null ? ' todo' : '') }, rate == null ? 'Prix jour à définir ›' : `${euro.format(rate)} / jour ›`)),
        rows));
    }

    const total = sum(inMonth);
    nodes.push(h('div', { class: 'group-title' }, 'Analytique du mois'));
    nodes.push(h('p', { class: 'hint time-hint' }, "Active l'interrupteur des lignes à facturer. Un projet vendu l'est d'office, le temps interne ne l'est que si tu le choisis."));
    nodes.push(...blocks);
    nodes.push(h('div', { class: 'card time-invoice' },
      h('div', {}, h('span', {}, 'À facturer'), h('strong', {}, fmtDays(billHours)), h('b', {}, euro.format(billAmount))),
      unpriced > 0 && h('p', { class: 'time-warn' }, `Dont ${fmtDays(unpriced)} sans prix jour : le montant est incomplet.`),
      h('div', { class: 'muted' }, h('span', {}, 'Non facturé'), h('strong', {}, fmtDays(total - billHours)))));
    return [...nodes, ...projectsBlock()];
  }

  function projectsBlock() {
    const list = [...data().projects].sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, 'fr'));
    return [
      h('div', { class: 'group-title' }, 'Projets'),
      list.length > 0 && h('div', { class: 'card' }, list.map((p) =>
        h('button', { type: 'button', class: 'page-row' + (p.archived ? ' archived' : ''), onclick: () => openProject(p) },
          h('i', { class: 'time-dot', style: `background:${p.billable ? projectColor(p) : NO_CATEGORY.color}` }),
          h('span', { class: 'tree-name' }, p.name),
          h('span', { class: 'badge' }, p.archived ? 'Archivé' : p.billable ? 'Vendu' : 'Interne'),
          h('span', { class: 'go' }, p.day_rate == null ? '›' : `${euro.format(Number(p.day_rate))} ›`)))),
      h('button', { type: 'button', class: 'add-line', onclick: () => openProject() }, '+ Nouveau projet'),
    ].filter(Boolean);
  }

  function render() {
    for (const b of $('time-segments').children) b.classList.toggle('on', b.dataset.view === view);
    const nodes = view === 'week' ? renderWeek() : renderMonth();
    $('time').replaceChildren(...nodes);
    const week = data().entries.filter((e) => mondayOf(e.day) === mondayOf(today()));
    $('time-sub').textContent = week.length ? `${fmtDays(sum(week))} cette semaine` : '';
  }

  // ----- Fiche d'une saisie -----

  const activeProjects = () => data().projects.filter((p) => !p.archived || p.id === draft.project_id)
    .sort((a, b) => Number(a.billable) - Number(b.billable) || a.name.localeCompare(b.name, 'fr'));

  function renderEntryChips() {
    const p = project(draft.project_id);
    $('t-projects').replaceChildren(
      ...activeProjects().map((x) => h('button', {
        type: 'button', class: 'chip' + (draft.project_id === x.id ? ' on' : ''),
        onclick: () => { draft.project_id = x.id; renderEntryChips(); },
      }, h('i', { class: 'time-dot', style: `background:${x.billable ? projectColor(x) : NO_CATEGORY.color}` }), x.name)),
      h('button', { type: 'button', class: 'chip create', onclick: () => { $('time-sheet').close(); openProject(); } }, '+ Projet'));
    // Le type d'action ne concerne que le temps interne.
    $('t-cat-field').hidden = !p || p.billable;
    $('t-cats').replaceChildren(...CATEGORIES.map((c) => h('button', {
      type: 'button', class: 'chip' + (draft.category === c.id ? ' on' : ''),
      onclick: () => { draft.category = draft.category === c.id ? '' : c.id; renderEntryChips(); },
    }, h('i', { class: 'time-dot', style: `background:${c.color}` }), c.label)));
    $('t-durations').replaceChildren(...DURATIONS.map((d) => h('button', {
      type: 'button', class: 'chip' + (Number(draft.hours) === d.hours ? ' on' : ''),
      onclick: () => { draft.hours = d.hours; $('t-hours').value = String(d.hours); renderEntryChips(); },
    }, d.label)));
  }

  function openEntry(entry = {}) {
    editing = entry.id ?? null;
    let last = {};
    try { last = JSON.parse(localStorage.getItem(LAST_KEY)) ?? {}; } catch { /* rien de retenu */ }
    const fallback = project(last.project_id) && !project(last.project_id).archived
      ? last.project_id
      : data().projects.find((p) => !p.archived)?.id ?? null;
    draft = {
      project_id: entry.project_id ?? fallback,
      category: entry.category ?? (entry.id ? '' : last.category ?? ''),
      hours: Number(entry.hours ?? 4),
    };
    $('t-day').value = entry.day ?? today();
    $('t-hours').value = String(draft.hours);
    $('t-note').value = entry.note ?? '';
    $('t-delete').hidden = !editing;
    renderEntryChips();
    $('time-sheet').showModal();
  }

  // ----- Fiche d'un projet -----

  function renderProjectKind() {
    const pick = (value, text) => h('button', {
      type: 'button', class: 'chip' + (projectBillable === value ? ' on' : ''),
      onclick: () => { projectBillable = value; renderProjectKind(); },
    }, text);
    $('tp-kind').replaceChildren(pick(true, 'Vendu à un client'), pick(false, 'Interne'));
  }

  function openProject(p = {}) {
    editingProject = p.id ?? null;
    projectBillable = p.billable ?? true;
    $('tp-name').value = p.name ?? '';
    $('tp-rate').value = p.day_rate == null ? '' : String(Number(p.day_rate));
    $('tp-archive').hidden = !editingProject;
    $('tp-archive').textContent = p.archived ? 'Réactiver' : 'Archiver';
    renderProjectKind();
    $('tp-sheet').showModal();
    if (!editingProject) $('tp-name').focus();
  }

  function setup() {
    $('time-new').addEventListener('click', () => openEntry({ day: today() }));
    $('time-segments').addEventListener('click', (e) => {
      const v = e.target.closest('button')?.dataset.view;
      if (!v) return;
      view = v;
      render();
    });
    const move = (dir) => {
      if (view === 'week') anchor = addDays(anchor, 7 * dir);
      else {
        const d = fromISO(anchor.slice(0, 7) + '-01');
        d.setMonth(d.getMonth() + dir);
        anchor = toISO(d);
      }
      render();
    };
    $('time-prev').addEventListener('click', () => move(-1));
    $('time-next').addEventListener('click', () => move(1));
    $('time-period').addEventListener('click', () => { anchor = today(); render(); });

    const sheet = $('time-sheet');
    $('t-cancel').addEventListener('click', () => sheet.close());
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
    $('t-hours').addEventListener('input', () => { draft.hours = Number($('t-hours').value.replace(',', '.')) || 0; renderEntryChips(); });
    $('t-delete').addEventListener('click', async () => {
      await store.removeTimeEntry(editing);
      sheet.close();
      await refresh();
    });
    $('time-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const p = project(draft.project_id);
      if (!p) { toast('Choisis un projet, ou crée le premier.'); return; }
      const hours = Number(draft.hours);
      if (!(hours > 0 && hours <= 24)) { toast('Indique une durée entre 0 et 24 heures.'); return; }
      const fields = {
        day: $('t-day').value || today(),
        project_id: p.id,
        category: p.billable ? '' : draft.category,
        hours,
        note: $('t-note').value.trim(),
      };
      localStorage.setItem(LAST_KEY, JSON.stringify({ project_id: p.id, category: fields.category }));
      const before = data().entries.filter((x) => x.day === fields.day && x.id !== editing);
      if (editing) await store.updateTimeEntry(editing, fields);
      else await store.addTimeEntry(fields);
      sheet.close();
      // La journée vient d'atteindre 8 heures : petite fête.
      if (sum(before) < DAY_HOURS && sum(before) + hours >= DAY_HOURS) {
        confetti(innerWidth / 2, innerHeight / 2, 22, 150);
        toast('Journée complète 💪');
      }
      anchor = fields.day;
      await refresh();
    });

    const psheet = $('tp-sheet');
    $('tp-cancel').addEventListener('click', () => psheet.close());
    psheet.addEventListener('click', (e) => { if (e.target === psheet) psheet.close(); });
    $('tp-archive').addEventListener('click', async () => {
      const p = project(editingProject);
      if (!p) return;
      await store.updateTimeProject(p.id, { archived: !p.archived });
      psheet.close();
      await refresh();
    });
    $('tp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('tp-name').value.trim();
      if (!name) return;
      const raw = $('tp-rate').value.trim().replace(',', '.');
      const fields = { name, billable: projectBillable, day_rate: raw === '' || !(Number(raw) >= 0) ? null : Number(raw) };
      if (editingProject) await store.updateTimeProject(editingProject, fields);
      else await store.addTimeProject(fields);
      psheet.close();
      toast(editingProject ? 'Projet mis à jour' : 'Projet créé ✨');
      await refresh();
    });
  }

  setup();
  return { render };
}
