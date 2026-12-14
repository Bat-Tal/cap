// Affichage du texte d'une note : mise en forme légère (titres, listes, gras, italique)
// et liens [[Nom d'une note]]. Tout est construit en éléments, jamais en HTML brut.

import { h, NOTE_SVG } from './ui.js';

// Titres cités dans un texte sous la forme [[Titre]] ou [[Titre|texte affiché]].
export const LINK_RE = /\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]+))?\]\]/g;

export function linkedTitles(text) {
  return [...(text ?? '').matchAll(LINK_RE)].map((m) => m[1].trim().toLowerCase());
}

// Une ligne « [ ] Titre » est une tâche placée dans le texte. Son état vient de la to-do, pas du texte.
export const TASK_RE = /^\s*(?:[-*•]\s+)?\[[ xX]?\]\s+(.+?)\s*$/;

export function taskTitles(text) {
  return (text ?? '').split('\n').map((l) => l.match(TASK_RE)?.[1]).filter(Boolean);
}

// Le même texte où chaque [[lien]] est remplacé par des espaces : pour chercher hors des liens.
export const maskLinks = (text) => (text ?? '').replace(LINK_RE, (m) => ' '.repeat(m.length));

const INLINE_RE = /(\[\[[^\[\]\n]+\]\])|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(https?:\/\/[^\s<>]+)/g;

function inline(text, ctx) {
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
      out.push(h('button', {
        type: 'button',
        class: 'wikilink' + (isPage ? ' page-link' : '') + (target ? '' : ' ghost-link'),
        title: target ? '' : "Cette note n'existe pas encore : touche pour la créer",
        onclick: (e) => { e.stopPropagation(); ctx.onLink(title, target); },
      }, isPage && h('span', { class: 'wl-icon', html: NOTE_SVG }), alias || title));
    } else if (m[2]) {
      out.push(h('strong', {}, tok.slice(2, -2)));
    } else if (m[3]) {
      out.push(h('em', {}, tok.slice(1, -1)));
    } else {
      out.push(h('a', { href: tok, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, tok));
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ctx.resolve(titre) renvoie la note correspondante ou null ; ctx.onLink(titre, note) gère le tap.
export function renderBody(text, ctx) {
  const blocks = [];
  let para = [];
  let list = null;
  let todos = null;

  const flushTodos = () => {
    if (todos) blocks.push(todos);
    todos = null;
  };
  const flushPara = () => {
    if (!para.length) return;
    const kids = [];
    para.forEach((line, i) => {
      if (i) kids.push(h('br'));
      kids.push(...inline(line, ctx));
    });
    blocks.push(h('p', {}, kids));
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };

  for (const line of text.split('\n')) {
    const heading = line.match(/^(#{1,3})\s+(.+)/);
    const bullet = line.match(/^\s*[-*•]\s+(.+)/);
    const todo = ctx.task && line.match(TASK_RE);
    if (todo) {
      flushPara(); flushList();
      todos ??= h('div', { class: 'inline-tasks' });
      todos.append(ctx.task(todo[1]));
      continue;
    }
    flushTodos();
    if (heading) {
      flushPara(); flushList();
      blocks.push(h('h' + (heading[1].length + 1), {}, inline(heading[2], ctx)));
    } else if (bullet) {
      flushPara();
      list ??= h('ul');
      list.append(h('li', {}, inline(bullet[1], ctx)));
    } else if (!line.trim()) {
      flushPara(); flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara(); flushList(); flushTodos();
  return blocks;
}
