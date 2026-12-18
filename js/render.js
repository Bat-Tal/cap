// Affichage du texte d'une note : mise en forme légère (titres, listes, gras, italique)
// et liens [[Nom d'une note]]. Tout est construit en éléments, jamais en HTML brut.

import { h, NOTE_SVG } from './ui.js';

// Titres cités dans un texte sous la forme [[Titre]] ou [[Titre|texte affiché]].
export const LINK_RE = /\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]+))?\]\]/g;

export function linkedTitles(text) {
  return [...(text ?? '').matchAll(LINK_RE)].map((m) => m[1].trim().toLowerCase());
}

// Une ligne « [ ] Titre » est une tâche placée dans le texte. Son état vient de la to-do, pas du texte.
// Une case en tête de ligne : « [ ] » place une tâche, « ( ) » un rendez-vous. Tout le reste est commun.
export const TASK_RE = /^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s+(\S.*?)\s*$/;
// La case seule, avec ce qui la précède et l'espace qui la suit (le titre peut encore manquer).
export const BOX_RE = /^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s/;
export const isRdvLine = (line) => /^\s*(?:[-*•]\s+)?\(/.test(line ?? '') && BOX_RE.test(line ?? '');

export function taskTitles(text) {
  return (text ?? '').split('\n').map((l) => l.match(TASK_RE)?.[1]).filter(Boolean);
}

// Le même texte où chaque [[lien]] est remplacé par des espaces : pour chercher hors des liens.
export const maskLinks = (text) => (text ?? '').replace(LINK_RE, (m) => ' '.repeat(m.length));

const INLINE_RE = /(\[\[[^\[\]\n]+\]\])|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(https?:\/\/[^\s<>]+)/g;

export function inline(text, ctx) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (m[1]) {
      const [title, alias] = tok.slice(2, -2).split('|').map((x) => x.trim());
      const target = ctx.resolve(title);
      // Deux apparences : une sous-page de la note (rangement) ou un lien vers ailleurs (maillage).
      const isPage = target && ctx.isChild?.(target);
      // Un lien vers une candidature prend l'orange des annonces de la carte.
      const isJob = !!target && !!(target.app_id || target.pending);
      out.push(h('button', {
        type: 'button',
        class: 'wikilink' + (isPage ? ' page-link' : '') + (isJob ? ' to-job' : '') + (target ? '' : ' ghost-link'),
        title: target ? '' : "Cette note n'existe pas encore : touche pour la créer",
        onclick: (e) => { e.stopPropagation(); ctx.onLink(title, target); },
      }, isPage && h('span', { class: 'wl-icon', html: NOTE_SVG }), alias || title));
    } else if (m[2]) {
      // Un [[lien]] écrit dans un passage en gras ou en italique reste un lien.
      out.push(h('strong', {}, inline(tok.slice(2, -2), ctx)));
    } else if (m[3]) {
      out.push(h('em', {}, inline(tok.slice(1, -1), ctx)));
    } else {
      out.push(h('a', { href: tok, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, tok));
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Une ligne du texte donne un bloc. ctx.resolve(titre) renvoie la note correspondante ou null ;
// ctx.onLink(titre, note) gère le tap ; ctx.task(titre) dessine une tâche placée dans le texte.
// Une ligne en retrait sous une tâche lui appartient (sous-tâche avec une case, détail sans).
// « Lui appartient » = être en retrait PLUS loin que la tâche elle-même. Une tâche peut donc être mise
// en retrait sous une puce : elle reste une tâche de la page, et la puce voisine au même niveau n'est pas à elle.
export const indentOf = (line) => (line ?? '').match(/^\s*/)[0].replace(/\t/g, '  ').length;

// Lit les lignes dans l'ordre et dit, pour chacune, si elle appartient à la tâche écrite au-dessus.
export function ownedLines(lines) {
  const owned = [];
  let owner = null; // retrait de la tâche à qui reviennent les lignes suivantes
  for (const line of lines) {
    const mine = owner !== null && /^\s+\S/.test(line) && indentOf(line) > owner;
    owned.push(mine);
    if (!mine) owner = TASK_RE.test(line) ? indentOf(line) : null;
  }
  return owned;
}

export function isNested(lines, i) {
  if (!/^\s+\S/.test(lines[i] ?? '')) return false;
  let from = i;
  while (from > 0 && lines[from - 1].trim()) from--; // une ligne vide coupe toujours l'appartenance
  return ownedLines(lines.slice(from, i + 1)).pop();
}

// nested : la ligne attend d'être rangée dans la tâche du dessus ; elle en a déjà l'allure.
export function renderLine(line, ctx, nested = false) {
  if (nested && ctx.task) {
    const sub = line.match(TASK_RE);
    return h('div', { class: 'ln ln-nested' }, sub
      ? h('span', { class: 'sub' }, h('i'), h('span', {}, sub[1]))
      : h('span', { class: 'detail inline-detail' }, line.trim()));
  }
  const todo = ctx.task && line.match(TASK_RE);
  if (todo) {
    // Une tâche en retrait sous une puce est décalée comme elle (deux espaces par niveau).
    const depth = Math.min(6, Math.floor(indentOf(line) / 2));
    return h('div', { class: 'ln ln-task', style: depth ? `margin-left:${depth * 22}px` : null }, ctx.task(todo[1], isRdvLine(line)));
  }
  const heading = line.match(/^(#{1,3})\s+(.+)/);
  if (heading) return h('h' + (heading[1].length + 1), { class: 'ln' }, inline(heading[2], ctx));
  // Une puce en retrait (deux espaces par niveau, posés avec Tab) est décalée d'autant.
  const bullet = line.match(/^(\s*)[-*•]\s+(.+)/);
  if (bullet) {
    const depth = Math.min(6, Math.floor(bullet[1].replace(/\t/g, '  ').length / 2));
    return h('div', { class: 'ln ln-li', style: depth ? `margin-left:${depth * 22}px` : null }, inline(bullet[2], ctx));
  }
  if (!line.trim()) return h('div', { class: 'ln ln-empty' });
  return h('div', { class: 'ln ln-p' }, inline(line, ctx));
}

export function renderBody(text, ctx) {
  const all = text.split('\n');
  return all.map((line, i) => {
    const el = renderLine(line, ctx, isNested(all, i));
    el.dataset.i = i;
    return el;
  });
}

// La ligne en cours d'écriture : le texte brut, avec les liens et les marques en couleur.
// Seule la couleur change (jamais la graisse ni la taille), pour rester aligné sur la saisie.
export function highlight(line, ctx) {
  const out = [];
  let rest = line;
  const mark = line.match(/^(\s*(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s|#{1,3}\s|\s*[-*•]\s)/);
  if (mark) {
    out.push(h('span', { class: 'hl-mark' }, mark[0]));
    rest = line.slice(mark[0].length);
  }
  let last = 0;
  for (const m of rest.matchAll(/\[\[([^\[\]\n|]*)(?:\|[^\[\]\n]*)?\]\]/g)) {
    if (m.index > last) out.push(rest.slice(last, m.index));
    const target = m[1].trim() ? ctx.resolve(m[1]) : null;
    out.push(h('span', { class: target ? (target.app_id || target.pending ? 'hl-job' : ctx.isChild?.(target) ? 'hl-page' : 'hl-link') : 'hl-ghost' }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < rest.length) out.push(rest.slice(last));
  return out;
}
