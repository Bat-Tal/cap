// Carte des notes, façon Obsidian : chaque page est un point, chaque [[lien]] un trait.
// Les points se repoussent, les traits les rapprochent : les pages qui se citent se regroupent toutes seules.
// On déplace la carte, on zoome, on attrape un point pour le secouer, on touche une page pour l'ouvrir.
import { linkedTitles } from './render.js';

// Les annonces (candidatures) ont leur couleur à elles (--job, la même que leurs liens dans les notes)
// et une forme carrée. Chacune porte l'émoticône de son étape, visible dès qu'on zoome assez.
const STATUS = [
  { id: 'new', emoji: '👀', label: 'À trier' },
  { id: 'todo', emoji: '📝', label: 'À envoyer' },
  { id: 'sent', emoji: '📨', label: 'Envoyée' },
  { id: 'talk', emoji: '💬', label: 'Entretiens' },
  { id: 'offer', emoji: '🎉', label: 'Proposition' },
  { id: 'no', emoji: '❌', label: 'Refusée par la boîte' },
  { id: 'me', emoji: '🙅', label: 'Refusée par moi' },
];
const BY_STAGE = { spotted: 'new', kept: 'todo', ready: 'todo', sent: 'sent', followup: 'sent', interview: 'talk', offer: 'offer' };
// null : l'annonce reste hors de la carte (écartée dès le tri, avant toute démarche : il y en aurait trop).
function statusOf(app) {
  if (app.closed === 'refused') return 'no';
  if (app.closed) return app.closed === 'dropped' && app.stage && app.stage !== 'spotted' ? 'me' : null;
  return BY_STAGE[app.stage] ?? 'new';
}
const LINES = [
  { id: 'link', label: 'Liens [[ ]]' },
  { id: 'firm', label: 'Même société' },
];
const FILTER_KEY = 'cap.graph.filters';
const GAP_KEY = 'cap.graph.gap';
const RANK = { tree: 0, firm: 1, link: 2 }; // quand deux traits relient les mêmes points, le plus fort reste
const PALETTE = ['#4f8cff', '#2fbf8a', '#a877ff', '#ef5da8', '#22b8cf', '#f0625a'];

export function initGraph({ state, h, openNote, openApp }) {
  const canvas = h('canvas', { class: 'graph-canvas', 'aria-label': 'Carte des liens entre les notes' });
  const stats = h('span', { class: 'sub' });
  const treeToggle = h('button', { type: 'button', class: 'chip on', 'aria-pressed': 'true' }, 'Arborescence');
  const jobsToggle = h('button', { type: 'button', class: 'chip on graph-jobs', 'aria-pressed': 'true' }, h('i'), 'Annonces');
  const filterToggle = h('button', { type: 'button', class: 'chip graph-filter-open', 'aria-expanded': 'false' }, 'Filtres');
  const panel = h('div', { class: 'graph-filters', hidden: '' });
  const pick = h('button', { type: 'button', class: 'graph-pick', hidden: '' });
  const empty = h('div', { class: 'empty graph-empty', hidden: '' }, h('strong', {}, 'Pas encore de carte'), 'Écris [[ dans une note pour la relier à une autre page.');
  const grip = h('div', { class: 'graph-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Largeur de la page et de la carte', title: 'Glisser pour régler la largeur, double-clic pour revenir au milieu' });
  const root = h('div', { class: 'graph', id: 'graph', role: 'dialog', 'aria-label': 'Carte des notes', hidden: '' },
    h('header', { class: 'graph-top' },
      h('button', { type: 'button', class: 'ghost graph-close', onclick: () => close() }, '‹ Fermer'),
      h('h1', {}, 'Carte'),
      stats,
      h('span', { class: 'spacer' }),
      jobsToggle,
      treeToggle,
      filterToggle),
    h('div', { class: 'graph-stage' }, canvas, empty, pick, panel),
    grip);
  root.hidden = true;
  pick.hidden = true;
  empty.hidden = true;
  panel.hidden = true;
  document.body.append(root);
  const ctx = canvas.getContext('2d');

  let nodes = [];
  let edges = [];
  let showTree = true;
  let showJobs = true;
  // Ce que les filtres masquent : « top:<id> » un dossier, « lone » les pages hors dossier, « st:<étape> » des
  // annonces, « link » / « firm » des traits, « alone » les pages sans aucun trait. Gardé sur l'appareil.
  let off = new Set();
  try { off = new Set(JSON.parse(localStorage.getItem(FILTER_KEY) || '[]')); } catch { /* réglage illisible : aucun filtre */ }
  let folders = []; // dossiers de premier niveau présents, pour le panneau des filtres
  let seenStatus = new Set();
  let split = false; // une note est ouverte à gauche, la carte reste à droite
  let sig = '';
  let kfit = 1; let kfull = 1;
  let track = null; // point que la carte garde au centre, tant qu'on ne la déplace pas
  let alpha = 0; // chaleur de la simulation : elle se calme toute seule
  // Écartement des points, réglé au curseur : 0 au milieu (la distance d'origine), de -1 (serré) à 1 (écarté).
  let gap = Number(localStorage.getItem(GAP_KEY)) || 0;
  const spread = () => 2.5 ** Math.max(-1, Math.min(1, gap));
  const gapInput = h('input', { type: 'range', min: '-1', max: '1', step: '0.05', 'aria-label': 'Longueur des traits' });
  gapInput.value = String(gap);
  gapInput.addEventListener('input', () => {
    gap = Number(gapInput.value);
    localStorage.setItem(GAP_KEY, String(gap));
    alpha = Math.max(alpha, 0.7); // la carte se replace tout de suite, sous le doigt
    auto = false; // sans recadrage : sinon le zoom compenserait, et on ne verrait rien changer
    track = null;
  });
  const gapRow = h('div', { class: 'graph-filter-group graph-gap' }, h('small', {}, 'Longueur des traits'),
    h('div', { class: 'graph-gap-row' }, h('span', {}, 'Courts'), gapInput, h('span', {}, 'Longs')));
  let view = { k: 1, x: 0, y: 0 }; // zoom et décalage ; l'origine du monde est au centre de l'écran
  let auto = true; // tant qu'on n'a pas bougé la carte, elle se cadre toute seule
  let hover = null;
  let selected = null;
  let frame = 0;
  let W = 0;
  let H = 0;
  let colors = {};
  let born = 0;

  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  function build() {
    const notes = state.notes;
    const byId = new Map();
    const old = new Map(nodes.map((n) => [n.id, n]));
    nodes = notes.map((n, i) => {
      const was = old.get(n.id);
      const a = i * 2.39996; // angle d'or : un départ en spirale, serré, qui s'ouvre ensuite
      const r = 8 * Math.sqrt(i + 1);
      const node = { id: n.id, title: n.title || 'Sans titre', x: was?.x ?? Math.cos(a) * r, y: was?.y ?? Math.sin(a) * r, vx: 0, vy: 0, deg: 0, links: 0, near: new Set() };
      byId.set(n.id, node);
      return node;
    });
    const parent = (n) => (n.parent_id && byId.has(n.parent_id) ? n.parent_id : null);
    const raw = new Map(notes.map((n) => [n.id, n]));
    // Couleur : une par dossier de premier niveau, pour voir d'un coup d'œil les familles de pages.
    // Une page seule à la racine, sans sous-page, reste grise.
    const tops = new Map();
    for (const n of notes) {
      let top = n;
      const seen = new Set([n.id]);
      while (parent(top) && !seen.has(parent(top))) { top = raw.get(parent(top)); seen.add(top.id); }
      byId.get(n.id).top = top.id;
      byId.get(n.id).depth = seen.size - 1; // 0 pour un dossier de premier niveau, 1 pour ses pages…
      if (top !== n) tops.set(top.id, top.title);
    }
    const order = [...tops].sort((a, b) => a[1].localeCompare(b[1], 'fr')).map(([id]) => id);
    for (const n of nodes) {
      const i = order.indexOf(n.top);
      n.color = i < 0 ? null : PALETTE[i % PALETTE.length];
      n.group = i < 0 ? 'lone' : 'top:' + n.top;
      // Une page seule à la racine n'est pas un dossier : son nom s'efface comme celui d'une page, pas en dernier.
      if (i < 0) n.depth = 1;
    }
    folders = order.map((id, i) => ({ id: 'top:' + id, label: tops.get(id) || 'Sans titre', color: PALETTE[i % PALETTE.length] }));
    const lone = nodes.some((n) => n.group === 'lone');
    seenStatus = new Set();
    const titles = new Map();
    for (const n of notes) {
      const t = n.title.trim().toLowerCase();
      if (t && !titles.has(t)) titles.set(t, byId.get(n.id));
    }
    const made = new Map();
    const add = (a, b, kind) => {
      if (a === b) return;
      const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
      const had = made.get(key);
      if (had) { if (RANK[kind] > RANK[had.kind]) had.kind = kind; return; }
      made.set(key, { a, b, kind });
    };
    // Les annonces : rattachées à leur page de veille, un cran plus profond qu'elle.
    let jobs = 0;
    const firms = new Map();
    const jobPages = [];
    if (showJobs) {
      for (const app of state.apps ?? []) {
        const status = statusOf(app);
        if (!status) continue;
        seenStatus.add(status);
        const was = old.get('app:' + app.id);
        const home = byId.get(app.note_id);
        const a = jobs * 2.39996;
        const label = [app.company, app.title].filter(Boolean).join(' · ') || 'Annonce';
        const node = { id: 'app:' + app.id, app: app.id, job: true, title: label, depth: home ? home.depth + 1 : 1,
          x: was?.x ?? (home?.x ?? 0) + Math.cos(a) * 30, y: was?.y ?? (home?.y ?? 0) + Math.sin(a) * 30, vx: 0, vy: 0, deg: 0, links: 0, near: new Set(), status, group: 'st:' + status, shut: !!app.closed };
        nodes.push(node);
        jobs++;
        if (home) add(node, home, 'tree');
        // Une annonce se cite par « Société · Poste », ou par son seul intitulé.
        for (const t of [label, app.title]) {
          const key = (t ?? '').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
          if (key && !titles.has(key)) titles.set(key, node);
        }
        const firm = (app.company ?? '').trim().toLowerCase();
        if (firm) firms.set(firm, [...(firms.get(firm) ?? []), node]);
        jobPages.push([node, state.appNotes.find((n) => n.app_id === app.id)?.body]);
      }
    }
    // Les [[liens]] écrits dans les pages, y compris dans celles des annonces.
    for (const [node, body] of [...notes.map((n) => [byId.get(n.id), n.body]), ...jobPages]) {
      for (const t of new Set(linkedTitles(body))) {
        const to = titles.get(t);
        if (to) add(node, to, 'link');
      }
    }
    for (const n of notes) if (parent(n)) add(byId.get(n.id), byId.get(parent(n)), 'tree');
    // Une page rangée sous une candidature tient à son annonce.
    // Elle est un cran plus profonde que l'annonce (et ses propres sous-pages encore un cran) : son nom
    // s'efface donc avant celui de l'annonce quand on s'éloigne, au lieu de rester comme un dossier.
    const under = new Map();
    for (const n of notes) {
      const page = n.parent_id && !byId.has(n.parent_id) && state.appNotes.find((p) => p.id === n.parent_id);
      const to = page && nodes.find((x) => x.id === 'app:' + page.app_id);
      if (to) add(byId.get(n.id), to, 'tree');
      if (page) under.set(n.id, to ?? { depth: 1 }); // annonces masquées : même profondeur qu'avec
    }
    for (const n of notes) {
      const node = byId.get(n.id);
      const to = under.get(node.top);
      if (to) node.depth += to.depth + 1;
    }
    // Même société : les annonces se tiennent entre elles. Deux noms qui partagent un mot propre
    // (« Parfums Christian Dior » et « Christian Dior Couture ») comptent pour la même maison.
    const family = new Map(); // nom de société → nom qui représente sa famille
    const rootOf = (k) => { while (family.get(k) !== k) k = family.get(k); return k; };
    const byWord = new Map();
    for (const firm of firms.keys()) {
      family.set(firm, firm);
      for (const w of firmWords(firm)) {
        if (byWord.has(w)) family.set(rootOf(firm), rootOf(byWord.get(w)));
        else byWord.set(w, firm);
      }
    }
    const groups = new Map();
    for (const [firm, list] of firms) groups.set(rootOf(firm), [...(groups.get(rootOf(firm)) ?? []), ...list]);
    for (const group of groups.values()) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length && (group.length <= 4 || j === i + 1); j++) add(group[i], group[j], 'firm');
      }
    }
    // Les filtres : on retire les points masqués, leurs traits, puis les traits d'un type masqué.
    const gone = new Set(nodes.filter((n) => off.has(n.group)));
    edges = [...made.values()].filter((e) => !gone.has(e.a) && !gone.has(e.b) && !off.has(e.kind));
    if (off.has('alone')) {
      const tied = new Set();
      for (const e of edges) if (e.kind !== 'tree' || showTree) { tied.add(e.a); tied.add(e.b); }
      for (const n of nodes) if (!tied.has(n)) gone.add(n);
    }
    nodes = nodes.filter((n) => !gone.has(n));
    jobs = nodes.filter((n) => n.job).length;
    paintFilters(lone);
    measure();
    sig = signature();
    const links = edges.filter((e) => e.kind !== 'tree').length;
    const pages = nodes.length - jobs;
    stats.textContent = `${pages} page${pages > 1 ? 's' : ''} · ${links} lien${links > 1 ? 's' : ''}` + (jobs ? ` · ${jobs} annonce${jobs > 1 ? 's' : ''}` : '');
    empty.hidden = nodes.length > 0;
  }

  // Ce qui change la carte : les pages, leurs titres, leurs liens, leur rangement, les annonces.
  // Les mots qui font le nom d'une société, sans ceux qu'on retrouve partout (forme, pays, métier).
  const COMMON = new Set(['france', 'paris', 'europe', 'groupe', 'group', 'international', 'worldwide', 'global', 'holding',
    'company', 'societe', 'maison', 'les', 'des', 'the', 'and', 'sas', 'sarl', 'inc', 'ltd', 'gmbh',
    'conseil', 'consulting', 'services', 'solutions', 'systems', 'systemes', 'technologies', 'digital', 'data', 'tech',
    'parfums', 'couture', 'beaute', 'mode', 'luxe', 'retail', 'engines', 'bank', 'banque', 'assurance', 'assurances']);
  const firmWords = (firm) => firm.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !COMMON.has(w));

  const signature = () => state.notes.map((n) => n.id + n.title + n.parent_id + linkedTitles(n.body).join()).join('|')
    + '#' + (state.apps ?? []).map((a) => a.id + a.title + a.company + a.note_id + a.closed + a.stage).join('|')
    + '#' + state.appNotes.map((n) => n.id + linkedTitles(n.body).join()).join('|');

  // Voisins et taille de chaque point, selon les traits affichés.
  function measure() {
    for (const n of nodes) { n.deg = 0; n.links = 0; n.near = new Set(); }
    for (const e of edges) {
      if (e.kind !== 'tree') { e.a.links++; e.b.links++; }
      if (e.kind === 'tree' && !showTree) continue;
      e.a.deg++; e.b.deg++;
      e.a.near.add(e.b); e.b.near.add(e.a);
    }
    for (const n of nodes) n.r = 5 + Math.min(11, Math.sqrt(n.deg) * 2.6);
  }

  function tick() {
    const n = nodes.length;
    const sp = spread();
    // Seule la longueur des traits change : la répulsion reste la même, sinon tout grandirait d'un bloc
    // et le curseur ferait la même chose que le zoom. Serré, les pages se regroupent autour de ce qui les relie.
    const push = 2400;
    const far = 160000;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = (i % 2 ? 1 : -1) * 0.5; dy = 0.5; d2 = 1; }
        if (d2 > far) continue;
        const f = (push / d2) * alpha;
        const d = Math.sqrt(d2);
        dx = (dx / d) * f; dy = (dy / d) * f;
        a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy;
      }
    }
    for (const e of edges) {
      if (e.kind === 'tree' && !showTree) continue;
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const want = (e.kind === 'tree' ? 54 : 70) * sp;
      const f = ((d - want) / d) * (e.kind === 'tree' ? 0.07 : 0.05) * alpha;
      e.a.vx += dx * f; e.a.vy += dy * f; e.b.vx -= dx * f; e.b.vy -= dy * f;
    }
    for (const a of nodes) {
      // Une page sans aucun trait reste près du centre au lieu de dériver au loin.
      const g = (a.deg ? 0.012 : 0.03) * alpha;
      a.vx -= a.x * g; a.vy -= a.y * g;
      if (a.held) { a.vx = 0; a.vy = 0; continue; }
      a.vx *= 0.8; a.vy *= 0.8;
      a.x += a.vx; a.y += a.vy;
    }
    alpha *= 0.99;
  }

  // Cadre la carte entière dans l'écran, en douceur.
  function fit(now = false) {
    if (!nodes.length || !W) return;
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (const n of nodes) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
    const whole = Math.min((W - 170) / Math.max(60, x1 - x0), (H - 110) / Math.max(60, y1 - y0));
    kfull = whole; // le zoom où la carte remplit l'écran, sans plafond : sert à doser le détail
    const k = Math.min(3, whole);
    kfit = k; // le zoom où toute la carte tient à l'écran : la référence pour doser le détail
    if (!now && !auto) return;
    const goal = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
    const s = now ? 1 : 0.12;
    view.k += (goal.k - view.k) * s; view.x += (goal.x - view.x) * s; view.y += (goal.y - view.y) * s;
  }

  const sx = (x) => W / 2 + view.x + x * view.k;
  const sy = (y) => H / 2 + view.y + y * view.k;

  // Plus on recule, moins on montre de profondeur, en deux temps : le nom d'une page s'efface d'abord,
  // sa bulle seulement quand on est très loin. En zoomant, tout revient niveau par niveau.
  // Seuils en « fois le zoom où toute la carte tient à l'écran », par profondeur (0 = dossier de premier niveau).
  // Les seuils se répartissent entre deux bornes fixes selon la profondeur de la carte : avec trois niveaux
  // ou avec six, le plus profond a son nom quand la carte occupe les trois quarts de l'écran (voir visibility), jamais plus tard.
  const TEXT_FROM = 0.3; const TEXT_TO = 0.75;
  const BUBBLE_FROM = 0.12; const BUBBLE_TO = 0.4;
  const textAt = (d, deep) => (d < 1 ? 0 : deep <= 1 ? TEXT_FROM : TEXT_FROM + (TEXT_TO - TEXT_FROM) * (d - 1) / (deep - 1));
  // Seuls les dossiers de premier niveau restent toujours : de très loin, leurs pages s'effacent aussi, pas seulement les annonces.
  const bubbleAt = (d, deep) => (d < 1 ? 0 : deep <= 1 ? BUBBLE_FROM : BUBBLE_FROM + (BUBBLE_TO - BUBBLE_FROM) * (d - 1) / (deep - 1));
  const ramp = (z, at) => (at ? Math.max(0, Math.min(1, (z - at) / 0.12)) : 1);
  function visibility(focus) {
    // z : la part de l'écran que la carte occupe (1 = elle le remplit). Une très grande carte, qui ne tient
    // à l'écran qu'en minuscule, se dose plutôt sur un zoom fixe : ses noms seraient illisibles avant.
    const z = view.k / Math.max(kfull, 0.8);
    const all = nodes.length <= 25;
    let deep = 0;
    for (const n of nodes) deep = Math.max(deep, n.depth ?? 0);
    for (const n of nodes) {
      const d = n.depth ?? 0;
      // La page survolée ou ouverte, et ses voisines, reviennent d'un coup, nom compris.
      // Le réseau de la page ouverte reste entier, même de loin : elle, et tout ce qui lui est relié.
      if (n === focus || n === selected || n === track || n.held || focus?.near.has(n) || selected?.near.has(n)) { n.v = 1; n.tv = 1; continue; }
      const bubble = all ? 1 : ramp(z, bubbleAt(d, deep));
      const text = all ? 1 : ramp(z, textAt(d, deep));
      n.v = n.v === undefined ? bubble : n.v + (bubble - n.v) * 0.25;
      n.tv = n.tv === undefined ? text : n.tv + (text - n.tv) * 0.25;
    }
  }

  const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const DIM = 0.38; // ce qui reste d'un point hors du réseau mis en avant
  function draw(t) {
    // La page ouverte ou survolée met son réseau en avant : elle et ses pages reliées restent nettes, le reste s'estompe.
    const focus = hover ?? selected;
    const grow = Math.max(0.05, Math.min(1, (t - born) / 500)); // les points gonflent à l'ouverture
    visibility(focus);
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';
    for (const e of edges) {
      if (e.kind === 'tree' && !showTree) continue;
      const v = Math.min(e.a.v, e.b.v);
      if (v < 0.02) continue;
      const lit = focus && (e.a === focus || e.b === focus);
      ctx.globalAlpha = v * (focus ? (lit ? 1 : DIM * 0.6) : e.kind === 'tree' ? 0.4 : 0.75);
      ctx.strokeStyle = e.kind === 'link' ? colors.accent : e.kind === 'firm' ? colors.job : colors.line;
      ctx.lineWidth = e.kind === 'tree' ? 1.2 : lit ? 2.4 : 1.6;
      ctx.beginPath(); ctx.moveTo(sx(e.a.x), sy(e.a.y)); ctx.lineTo(sx(e.b.x), sy(e.b.y)); ctx.stroke();
    }
    const scale = Math.max(0.55, Math.min(1.5, view.k));
    const labels = [];
    for (const n of nodes) {
      if (n.v < 0.02) continue;
      const lit = !focus || n === focus || focus.near.has(n);
      const r = n.r * scale * grow;
      // Une annonce refusée reste sur la carte, en plus pâle.
      ctx.globalAlpha = n.v * (lit ? 1 : DIM) * (n.shut && n !== focus && n !== selected ? 0.45 : 1);
      ctx.fillStyle = n.job ? colors.job : n.color ?? colors.muted;
      ctx.beginPath();
      if (n.job) ctx.roundRect(sx(n.x) - r * 0.85, sy(n.y) - r * 0.85, r * 1.7, r * 1.7, r * 0.35);
      else ctx.arc(sx(n.x), sy(n.y), r, 0, 7);
      ctx.fill();
      if (n === focus || n === selected) { ctx.lineWidth = 3; ctx.strokeStyle = colors.text; ctx.stroke(); }
      const strong = (focus && lit) || n === selected;
      // Hors du réseau mis en avant, les plus gros points gardent leur nom, estompé comme eux : on s'y repère.
      const big = !n.depth || n.r >= 10;
      if (strong || ((!focus || big) && n.tv > 0.05)) labels.push([n, r, strong]);
    }
    // Les noms ne se recouvrent jamais : le plus important d'abord (page allumée, puis la moins profonde,
    // puis la plus reliée) ; un nom qui tomberait sur un autre attend qu'on zoome.
    labels.sort((a, b) => Number(b[0] === focus || b[0] === selected) - Number(a[0] === focus || a[0] === selected)
      || Number(b[2]) - Number(a[2]) || (a[0].depth ?? 0) - (b[0].depth ?? 0) || b[0].deg - a[0].deg);
    const taken = [];
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const [n, r, strong] of labels) {
      const top = n === focus || n === selected;
      ctx.font = `${top ? 700 : n.depth ? 500 : 700} ${top ? 14 : n.depth ? 12 : 13}px ${FONT}`;
      const text = n.title.length > 30 ? n.title.slice(0, 29) + '…' : n.title;
      const x = sx(n.x); const y = sy(n.y) + r + 4;
      const w = ctx.measureText(text).width / 2 + 5;
      const box = [x - w, y - 2, x + w, y + 18];
      if (!top && taken.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
      taken.push(box);
      ctx.globalAlpha = (strong ? 1 : n.tv * (focus ? DIM : 1)) * grow;
      ctx.lineWidth = 4; ctx.strokeStyle = colors.bg; ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = strong || n.deg ? colors.text : colors.muted;
      ctx.fillText(text, x, y);
    }
    // L'étape de chaque annonce, en émoticône sur son coin : elle apparaît avec le nom, quand on a assez zoomé.
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const n of nodes) {
      if (!n.job || n.v < 0.02) continue;
      const lit = !focus || n === focus || focus.near.has(n);
      const show = (focus && lit) || n === selected ? 1 : focus ? 0 : n.tv;
      if (show < 0.05) continue;
      const r = n.r * scale * grow;
      ctx.globalAlpha = show * grow;
      // Sur une pastille au fond de la carte, pour rester lisible par-dessus les traits.
      const size = Math.round(13 + 5 * Math.min(1, scale));
      const x = sx(n.x) + r * 0.85 + size * 0.35; const y = sy(n.y) - r * 0.85 - size * 0.35;
      ctx.fillStyle = colors.bg;
      ctx.beginPath(); ctx.arc(x, y, size * 0.72, 0, 7); ctx.fill();
      ctx.fillStyle = colors.text;
      ctx.font = `${size}px ${FONT}`;
      ctx.fillText(STATUS.find((s) => s.id === n.status).emoji, x, y + 1);
    }
    ctx.globalAlpha = 1;
  }

  // Le panneau des filtres : une puce par dossier, par étape d'annonce, par type de trait.
  function paintFilters(lone) {
    const chip = (id, ...inside) => h('button', {
      type: 'button', class: 'chip' + (off.has(id) ? '' : ' on'), 'aria-pressed': String(!off.has(id)),
      onclick: () => { if (off.has(id)) off.delete(id); else off.add(id); refilter(); },
    }, ...inside);
    const group = (title, chips) => chips.length > 0 && h('div', { class: 'graph-filter-group' }, h('small', {}, title), h('div', { class: 'chips wrap' }, chips));
    const dot = (color) => h('i', { class: 'graph-dot', style: `background:${color}` });
    const count = [...off].length;
    filterToggle.textContent = count ? `Filtres · ${count}` : 'Filtres';
    filterToggle.classList.toggle('on', count > 0);
    panel.replaceChildren(...[
      group('Dossiers', [
        ...folders.map((f) => chip(f.id, dot(f.color), f.label)),
        ...(lone ? [chip('lone', dot('var(--muted)'), 'Hors dossier')] : []),
      ]),
      showJobs && group('Annonces', STATUS.filter((s) => seenStatus.has(s.id)).map((s) => chip('st:' + s.id, s.emoji + ' ' + s.label))),
      group('Traits', LINES.map((l) => chip(l.id, l.label))),
      group('Pages', [chip('alone', 'Sans aucun trait')]),
      gapRow,
      count > 0 && h('button', { type: 'button', class: 'ghost graph-filter-reset', onclick: () => { off.clear(); refilter(); } }, 'Tout afficher'),
    ].filter(Boolean));
  }
  function refilter() {
    localStorage.setItem(FILTER_KEY, JSON.stringify([...off]));
    const keep = selected?.id;
    build();
    select(nodes.find((n) => n.id === keep) ?? null);
    alpha = 1;
    auto = true;
    track = null;
  }
  filterToggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    filterToggle.setAttribute('aria-expanded', String(!panel.hidden));
  });

  function loop(t) {
    if (root.hidden) return;
    if (alpha > 0.02) { tick(); tick(); }
    fit();
    if (!auto && track) { // la carte suit la page demandée pendant que les points finissent de se placer
      view.k += (Math.max(1.5, kfit * 1.3) - view.k) * 0.12;
      view.x += (-track.x * view.k - view.x) * 0.18;
      view.y += (-track.y * view.k - view.y) * 0.18;
    }
    draw(t);
    frame = requestAnimationFrame(loop);
  }

  function resize() {
    // Taille réelle de la zone, sans l'effet de zoom de l'ouverture (sinon le survol tombe à côté des points).
    const dpr = window.devicePixelRatio || 1;
    W = canvas.parentElement.clientWidth; H = canvas.parentElement.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  const at = (e) => {
    const b = canvas.getBoundingClientRect();
    return { x: (e.clientX - b.left) * (W / b.width || 1), y: (e.clientY - b.top) * (H / b.height || 1) };
  };
  const world = (p) => ({ x: (p.x - W / 2 - view.x) / view.k, y: (p.y - H / 2 - view.y) / view.k });
  function hit(p) {
    let best = null; let bd = Infinity;
    for (const n of nodes) {
      if ((n.v ?? 1) < 0.25) continue; // une bulle presque effacée ne s'attrape pas
      const d = Math.hypot(sx(n.x) - p.x, sy(n.y) - p.y);
      if (d < Math.max(18, n.r * view.k + 8) && d < bd) { best = n; bd = d; }
    }
    return best;
  }
  function zoom(p, factor) {
    const k = Math.max(0.15, Math.min(7, view.k * factor));
    const w = world(p);
    view.k = k;
    view.x = p.x - W / 2 - w.x * k; view.y = p.y - H / 2 - w.y * k;
    auto = false;
    track = null;
  }

  function select(n) {
    selected = n;
    pick.hidden = !n || split;
    if (!n) return;
    const what = n.links ? `${n.links} lien${n.links > 1 ? 's' : ''}` : 'aucun lien';
    pick.replaceChildren(h('strong', {}, n.title), h('span', {}, what), h('b', {}, 'Ouvrir ›'));
  }
  const wide = () => innerWidth >= 900;
  // Sur grand écran, la page s'ouvre à gauche et la carte reste à droite ; sur téléphone, la page prend la place.
  function enterSplit() {
    if (split) return;
    split = true;
    root.classList.add('split');
    document.body.classList.add('graph-split');
    auto = true;
  }
  async function go(n) {
    if (wide()) enterSplit(); else close();
    select(n);
    await (n.job ? openApp(n.app) : openNote(n.id));
  }
  pick.addEventListener('click', () => selected && go(selected));

  const fingers = new Map();
  let grab = null; // { node } ou { pan } ; moved = distance parcourue, pour distinguer un toucher d'un glisser
  let pinch = 0;
  canvas.addEventListener('pointerdown', (e) => {
    try { canvas.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    const p = at(e);
    fingers.set(e.pointerId, p);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      pinch = Math.hypot(a.x - b.x, a.y - b.y);
      if (grab?.node) grab.node.held = false;
      grab = null;
      return;
    }
    const node = hit(p);
    grab = { node, last: p, moved: 0, type: e.pointerType };
    if (node) { node.held = true; hover = node; }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = at(e);
    if (!fingers.has(e.pointerId)) { // souris qui survole
      hover = hit(p);
      canvas.style.cursor = hover ? 'pointer' : 'grab';
      return;
    }
    fingers.set(e.pointerId, p);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoom({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d / pinch);
      pinch = d;
      return;
    }
    if (!grab) return;
    grab.moved += Math.hypot(p.x - grab.last.x, p.y - grab.last.y);
    if (grab.node) {
      const w = world(p);
      grab.node.x = w.x; grab.node.y = w.y;
      alpha = Math.max(alpha, 0.35); // attraper un point réveille ses voisins
    } else if (grab.moved > 4) {
      view.x += p.x - grab.last.x; view.y += p.y - grab.last.y;
      auto = false;
      track = null;
    }
    grab.last = p;
  });
  const release = (e) => {
    fingers.delete(e.pointerId);
    pinch = 0;
    if (!grab) return;
    const { node, moved, type } = grab;
    if (node) node.held = false;
    grab = null;
    if (type !== 'mouse') hover = null;
    if (e.type !== 'pointerup' || moved > 6) return;
    // Un simple toucher : à la souris la page s'ouvre ; au doigt elle s'allume d'abord, un second toucher l'ouvre.
    if (!node) return select(null);
    if (type === 'mouse' || node === selected) return go(node);
    select(node);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (!grab) hover = null; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(at(e), Math.exp(-e.deltaY * 0.0015)); }, { passive: false });

  jobsToggle.addEventListener('click', () => {
    showJobs = !showJobs;
    jobsToggle.classList.toggle('on', showJobs);
    jobsToggle.setAttribute('aria-pressed', String(showJobs));
    if (selected?.job) select(null);
    build();
    alpha = 1;
    auto = true;
    track = null;
  });
  // La note ouverte à côté a pu gagner un lien ou un titre : la carte se remet à jour quand on y revient.
  canvas.addEventListener('pointerenter', () => {
    if (root.hidden || sig === signature()) return;
    const keep = selected?.id;
    build();
    selected = nodes.find((n) => n.id === keep) ?? null;
    alpha = Math.max(alpha, 0.5);
  });

  treeToggle.addEventListener('click', () => {
    showTree = !showTree;
    treeToggle.classList.toggle('on', showTree);
    treeToggle.setAttribute('aria-pressed', String(showTree));
    build(); // « sans aucun trait » dépend des traits affichés
    alpha = 1;
    auto = true;
    track = null;
  });

  // La barre entre la page et la carte se glisse pour régler leur largeur ; le réglage est gardé sur l'appareil.
  const SPLIT_KEY = 'cap.graph.split';
  function setSplit(ratio, save = false) {
    const min = 380 / innerWidth;
    const max = 1 - 300 / innerWidth;
    const r = Math.max(Math.min(min, max), Math.min(max, ratio));
    document.documentElement.style.setProperty('--split', (r * 100).toFixed(2) + 'vw');
    if (save) localStorage.setItem(SPLIT_KEY, String(r));
    if (split) resize(); // la carte se recale tout de suite sur sa nouvelle largeur
  }
  const saved = Number(localStorage.getItem(SPLIT_KEY));
  if (saved > 0 && saved < 1) setSplit(saved);
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    grip.classList.add('on');
    document.body.classList.add('graph-sizing');
    const move = (ev) => setSplit(ev.clientX / innerWidth);
    const end = (ev) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      grip.classList.remove('on');
      document.body.classList.remove('graph-sizing');
      setSplit(ev.clientX / innerWidth, true);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });
  grip.addEventListener('dblclick', () => { localStorage.removeItem(SPLIT_KEY); document.documentElement.style.removeProperty('--split'); resize(); });
  window.addEventListener('resize', () => { const r = Number(localStorage.getItem(SPLIT_KEY)); if (r > 0 && r < 1) setSplit(r); });

  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const sizes = new ResizeObserver(() => { resize(); });

  function open() {
    colors = { bg: css('--bg'), text: css('--text'), muted: css('--muted'), line: css('--muted'), accent: css('--accent'), job: css('--job') };
    root.hidden = false;
    split = false;
    track = null;
    select(null);
    hover = null;
    build();
    resize();
    sizes.observe(canvas.parentElement);
    alpha = 1;
    for (let i = 0; i < 40; i++) tick(); // un premier élan, puis la carte finit de s'ouvrir sous les yeux
    auto = true;
    fit(true);
    view.k *= 0.6; // léger zoom avant à l'ouverture
    born = performance.now();
    document.addEventListener('keydown', onKey);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(loop);
  }

  function close() {
    if (root.hidden) return;
    root.hidden = true;
    panel.hidden = true;
    filterToggle.setAttribute('aria-expanded', 'false');
    split = false;
    root.classList.remove('split');
    document.body.classList.remove('graph-split');
    cancelAnimationFrame(frame);
    sizes.disconnect();
    document.removeEventListener('keydown', onKey);
  }

  // Depuis une page : la carte s'ouvre centrée sur elle (à côté de la page sur grand écran).
  function focusOn(noteId) {
    const note = [...state.notes, ...state.appNotes].find((n) => n.id === noteId);
    if (!note) return;
    if (root.hidden) open();
    if (note.app_id && !showJobs) jobsToggle.click();
    if (wide()) { enterSplit(); resize(); }
    const want = note.app_id ? 'app:' + note.app_id : note.id;
    let n = nodes.find((x) => x.id === want);
    // La page demandée est masquée par un filtre : on les lève tous pour la montrer.
    if (!n && off.size) { off.clear(); refilter(); n = nodes.find((x) => x.id === want); }
    if (!n) return;
    select(n);
    track = n;
    auto = false;
    view.x = -n.x * view.k; view.y = -n.y * view.k;
  }

  return { open, close, focusOn, isSplit: () => split };
}
