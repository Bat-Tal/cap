// Carte des notes, façon Obsidian : chaque page est un point, chaque [[lien]] un trait.
// Les points se repoussent, les traits les rapprochent : les pages qui se citent se regroupent toutes seules.
// On déplace la carte, on zoome, on attrape un point pour le secouer, on touche une page pour l'ouvrir.
import { linkedTitles } from './render.js';

// Les annonces (candidatures) ont leur couleur à elles, et une forme carrée.
const JOB_COLOR = '#f0a020';
const PALETTE = ['#4f8cff', '#2fbf8a', '#a877ff', '#ff8a4c', '#ef5da8', '#22b8cf', '#f0625a'];

export function initGraph({ state, h, openNote, openApp }) {
  const canvas = h('canvas', { class: 'graph-canvas', 'aria-label': 'Carte des liens entre les notes' });
  const stats = h('span', { class: 'sub' });
  const treeToggle = h('button', { type: 'button', class: 'chip on', 'aria-pressed': 'true' }, 'Rangement');
  const jobsToggle = h('button', { type: 'button', class: 'chip on graph-jobs', 'aria-pressed': 'true' }, h('i'), 'Annonces');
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
      treeToggle),
    h('div', { class: 'graph-stage' }, canvas, empty, pick),
    grip);
  root.hidden = true;
  pick.hidden = true;
  empty.hidden = true;
  document.body.append(root);
  const ctx = canvas.getContext('2d');

  let nodes = [];
  let edges = [];
  let showTree = true;
  let showJobs = true;
  let split = false; // une note est ouverte à gauche, la carte reste à droite
  let sig = '';
  let track = null; // point que la carte garde au centre, tant qu'on ne la déplace pas
  let alpha = 0; // chaleur de la simulation : elle se calme toute seule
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
      if (top !== n) tops.set(top.id, top.title);
    }
    const order = [...tops].sort((a, b) => a[1].localeCompare(b[1], 'fr')).map(([id]) => id);
    for (const n of nodes) {
      const i = order.indexOf(n.top);
      n.color = i < 0 ? null : PALETTE[i % PALETTE.length];
    }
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
      if (had) { if (kind === 'link') had.kind = 'link'; return; }
      made.set(key, { a, b, kind });
    };
    for (const n of notes) {
      for (const t of new Set(linkedTitles(n.body))) {
        const to = titles.get(t);
        if (to) add(byId.get(n.id), to, 'link');
      }
    }
    for (const n of notes) if (parent(n)) add(byId.get(n.id), byId.get(parent(n)), 'tree');
    // Les annonces : rattachées à leur page de veille, et à ce que leur propre page cite.
    let jobs = 0;
    if (showJobs) {
      for (const app of state.apps ?? []) {
        if (app.closed) continue;
        const was = old.get('app:' + app.id);
        const home = byId.get(app.note_id);
        const a = jobs * 2.39996;
        const node = { id: 'app:' + app.id, app: app.id, job: true, title: [app.company, app.title].filter(Boolean).join(' · ') || 'Annonce',
          x: was?.x ?? (home?.x ?? 0) + Math.cos(a) * 30, y: was?.y ?? (home?.y ?? 0) + Math.sin(a) * 30, vx: 0, vy: 0, deg: 0, links: 0, near: new Set(), color: JOB_COLOR };
        nodes.push(node);
        jobs++;
        if (home) add(node, home, 'tree');
        const page = state.appNotes.find((n) => n.app_id === app.id);
        for (const t of new Set(linkedTitles(page?.body))) {
          const to = titles.get(t);
          if (to) add(node, to, 'link');
        }
      }
    }
    edges = [...made.values()];
    measure();
    sig = signature();
    const links = edges.filter((e) => e.kind === 'link').length;
    const pages = nodes.length - jobs;
    stats.textContent = `${pages} page${pages > 1 ? 's' : ''} · ${links} lien${links > 1 ? 's' : ''}` + (jobs ? ` · ${jobs} annonce${jobs > 1 ? 's' : ''}` : '');
    empty.hidden = nodes.length > 0;
  }

  // Ce qui change la carte : les pages, leurs titres, leurs liens, leur rangement, les annonces.
  const signature = () => state.notes.map((n) => n.id + n.title + n.parent_id + linkedTitles(n.body).join()).join('|')
    + '#' + (state.apps ?? []).map((a) => a.id + a.title + a.note_id + a.closed).join('|');

  // Voisins et taille de chaque point, selon les traits affichés.
  function measure() {
    for (const n of nodes) { n.deg = 0; n.links = 0; n.near = new Set(); }
    for (const e of edges) {
      if (e.kind === 'link') { e.a.links++; e.b.links++; }
      if (e.kind === 'tree' && !showTree) continue;
      e.a.deg++; e.b.deg++;
      e.a.near.add(e.b); e.b.near.add(e.a);
    }
    for (const n of nodes) n.r = 5 + Math.min(11, Math.sqrt(n.deg) * 2.6);
  }

  function tick() {
    const n = nodes.length;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = (i % 2 ? 1 : -1) * 0.5; dy = 0.5; d2 = 1; }
        if (d2 > 160000) continue;
        const f = (2400 / d2) * alpha;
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
      const want = e.kind === 'link' ? 70 : 54;
      const f = ((d - want) / d) * (e.kind === 'link' ? 0.05 : 0.07) * alpha;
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
    const k = Math.min(3, Math.min((W - 170) / Math.max(60, x1 - x0), (H - 110) / Math.max(60, y1 - y0)));
    const goal = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
    const s = now ? 1 : 0.12;
    view.k += (goal.k - view.k) * s; view.x += (goal.x - view.x) * s; view.y += (goal.y - view.y) * s;
  }

  const sx = (x) => W / 2 + view.x + x * view.k;
  const sy = (y) => H / 2 + view.y + y * view.k;

  function draw(t) {
    // À côté d'une page ouverte, celle-ci garde juste son anneau : le reste de la carte reste lisible.
    const focus = hover ?? (split ? null : selected);
    const grow = Math.max(0.05, Math.min(1, (t - born) / 500)); // les points gonflent à l'ouverture
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';
    for (const e of edges) {
      if (e.kind === 'tree' && !showTree) continue;
      const lit = focus && (e.a === focus || e.b === focus);
      ctx.globalAlpha = focus ? (lit ? 1 : 0.1) : e.kind === 'link' ? 0.75 : 0.4;
      ctx.strokeStyle = e.kind === 'link' ? colors.accent : colors.line;
      ctx.lineWidth = e.kind === 'link' ? (lit ? 2.4 : 1.6) : 1.2;
      ctx.beginPath(); ctx.moveTo(sx(e.a.x), sy(e.a.y)); ctx.lineTo(sx(e.b.x), sy(e.b.y)); ctx.stroke();
    }
    const scale = Math.max(0.55, Math.min(1.5, view.k));
    const labels = [];
    for (const n of nodes) {
      const lit = !focus || n === focus || focus.near.has(n);
      const r = n.r * scale * grow;
      ctx.globalAlpha = lit ? 1 : 0.18;
      ctx.fillStyle = n.color ?? colors.muted;
      ctx.beginPath();
      if (n.job) ctx.roundRect(sx(n.x) - r * 0.85, sy(n.y) - r * 0.85, r * 1.7, r * 1.7, r * 0.35);
      else ctx.arc(sx(n.x), sy(n.y), r, 0, 7);
      ctx.fill();
      if (n === focus || n === selected) { ctx.lineWidth = 3; ctx.strokeStyle = colors.text; ctx.stroke(); }
      const strong = (focus && lit) || n === selected;
      if (strong || (!focus && (nodes.length <= 30 || view.k > 0.95 || n.deg >= 3))) labels.push([n, r, strong]);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const [n, r, strong] of labels) {
      ctx.globalAlpha = strong ? 1 : Math.min(1, Math.max(0.35, view.k)) * grow;
      ctx.font = `${n === focus ? 700 : 500} ${n === focus ? 14 : 12}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      const text = n.title.length > 30 ? n.title.slice(0, 29) + '…' : n.title;
      const x = sx(n.x); const y = sy(n.y) + r + 4;
      ctx.lineWidth = 4; ctx.strokeStyle = colors.bg; ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = strong || n.deg ? colors.text : colors.muted;
      ctx.fillText(text, x, y);
    }
    ctx.globalAlpha = 1;
  }

  function loop(t) {
    if (root.hidden) return;
    if (alpha > 0.02) { tick(); tick(); }
    if (auto) fit();
    else if (track) { // la carte suit la page demandée pendant que les points finissent de se placer
      view.k += (1.5 - view.k) * 0.12;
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
      const d = Math.hypot(sx(n.x) - p.x, sy(n.y) - p.y);
      if (d < Math.max(18, n.r * view.k + 8) && d < bd) { best = n; bd = d; }
    }
    return best;
  }
  function zoom(p, factor) {
    const k = Math.max(0.15, Math.min(4, view.k * factor));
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
    measure();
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
    colors = { bg: css('--bg'), text: css('--text'), muted: css('--muted'), line: css('--muted'), accent: css('--accent') };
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
    const n = nodes.find((x) => x.id === (note.app_id ? 'app:' + note.app_id : note.id));
    if (!n) return;
    select(n);
    track = n;
    auto = false;
    view.x = -n.x * view.k; view.y = -n.y * view.k;
  }

  return { open, close, focusOn, isSplit: () => split };
}
