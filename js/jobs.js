// Candidatures : chaque offre avance sur une barre de progression, de « repérée » à « proposition ».
// Les offres repérées par l'agent de veille arrivent dans « À trier » ; on les retient ou on les écarte.
// Chaque candidature a sa page : l'offre en en-tête, puis un texte libre comme dans une note (tâches comprises).

import { $, h, NOTE_SVG } from './ui.js';
import { today, addDays, diffDays, toISO, label } from './dates.js';
import { confetti, party } from './fun.js';

// Les étapes, dans l'ordre. « done » : le texte du bouton qui fait passer à cette étape.
export const STAGES = [
  { id: 'spotted', label: 'Repérée', short: 'À trier' },
  { id: 'kept', label: 'Retenue', short: 'Retenue', done: 'Je la suis' },
  { id: 'ready', label: 'CV et lettre prêts', short: 'CV', done: 'CV et lettre prêts' },
  { id: 'sent', label: 'Envoyée', short: 'Envoyée', done: 'Candidature envoyée' },
  { id: 'followup', label: 'Relancée', short: 'Relance', done: 'Relance faite' },
  { id: 'interview', label: 'Entretien', short: 'Entretien', done: 'Entretien décroché' },
  { id: 'offer', label: 'Proposition', short: 'Offre', done: 'Proposition reçue' },
];
const CLOSED = { dropped: 'Écartée', refused: 'Refus' };
const stageIndex = (app) => Math.max(0, STAGES.findIndex((s) => s.id === app.stage));
// Sans nouvelle depuis ce nombre de jours après l'envoi (ou la relance) : il est temps de relancer.
const FOLLOWUP_DAYS = 7;
const SEARCH_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2.2" fill="none"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
// Sans accents ni majuscules : « hermes » trouve « Hermès ».
const plain = (s) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function initJobs({ state, store, refresh, toast, show, openNote, currentNote, forgetNote }) {
  let editing = null; // candidature ouverte dans la fiche (null : nouvelle)
  let editStage = 'kept';
  let editClosed = '';
  let query = ''; // recherche dans le poste et l'entreprise
  // Sections repliées de la liste (une par statut). Les candidatures closes sont repliées au départ.
  const FOLD_KEY = 'cap.jobs.folded';
  const folded = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '["closed"]'));

  const fiche = (app) => (app.note_id ? state.notes.find((n) => n.id === app.note_id) : null);
  const daysIn = (app) => diffDays(today(), toISO(new Date(app.stage_at ?? app.created_at)));
  const since = (app) => {
    const n = daysIn(app);
    return n <= 0 ? "aujourd'hui" : n === 1 ? 'hier' : `depuis ${n} jours`;
  };
  // ----- La page d'une candidature -----
  // Une note rattachée à l'offre. Elle est créée à la première ouverture, avec les anciennes notes de la fiche.

  const pageOf = (app) => state.appNotes.find((n) => n.app_id === app.id) ?? null;

  async function ensurePage(app) {
    return pageOf(app) ?? store.addNote({ title: app.title, body: app.notes ?? '', app_id: app.id });
  }

  async function openPage(app) {
    let page = pageOf(app);
    if (!page) {
      page = await ensurePage(app);
      await refresh();
    }
    openNote(page.id);
  }

  // Sur la carte : ce qu'il reste à faire dans la page.
  const todoBadge = (app) => {
    const page = pageOf(app);
    const left = page ? state.tasks.filter((t) => t.note_id === page.id && !t.done).length : 0;
    return left > 0 && h('span', { class: 'job-todo' }, `☑ ${left} à faire`);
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
        note_id: (await ensurePage(app)).id, // la relance se retrouve aussi dans la page de la candidature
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

  // Pastille affichée quand un copain peut me coopter pour cette offre.
  const referral = (app) => app.referral && h('span', { class: 'job-referral' }, '🤝 Cooptation');

  const ficheLink = (app) => {
    const n = fiche(app);
    return n && h('button', {
      class: 'note-link', type: 'button',
      onclick: (e) => { e.stopPropagation(); openNote(n.id); },
    }, h('span', { html: NOTE_SVG }), n.title || 'Sans titre');
  };

  // La barre : une pastille par étape. Un clic sur une pastille place la candidature à cette étape.
  // Au survol d'une pastille : le nom de l'étape et le jour où elle a été franchie.
  function progress(app) {
    const at = stageIndex(app);
    const tip = (s, i) => {
      if (i > at) return s.label;
      const when = app.stage_dates?.[s.id];
      return `${s.label} · ${when ? label(toISO(new Date(when))).toLowerCase() : 'date non notée'}`;
    };
    return h('div', { class: 'steps', role: 'group', 'aria-label': `Étape ${at + 1} sur ${STAGES.length} : ${STAGES[at].label}` },
      STAGES.map((s, i) => h('button', {
        type: 'button',
        class: 'step' + (i < at ? ' past' : '') + (i === at ? ' now' : ''),
        'data-tip': tip(s, i), 'aria-label': tip(s, i),
        disabled: i === 0,
        // Seule la pastille réagit (ou le clavier) : un clic sur le trait entre deux étapes ne change rien.
        onclick: (e) => { if (e.detail !== 0 && e.target.tagName !== 'I') return; e.stopPropagation(); setStage(app, s.id, e.currentTarget); },
      }, h('i', {}))));
  }

  // Une offre à trier : deux boutons, on la suit ou on l'écarte.
  function spottedCard(app) {
    return h('div', { class: 'job card', role: 'button', tabindex: '0', onclick: () => openPage(app) },
      h('span', { class: 'job-title' }, app.title),
      metaLine(app),
      app.why && h('p', { class: 'job-why' }, app.why),
      h('div', { class: 'job-row' }, referral(app), link(app), app.description && h('span', { class: 'job-has-desc' }, '📄 Annonce copiée'), ficheLink(app), todoBadge(app)),
      h('div', { class: 'job-actions' },
        h('button', { type: 'button', class: 'job-btn drop', onclick: (e) => { e.stopPropagation(); close(app, 'dropped'); } }, 'Pas pour moi'),
        h('button', { type: 'button', class: 'job-btn keep', onclick: (e) => { e.stopPropagation(); setStage(app, 'kept', e.currentTarget); } }, '👍 Je la suis')),
    );
  }

  function activeCard(app) {
    const at = stageIndex(app);
    const next = STAGES[at + 1];
    const late = toFollowUp(app);
    return h('div', { class: 'job card' + (app.stage === 'offer' ? ' won' : ''), role: 'button', tabindex: '0', onclick: () => openPage(app) },
      h('span', { class: 'job-title' }, app.title),
      metaLine(app),
      progress(app),
      h('div', { class: 'job-stage' },
        h('strong', {}, STAGES[at].label),
        h('span', { class: late ? 'late' : '' }, late ? `sans nouvelle ${since(app)}` : since(app)),
        h('span', { class: 'job-count' }, `${at + 1}/${STAGES.length}`)),
      h('div', { class: 'job-row' }, referral(app), link(app), ficheLink(app), todoBadge(app)),
      next && h('div', { class: 'job-actions' },
        h('button', { type: 'button', class: 'job-btn drop', onclick: (e) => { e.stopPropagation(); close(app, at >= 3 ? 'refused' : 'dropped'); } }, at >= 3 ? 'Refus reçu' : 'Abandonner'),
        h('button', { type: 'button', class: 'job-btn keep', onclick: (e) => { e.stopPropagation(); setStage(app, next.id, e.currentTarget); } }, '→ ' + next.done)),
    );
  }

  function closedRow(app) {
    return h('button', { type: 'button', class: 'job-closed', onclick: () => openPage(app) },
      h('span', { class: 'found-text' },
        h('strong', {}, app.title),
        h('small', {}, [app.company, app.referral && '🤝 Cooptation', CLOSED[app.closed], `étape « ${STAGES[stageIndex(app)].label} »`].filter(Boolean).join(' · '))));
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
    // Recherche : tous les mots tapés doivent se trouver dans le poste ou l'entreprise.
    const words = plain(query).split(/\s+/).filter(Boolean);
    const found = (a) => { const text = plain(a.title + ' ' + a.company); return words.every((w) => text.includes(w)); };
    const apps = all.filter((a) => (state.jobFilter === 'all' || a.note_id === state.jobFilter) && found(a));
    const open = apps.filter((a) => !a.closed);
    const spotted = open.filter((a) => a.stage === 'spotted').sort((a, b) => b.created_at.localeCompare(a.created_at));
    // En cours : les plus avancées en haut, puis celles qui attendent depuis le plus longtemps.
    const active = open.filter((a) => a.stage !== 'spotted')
      .sort((a, b) => stageIndex(b) - stageIndex(a) || (a.stage_at ?? '').localeCompare(b.stage_at ?? ''));
    const closed = apps.filter((a) => a.closed).sort((a, b) => (b.stage_at ?? '').localeCompare(a.stage_at ?? ''));

    // Une section repliable par statut : « À trier » d'abord, puis de l'étape la plus avancée à la moins avancée.
    // Les sections repliées le restent d'une visite à l'autre ; pendant une recherche, tout est déplié.
    const section = (id, label, list, body, dot) => h('details', {
      class: 'done-group job-group', open: words.length ? true : !folded.has(id),
      ontoggle: (e) => {
        if (words.length) return;
        e.currentTarget.open ? folded.delete(id) : folded.add(id);
        localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]));
      },
    }, h('summary', {}, dot && h('i', { class: 'job-dot' + (id === 'offer' ? ' won' : '') }), `${label} (${list.length})`), body);

    const nodes = [];
    if (spotted.length) nodes.push(section('spotted', 'À trier', spotted, h('div', { class: 'jobs-list' }, spotted.map(spottedCard))));
    for (const s of STAGES.slice(1).reverse()) {
      const here = active.filter((a) => a.stage === s.id);
      if (here.length) nodes.push(section(s.id, s.label, here, h('div', { class: 'jobs-list' }, here.map(activeCard)), true));
    }
    if (words.length && !apps.length) {
      nodes.push(h('div', { class: 'empty' }, h('span', { class: 'big' }, '🔍'),
        h('strong', {}, 'Aucune candidature trouvée'),
        `Rien ne correspond à « ${query.trim()} » dans les postes ni les entreprises.`));
    } else if (!open.length && !words.length) {
      nodes.push(h('div', { class: 'empty' }, h('span', { class: 'big' }, '🔭'),
        h('strong', {}, 'Aucune candidature en cours'),
        "Les offres repérées par ta veille arriveront ici. Tu peux aussi en ajouter une avec le bouton +."));
    }
    if (closed.length) nodes.push(section('closed', 'Closes', closed, h('div', { class: 'card' }, closed.map(closedRow))));
    $('jobs').replaceChildren(...nodes);

    const late = active.filter(toFollowUp).length;
    $('jobs-sub').textContent = [
      spotted.length && `${spotted.length} à trier`,
      active.length && `${active.length} en cours`,
      late && `${late} à relancer`,
    ].filter(Boolean).join(' · ');
  }

  // L'en-tête de la page : tout ce qu'on sait de l'offre, la barre d'étapes et le prochain geste.
  function pageHead(note) {
    const app = (state.apps ?? []).find((a) => a.id === note.app_id);
    if (!app) return h('p', { class: 'hint' }, "Cette candidature n'existe plus.");
    const at = stageIndex(app);
    const next = STAGES[at + 1];
    const late = toFollowUp(app);
    return h('div', { class: 'job card' + (app.stage === 'offer' && !app.closed ? ' won' : '') + (app.closed ? ' shut' : '') },
      h('div', { class: 'job-head-top' },
        h('h1', { class: 'job-head-title' }, app.title),
        h('button', { type: 'button', class: 'chip', onclick: () => openSheet(app) }, '✏️ Modifier')),
      metaLine(app),
      progress(app),
      h('div', { class: 'job-stage' },
        h('strong', {}, app.closed ? CLOSED[app.closed] : STAGES[at].label),
        h('span', { class: late ? 'late' : '' }, app.closed ? `à l'étape « ${STAGES[at].label} », ${since(app)}` : late ? `sans nouvelle ${since(app)}` : since(app)),
        h('span', { class: 'job-count' }, `${at + 1}/${STAGES.length}`)),
      app.why && h('p', { class: 'job-why' }, app.why),
      h('div', { class: 'job-row' }, referral(app), link(app), ficheLink(app)),
      app.description && h('details', { class: 'job-desc filled' },
        h('summary', {}, 'Annonce complète'),
        h('div', { class: 'job-desc-text' }, app.description)),
      app.closed
        ? h('div', { class: 'job-actions' },
            h('button', { type: 'button', class: 'job-btn drop', onclick: (e) => setStage(app, app.stage, e.currentTarget) }, 'Rouvrir'))
        : app.stage === 'spotted'
          ? h('div', { class: 'job-actions' },
              h('button', { type: 'button', class: 'job-btn drop', onclick: () => close(app, 'dropped') }, 'Pas pour moi'),
              h('button', { type: 'button', class: 'job-btn keep', onclick: (e) => setStage(app, 'kept', e.currentTarget) }, '👍 Je la suis'))
          : next && h('div', { class: 'job-actions' },
              h('button', { type: 'button', class: 'job-btn drop', onclick: () => close(app, at >= 3 ? 'refused' : 'dropped') }, at >= 3 ? 'Refus reçu' : 'Abandonner'),
              h('button', { type: 'button', class: 'job-btn keep', onclick: (e) => setStage(app, next.id, e.currentTarget) }, '→ ' + next.done)),
    );
  }

  // ----- Fiche d'une candidature : les informations de l'offre -----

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
    $('a-referral').checked = !!app.referral;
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
    const setQuery = (q) => {
      query = q;
      if (input.value !== q) input.value = q;
      input.parentElement.classList.toggle('filled', !!q);
      render();
    };
    const input = h('input', {
      id: 'search-jobs', type: 'search', placeholder: 'Chercher un poste ou une entreprise', enterkeyhint: 'search',
      autocomplete: 'off', 'aria-label': 'Chercher un poste ou une entreprise',
      oninput: (e) => setQuery(e.target.value),
      onkeydown: (e) => { if (e.key === 'Escape') setQuery(''); },
    });
    $('screen-jobs').querySelector('.top-row').after(h('div', { class: 'search' },
      h('span', { class: 'search-icon', html: SEARCH_SVG }),
      input,
      h('button', { type: 'button', class: 'search-clear', 'aria-label': 'Effacer la recherche', onclick: () => { setQuery(''); input.focus(); } }, '✕')));
    $('jobs-new').addEventListener('click', () => openSheet());
    $('a-cancel').addEventListener('click', () => sheet.close());
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

    $('a-delete').addEventListener('click', async () => {
      if (!confirm('Supprimer cette candidature ?')) return;
      const page = pageOf({ id: editing });
      await store.removeApp(editing);
      sheet.close();
      // Supprimée depuis sa page : on revient à la liste.
      if (page && state.screen === 'note' && currentNote() === page.id) {
        forgetNote();
        show('jobs');
      }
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
        note_id: $('a-fiche').value || null,
      };
      // Le texte de l'annonce ne part que s'il a changé.
      const description = $('a-desc').value.trim();
      if (description !== (state.apps.find((a) => a.id === editing)?.description ?? '')) fields.description = description;
      // La case cooptation ne part que si elle a changé.
      const referral = $('a-referral').checked;
      if (referral !== !!state.apps.find((a) => a.id === editing)?.referral) fields.referral = referral;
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
      // La page porte le nom du poste.
      const page = pageOf({ id: editing });
      if (page && page.title !== title) await store.updateNote(page.id, { title });
      sheet.close();
      await refresh();
    });
  }

  // ----- Widget de l'accueil -----
  // En haut, la piste : chaque candidature en cours est un pion posé sur son étape.
  // En dessous, les prochaines actions à mener, de la plus pressée à la moins pressée.

  const name = (app) => app.company || app.title;

  function track(open) {
    const MAX = 3; // pions affichés par étape, le reste est compté
    return h('div', { class: 'jw-track' }, STAGES.map((s) => {
      const here = open.filter((a) => a.stage === s.id);
      // Les offres à trier ne sont pas encore des candidatures : un seul pion avec leur nombre.
      const pawns = s.id === 'spotted'
        ? (here.length ? [h('span', { class: 'jw-pawn count', title: `${here.length} à trier` }, String(here.length))] : [])
        : [
          ...here.slice(0, MAX).map((a) => h('button', {
            type: 'button', title: `${name(a)} : ${a.title}`, 'aria-label': `${name(a)}, étape ${s.label}`,
            class: 'jw-pawn' + (toFollowUp(a) ? ' late' : '') + (a.referral ? ' referral' : '') + (s.id === 'offer' ? ' won' : ''),
            onclick: () => openPage(a),
          }, name(a).trim().charAt(0).toUpperCase())),
          here.length > MAX && h('span', { class: 'jw-pawn count' }, `+${here.length - MAX}`),
        ];
      return h('div', { class: 'jw-col' + (here.length ? ' on' : '') },
        h('div', { class: 'jw-pawns' }, pawns),
        h('i', { class: 'jw-dot' }),
        h('small', {}, s.short));
    }));
  }

  // Les actions, dans l'ordre : relances en retard, entretiens, envois, CV à préparer, offres à trier.
  function nextActions(open, goJobs) {
    const oldest = (a, b) => (a.stage_at ?? '').localeCompare(b.stage_at ?? '');
    const at = (id) => open.filter((a) => a.stage === id).sort(oldest);
    const move = (app, stage, text) => ({ text, run: (e) => setStage(app, stage, e.currentTarget) });
    const see = (app) => ({ text: 'Voir', run: () => openPage(app) });
    const list = [];
    for (const a of open.filter(toFollowUp).sort(oldest)) {
      list.push({ icon: '🔔', late: true, title: `Relancer ${name(a)}`, sub: `sans nouvelle ${since(a)}`, app: a,
        btn: a.stage === 'sent' ? move(a, 'followup', 'Relance faite') : see(a) });
    }
    for (const a of at('offer')) list.push({ icon: '🎉', title: `Répondre à ${name(a)}`, sub: `proposition reçue ${since(a)}`, app: a, btn: see(a) });
    for (const a of at('interview')) list.push({ icon: '🎤', title: `Préparer l'entretien ${name(a)}`, sub: a.title, app: a, btn: see(a) });
    for (const a of at('ready')) list.push({ icon: '🚀', title: `Envoyer à ${name(a)}`, sub: `CV et lettre prêts ${since(a)}`, app: a, btn: move(a, 'sent', 'Envoyée') });
    for (const a of at('kept')) {
      list.push({ icon: a.referral ? '🤝' : '✍️', title: a.referral ? `Cooptation, CV et lettre : ${name(a)}` : `CV et lettre pour ${name(a)}`,
        sub: `retenue ${since(a)}`, app: a, btn: move(a, 'ready', "C'est prêt") });
    }
    const n = at('spotted').length;
    if (n) list.push({ icon: '👀', title: n === 1 ? '1 offre à trier' : `${n} offres à trier`, sub: 'repérées par ta veille', btn: { text: 'Trier', run: goJobs } });
    return list;
  }

  function homeWidget({ goJobs }) {
    const open = (state.apps ?? []).filter((a) => !a.closed);
    const actions = nextActions(open, goJobs);
    const SHOWN = 3;
    return h('aside', { class: 'widget card jw' },
      h('button', { class: 'widget-title', onclick: goJobs }, '🎯 Candidatures', h('span', { class: 'go' }, '›')),
      open.length ? track(open) : h('p', { class: 'hint' }, 'Aucune candidature en cours.'),
      actions.slice(0, SHOWN).map((x) => h('div', { class: 'jw-action' + (x.late ? ' late' : '') },
        h('span', { class: 'jw-ico' }, x.icon),
        h('button', { type: 'button', class: 'jw-text', onclick: () => (x.app ? openPage(x.app) : goJobs()) },
          h('strong', {}, x.title), h('small', {}, x.sub)),
        h('button', { type: 'button', class: 'jw-btn', onclick: x.btn.run }, x.btn.text))),
      actions.length > SHOWN && h('button', { class: 'widget-more', onclick: goJobs }, actions.length - SHOWN === 1 ? '+ 1 autre action' : `+ ${actions.length - SHOWN} autres actions`),
      open.length > 0 && !actions.length && h('p', { class: 'hint' }, 'Rien à faire pour le moment : tout est entre les mains des recruteurs ⏳'),
    );
  }

  setup();
  return { render, homeWidget, pageHead, ensurePage, openPage };
}
