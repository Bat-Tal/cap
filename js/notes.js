// Notes. Deux façons de les relier, qui coexistent :
//  - la profondeur (façon Notion) : une note a au plus une page parente, parent_id. C'est le rangement.
//  - le maillage (façon Obsidian) : [[Titre]] dans le texte crée un lien, sans rien déplacer.
// Les tâches affichées dans une note sont les mêmes objets que dans la to-do : un seul état, partout.

import { $, h, NOTE_SVG, LINK_SVG } from './ui.js';
import { today, label, timeOf } from './dates.js';
import { DOMAINS } from './store.js';
import { findMarker, stripMarker, domainChoices, dateChoices } from './markers.js';
import { renderBody, renderLine, inline, isNested, ownedLines, indentOf, highlight, linkedTitles, LINK_RE, TASK_RE, BOX_RE, isRdvLine, taskTitles, maskLinks } from './render.js';

const OPEN_KEY = 'cap.notes.open';
const RECENT_KEY = 'cap.notes.recent';
const FAV_KEY = 'cap.notes.fav'; // ancien rangement des favorites, par appareil : repris une fois puis vidé
const readIds = (key) => JSON.parse(localStorage.getItem(key) || '[]');

export function initNotes({ state, store, taskRow, eventRow, openTask, toggleTask, refresh, show, toast, appHead }) {
  let current = null; // id de la note ouverte
  let openedTitle = ''; // son titre à l'ouverture, pour répercuter un renommage dans les liens
  let timer = null;
  let dirty = false;
  let showDone = false; // les tâches terminées sous le texte restent repliées tant qu'on ne les demande pas
  // Écriture ligne par ligne : seule la ligne touchée repasse en texte brut, le reste garde sa mise en forme.
  const holder = $('note-body'); // zone masquée qui porte le texte de travail de la note
  const sug = $('note-suggest');
  let lineIdx = null; // numéro de la ligne en cours d'écriture
  let wrap = null;
  let ta = null;
  let hl = null;
  let downLine = null;
  let after = null;
  const lines = () => holder.value.split('\n');
  const setLines = (arr) => { holder.value = arr.join('\n'); };
  const expanded = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'));

  // ----- Petits outils sur l'arbre et les liens -----

  const byTitle = (a, b) =>
    Number(!a.title) - Number(!b.title) || a.title.localeCompare(b.title, 'fr', { numeric: true });
  // La page d'une candidature s'ouvre comme une note, mais elle est rangée à part (state.appNotes).
  const get = (id) => state.notes.find((n) => n.id === id) ?? state.appNotes.find((n) => n.id === id) ?? null;
  const exists = (id) => id && get(id);
  // Une note dont la page parente a disparu est traitée comme une note de premier niveau.
  const parentOf = (n) => (exists(n.parent_id) ? n.parent_id : null);
  const childrenOf = (id) => state.notes.filter((n) => parentOf(n) === id).sort(byTitle);
  // Ce qui est rangé dans une page : ses tâches et ses rendez-vous (les deux se placent dans le texte).
  const isRdv = (t) => t.kind === 'rdv';
  const tasksOf = (id) => [...state.tasks, ...(state.events ?? [])].filter((t) => t.note_id === id);
  const name = (n) => n.title || 'Sans titre';

  function ancestors(note) {
    const path = [];
    const seen = new Set([note.id]);
    let p = parentOf(note);
    while (p && !seen.has(p)) {
      seen.add(p);
      path.unshift(get(p));
      p = parentOf(get(p));
    }
    return path;
  }

  function descendants(id, acc = new Set()) {
    for (const c of childrenOf(id)) {
      if (!acc.has(c.id)) { acc.add(c.id); descendants(c.id, acc); }
    }
    return acc;
  }

  // Une candidature se cite par « Société · Poste » (ou par son seul intitulé).
  // Sans crochets ni barre : ces signes couperaient le lien.
  const linkName = (s) => (s ?? '').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
  const appLabel = (app) => linkName([app.company, app.title].filter(Boolean).join(' · '));
  const appByName = (title) => {
    const t = title.trim().toLowerCase();
    return state.apps.find((a) => appLabel(a).trim().toLowerCase() === t)
      ?? state.apps.find((a) => linkName(a.title).toLowerCase() === t) ?? null;
  };
  const pageOfApp = (app) => state.appNotes.find((n) => n.app_id === app.id) ?? null;
  // La page de candidature sous laquelle une page est rangée (elle-même, si c'en est une). Une page créée
  // depuis une candidature est sa sous-page : absente de l'arbre des notes, mais trouvée par la recherche.
  const jobRoot = (note) => (!note ? null : note.app_id ? note : ancestors(note).find((p) => p?.app_id) ?? null);
  // Le nom à afficher : « Société · Poste » pour la page d'une candidature.
  const pageName = (n) => {
    const app = n.app_id && state.apps.find((a) => a.id === n.app_id);
    return (app && appLabel(app)) || name(n);
  };
  // Un [[lien]] désigne d'abord une note ; sinon la page d'une candidature, si elle existe déjà.
  const byName = (title) => {
    const t = title.trim().toLowerCase();
    const note = state.notes.find((n) => n.title.trim().toLowerCase() === t);
    if (note) return note;
    const app = appByName(title);
    return (app && pageOfApp(app)) || null;
  };

  // Notes dont le texte cite [[cette note]]. La page parente et les sous-pages n'y figurent pas :
  // elles sont déjà visibles dans le fil d'Ariane et dans la page elle-même.
  function backlinks(note) {
    // Une candidature est citée par « Société · Poste » ou par son seul intitulé ; les pages des autres
    // candidatures peuvent la citer aussi.
    const app = note.app_id ? state.apps.find((a) => a.id === note.app_id) : null;
    const names = (app ? [appLabel(app), linkName(app.title)] : [note.title.trim()]).map((x) => x.toLowerCase()).filter(Boolean);
    if (!names.length) return [];
    // La candidature d'où une page est née reste listée : c'est le seul chemin visible pour y revenir.
    return [...state.notes, ...state.appNotes].filter((n) =>
      n.id !== note.id && (n.id !== parentOf(note) || n.app_id) && parentOf(n) !== note.id && linkedTitles(n.body).some((x) => names.includes(x)),
    ).sort(byTitle);
  }

  // Tâches et rendez-vous dont le détail cite [[cette page]]. Ceux déjà rangés dans la page n'y figurent pas :
  // ils sont dans ses tâches.
  function citedBy(note) {
    const app = note.app_id ? state.apps.find((a) => a.id === note.app_id) : null;
    const names = (app ? [appLabel(app), linkName(app.title)] : [note.title.trim()]).map((x) => x.toLowerCase()).filter(Boolean);
    if (!names.length) return [];
    const seen = new Set();
    return [...(state.events ?? []), ...state.tasks].filter((t) => {
      if (seen.has(t.id) || t.note_id === note.id) return false;
      seen.add(t.id);
      return linkedTitles(t.title + '\n' + (t.notes ?? '')).some((x) => names.includes(x));
    }).sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  }

  // Position d'un titre écrit en clair dans un texte (hors des liens déjà faits), ou -1.
  // « Très approchant » compte aussi, comme dans Obsidian : sans tenir compte des majuscules, des accents,
  // d'un pluriel en s ou x, ni de la ponctuation entre les mots (« product-owner », « Product  Owner »).
  // Renvoie { at, len } : où le titre est écrit, et sur quelle longueur (elle peut différer du titre).
  const flat = (s) => Array.from({ length: s.length }, (_, i) => s[i].normalize('NFD')[0]).join(''); // sans accents, même longueur
  function findPlain(body, title) {
    const words = flat(title.trim()).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (words.join('').length < 4) return null;
    const safe = words.map((w) => {
      const stem = w.length >= 4 ? w.replace(/[sx]$/i, '') : w;
      return stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (w.length >= 4 ? '[sx]?' : '');
    }).join('[^\\p{L}\\p{N}\\n]{1,3}');
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${safe}(?![\\p{L}\\p{N}])`, 'iu').exec(flat(maskLinks(body)));
    return m ? { at: m.index, len: m[0].length } : null;
  }
  // La phrase où le titre est écrit, coupée autour de lui : [avant, le passage, après].
  function excerpt(body, { at, len }) {
    const line = body.lastIndexOf('\n', at - 1) + 1;
    const from = Math.max(line, at - 50);
    const next = body.indexOf('\n', at + len);
    const end = next < 0 ? body.length : next;
    const to = Math.min(end, at + len + 60);
    const bare = (x) => x.replace(/\[\[|\]\]|\*\*/g, '');
    let before = bare(body.slice(from, at));
    before = from === line ? before.replace(/^\s*(?:[-*•]\s+)?(?:(?:\[[ xX]?\]|\([ xX]?\))\s+)?(?:#{1,3}\s+)?/, '') : '… ' + before;
    return [before, body.slice(at, at + len), bare(body.slice(at + len, to)) + (to < end ? ' …' : '')];
  }

  // Écrit le lien vers `target` à la place du texte situé en [start, end[.
  const linked = (body, start, end, target) => {
    const shown = body.slice(start, end);
    return body.slice(0, start) + (shown === target ? `[[${target}]]` : `[[${target}|${shown}]]`) + body.slice(end);
  };

  // Liens possibles mais pas encore faits : un titre de page écrit en clair, ici ou ailleurs.
  function suggestions(note) {
    const out = [];
    const mine = new Set(linkedTitles(note.body));
    const up = new Set(ancestors(note).map((a) => a.id));
    const down = descendants(note.id); // une sous-page qui cite sa page mère : le rangement le dit déjà
    const title = note.title.trim();
    for (const other of [...state.notes].sort(byTitle)) {
      if (other.id === note.id || !other.title.trim()) continue;
      const t = other.title.trim();
      if (!up.has(other.id) && !mine.has(t.toLowerCase())) {
        const hit = findPlain(note.body, t);
        if (hit) out.push({ from: note, to: other, ...hit, here: true });
      }
      if (title && !down.has(other.id) && !linkedTitles(other.body).includes(title.toLowerCase())) {
        const hit = findPlain(other.body, title);
        if (hit) out.push({ from: other, to: note, ...hit, here: false });
      }
    }
    // D'abord ce qui est écrit ici, puis les pages qui citent celle-ci.
    return out.sort((a, b) => Number(b.here) - Number(a.here)).slice(0, 8);
  }

  // Domaine d'une tâche créée dans une note : celui du dossier de premier niveau.
  function domainOf(note) {
    if (jobRoot(note)) return 'candidatures';
    const root = (ancestors(note)[0] ?? note).title.toLowerCase();
    if (root.startsWith('chômage') || root.startsWith('chomage')) return 'chomage';
    if (root.startsWith('micro')) return 'micro';
    if (root.startsWith('candidat')) return 'candidatures';
    return 'perso';
  }

  // Crée dans la to-do les tâches écrites « [ ] Titre » dans le texte et qui n'existent pas encore.
  // Ce qui est écrit en retrait juste sous une tâche lui appartient : « [ ] … » est une sous-tâche,
  // une ligne sans case est son détail. Ces lignes sont rangées dans la tâche et quittent le texte de la note.
  async function syncTasks() {
    const note = get(current);
    if (!note) return false;
    const keep = [];
    const subs = new Map(); // titre de la tâche -> ce qui est écrit en retrait dessous
    let owner = null;
    const all = note.body.split('\n');
    const owned = ownedLines(all);
    const rdvLines = new Set(); // titres placés avec « ( ) » : ce sont des rendez-vous
    all.forEach((line, i) => {
      const m = line.match(TASK_RE);
      if (m && !owned[i] && isRdvLine(line)) rdvLines.add(m[1].toLowerCase());
      // En retrait plus loin que la tâche du dessus : avec une case c'est une sous-tâche, sans case c'est
      // son détail. Une ligne au même niveau qu'elle (la puce voisine, par exemple) reste dans la page.
      if (owner && owned[i]) {
        subs.set(owner, [...(subs.get(owner) ?? []), m ? `[ ] ${m[1]}` : line.trim()]);
        return;
      }
      owner = m ? m[1].toLowerCase() : null;
      keep.push(line);
    });
    let made = false;
    const body = keep.join('\n');
    if (body !== note.body) {
      await store.updateNote(note.id, { body });
      note.body = body;
      holder.value = body;
      made = true;
    }
    const mine = new Map(tasksOf(note.id).map((t) => [t.title.trim().toLowerCase(), t]));
    const inBody = new Set(taskTitles(body).map((x) => x.toLowerCase()));
    for (const title of taskTitles(body)) {
      const key = title.toLowerCase();
      const extra = subs.get(key) ?? [];
      let t = mine.get(key);
      // Domaine et date choisis en tapant # ou | sur la ligne ; « from » : la tâche que cette ligne
      // désignait avant qu'on en réécrive le titre, qui est alors renommée au lieu d'être doublée.
      const { from, ...attrs } = pending.get(note.id + '\n' + key) ?? {};
      pending.delete(note.id + '\n' + key);
      const old = from && tasksOf(note.id).find((x) => x.id === from);
      if (old && (t === old || (!t && !inBody.has(old.title.trim().toLowerCase())))) {
        attrs.title = title;
        t = old;
        mine.set(key, old);
      }
      // La case écrite dans le texte dit ce que c'est : « ( ) » un rendez-vous, « [ ] » une tâche.
      const rdv = rdvLines.has(key);
      if (t && isRdv(t) !== rdv) attrs.kind = rdv ? 'rdv' : 'task';
      if (!t) {
        mine.set(key, await store.add({ title, note_id: note.id, domain: domainOf(note), due: null, ...(rdv ? { kind: 'rdv' } : {}), ...attrs, notes: extra.join('\n') }));
        made = true;
        continue;
      }
      if (extra.length) {
        const old = (t.notes ?? '').split('\n');
        const fresh = extra.filter((l) => !old.some((o) => o.replace(/\[[xX]\]/, '[ ]').trim() === l));
        if (fresh.length) await store.update(t.id, { notes: [t.notes, ...fresh].filter(Boolean).join('\n') });
        made = true;
      }
      if (Object.keys(attrs).length) {
        await store.update(t.id, attrs);
        made = true;
      }
    }
    // Les tâches dont la ligne a été effacée au clavier quittent aussi la to-do, sauf si leur titre
    // est toujours écrit quelque part dans le texte (ligne retapée ou déplacée entre-temps).
    let gone = 0;
    for (const id of [...dropped]) {
      dropped.delete(id);
      const t = tasksOf(note.id).find((x) => x.id === id);
      if (!t || inBody.has(t.title.trim().toLowerCase())) continue;
      await store.remove(id);
      gone += 1;
    }
    if (gone) toast(gone > 1 ? `${gone} tâches supprimées 🗑️` : 'Tâche supprimée 🗑️');
    return made || gone > 0;
  }

  const saveExpanded = () => localStorage.setItem(OPEN_KEY, JSON.stringify([...expanded]));

  // ----- Liste : l'arbre des notes -----

  function treeRow(note, depth) {
    const kids = childrenOf(note.id);
    const isOpen = expanded.has(note.id);
    const tasks = tasksOf(note.id);
    // Deux compteurs : ce qui est à faire aujourd'hui ou en retard, puis ce qui attend plus tard.
    const t0 = today();
    const now = tasks.filter((t) => !t.done && t.due && t.due <= t0).length;
    const later = tasks.filter((t) => !t.done).length - now;
    const rows = [
      h('div', { class: 'tree-row', style: `padding-left:${6 + depth * 20}px` },
        kids.length
          ? h('button', {
              class: 'chev' + (isOpen ? ' open' : ''),
              'aria-label': isOpen ? 'Replier' : 'Déplier', 'aria-expanded': String(isOpen),
              onclick: () => { isOpen ? expanded.delete(note.id) : expanded.add(note.id); saveExpanded(); renderList(); },
            }, '›')
          : h('span', { class: 'chev none' }),
        h('button', { class: 'tree-title', onclick: () => open(note.id) },
          h('span', { class: 'tree-icon', html: NOTE_SVG }),
          h('span', { class: 'tree-name' + (note.title ? '' : ' untitled') }, name(note)),
          kids.length > 0 && h('span', { class: 'badge' }, String(kids.length)),
          now > 0 && h('span', { class: 'badge now' }, `${now} aujourd'hui`),
          later > 0 && h('span', { class: 'badge todo' }, `${later} plus tard`),
        ),
      ),
    ];
    if (isOpen) for (const k of kids) rows.push(...treeRow(k, depth + 1));
    return rows;
  }

  function renderList() {
    const roots = childrenOf(null);
    const wasOpen = $('notes-list').querySelector('details.trash')?.open;
    $('notes-list').replaceChildren(...[
      roots.length
        ? h('div', { class: 'card tree' }, roots.flatMap((n) => treeRow(n, 0)))
        : h('div', { class: 'empty' }, h('strong', {}, 'Aucune note'), 'Crée la première avec le bouton + en haut.'),
      trash(),
    ].filter(Boolean));
    if (wasOpen) $('notes-list').querySelector('details.trash')?.setAttribute('open', '');
  }

  // Corbeille : les pages supprimées y restent, on peut les remettre en place ou les effacer pour de bon.
  function trash() {
    const gone = [...(state.archived ?? [])].sort((a, b) => (b.archived_at ?? '').localeCompare(a.archived_at ?? ''));
    if (!gone.length) return null;
    const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    return h('details', { class: 'done-group trash' },
      h('summary', {}, `Corbeille (${gone.length})`),
      h('div', { class: 'card' }, gone.map((n) =>
        h('div', { class: 'trash-row' },
          h('span', { class: 'tree-icon page', html: NOTE_SVG }),
          h('span', { class: 'trash-name' }, name(n), h('small', {}, `Supprimée le ${day(n.archived_at)}`)),
          h('button', { type: 'button', class: 'chip', onclick: async () => {
            await store.restoreNote(n.id);
            await refresh();
            toast('Page restaurée ♻️');
          } }, 'Restaurer'),
          h('button', { type: 'button', class: 'chip danger', 'aria-label': 'Effacer définitivement', onclick: async () => {
            if (!confirm(`Effacer définitivement « ${name(n)} » ? C'est irréversible.`)) return;
            await store.removeNote(n.id);
            await refresh();
          } }, 'Effacer')))),
    );
  }

  // ----- Une note ouverte -----

  // Le titre grandit avec son contenu, sans barre de défilement interne.
  function grow() {
    const el = $('note-title');
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }

  function open(id) {
    const note = get(id);
    if (!note) return false;
    quitEditor();
    current = id;
    openedTitle = note.title;
    dirty = false;
    $('note-title').value = note.title;
    holder.value = note.body;
    $('note-saved').textContent = '';
    if (!note.app_id) localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readIds(RECENT_KEY).filter((x) => x !== id)].slice(0, 12)));
    show('note'); // redessine la page via renderTasks()
    $('note-main').scrollTop = 0;
    barTitle();
    if (!note.title && !note.body) $('note-title').focus();
    return true;
  }

  const ctxOf = (note) => ({
    // Une candidature sans page encore reste un vrai lien (pas un lien « à créer ») : sa page naît au premier clic.
    resolve: (title) => byName(title) ?? (appByName(title) ? { pending: true } : null),
    onLink: followLink,
    isChild: (target) => parentOf(target) === note.id,
    task: (title, rdv = false) => {
      const t = tasksOf(note.id).find((x) => x.title.trim().toLowerCase() === title.toLowerCase());
      if (t) return taskRow(t, { showNote: false, stay: true, inline: true });
      // Ligne tout juste écrite, pas encore devenue une tâche : le rond et le bouton « ⋯ » la créent
      // puis réagissent comme sur une vraie (cocher, ouvrir la fiche). Le titre, lui, rouvre la ligne.
      const tap = (then) => async (e) => {
        e.stopPropagation();
        const made = await adopt(title);
        if (made) then(made);
      };
      return h('div', { class: 'task inline' + (rdv ? ' is-rdv' : '') },
        h('button', {
          class: 'check', 'aria-label': 'Marquer comme fait',
          onclick: tap((made) => toggleTask(made, $('note-view').querySelector(`.task[data-id="${made.id}"] .check`), true)),
        }, h('i')),
        h('div', { class: 'body' }, h('span', { class: 'title' }, detail(title)),
          h('button', { type: 'button', class: 'task-more', 'aria-label': 'Ouvrir la fiche de la tâche', title: 'Ouvrir la fiche', onclick: tap(openTask) }, '⋯')));
    },
  });

  // Transforme tout de suite en tâche une ligne « [ ] Titre » du texte, sans attendre la fin de l'écriture.
  async function adopt(title) {
    const id = current;
    quitEditor();
    await save();
    if (current !== id) return null;
    await syncTasks();
    await refresh();
    if (current !== id) return null;
    return tasksOf(id).find((x) => x.title.trim().toLowerCase() === title.toLowerCase()) ?? null;
  }

  // Dessine le texte. La ligne en cours d'écriture, s'il y en a une, n'est jamais touchée.
  function renderText(note) {
    if (!dirty && lineIdx === null) holder.value = note.body;
    const view = $('note-view');
    if (!holder.value.trim() && lineIdx === null) {
      const empty = h('div', { class: 'ln ln-placeholder' }, 'Écris ici… [[ pour un lien vers une page, [ ] en début de ligne pour une tâche.');
      empty.dataset.i = 0;
      view.replaceChildren(empty);
    } else {
      const els = renderBody(holder.value, ctxOf(note));
      if (lineIdx !== null && wrap?.parentNode === view) {
        while (wrap.previousSibling) wrap.previousSibling.remove();
        while (wrap.nextSibling) wrap.nextSibling.remove();
        wrap.before(...els.slice(0, lineIdx));
        wrap.after(...els.slice(lineIdx + 1));
      } else {
        view.replaceChildren(...els);
      }
    }
    renderChildren(note);
    grow();
  }

  // Sous-pages : celles déjà citées dans le texte n'y sont pas répétées.
  function renderChildren(note) {
    const cited = new Set(linkedTitles(holder.value));
    const kids = childrenOf(note.id);
    const rest = kids.filter((k) => !cited.has(k.title.trim().toLowerCase()));
    $('note-children-title').textContent = rest.length < kids.length ? 'Autres sous-pages' : 'Sous-pages';
    $('note-children-title').hidden = !rest.length;
    $('note-children-title').dataset.n = rest.length;
    $('note-children').replaceChildren(
      rest.length
        ? h('div', { class: 'card' }, rest.map((k) => {
            const nb = childrenOf(k.id).length;
            return h('button', { class: 'page-row', onclick: () => go(k.id) },
              h('span', { class: 'tree-icon page', html: NOTE_SVG }),
              h('span', { class: 'tree-name' + (k.title ? '' : ' untitled') }, name(k)),
              nb > 0 && h('span', { class: 'badge' }, String(nb)),
              h('span', { class: 'go' }, '›'),
            );
          }))
        : '',
    );
  }

  // ----- La ligne en cours d'écriture -----

  const park = () => { $('note-view').after(sug); hideSuggest(); };

  // Referme la ligne en cours : elle reprend sa mise en forme, sans toucher aux autres.
  function closeEditor() {
    if (lineIdx === null) return;
    stash();
    // Une case « [ ] » restée vide (posée par Entrée après une tâche) ne traîne pas dans le texte.
    const all = lines();
    if (/^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s+$/.test(all[lineIdx] ?? '')) {
      all[lineIdx] = '';
      setLines(all);
      touched();
    }
    const note = get(current);
    park();
    const el = note ? renderLine(lines()[lineIdx] ?? '', ctxOf(note), isNested(lines(), lineIdx)) : h('div', { class: 'ln' });
    el.dataset.i = lineIdx;
    // L'état est remis à zéro avant de retirer la ligne : retirer un champ qui a le focus déclenche
    // aussitôt son « blur », qui ne doit pas refermer la ligne une seconde fois.
    const old = wrap;
    lineIdx = null;
    wrap = ta = hl = null;
    old.replaceWith(el);
  }

  // Ce qu'on a choisi avec # ou | sur la ligne en cours attend, rangé sous le titre de la tâche,
  // que la ligne devienne (ou retrouve) sa tâche dans syncTasks().
  const pending = new Map();
  // Tâches dont la ligne vient d'être effacée du texte (ou a perdu son rond) : syncTasks() les supprime,
  // sinon elles reviendraient sous le texte, dans « Autres tâches ».
  const dropped = new Set();
  function stash() {
    if (ta?.task && current && !TASK_RE.test(lines()[lineIdx] ?? '')) dropped.add(ta.task.id);
    const title = ta && (lines()[lineIdx] ?? '').match(TASK_RE)?.[1];
    if (!title || !current) return;
    const renamed = ta.task && ta.task.title.trim() !== title;
    if (!ta.attrs && !renamed) return;
    const key = current + '\n' + title.toLowerCase();
    pending.set(key, { ...pending.get(key), ...ta.attrs, ...(renamed ? { from: ta.task.id } : {}) });
  }

  // À la suite du titre de la ligne en cours : les propriétés de la tâche, avec ce qui vient d'être
  // choisi par # ou |. Même allure qu'en lecture.
  function attrsOf(el) {
    const t = el?.task;
    const a = { ...(t ? { domain: t.domain, due: t.due } : {}), ...el?.attrs };
    const d = DOMAINS.find((x) => x.id === a.domain);
    const picked = el?.attrs && 'due' in el.attrs;
    const done = t?.done && !picked;
    const bits = [
      d && [h('span', { class: 'dot ' + d.id }), d.label],
      done ? h('span', {}, 'Fait') : a.due ? h('span', { class: a.due < today() ? 'late' : '' }, label(a.due)) : picked && h('span', {}, 'Sans date'),
      !done && t?.remind_at && h('span', { class: 'bell' }, '🔔 ' + timeOf(t.remind_at)),
      !done && t?.repeat && h('span', { class: 'bell', title: 'Se répète' }, '↻'),
    ].filter(Boolean);
    if (!bits.length) return null;
    return h('span', { class: 'meta ln-attrs' }, bits.flatMap((b, n) => (n ? [h('span', { class: 'sep' }), b] : [b])).flat());
  }
  const paintAttrs = () => paint();

  function quitEditor() {
    clearTimeout(after);
    closeEditor();
  }

  const paint = () => {
    const note = get(current);
    if (!ta || !note) return;
    hl.replaceChildren(...[...highlight(ta.value, ctxOf(note)), '\u200b', attrsOf(ta)].filter(Boolean));
    // Une ligne de tâche garde en écriture la mise en page de la lecture : son « [ ] » laisse la place
    // à un rond, et le titre commence au même endroit. Rien ne bouge en ouvrant ou refermant la ligne.
    const box = hl.parentNode;
    const mark = taskPre(ta.value) ? hl.querySelector('.hl-mark') : null;
    // En retrait sous une tâche, la ligne prend tout de suite la place du contenu de la tâche
    // (dès le Tab, sans attendre de la quitter) : sous-tâche avec son petit rond, ou détail.
    // Une ligne en retrait encore vide (juste après Tab puis retour arrière) compte déjà : sinon elle
    // ne prendrait sa place qu'à la première lettre tapée.
    const all = lines();
    const blank = /^\s+$/.test(ta.value) && lineIdx > 0 && (TASK_RE.test(all[lineIdx - 1]) || isNested(all, lineIdx - 1));
    const inTask = blank || isNested(all, lineIdx);
    const nested = !!mark && inTask;
    wrap?.classList.toggle('ln-nested', inTask);
    // Une tâche de la page mise en retrait sous une puce garde son décalage pendant qu'on l'écrit.
    const depth = mark && !inTask ? Math.min(6, Math.floor(indentOf(ta.value) / 2)) : 0;
    if (wrap) wrap.style.marginLeft = depth ? `${depth * 22}px` : '';
    box.classList.toggle('is-task', !!mark);
    box.classList.toggle('is-rdv', !!mark && !nested && isRdvLine(ta.value));
    box.classList.toggle('is-sub', nested);
    box.classList.toggle('is-detail', inTask && !mark);
    box.classList.toggle('done', !!mark && !!ta.task?.done);
    box.style.setProperty('--shift', mark ? `${Math.max(0, (nested ? 28 : 40) - mark.getBoundingClientRect().width)}px` : '0px');
    // Les espaces du retrait d'un détail ne décalent pas son texte : il s'aligne comme en lecture.
    let indent = 0;
    const lead = inTask && !mark ? ta.value.match(/^\s+/)?.[0].length ?? 0 : 0;
    if (lead && hl.firstChild?.nodeType === 3) {
      const range = document.createRange();
      range.setStart(hl.firstChild, 0);
      range.setEnd(hl.firstChild, Math.min(lead, hl.firstChild.length));
      indent = range.getBoundingClientRect().width;
    }
    box.style.setProperty('--indent', `${indent}px`);
  };

  // Longueur du « [ ] » qui ouvre une ligne de tâche (0 sinon). Le curseur n'y entre pas.
  const taskPre = (v) => v.match(BOX_RE)?.[0].length ?? 0;
  function clampCaret() {
    const p = ta ? taskPre(ta.value) : 0;
    if (p && ta.selectionStart < p) ta.setSelectionRange(p, Math.max(p, ta.selectionEnd));
  }

  // Redessine tout le texte puis rouvre la ligne i (après une coupure ou une fusion de lignes).
  function rebuild(i, caret) {
    const note = get(current);
    if (!note) return;
    stash();
    park();
    lineIdx = null;
    wrap = ta = hl = null;
    $('note-view').replaceChildren(...renderBody(holder.value, ctxOf(note)));
    edit(i, caret);
  }

  // Après avoir quitté l'écriture : on enregistre, et les lignes « [ ] … » deviennent de vraies tâches.
  async function settle() {
    const id = current;
    await save();
    if (current !== id || lineIdx !== null) return;
    // Un détail ou une sous-tâche est en cours d'écriture sous une tâche : on repasse quand ce sera fini,
    // pour ne pas redessiner la page sous les doigts.
    if ($('note-view').contains(document.activeElement)) { after = setTimeout(settle, 400); return; }
    // Une sélection est en train de se faire dans le texte (souris ou doigt encore appuyé), ou vient
    // d'être faite : redessiner la page l'effacerait. On attend qu'elle soit lâchée ou abandonnée.
    const picked = window.getSelection();
    if (pressing || (picked && !picked.isCollapsed && $('note-view').contains(picked.anchorNode))) { after = setTimeout(settle, 400); return; }
    if (await syncTasks()) return refresh();
    if (get(current)) renderTasks();
  }

  function typed() {
    const me = ta;
    if (!me) return;
    const arr = lines();
    if (me.value.includes('\n')) { // collage de plusieurs lignes, ou touche Entrée non interceptée
      const parts = me.value.split('\n');
      arr.splice(lineIdx, 1, ...parts);
      setLines(arr);
      touched();
      return rebuild(lineIdx + parts.length - 1);
    }
    arr[lineIdx] = me.value;
    setLines(arr);
    paint();
    touched();
    suggest();
  }

  function edit(i, caret = null) {
    const note = get(current);
    if (!note) return;
    clearTimeout(after);
    closeEditor();
    const arr = lines();
    i = Math.max(0, Math.min(i, arr.length - 1));
    lineIdx = i;
    const me = h('textarea', { class: 'ln-input', rows: '1', 'aria-label': 'Ligne de la note', autocapitalize: 'sentences' });
    me.value = arr[i];
    // La tâche que cette ligne désigne déjà : ses propriétés s'affichent, et réécrire le titre la renomme.
    const was = arr[i].match(TASK_RE)?.[1].toLowerCase();
    me.task = (was && tasksOf(note.id).find((x) => x.title.trim().toLowerCase() === was)) || null;
    ta = me;
    hl = h('div', { class: 'ln-hl', 'aria-hidden': 'true' });
    wrap = h('div', { class: 'ln ln-edit' + (isNested(arr, i) ? ' ln-nested' : '') }, h('div', { class: 'ln-box' }, hl, me), sug);
    wrap.dataset.i = i;
    // Le détail et les sous-tâches de la tâche restent sous son titre pendant qu'on l'écrit.
    // Les toucher referme le titre et agit sur eux comme en lecture (cocher, réécrire sur place).
    if (me.task?.notes?.trim()) {
      const extras = h('div', { class: 'ln-extras' });
      extras.append(...taskRow(me.task, { showNote: false, stay: true, inline: true }).querySelectorAll('.inline-detail, .subs'));
      const KINDS = ['sub-check', 'inline-detail', 'sub'];
      extras.addEventListener('pointerdown', (e) => e.preventDefault());
      extras.addEventListener('click', (e) => {
        e.stopPropagation();
        const hit = e.target.closest(KINDS.map((k) => '.' + k).join(', '));
        if (!hit || ta !== me) return;
        const sel = '.' + KINDS.find((k) => hit.classList.contains(k));
        const n = [...extras.querySelectorAll(sel)].indexOf(hit);
        const at = lineIdx;
        quitEditor();
        after = setTimeout(settle, 250);
        $('note-view').children[at]?.querySelectorAll(sel)[n]?.click();
      }, true);
      wrap.insertBefore(extras, sug);
    }
    const view = $('note-view');
    const old = view.children[i];
    if (old) old.replaceWith(wrap); else view.replaceChildren(wrap);
    paint();
    paintAttrs();
    me.focus();
    const c = caret ?? me.value.length;
    me.setSelectionRange(c, c);
    clampCaret();

    me.addEventListener('input', typed);
    me.addEventListener('blur', (e) => {
      if (ta !== me || sug.contains(e.relatedTarget)) return; // le choix d'une date dans les puces garde la ligne ouverte
      closeEditor();
      after = setTimeout(settle, 250);
    });

    // Crochets façon Obsidian : [ entoure la sélection, ou pose la paire [] autour du curseur.
    me.addEventListener('beforeinput', (e) => {
      if (e.inputType !== 'insertText' || e.isComposing) return;
      const { selectionStart: s, selectionEnd: t, value: v } = me;
      if (e.data === '[') {
        e.preventDefault();
        me.value = v.slice(0, s) + '[' + v.slice(s, t) + ']' + v.slice(t);
        me.setSelectionRange(s + 1, t + 1);
        typed();
      } else if (e.data === '(' && s === t && /^\s*(?:[-*•]\s+)?$/.test(v.slice(0, s))) {
        // En tête de ligne, « ( » ouvre la case d'un rendez-vous, comme « [ » celle d'une tâche.
        e.preventDefault();
        me.value = v.slice(0, s) + '()' + v.slice(s);
        me.setSelectionRange(s + 1, s + 1);
        typed();
      } else if (e.data === ')' && s === t && v[s] === ')' && /^\s*(?:[-*•]\s+)?\([ xX]?$/.test(v.slice(0, s))) {
        // « () » en début de ligne : l'espace vient tout seul, et la case du rendez-vous apparaît aussitôt.
        e.preventDefault();
        if (!/^\s/.test(v.slice(s + 1))) {
          me.value = v.slice(0, s + 1) + ' ' + v.slice(s + 1);
          me.setSelectionRange(s + 2, s + 2);
          return typed();
        }
        me.setSelectionRange(s + 1, s + 1);
      } else if (e.data.length === 1 && !/[\sxX]/.test(e.data) && s === t && v[s] === ')'
        && /^\s*(?:[-*•]\s+)?\($/.test(v.slice(0, s)) && !v.slice(s + 1).trim()) {
        // « (titre » tapé d'une traite : la lettre passe après la case, « () titre ».
        e.preventDefault();
        me.value = v.slice(0, s + 1) + ' ' + e.data;
        me.setSelectionRange(me.value.length, me.value.length);
        typed();
      } else if (e.data === ']' && s === t && v[s] === ']') {
        e.preventDefault();
        // « [] » en début de ligne : l'espace vient tout seul, et le rond de la tâche apparaît aussitôt.
        if (/^\s*(?:[-*•]\s+)?\[[ xX]?$/.test(v.slice(0, s)) && !/^\s/.test(v.slice(s + 1))) {
          me.value = v.slice(0, s + 1) + ' ' + v.slice(s + 1);
          me.setSelectionRange(s + 2, s + 2);
          return typed();
        }
        me.setSelectionRange(s + 1, s + 1);
        suggest();
      } else if (e.data.length === 1 && !/[\sxX]/.test(e.data) && s === t && v[s] === ']'
        && /^\s*(?:[-*•]\s+)?\[$/.test(v.slice(0, s)) && !v.slice(s + 1).trim()) {
        // « [titre » tapé d'une traite en début de ligne : la lettre passe après la case, « [] titre »,
        // et le rond apparaît aussitôt. (« [[ » reste l'appel d'une page, « [x] » une case cochée.)
        e.preventDefault();
        me.value = v.slice(0, s + 1) + ' ' + e.data;
        me.setSelectionRange(me.value.length, me.value.length);
        typed();
      }
    });

    me.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const { selectionStart: s, selectionEnd: t, value: v } = me;
      const all = lines();
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!sug.hidden && sug.firstChild) return sug.firstChild.click();
        // Une liste ou une série de tâches continue toute seule ; une ligne vide de liste l'arrête.
        // Un détail en retrait sous une tâche garde aussi son retrait à la ligne suivante.
        const prefix = v.match(/^(\s*(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s+|\s*[-*•]\s+|\s+)/)?.[0] ?? '';
        if (prefix && v.trim() === prefix.trim()) {
          all[lineIdx] = '';
          setLines(all);
          touched();
          return rebuild(lineIdx, 0);
        }
        const next = prefix.replace(/\[[xX]\]/, '[ ]').replace(/\([xX]\)/, '( )');
        all.splice(lineIdx, 1, v.slice(0, s), (s >= prefix.length ? next : '') + v.slice(t));
        setLines(all);
        touched();
        rebuild(lineIdx + 1, s >= prefix.length ? next.length : 0);
      } else if (e.key === 'Backspace' && s === t && s === v.length && /^\s+(?:\[[ xX]?\]|\([ xX]?\))\s*$/.test(v)) {
        // Case vide en retrait : un retour arrière enlève la case d'un coup et garde le retrait,
        // pour écrire un détail de la tâche plutôt qu'une sous-tâche.
        e.preventDefault();
        me.value = v.match(/^\s+/)[0];
        typed();
      } else if (e.key === 'Backspace' && s === t && taskPre(v) && s <= taskPre(v)) {
        // Retour arrière au début du titre : le rond s'en va, la tâche redevient une ligne ordinaire.
        e.preventDefault();
        const indent = /^\s+/.exec(isNested(all, lineIdx) ? v : '')?.[0] ?? '';
        me.value = indent + v.slice(taskPre(v));
        me.setSelectionRange(indent.length, indent.length);
        typed();
      } else if (e.key === 'Backspace' && s === 0 && t === 0 && lineIdx > 0) {
        e.preventDefault();
        const at = all[lineIdx - 1].length;
        all.splice(lineIdx - 1, 2, all[lineIdx - 1] + v);
        setLines(all);
        touched();
        rebuild(lineIdx - 1, at);
      } else if (e.key === 'Backspace' && s === t && v[s - 1] === '[' && v[s] === ']') {
        e.preventDefault();
        me.value = v.slice(0, s - 1) + v.slice(s + 1);
        me.setSelectionRange(s - 1, s - 1);
        typed();
      } else if (e.key === 'ArrowUp' && s === t && s <= taskPre(v) && lineIdx > 0) {
        e.preventDefault();
        edit(lineIdx - 1);
      } else if (e.key === 'ArrowDown' && s === v.length && t === v.length && lineIdx < all.length - 1) {
        e.preventDefault();
        edit(lineIdx + 1, 0);
      } else if (e.key === 'Tab') {
        // Tab ne quitte jamais le texte. Sur une puce ou une tâche, il met la ligne en retrait
        // (une tâche devient sous-tâche de celle du dessus) ; Maj+Tab la ressort. Sous une tâche,
        // une ligne ordinaire se met aussi en retrait : elle devient le détail de la tâche.
        e.preventDefault();
        const above = all[lineIdx - 1] ?? '';
        const nested = TASK_RE.test(above) || /^\s+\S/.test(above);
        if (!/^\s*(?:[-*•]\s|\[[ xX]?\]|\([ xX]?\))/.test(v) && !/^\s/.test(v) && !nested) return;
        const cut = e.shiftKey ? Math.min(2, v.length - v.trimStart().length) : -2;
        me.value = cut < 0 ? '  ' + v : v.slice(cut);
        me.setSelectionRange(Math.max(0, s - cut), Math.max(0, s - cut));
        typed();
      } else if (e.key === 'Escape') {
        me.blur();
      }
    });
    me.addEventListener('keyup', () => { clampCaret(); suggest(); });
    me.addEventListener('click', () => { clampCaret(); suggest(); });
  }

  const startEditing = () => edit(0);

  // Redessine tout ce qui entoure le texte. Le texte en cours de saisie n'est jamais touché.
  function renderTasks() {
    const note = get(current);
    if (!note) return;
    const path = ancestors(note);

    // Page d'une candidature : l'en-tête de l'offre remplace le titre, et ce qui sert à ranger une note disparaît.
    const job = !!note.app_id;
    const home = jobRoot(note) ? 'Candidatures' : 'Notes';
    const descOpen = $('note-app').querySelector('details')?.open;
    $('note-app').hidden = !job;
    $('note-app').replaceChildren(job ? appHead(note) : '');
    if (descOpen) $('note-app').querySelector('details')?.setAttribute('open', '');
    for (const id of ['note-title', 'note-fav', 'note-delete', 'note-place']) $(id).hidden = job;

    $('note-fav').textContent = note.favorite ? '★' : '☆';
    $('note-fav').classList.toggle('on', !!note.favorite);

    // Fil d'Ariane
    $('note-crumbs').replaceChildren(
      h('button', { onclick: () => go(null) }, home),
      ...path.flatMap((p) => [h('span', {}, '›'), h('button', { onclick: () => go(p.id) }, pageName(p))]),
    );
    $('note-back-label').textContent = path.length ? pageName(path[path.length - 1]) : home;

    if (!dirty && document.activeElement !== $('note-title')) $('note-title').value = note.title;
    renderText(note);

    // Tâches liées : celles placées dans le texte n'y sont pas répétées.
    const tasks = tasksOf(note.id).sort((a, b) =>
      Number(a.done) - Number(b.done) || a.created_at.localeCompare(b.created_at));
    const inText = new Set(taskTitles(holder.value).map((t) => t.toLowerCase()));
    const rest = tasks.filter((t) => !inText.has(t.title.trim().toLowerCase()));
    // Les rendez-vous rangés dans la page (et pas placés dans son texte) s'affichent au-dessus des tâches.
    const others = rest.length < tasks.length; // une partie est déjà dans le texte
    const rdvs = rest.filter(isRdv)
      .sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.due ?? '9999').localeCompare(b.due ?? '9999'));
    const todos = rest.filter((t) => !isRdv(t));
    // Le compteur ne parle que de ce qui est listé ici, pas de ce qui est dans le texte. Ce qui est fini est replié au départ.
    const total = rest.length;
    const done = rest.filter((t) => t.done).length;
    const shown = showDone ? todos : todos.filter((t) => !t.done);
    const shownRdvs = showDone ? rdvs : rdvs.filter((e) => !e.done);
    $('note-tasks-title').textContent = (others ? 'Autres ' : '')
      + (todos.length && rdvs.length ? 'tâches et rendez-vous' : rdvs.length ? 'rendez-vous' : 'tâches').replace(/^./, (c) => (others ? c : c.toUpperCase()));
    $('note-tasks-head').hidden = !total;
    $('note-progress').textContent = total ? `${done}/${total}` : '';
    $('note-progress').className = total && done === total ? 'all-done' : '';
    $('note-done-toggle').hidden = !done;
    $('note-done-toggle').textContent = showDone ? 'Masquer ce qui est fini' : done > 1 ? `Voir les ${done} finis` : 'Voir celui qui est fini';
    $('note-done-toggle').setAttribute('aria-expanded', String(showDone));
    $('note-tasks').replaceChildren(
      shownRdvs.length ? h('div', { class: 'card note-rdvs' }, shownRdvs.map((e) => eventRow(e, { showNote: false }))) : '',
      shown.length ? h('div', { class: 'card' }, shown.map((t) => taskRow(t, { showNote: false, stay: true }))) : '',
    );

    // Liens suggérés
    const ideas = job ? [] : suggestions(note);
    $('note-suggested-wrap').hidden = !ideas.length;
    $('note-suggested-title').dataset.n = ideas.length;
    $('note-suggested').replaceChildren(
      h('div', { class: 'card' }, ideas.map((s) =>
        h('div', { class: 'page-row idea' },
          h('span', { class: 'tree-icon link', html: LINK_SVG }),
          h('span', { class: 'tree-name' },
            s.here ? `Cette page cite « ${name(s.to)} »` : `« ${name(s.from)} » cite cette page`,
            ((cut) => h('small', {}, cut[0], h('mark', {}, cut[1]), cut[2]))(excerpt(s.from.body, s))),
          h('button', { type: 'button', class: 'chip', onclick: () => applyIdea(s) }, 'Relier'),
        ))),
    );

    // Rétroliens
    const back = backlinks(note);
    const cited = citedBy(note);
    const events = new Set(state.events ?? []);
    $('note-backlinks-wrap').hidden = !back.length && !cited.length;
    $('note-backlinks-title').dataset.n = back.length + cited.length;
    $('note-backlinks').replaceChildren(
      h('div', { class: 'card' },
        back.map((b) =>
          h('button', { class: 'page-row', onclick: () => go(b.id) },
            h('span', { class: 'tree-icon link', html: LINK_SVG }),
            h('span', { class: 'tree-name' + (b.app_id ? ' to-job' : '') }, pageName(b)),
            h('span', { class: 'go' }, '›'),
          )),
        // Une tâche ou un rendez-vous qui cite la page dans son détail : un toucher ouvre sa fiche.
        cited.map((t) =>
          h('button', { class: 'page-row cited' + (t.done ? ' done' : ''), onclick: () => openTask(t) },
            h('span', { class: 'cited-ico', 'aria-hidden': 'true' }, events.has(t) ? '📅' : t.done ? '☑' : '☐'),
            h('span', { class: 'tree-name' }, t.title.replace(/\[\[([^\[\]|]*)(?:\|[^\[\]]*)?\]\]/g, '$1'),
              h('small', {}, [events.has(t) ? 'Rendez-vous' : 'Tâche', t.due && label(t.due), t.done && 'fait'].filter(Boolean).join(' · '))),
            h('span', { class: 'go' }, '›'),
          ))),
    );

    // Emplacement : toutes les notes sauf elle-même et ses propres sous-pages.
    const banned = descendants(note.id).add(note.id);
    const options = [h('option', { value: '' }, 'Premier niveau (aucune)')];
    // Rangée sous une candidature : elle figure dans le choix, sinon « Premier niveau » s'afficherait à tort.
    const under = get(parentOf(note));
    if (under?.app_id) options.push(h('option', { value: under.id, selected: true }, '💼 ' + pageName(under)));
    const walk = (id, depth) => {
      for (const n of childrenOf(id)) {
        if (banned.has(n.id)) continue;
        options.push(h('option', { value: n.id, selected: n.id === parentOf(note) }, '  '.repeat(depth) + name(n)));
        walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    $('note-parent').replaceChildren(...options);
  }

  // Transforme en lien un titre écrit en clair (suggestion acceptée).
  async function applyIdea(s) {
    quitEditor();
    await save();
    const from = get(s.from.id);
    const to = get(s.to.id);
    if (!from || !to) return;
    const hit = findPlain(from.body, to.title);
    if (!hit) return refresh();
    // Le texte reste écrit comme il l'était : s'il diffère du titre, il devient l'alias du lien.
    const body = linked(from.body, hit.at, hit.at + hit.len, to.title.trim());
    await store.updateNote(from.id, { body });
    if (from.id === current) holder.value = body;
    await refresh();
    toast('Lien créé 🔗');
  }

  // ----- Menu sur sélection : créer une page ou relier à une page existante -----

  let picked = null;

  function readSelection() {
    if (state.screen !== 'note' || !current) return null;
    const el = ta;
    let s = null;
    if (el && document.activeElement === el) {
      if (el.selectionStart === el.selectionEnd) return null;
      if (el.value.slice(el.selectionStart - 2, el.selectionStart) === '[[') return null; // déjà un lien
      const raw = el.value.slice(el.selectionStart, el.selectionEnd);
      const base = lines().slice(0, lineIdx).reduce((sum, l) => sum + l.length + 1, 0);
      const start = base + el.selectionStart + (raw.length - raw.trimStart().length);
      s = { mode: 'edit', text: raw.trim(), start, end: start + raw.trim().length };
    } else {
      const g = window.getSelection();
      if (!g || g.isCollapsed || !g.rangeCount) return null;
      const range = g.getRangeAt(0);
      if (!$('note-view').contains(range.commonAncestorContainer)) return null;
      const pre = document.createRange();
      pre.selectNodeContents($('note-view'));
      pre.setEnd(range.startContainer, range.startOffset);
      s = { mode: 'view', text: g.toString().trim(), before: pre.toString() };
    }
    if (!s.text || s.text.length > 80 || /[\[\]\n|]/.test(s.text)) return null;
    if (byName(s.text)?.id === current) return null;
    return s;
  }

  function renderSelection() {
    picked = readSelection();
    const menu = $('sel-menu');
    menu.hidden = !picked;
    if (!picked) return;
    const target = byName(picked.text);
    menu.replaceChildren(
      h('button', { type: 'button', onclick: applySelection },
        h('span', { class: 'tree-icon ' + (target ? 'link' : 'page'), html: target ? LINK_SVG : NOTE_SVG }),
        h('span', { class: 'sel-text' }, target ? `Relier à « ${name(target)} »` : `Créer la page « ${picked.text} »`),
      ),
    );
  }

  async function applySelection() {
    const s = picked;
    if (!s) return;
    quitEditor();
    await save();
    const note = get(current);
    if (!note) return;
    let start = s.start;
    if (s.mode === 'view') {
      // On retrouve dans le texte brut la même occurrence que celle sélectionnée à l'écran.
      const count = s.before.split(s.text).length - 1;
      start = -1;
      for (let i = 0; i <= count; i++) start = note.body.indexOf(s.text, start + 1);
      if (start < 0 && count === 0) start = note.body.indexOf(s.text);
    }
    const end = start + s.text.length;
    if (start < 0 || maskLinks(note.body).slice(start, end) !== s.text) {
      return toast("Impossible ici : ce texte est déjà dans un lien, ou à cheval sur une mise en forme.");
    }
    const target = byName(s.text);
    if (!target) await store.addNote({ title: s.text, parent_id: note.id });
    const body = linked(note.body, start, end, target ? target.title.trim() : s.text);
    await store.updateNote(note.id, { body });
    holder.value = body;
    window.getSelection()?.removeAllRanges();
    $('sel-menu').hidden = true;
    picked = null;
    await refresh();
    toast(target ? 'Lien créé 🔗' : 'Page créée ✨');
  }

  // ----- Enregistrement -----

  async function save() {
    clearTimeout(timer);
    if (!dirty || !current) return;
    dirty = false;
    const patch = { title: $('note-title').value.replace(/\s+/g, ' ').trim(), body: holder.value };
    const local = get(current);
    if (local?.app_id) delete patch.title; // le titre d'une page de candidature est celui du poste
    await store.updateNote(current, patch);
    if (local) Object.assign(local, patch);
    $('note-saved').textContent = 'Enregistré';
  }

  function touched() {
    dirty = true;
    $('note-saved').textContent = '';
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  }

  // Quitte proprement la note ouverte : enregistre, répercute un renommage dans les liens
  // des autres notes, et jette une note restée entièrement vide.
  async function close() {
    if (!current) return;
    quitEditor();
    await save();
    await syncTasks();
    const note = get(current);
    if (note) {
      const before = openedTitle.trim();
      if (!note.app_id && before && note.title && before.toLowerCase() !== note.title.toLowerCase()) {
        for (const other of state.notes) {
          if (other.id === note.id || !linkedTitles(other.body).includes(before.toLowerCase())) continue;
          const body = other.body.replace(LINK_RE, (all, title, alias) =>
            title.trim().toLowerCase() === before.toLowerCase()
              ? `[[${note.title}${alias ? '|' + alias : ''}]]`
              : all);
          await store.updateNote(other.id, { body });
        }
      }
      const empty = !note.app_id && !note.title && !note.body.trim() && !tasksOf(note.id).length && !childrenOf(note.id).length;
      if (empty) await store.removeNote(note.id);
    }
    current = null;
    hideSuggest();
  }

  // À appeler avant de changer d'onglet.
  async function leave() {
    if (state.screen !== 'note') return;
    await close();
    await refresh();
  }

  // Va vers une autre note (ou vers la liste si id est vide).
  async function go(id) {
    const back = inJobs() ? 'jobs' : 'notes';
    await close();
    await refresh();
    if (id && get(id)) open(id);
    else show(back);
  }

  // La note ouverte est-elle la page d'une candidature ?
  const inJobs = () => !!jobRoot(get(current));

  // Oublie la note ouverte sans rien enregistrer (elle vient d'être supprimée avec sa candidature).
  function forget() {
    clearTimeout(timer);
    dirty = false;
    quitEditor();
    current = null;
    hideSuggest();
  }

  // Tap sur un [[lien]] : ouvre la note, ou la crée à côté de la note courante si elle n'existe pas.
  async function followLink(title, target) {
    if (target && !target.pending) return go(target.id);
    // Lien vers une candidature qui n'a pas encore de page : on la lui crée, comme en l'ouvrant depuis son onglet.
    const app = appByName(title);
    if (app) {
      const page = pageOfApp(app) ?? await store.addNote({ title: app.title, body: app.notes ?? '', app_id: app.id });
      return go(page.id);
    }
    const here = get(current);
    // Depuis une candidature, la page créée devient sa sous-page ; ailleurs, elle se range à côté de la page ouverte.
    const created = await store.addNote({ title, parent_id: here ? (here.app_id ? here.id : parentOf(here)) : null });
    await go(created.id);
  }

  async function newNote(parent_id = null) {
    await close();
    const note = await store.addNote({ parent_id });
    if (parent_id) { expanded.add(parent_id); saveExpanded(); }
    await refresh();
    open(note.id);
  }

  // ----- Suggestions pendant la saisie de [[ -----

  function hideSuggest() {
    sug.hidden = true;
    sug.replaceChildren();
  }

  // Recherche en direct : dès que le curseur est dans [[ … ]], les pages qui correspondent s'affichent.
  function suggest() {
    const el = ta;
    if (!el) return hideSuggest();
    const before = el.value.slice(0, el.selectionStart);
    const m = before.match(/\[\[([^\[\]\n|]*)$/);
    if (!m) return suggestMarker(el);
    const q = (m[1] + el.value.slice(el.selectionStart, el.selectionEnd)).trim().toLowerCase();
    // Les candidatures se proposent aussi, sous la forme « Société · Poste » : on relie une note à une
    // candidature, ou deux candidatures entre elles. Dans la page d'une candidature, elles passent en tête.
    const here = get(current);
    const others = state.apps.filter((a) => a.id !== here?.app_id && !a.closed && appLabel(a))
      .map((a) => ({ id: 'app:' + a.id, title: appLabel(a), job: true }));
    const found = [...state.notes, ...others]
      .filter((x) => x.id !== current && x.title && x.title.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.title.toLowerCase().startsWith(q)) - Number(!b.title.toLowerCase().startsWith(q))
        || (here?.app_id ? Number(!a.job) - Number(!b.job) : q ? 0 : Number(!!a.job) - Number(!!b.job)) || byTitle(a, b))
      .slice(0, 6);
    if (!found.length) return hideSuggest();
    sug.replaceChildren(...found.map((x) =>
      h('button', {
        type: 'button', class: 'chip page' + (x.job ? ' is-job' : ''),
        onclick: (e) => {
          e.stopPropagation(); // sinon le tap remonte jusqu'au texte et ouvre une ligne
          // Le lien remplace tout ce qui se trouve entre [[ et ]].
          let rest = el.value.slice(el.selectionEnd);
          const close = rest.match(/^[^\[\]\n]*\]\]/);
          if (close) rest = rest.slice(close[0].length);
          const head = before.slice(0, m.index) + `[[${x.title}]]`;
          el.value = head + rest;
          el.setSelectionRange(head.length, head.length);
          typed();
          hideSuggest();
        },
      }, h('span', { class: 'wl-icon', html: NOTE_SVG }), x.title)));
    sug.hidden = false;
  }

  // Sur une ligne de tâche : « # » propose les domaines, « | » les dates, comme dans la fiche.
  function suggestMarker(el) {
    const mk = BOX_RE.test(el.value) && findMarker(el.value, el.selectionStart, { note: false });
    if (!mk) return hideSuggest();
    const pick = (patch) => (e) => {
      e.stopPropagation(); // sinon le tap remonte jusqu'au texte et ouvre une ligne
      const r = stripMarker(el.value, mk);
      el.value = r.value;
      el.focus();
      el.setSelectionRange(r.caret, r.caret);
      el.attrs = { ...el.attrs, ...patch };
      typed();
      paintAttrs();
    };
    const chips = mk.kind === 'domain'
      ? domainChoices(mk.q).map((d) => h('button', { type: 'button', class: 'chip', onclick: pick({ domain: d.id }) }, h('span', { class: 'dot ' + d.id }), d.label))
      : dateChoices(mk.q).map((c) => h('button', { type: 'button', class: 'chip', onclick: pick({ due: c.value }) }, c.label));
    if (mk.kind === 'date' && !mk.q) {
      chips.push(h('label', { class: 'chip', onclick: (e) => e.stopPropagation() },
        h('input', { type: 'date', 'aria-label': 'Autre date', onchange: (e) => pick({ due: e.target.value || null })(e) })));
    }
    if (!chips.length) return hideSuggest();
    sug.replaceChildren(...chips);
    sug.hidden = false;
  }

  // ----- Événements -----

  // Le nom de la page monte dans la barre du haut à mesure que son titre sort de l'écran, et redescend
  // quand il revient : l'effet suit le défilement, il ne se déclenche pas d'un coup.
  function barTitle() {
    const note = get(current);
    const bar = $('note-bar-title');
    if (!note) return bar.style.setProperty('--p', 0);
    const ref = note.app_id ? $('note-app') : $('note-title');
    const box = ref.getBoundingClientRect();
    const span = note.app_id ? Math.min(box.height, 56) : box.height;
    const edge = $('note-main').getBoundingClientRect().top;
    const p = span ? Math.max(0, Math.min(1, (edge - box.top) / span)) : 0;
    bar.firstElementChild.textContent = (note.app_id ? note.title : $('note-title').value) || 'Sans titre';
    bar.style.setProperty('--p', p.toFixed(3));
  }
  $('note-main').addEventListener('scroll', barTitle, { passive: true });

  $('note-title').addEventListener('input', () => { grow(); touched(); barTitle(); });
  $('note-title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); startEditing(); }
  });

  // Tant que la souris ou le doigt reste appuyé après un appui dans le texte, la page n'est pas redessinée.
  let pressing = false;
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { pressing = false; });

  // Une sélection faite à la souris sur le texte affiché (plusieurs paragraphes d'un coup) s'efface
  // avec Suppr ou Retour arrière, et se coupe avec Ctrl+X. Un paragraphe pris en entier disparaît ;
  // un paragraphe pris en partie perd la partie choisie, et ce qui reste du premier et du dernier se rejoint.
  function pickedLines() {
    const g = window.getSelection();
    const view = $('note-view');
    if (!current || lineIdx !== null || !g || g.isCollapsed || !g.rangeCount) return null;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) return null;
    const range = g.getRangeAt(0);
    if (!view.contains(range.commonAncestorContainer)) return null;
    const parts = [];
    for (const el of view.children) {
      if (!el.classList.contains('ln') || !range.intersectsNode(el)) continue;
      const whole = document.createRange();
      whole.selectNodeContents(el);
      const cut = whole.cloneRange();
      if (range.compareBoundaryPoints(Range.START_TO_START, whole) > 0) cut.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, whole) < 0) cut.setEnd(range.endContainer, range.endOffset);
      parts.push({ i: Number(el.dataset.i), text: cut.toString(), full: whole.toString() });
    }
    return parts.length ? parts : null;
  }

  // drop : les tâches dont la ligne part en entier sont supprimées (effacement au clavier). Un « couper »
  // les garde : la ligne collée ailleurs retrouve sa tâche.
  function deletePicked(drop = false) {
    const parts = pickedLines();
    if (!parts) return false;
    const arr = lines();
    const erased = !drop ? [] : parts.filter((p) => p.full && p.text === p.full)
      .map((p) => (arr[p.i] ?? '').match(TASK_RE)?.[1].toLowerCase()).filter(Boolean)
      .map((key) => tasksOf(current).find((x) => x.title.trim().toLowerCase() === key)).filter(Boolean);
    const first = parts[0];
    const last = parts[parts.length - 1];
    // Ce qui reste d'un paragraphe du bord : null s'il part en entier, intact si rien n'y est vraiment pris
    // ou si la partie choisie ne se retrouve pas telle quelle dans son texte (mise en forme, tâche).
    const rest = (p, side) => {
      const raw = arr[p.i] ?? '';
      if (p.text === p.full) return null;
      if (!p.text) return raw;
      if (side === 'head' && raw.endsWith(p.text)) return raw.slice(0, raw.length - p.text.length);
      if (side === 'tail' && raw.startsWith(p.text)) return raw.slice(p.text.length);
      const at = raw.indexOf(p.text);
      if (at < 0) return raw;
      return side === 'tail' ? raw.slice(at + p.text.length) : side === 'head' ? raw.slice(0, at) : raw.slice(0, at) + raw.slice(at + p.text.length);
    };
    let kept;
    if (first === last) kept = [rest(first, 'one')];
    else {
      const head = rest(first, 'head');
      const tail = rest(last, 'tail');
      const reached = first.text !== '' || first.full === '';
      // Le premier paragraphe n'est que frôlé par la sélection : il reste entier, sur sa ligne.
      kept = !reached ? [head, tail] : head != null && tail != null ? [head + tail] : [head ?? tail];
    }
    arr.splice(first.i, last.i - first.i + 1, ...kept.filter((x) => x != null));
    if (!arr.length) arr.push('');
    if (arr.join('\n') === holder.value) return false;
    for (const t of erased) dropped.add(t.id);
    setLines(arr);
    touched();
    window.getSelection().removeAllRanges();
    renderTasks();
    clearTimeout(after);
    after = setTimeout(settle, 250);
    return true;
  }

  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey && pickedLines() && deletePicked(true)) e.preventDefault();
  });
  document.addEventListener('cut', (e) => {
    if (!pickedLines()) return;
    const text = window.getSelection().toString();
    if (!deletePicked()) return;
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
  });

  // Un tap sur une suggestion ne doit pas faire perdre le focus de la zone de saisie.
  sug.addEventListener('pointerdown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });

  // Un tap sur une ligne la passe en écriture (sauf si on vient d'y sélectionner du texte).
  // Un tap sous le texte ouvre une nouvelle ligne à la fin.
  $('note-view').addEventListener('pointerdown', (e) => {
    pressing = true;
    const l = e.target.closest('.ln');
    downLine = l && !l.classList.contains('ln-edit') ? Number(l.dataset.i) : null;
  });
  $('note-view').addEventListener('click', (e) => {
    if (e.target.closest('.ln-edit') || !get(current)) return;
    if (!window.getSelection()?.isCollapsed) return;
    const l = e.target.closest('.ln');
    let i = l ? Number(l.dataset.i) : downLine;
    if (i == null) {
      const arr = lines();
      if (arr[arr.length - 1].trim()) {
        arr.push('');
        setLines(arr);
        touched();
        return rebuild(arr.length - 1);
      }
      i = arr.length - 1;
    }
    edit(i);
  });

  $('note-fav').addEventListener('click', async () => {
    if (!current) return;
    const note = get(current);
    if (!note) return;
    // L'étoile est enregistrée avec la note : elle suit sur tous les appareils.
    await store.updateNote(note.id, { favorite: !note.favorite });
    note.favorite = !note.favorite;
    renderTasks();
  });

  document.addEventListener('selectionchange', renderSelection);
  // Un tap sur le menu ne doit ni effacer la sélection ni faire perdre le focus.
  $('sel-menu').addEventListener('pointerdown', (e) => e.preventDefault());

  $('note-back').addEventListener('click', () => {
    const note = get(current);
    go(note ? parentOf(note) : null);
  });

  $('note-new').addEventListener('click', () => newNote(null));
  $('note-add-child').addEventListener('click', () => newNote(current));
  $('note-done-toggle').addEventListener('click', () => { showDone = !showDone; renderTasks(); });

  // Chaque rubrique du bas de page se replie d'un toucher sur son titre ; le choix est gardé sur l'appareil,
  // le même pour toutes les pages.
  const FOLD_KEY = 'cap.note.folded';
  let foldedParts = new Set();
  try { foldedParts = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { /* réglage illisible : tout déplié */ }
  // [clé, élément qui porte l'état, élément à toucher]
  for (const [key, head, button] of [
    ['kids', $('note-children-title'), $('note-children-title')],
    ['tasks', $('note-tasks-head'), $('note-tasks-title')],
    ['back', $('note-backlinks-title'), $('note-backlinks-title')],
    ['ideas', $('note-suggested-title'), $('note-suggested-title')],
  ]) {
    const paint = () => {
      head.classList.toggle('folded', foldedParts.has(key));
      button.setAttribute('aria-expanded', String(!foldedParts.has(key)));
    };
    button.classList.add('fold-title');
    button.setAttribute('role', 'button');
    button.tabIndex = 0;
    const flip = () => {
      if (foldedParts.has(key)) foldedParts.delete(key); else foldedParts.add(key);
      localStorage.setItem(FOLD_KEY, JSON.stringify([...foldedParts]));
      paint();
    };
    button.addEventListener('click', flip);
    button.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    paint();
  }

  $('note-parent').addEventListener('change', async (e) => {
    await save();
    const parent_id = e.target.value || null;
    await store.updateNote(current, { parent_id });
    if (parent_id) { expanded.add(parent_id); saveExpanded(); }
    await refresh();
  });

  $('note-delete').addEventListener('click', async () => {
    const note = get(current);
    if (!note) return;
    const kids = childrenOf(note.id);
    const nt = tasksOf(note.id).length;
    const parts = [];
    if (kids.length) parts.push(`Ses ${kids.length} sous-page${kids.length > 1 ? 's' : ''} remonteront d'un niveau.`);
    if (nt) parts.push(`Ses ${nt} tâche${nt > 1 ? 's' : ''} resteront dans la to-do.`);
    if (!confirm(['Mettre cette note à la corbeille ? Tu pourras la restaurer depuis l\'onglet Notes.', ...parts].join(' '))) return;
    clearTimeout(timer);
    dirty = false;
    const up = parentOf(note);
    for (const k of kids) await store.updateNote(k.id, { parent_id: up });
    await store.archiveNote(note.id);
    quitEditor();
    current = null;
    await refresh();
    if (up && get(up)) open(up);
    else show('notes');
  });

  // Le champ « + Ajouter une tâche » parle comme une ligne de tâche : « # » le domaine, « | » la date, « [[ » une page.
  const addDraft = {};
  function paintAddDraft() {
    const d = DOMAINS.find((x) => x.id === addDraft.domain);
    $('note-add-attrs').replaceChildren(...[
      d && h('button', { type: 'button', class: 'chip on', title: 'Retirer', onclick: () => { delete addDraft.domain; paintAddDraft(); } }, h('span', { class: 'dot ' + d.id }), d.label, ' ×'),
      addDraft.due && h('button', { type: 'button', class: 'chip on', title: 'Retirer', onclick: () => { delete addDraft.due; paintAddDraft(); } }, label(addDraft.due), ' ×'),
    ].filter(Boolean));
    $('note-add-attrs').hidden = !d && !addDraft.due;
  }
  function suggestAdd() {
    const input = $('note-add-input');
    const box = $('note-add-suggest');
    const caret = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, caret);
    const chip = (cls, onclick, ...kids) => h('button', { type: 'button', class: 'chip' + cls, onclick }, ...kids);
    let chips = [];
    const link = before.match(/\[\[([^\[\]|]*)$/);
    if (link) {
      chips = linkChoices(link[1].trim().toLowerCase()).map((x) => chip(' page' + (x.job ? ' is-job' : ''), () => {
        let rest = input.value.slice(caret);
        const close = rest.match(/^[^\[\]]*\]\]/);
        if (close) rest = rest.slice(close[0].length);
        const head = before.slice(0, link.index) + `[[${x.title}]]`;
        input.value = head + rest;
        input.focus();
        input.setSelectionRange(head.length, head.length);
        box.hidden = true;
      }, h('span', { class: 'wl-icon', html: NOTE_SVG }), x.title));
    } else {
      const mk = findMarker(input.value, caret, { note: false });
      const pick = (attrs) => () => {
        Object.assign(addDraft, attrs);
        const r = stripMarker(input.value, mk);
        input.value = r.value;
        input.focus();
        input.setSelectionRange(r.caret, r.caret);
        box.hidden = true;
        paintAddDraft();
      };
      if (mk?.kind === 'domain') chips = domainChoices(mk.q).map((d) => chip('', pick({ domain: d.id }), h('span', { class: 'dot ' + d.id }), d.label));
      else if (mk?.kind === 'date') chips = dateChoices(mk.q).map((c) => chip('', pick({ due: c.value }), c.label));
    }
    box.replaceChildren(...chips);
    box.hidden = !chips.length;
  }
  for (const type of ['input', 'click']) $('note-add-input').addEventListener(type, suggestAdd);
  $('note-add-input').addEventListener('keyup', (e) => { if (e.key !== 'Enter') suggestAdd(); });
  // Entrée valide la première proposition tant que des puces sont ouvertes.
  $('note-add-input').addEventListener('keydown', (e) => {
    const first = !$('note-add-suggest').hidden && $('note-add-suggest').querySelector('button');
    if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
    else if (e.key === 'Escape') $('note-add-suggest').hidden = true;
  });
  for (const id of ['note-add-suggest', 'note-add-attrs']) $(id).addEventListener('pointerdown', (e) => e.preventDefault()); // le champ garde le curseur

  $('note-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('note-add-input');
    const title = input.value.trim();
    if (!title || !current) return;
    await store.add({ title, note_id: current, domain: addDraft.domain ?? (get(current)?.app_id ? 'candidatures' : 'perso'), due: addDraft.due ?? null });
    input.value = '';
    delete addDraft.domain;
    delete addDraft.due;
    paintAddDraft();
    $('note-add-suggest').hidden = true;
    await refresh();
    input.focus();
  });

  // Si on ferme ou met l'app en arrière-plan, on n'attend pas la fin du délai pour enregistrer.
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  // Pour l'accueil : les notes favorites, puis les dernières ouvertes sur cet appareil.
  function home() {
    // Les étoiles posées avant la synchronisation étaient gardées sur l'appareil : on les envoie une fois.
    const old = readIds(FAV_KEY);
    if (old.length && state.notes.length) {
      localStorage.removeItem(FAV_KEY);
      for (const id of old) if (get(id) && !get(id).favorite) { get(id).favorite = true; store.updateNote(id, { favorite: true }); }
    }
    const favs = state.notes.filter((x) => x.favorite).sort(byTitle);
    const seen = new Set(favs.map((x) => x.id));
    const recents = readIds(RECENT_KEY).map(get).filter((x) => x && !seen.has(x.id)).slice(0, 6);
    return { favs, recents };
  }

  // Une tâche renommée, supprimée ou déliée depuis sa fiche : sa ligne « [ ] … » dans le texte suit.
  // « to » vide retire la ligne. Vaut pour une note comme pour la page d'une candidature, ouverte ou non.
  // rdv (facultatif) : la case de la ligne suit le type choisi dans la fiche, « ( ) » ou « [ ] ».
  async function moveTaskLine(id, from, to, rdv) {
    const note = get(id);
    if (!note || !from?.trim()) return;
    if (id === current) { quitEditor(); await save(); }
    const key = from.trim().toLowerCase();
    const body = note.body.split('\n').flatMap((line) => {
      const m = line.match(TASK_RE);
      if (!m || m[1].toLowerCase() !== key) return [line];
      if (!to) return [];
      let head = line.slice(0, line.lastIndexOf(m[1]));
      if (rdv !== undefined) head = head.replace(/[\[(]([ xX]?)[\])](\s+)$/, (_, c, sp) => (rdv ? `(${c})` : `[${c}]`) + sp);
      return [head + to];
    }).join('\n');
    if (body === note.body) return;
    await store.updateNote(id, { body });
    note.body = body;
    if (id === current) holder.value = body;
  }

  // Sortir d'une tâche au clavier : une nouvelle ligne s'ouvre en écriture juste sous la tâche « title »
  // de la page ouverte (et sous ce qui est encore écrit en retrait dessous), au niveau du texte.
  function lineAfterTask(title, text = '') {
    if (!current || !get(current)) return false;
    const arr = lines();
    const key = title.trim().toLowerCase();
    const i = arr.findIndex((l) => l.match(TASK_RE)?.[1].toLowerCase() === key);
    if (i < 0) return false;
    let j = i + 1;
    while (j < arr.length && isNested(arr, j)) j++;
    arr.splice(j, 0, text);
    setLines(arr);
    touched();
    rebuild(j, text.length);
    return true;
  }

  // Hors d'une page (détail d'une tâche ou d'un rendez-vous) : les [[liens]] s'affichent et s'ouvrent pareil.
  const looseCtx = {
    resolve: (title) => byName(title) ?? (appByName(title) ? { pending: true } : null),
    isChild: () => false,
    onLink: async (title, target) => {
      if (target && !target.pending) return open(target.id);
      const app = appByName(title);
      const made = app
        ? pageOfApp(app) ?? await store.addNote({ title: app.title, body: app.notes ?? '', app_id: app.id })
        : await store.addNote({ title, parent_id: null });
      await refresh();
      open(made.id);
    },
  };
  const detail = (text) => inline(text ?? '', looseCtx);
  // Pour colorer un [[lien]] pendant qu'on l'écrit : vers une candidature, une page, ou rien encore.
  const linkKind = (title) => {
    const target = title.trim() ? looseCtx.resolve(title) : null;
    return !target ? 'ghost' : target.app_id || target.pending ? 'job' : 'link';
  };
  // Les pages citées dans un détail, une fois chacune : pour les rappeler en pastilles quand le texte est coupé.
  function citedPages(text) {
    const seen = new Set();
    const out = [];
    for (const m of (text ?? '').matchAll(LINK_RE)) {
      const title = m[1].trim();
      const target = looseCtx.resolve(title);
      const key = target?.id ?? title.toLowerCase();
      if (!target || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: target.id ?? null, title: target.pending ? title : target.app_id ? title : target.title || title, job: !!(target.app_id || target.pending), open: () => looseCtx.onLink(title, target) });
    }
    return out;
  }
  // Ce que « [[ » propose : les pages, puis les candidatures en cours sous la forme « Société · Poste ».
  function linkChoices(q) {
    const jobsFound = state.apps.filter((a) => !a.closed && appLabel(a)).map((a) => ({ title: appLabel(a), job: true }));
    return [...state.notes.filter((n) => n.title).map((n) => ({ title: n.title, job: false })), ...jobsFound]
      .filter((x) => x.title.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.title.toLowerCase().startsWith(q)) - Number(!b.title.toLowerCase().startsWith(q))
        || (q ? 0 : Number(a.job) - Number(b.job)) || byTitle(a, b))
      .slice(0, 6);
  }

  return { renderList, renderTasks, open, leave, home, forget, inJobs, moveTaskLine, lineAfterTask, detail, linkChoices, linkKind, citedPages, current: () => current };
}
