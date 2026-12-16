// Candidatures : chaque offre avance sur une barre de progression, de « repérée » à « proposition ».
// Les offres repérées par l'agent de veille arrivent dans « À trier » ; on les retient ou on les écarte.

import { $, h, NOTE_SVG } from './ui.js';
import { today, addDays, diffDays, toISO } from './dates.js';
import { confetti, party } from './fun.js';

// Les étapes, dans l'ordre. « done » : le texte du bouton qui fait passer à cette étape.
export const STAGES = [
  { id: 'spotted', label: 'Repérée' },
  { id: 'kept', label: 'Retenue', done: 'Je la suis' },
  { id: 'ready', label: 'CV et lettre prêts', done: 'CV et lettre prêts' },
  { id: 'sent', label: 'Envoyée', done: 'Candidature envoyée' },
  { id: 'followup', label: 'Relancée', done: 'Relance faite' },
  { id: 'interview', label: 'Entretien', done: 'Entretien décroché' },
  { id: 'offer', label: 'Proposition', done: 'Proposition reçue' },
];
const CLOSED = { dropped: 'Écartée', refused: 'Refus' };
const stageIndex = (app) => Math.max(0, STAGES.findIndex((s) => s.id === app.stage));
// Sans nouvelle depuis ce nombre de jours après l'envoi (ou la relance) : il est temps de relancer.
const FOLLOWUP_DAYS = 7;

export function initJobs({ state, store, refresh, toast, openNote }) {
  let editing = null; // candidature ouverte dans la fiche (null : nouvelle)
  let editStage = 'kept';
  let editClosed = '';

  const fiche = (app) => (app.note_id ? state.notes.find((n) => n.id === app.note_id) : null);
  const daysIn = (app) => diffDays(today(), toISO(new Date(app.stage_at ?? app.created_at)));
  const since = (app) => {
    const n = daysIn(app);
    return n <= 0 ? "aujourd'hui" : n === 1 ? 'hier' : `depuis ${n} jours`;
  };
  const toFollowUp = (app) => !app.closed && ['sent', 'followup'].includes(app.stage) && daysIn(app) >= FOLLOWUP_DAYS;

  // ----- Changer d'étape -----

  async function setStage(app, stage, from) {
    const before = stageIndex(app);
    const after = STAGES.findIndex((s) => s.id === stage);
    if (after === before && !app.closed) return;
    await store.updateApp(app.id, { stage, closed: null });
    if (after > before) {
      if (from) {
        const r = from.getBoundingClientRect();
        confetti(r.left + r.width / 2, r.top + r.height / 2, 16, 110);
      }
      if (stage === 'offer') party();
    }
    // Candidature envoyée : la relance est posée dans la to-do, une semaine plus tard.
    if (stage === 'sent' && before < after) {
      await store.add({
        title: `Relancer ${app.company || app.title}`,
        domain: 'candidatures',
        due: addDays(today(), FOLLOWUP_DAYS),
        notes: [app.title, app.url].filter(Boolean).join('\n'),
      });
      toast('Envoyée 🚀 Relance ajoutée à ta to-do dans 7 jours.');
    } else if (stage === 'offer') {
      toast('Une proposition ! 🎉');
    }
    await refresh();
  }

  async function close(app, reason) {
    await store.updateApp(app.id, { closed: reason });
    toast(reason === 'dropped' ? 'Écartée. Elle reste dans « Closes ».' : 'Refus noté. Au suivant.');
    await refresh();
  }

  // ----- Affichage -----

  function metaLine(app) {
    const parts = [app.company, app.location, app.salary].filter(Boolean);
    return h('span', { class: 'meta job-meta' },
      parts.flatMap((p, i) => [i > 0 && h('span', { class: 'sep' }), h('span', {}, p)]),
      app.source && h('span', { class: 'job-source' }, app.source));
  }

  const link = (app) => app.url && h('a', {
    class: 'job-link', href: app.url, target: '_blank', rel: 'noopener',
    onclick: (e) => e.stopPropagation(),
  }, "Voir l'annonce ↗");

  const ficheLink = (app) => {
    const n = fiche(app);
    return n && h('button', {
      class: 'note-link', type: 'button',
      onclick: (e) => { e.stopPropagation(); openNote(n.id); },
    }, h('span', { html: NOTE_SVG }), n.title || 'Sans titre');
  };

  // La barre : une pastille par étape. Un clic sur une pastille place la candidature à cette étape.
  function progress(app) {
    const at = stageIndex(app);
    return h('div', { class: 'steps', role: 'group', 'aria-label': `Étape ${at + 1} sur ${STAGES.length} : ${STAGES[at].label}` },
      STAGES.map((s, i) => h('button', {
        type: 'button',
        class: 'step' + (i < at ? ' past' : '') + (i === at ? ' now' : ''),
        title: s.label, 'aria-label': s.label,
        disabled: i === 0,
        onclick: (e) => { e.stopPropagation(); setStage(app, s.id, e.currentTarget); },
      }, h('i', {}))));
  }

  // Une offre à trier : deux boutons, on la suit ou on l'écarte.
  function spottedCard(app) {
    return h('div', { class: 'job card', role: 'button', tabindex: '0', onclick: () => openSheet(app) },
      h('span', { class: 'job-title' }, app.title),
      metaLine(app),
      app.why && h('p', { class: 'job-why' }, app.why),
      h('div', { class: 'job-row' }, link(app), app.description && h('span', { class: 'job-has-desc' }, '📄 Annonce copiée'), ficheLink(app)),
      h('div', { class: 'job-actions' },
        h('button', { type: 'button', class: 'job-btn drop', onclick: (e) => { e.stopPropagation(); close(app, 'dropped'); } }, 'Pas pour moi'),
        h('button', { type: 'button', class: 'job-btn keep', onclick: (e) => { e.stopPropagation(); setStage(app, 'kept', e.currentTarget); } }, '👍 Je la suis')),
    );
  }

  function activeCard(app) {
    const at = stageIndex(app);
    const next = STAGES[at + 1];
    const late = toFollowUp(app);
    return h('div', { class: 'job card' + (app.stage === 'offer' ? ' won' : ''), role: 'button', tabindex: '0', onclick: () => openSheet(app) },
      h('span', { class: 'job-title' }, app.title),
      metaLine(app),
      progress(app),
      h('div', { class: 'job-stage' },
        h('strong', {}, STAGES[at].label),
        h('span', { class: late ? 'late' : '' }, late ? `sans nouvelle ${since(app)}` : since(app)),
        h('span', { class: 'job-count' }, `${at + 1}/${STAGES.length}`)),
      h('div', { class: 'job-row' }, link(app), ficheLink(app)),
      next && h('div', { class: 'job-actions' },
        h('button', { type: 'button', class: 'job-btn drop', onclick: (e) => { e.stopPropagation(); close(app, at >= 3 ? 'refused' : 'dropped'); } }, at >= 3 ? 'Refus reçu' : 'Abandonner'),
        h('button', { type: 'button', class: 'job-btn keep', onclick: (e) => { e.stopPropagation(); setStage(app, next.id, e.currentTarget); } }, '→ ' + next.done)),
    );
  }

  function closedRow(app) {
    return h('button', { type: 'button', class: 'job-closed', onclick: () => openSheet(app) },
      h('span', { class: 'found-text' },
        h('strong', {}, app.title),
        h('small', {}, [app.company, CLOSED[app.closed], `étape « ${STAGES[stageIndex(app)].label} »`].filter(Boolean).join(' · '))));
  }

  // Filtre par job visé : les fiches auxquelles au moins une candidature est rattachée.
  function renderFilter(apps) {
    const fiches = [...new Set(apps.map((a) => a.note_id).filter(Boolean))]
      .map((id) => state.notes.find((n) => n.id === id)).filter(Boolean);
    if (state.jobFilter !== 'all' && !fiches.some((n) => n.id === state.jobFilter)) state.jobFilter = 'all';
    const chip = (id, text) => h('button', {
      type: 'button', class: 'chip' + (state.jobFilter === id ? ' on' : ''),
      onclick: () => { state.jobFilter = id; render(); },
    }, text);
    $('jobs-filter').hidden = fiches.length < 2;
    $('jobs-filter').replaceChildren(chip('all', 'Tous'), ...fiches.map((n) => chip(n.id, n.title || 'Sans titre')));
  }

  function render() {
    state.jobFilter ??= 'all';
    const all = state.apps ?? [];
    renderFilter(all);
    const apps = all.filter((a) => state.jobFilter === 'all' || a.note_id === state.jobFilter);
    const open = apps.filter((a) => !a.closed);
    const spotted = open.filter((a) => a.stage === 'spotted').sort((a, b) => b.created_at.localeCompare(a.created_at));
    // En cours : les plus avancées en haut, puis celles qui attendent depuis le plus longtemps.
    const active = open.filter((a) => a.stage !== 'spotted')
      .sort((a, b) => stageIndex(b) - stageIndex(a) || (a.stage_at ?? '').localeCompare(b.stage_at ?? ''));
    const closed = apps.filter((a) => a.closed).sort((a, b) => (b.stage_at ?? '').localeCompare(a.stage_at ?? ''));

    const nodes = [];
    if (spotted.length) {
      nodes.push(h('div', { class: 'group-title' }, `À trier (${spotted.length})`));
      nodes.push(h('div', { class: 'jobs-list' }, spotted.map(spottedCard)));
    }
    if (active.length) {
      nodes.push(h('div', { class: 'group-title' }, `En cours (${active.length})`));
      nodes.push(h('div', { class: 'jobs-list' }, active.map(activeCard)));
    }
    if (!open.length) {
      nodes.push(h('div', { class: 'empty' }, h('span', { class: 'big' }, '🔭'),
        h('strong', {}, 'Aucune candidature en cours'),
        "Les offres repérées par ta veille arriveront ici. Tu peux aussi en ajouter une avec le bouton +."));
    }
    if (closed.length) {
      nodes.push(h('details', { class: 'done-group' },
        h('summary', {}, `Closes (${closed.length})`),
        h('div', { class: 'card' }, closed.map(closedRow))));
    }
    const wasOpen = $('jobs').querySelector('details.done-group')?.open;
    $('jobs').replaceChildren(...nodes);
    if (wasOpen) $('jobs').querySelector('details.done-group')?.setAttribute('open', '');

    const late = active.filter(toFollowUp).length;
    $('jobs-sub').textContent = [
      spotted.length && `${spotted.length} à trier`,
      active.length && `${active.length} en cours`,
      late && `${late} à relancer`,
    ].filter(Boolean).join(' · ');
  }

  // ----- Fiche d'une candidature -----

  function renderSheetChips() {
    $('a-stage').replaceChildren(...STAGES.map((s) => h('button', {
      type: 'button', class: 'chip' + (editStage === s.id ? ' on' : ''),
      onclick: () => { editStage = s.id; renderSheetChips(); },
    }, s.label)));
    const pick = (value, text) => h('button', {
      type: 'button', class: 'chip' + (editClosed === value ? ' on' : ''),
      onclick: () => { editClosed = value; renderSheetChips(); },
    }, text);
    $('a-closed').replaceChildren(pick('', 'En cours'), pick('dropped', CLOSED.dropped), pick('refused', CLOSED.refused));
  }

  function openSheet(app = {}) {
    editing = app.id ?? null;
    editStage = app.stage ?? 'kept';
    editClosed = app.closed ?? '';
    $('a-title').value = app.title ?? '';
    $('a-company').value = app.company ?? '';
    $('a-location').value = app.location ?? '';
    $('a-salary').value = app.salary ?? '';
    $('a-url').value = app.url ?? '';
    $('a-notes').value = app.notes ?? '';
    $('a-why').textContent = app.why ?? '';
    $('a-why-field').hidden = !app.why;
    $('a-desc').value = app.description ?? '';
    $('a-desc-wrap').open = false;
    $('a-desc-wrap').classList.toggle('filled', !!app.description);
    // Le job visé : une fiche parmi les notes. La fiche déjà choisie reste proposée même si elle a bougé.
    const pages = [...state.notes].sort((a, b) => (a.title || '').localeCompare(b.title || '', 'fr', { numeric: true }));
    const preferred = app.note_id ?? (state.jobFilter !== 'all' ? state.jobFilter : '');
    $('a-fiche').replaceChildren(
      h('option', { value: '' }, 'Aucune'),
      ...pages.map((n) => h('option', { value: n.id, selected: n.id === preferred }, n.title || 'Sans titre')));
    $('a-delete').hidden = !editing;
    $('a-status-fields').hidden = !editing;
    renderSheetChips();
    $('app-sheet').showModal();
    if (editing) $('a-title').blur(); else $('a-title').focus();
  }

  function setup() {
    const sheet = $('app-sheet');
    $('jobs-new').addEventListener('click', () => openSheet());
    $('a-cancel').addEventListener('click', () => sheet.close());
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

    $('a-delete').addEventListener('click', async () => {
      if (!confirm('Supprimer cette candidature ?')) return;
      await store.removeApp(editing);
      sheet.close();
      await refresh();
    });

    $('app-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = $('a-title').value.trim();
      if (!title) return;
      const fields = {
        title,
        company: $('a-company').value.trim(),
        location: $('a-location').value.trim(),
        salary: $('a-salary').value.trim(),
        url: $('a-url').value.trim() || null,
        notes: $('a-notes').value.trim(),
        note_id: $('a-fiche').value || null,
      };
      // Le texte de l'annonce ne part que s'il a changé.
      const description = $('a-desc').value.trim();
      if (description !== (state.apps.find((a) => a.id === editing)?.description ?? '')) fields.description = description;
      if (!editing) {
        await store.addApp({ ...fields, stage: 'kept' });
        sheet.close();
        toast('Candidature ajoutée 🎯');
        await refresh();
        return;
      }
      const before = state.apps.find((a) => a.id === editing);
      // L'étape et la clôture ne partent que si elles changent : la date du dernier mouvement reste juste.
      if (before && before.stage !== editStage) fields.stage = editStage;
      if (before && (before.closed ?? '') !== editClosed) fields.closed = editClosed || null;
      await store.updateApp(editing, fields);
      sheet.close();
      await refresh();
    });
  }

  setup();
  return { render };
}
