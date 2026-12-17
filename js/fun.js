// Tout ce qui rend l'app agréable : confettis, série de jours, messages de victoire.

import { toISO, today, addDays } from './dates.js';

const COLORS = ['#2f6fd8', '#1f9d6b', '#8a4fd6', '#ff8a00', '#ff4f7b', '#ffc93c'];

export function confetti(x, y, count = 14, spread = 90) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    const angle = Math.random() * Math.PI * 2;
    const dist = spread * (0.5 + Math.random() * 0.8);
    el.className = 'confetti';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.background = COLORS[i % COLORS.length];
    if (i % 3 === 0) el.style.borderRadius = '50%';
    el.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    el.style.setProperty('--dy', `${Math.sin(angle) * dist + 40}px`);
    el.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
    el.style.setProperty('--dur', `${0.6 + Math.random() * 0.5}s`);
    el.addEventListener('animationend', () => el.remove());
    document.body.append(el);
  }
}

// Grande gerbe quand la journée est bouclée.
export function party() {
  const w = innerWidth;
  const h = innerHeight;
  [0.2, 0.5, 0.8].forEach((p, i) => {
    setTimeout(() => confetti(w * p, h * 0.35, 26, 170), i * 140);
  });
}

// Jour local où une tâche a été terminée.
export const doneDay = (task) => (task.done && task.done_at ? toISO(new Date(task.done_at)) : null);

// Nombre de jours consécutifs avec au moins une tâche terminée.
// Une série reste vivante tant qu'on n'a pas laissé passer une journée entière.
export function streak(tasks) {
  const days = new Set(tasks.map(doneDay).filter(Boolean));
  let day = today();
  if (!days.has(day)) day = addDays(day, -1);
  let n = 0;
  while (days.has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

const WINS = [
  'Tout est fait. Tu peux fermer cette app la tête haute.',
  'Journée pliée. Le toi de demain te dit merci.',
  'Zéro tâche restante. C\'est beau.',
  'Tout coché. Va prendre l\'air, tu l\'as mérité.',
  'Mission accomplie. Rien ne traîne.',
];

export const winLine = () => WINS[new Date().getDate() % WINS.length];

// ---------- Surprises : séries de journées entièrement bouclées ----------
// Rien de tout ça n'est affiché ni réglable : ni les paliers, ni l'animation qui tombera.

const dayOf = (iso) => toISO(new Date(iso));

// Série en cours de journées « pleines », reconstituée à partir des tâches (donc identique sur tous les appareils).
// - Une journée compte quand au moins une tâche due ce jour-là (ou en retard) y a été terminée
//   et que plus rien ne traînait le soir.
// - Une journée où une tâche due est restée en plan casse la série, même si elle est finie plus tard.
// - Une journée sans rien à faire ne compte pas et ne casse rien (week-end, vacances).
// - Une tâche ne pèse qu'à partir du jour où elle a été créée : en ajouter une datée d'hier ne réécrit pas hier.
export function fullDays(tasks) {
  const t = today();
  let broken = ''; // dernier jour où quelque chose est resté en plan
  const good = new Set();
  for (const x of tasks) {
    if (!x.due) continue;
    const created = x.created_at ? dayOf(x.created_at) : x.due;
    const from = x.due > created ? x.due : created;
    if (!x.done) {
      if (from <= t) return { n: 0, start: null };
      continue;
    }
    const d = doneDay(x);
    if (!d) continue;
    if (d > from) {
      const last = addDays(d, -1);
      if (last > broken) broken = last;
    }
    if (x.due <= d) good.add(d);
  }
  const days = [...good].filter((d) => d > broken && d <= t).sort();
  return { n: days.length, start: days[0] ?? null };
}

// Tirage reproductible : la même série donne les mêmes paliers sur le téléphone et sur l'ordinateur.
function dice(text) {
  let a = 2166136261;
  for (const c of `cap:${text}`) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Les paliers changent à chaque nouvelle série : ils sont tirés à partir de son premier jour.
function isMilestone(n, start) {
  if (!start || n < 2) return false;
  const roll = dice(start);
  let p = 2 + Math.floor(roll() * 2);
  while (p < n) p += 2 + Math.floor(roll() * 4);
  return p === n;
}

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const later = (ms, fn) => setTimeout(fn, ms);

// Un élément posé sur le calque (emoji ou forme), animé ensuite avec element.animate().
function put(layer, text, style = {}, cls = 'fx-e') {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  Object.assign(el.style, style);
  layer.append(el);
  return el;
}

const move = (x, y, extra = '') => `translate(${x}px, ${y}px) ${extra}`;

// Chaque animation reçoit le calque et la taille de l'écran, et renvoie sa durée en millisecondes.
const SHOWS = {
  rocket(layer, w, h) {
    const size = Math.min(84, w * 0.18);
    const from = [-size, h * 0.85];
    const to = [w + size, h * 0.05];
    const ms = 1700;
    const el = put(layer, '🚀', { fontSize: `${size}px` });
    el.animate([{ transform: move(...from) }, { transform: move(...to) }], { duration: ms, fill: 'both' });
    for (let i = 1; i < 22; i++) {
      later((ms * i) / 22, () => {
        const p = i / 22;
        const x = from[0] + (to[0] - from[0]) * p;
        const y = from[1] + (to[1] - from[1]) * p + size * 0.7;
        const star = put(layer, pick(['✨', '⭐', '💫']), { fontSize: `${rnd(14, 26)}px` });
        star.animate(
          [{ transform: move(x, y), opacity: 1 }, { transform: move(x - rnd(20, 60), y + rnd(40, 110), 'scale(.4)'), opacity: 0 }],
          { duration: 1100, fill: 'both', easing: 'ease-out' },
        );
      });
    }
    later(ms - 250, () => confetti(w * 0.8, h * 0.18, 40, 220));
    later(ms, party);
    return 3400;
  },

  rain(layer, w, h) {
    const kinds = ['🎉', '⭐', '🔥', '💪', '🏆', '🥳', '👏', '💎'];
    for (let i = 0; i < 38; i++) {
      const x = rnd(0, w - 30);
      const el = put(layer, pick(kinds), { fontSize: `${rnd(22, 46)}px` });
      el.animate(
        [{ transform: move(x, -70, 'rotate(0deg)') }, { transform: move(x + rnd(-50, 50), h + 70, `rotate(${rnd(-260, 260)}deg)`) }],
        { duration: rnd(1700, 3000), delay: rnd(0, 1500), fill: 'both', easing: 'cubic-bezier(.4,0,.9,.6)' },
      );
    }
    return 4600;
  },

  fireworks(layer, w, h) {
    layer.animate(
      [{ background: 'rgba(8,10,35,0)' }, { background: 'rgba(8,10,35,.5)', offset: 0.12 }, { background: 'rgba(8,10,35,.5)', offset: 0.85 }, { background: 'rgba(8,10,35,0)' }],
      { duration: 3800, fill: 'both' },
    );
    for (let i = 0; i < 7; i++) {
      later(250 + i * 420, () => {
        const x = rnd(w * 0.15, w * 0.85);
        const y = rnd(h * 0.15, h * 0.55);
        const size = rnd(140, 260);
        const ring = put(layer, '', { width: `${size}px`, height: `${size}px`, color: COLORS[i % COLORS.length] }, 'fx-ring');
        ring.animate(
          [{ transform: move(x - size / 2, y - size / 2, 'scale(.05)'), opacity: 1 }, { transform: move(x - size / 2, y - size / 2, 'scale(1)'), opacity: 0 }],
          { duration: 900, fill: 'both', easing: 'ease-out' },
        );
        confetti(x, y, 30, size * 0.75);
      });
    }
    return 3900;
  },

  balloons(layer, w, h) {
    for (let i = 0; i < 16; i++) {
      const x = rnd(0, w - 50);
      const sway = rnd(20, 60) * (i % 2 ? 1 : -1);
      const el = put(layer, i % 5 === 4 ? '🎉' : '🎈', { fontSize: `${rnd(40, 74)}px` });
      el.animate(
        [
          { transform: move(x, h + 90, 'rotate(-6deg)') },
          { transform: move(x + sway, h * 0.6, 'rotate(6deg)') },
          { transform: move(x - sway, h * 0.25, 'rotate(-6deg)') },
          { transform: move(x + sway, -120, 'rotate(6deg)') },
        ],
        { duration: rnd(2800, 4200), delay: rnd(0, 900), fill: 'both', easing: 'ease-in' },
      );
    }
    return 5200;
  },

  trophy(layer, w, h) {
    const size = Math.min(w * 0.42, 210);
    const span = Math.max(w, h) * 1.6;
    const rays = put(layer, '', { width: `${span}px`, height: `${span}px` }, 'fx-rays');
    const centre = move((w - span) / 2, (h - span) / 2);
    rays.animate(
      [{ transform: `${centre} rotate(0deg)`, opacity: 0 }, { opacity: 0.55, offset: 0.2 }, { opacity: 0.55, offset: 0.8 }, { transform: `${centre} rotate(120deg)`, opacity: 0 }],
      { duration: 3600, fill: 'both' },
    );
    const cup = put(layer, '🏆', { fontSize: `${size}px` });
    const at = move(w / 2 - size * 0.62, h / 2 - size * 0.6);
    cup.animate(
      [
        { transform: `${at} scale(0) rotate(-30deg)` },
        { transform: `${at} scale(1.25) rotate(8deg)`, offset: 0.18 },
        { transform: `${at} scale(1) rotate(0deg)`, offset: 0.28 },
        { transform: `${at} scale(1.06) rotate(0deg)`, offset: 0.6 },
        { transform: `${at} scale(1) rotate(0deg)`, offset: 0.85 },
        { transform: `${at} scale(0) rotate(20deg)` },
      ],
      { duration: 3600, fill: 'both', easing: 'ease-in-out' },
    );
    later(600, () => confetti(w / 2, h / 2, 46, 240));
    return 3700;
  },

  ducks(layer, w, h) {
    const y = h - 170;
    const ms = Math.max(3800, w * 4.2);
    const row = put(layer, '', {}, 'fx-row');
    ['🦆', '🐥', '🐥', '🐥', '🐥', '🐤'].forEach((d, i) => {
      const duck = put(row, d, { fontSize: i ? '34px' : '64px' }, 'fx-in');
      duck.animate(
        [{ transform: 'rotate(-9deg) translateY(0)' }, { transform: 'rotate(9deg) translateY(-5px)' }],
        { duration: 170, delay: i * 60, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' },
      );
    });
    row.animate([{ transform: move(w + 20, y) }, { transform: move(-420, y) }], { duration: ms, fill: 'both' });
    return ms + 100;
  },

  disco(layer, w, h) {
    layer.animate(
      [{ background: 'rgba(20,8,40,0)' }, { background: 'rgba(20,8,40,.45)', offset: 0.12 }, { background: 'rgba(20,8,40,.45)', offset: 0.85 }, { background: 'rgba(20,8,40,0)' }],
      { duration: 4600, fill: 'both' },
    );
    for (let i = 0; i < 9; i++) {
      const size = rnd(120, 260);
      const spot = put(layer, '', { width: `${size}px`, height: `${size}px`, color: COLORS[i % COLORS.length] }, 'fx-spot');
      const frames = [0, 1, 2, 3, 4].map(() => ({ transform: move(rnd(-size / 2, w - size / 2), rnd(-size / 2, h - size / 2)) }));
      frames[0].opacity = 0;
      frames[1].opacity = 0.7;
      frames[3].opacity = 0.7;
      frames[4].opacity = 0;
      spot.animate(frames, { duration: 4400, fill: 'both', easing: 'ease-in-out' });
    }
    const size = Math.min(110, w * 0.26);
    const x = w / 2 - size * 0.62;
    const ball = put(layer, '🪩', { fontSize: `${size}px` });
    ball.animate(
      [
        { transform: move(x, -size * 1.5, 'rotate(-20deg)') },
        { transform: move(x, h * 0.1, 'rotate(10deg)'), offset: 0.15 },
        { transform: move(x, h * 0.1, 'rotate(-10deg)'), offset: 0.5 },
        { transform: move(x, h * 0.1, 'rotate(10deg)'), offset: 0.85 },
        { transform: move(x, -size * 1.5, 'rotate(-20deg)') },
      ],
      { duration: 4600, fill: 'both', easing: 'ease-in-out' },
    );
    const row = put(layer, '', {}, 'fx-row');
    ['🕺', '💃', '🕺', '💃'].forEach((d, i) => {
      const dancer = put(row, d, { fontSize: '56px' }, 'fx-in');
      dancer.animate(
        [{ transform: 'translateY(0) rotate(-10deg)' }, { transform: 'translateY(-26px) rotate(10deg)' }],
        { duration: 260, delay: i * 90, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' },
      );
    });
    const rx = w / 2 - 140;
    row.animate(
      [{ transform: move(rx, h + 20) }, { transform: move(rx, h - 190), offset: 0.12 }, { transform: move(rx, h - 190), offset: 0.85 }, { transform: move(rx, h + 20) }],
      { duration: 4600, fill: 'both', easing: 'ease-in-out' },
    );
    return 4700;
  },

  boat(layer, w, h) {
    const ms = Math.max(4200, w * 3.6);
    const sea = h - 150;
    for (let i = 0; i * 34 < w + 34; i++) {
      const wave = put(layer, '🌊', { fontSize: '40px' });
      const x = i * 34 - 10;
      wave.animate(
        [
          { transform: move(x, h + 20) },
          { transform: move(x, sea + 6), offset: 0.1 },
          { transform: move(x + 10, sea - 6), offset: 0.3 },
          { transform: move(x, sea + 6), offset: 0.5 },
          { transform: move(x + 10, sea - 6), offset: 0.7 },
          { transform: move(x, sea + 6), offset: 0.9 },
          { transform: move(x, h + 20) },
        ],
        { duration: ms + 400, delay: (i % 4) * 70, fill: 'both', easing: 'ease-in-out' },
      );
    }
    const row = put(layer, '', {}, 'fx-row');
    const boat = put(row, '⛵', { fontSize: '76px' }, 'fx-in');
    boat.animate(
      [{ transform: 'rotate(-8deg) translateY(0)' }, { transform: 'rotate(8deg) translateY(-8px)' }],
      { duration: 620, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' },
    );
    row.animate([{ transform: move(-110, sea - 58) }, { transform: move(w + 30, sea - 58) }], { duration: ms, delay: 300, fill: 'both' });
    return ms + 800;
  },
};

const CHEERS = [
  (n) => `${n} jours d'affilée sans rien laisser traîner !`,
  (n) => `${n} journées bouclées de suite. Quelle forme !`,
  (n) => `Série de ${n} journées pleines. Chapeau.`,
  (n) => `${n} jours de suite, tout coché. Rien ne t'arrête.`,
];

const memo = {
  get(key) { try { return localStorage.getItem(`cap.fun.${key}`); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(`cap.fun.${key}`, value); } catch { /* stockage indisponible */ } },
};

// Joue une animation plein écran : elle ne capte aucun clic et s'efface toute seule.
export function celebrate(n, id) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const layer = document.createElement('div');
  layer.className = 'fx';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  let ms = 3500;
  // Avec « réduire les animations », il ne reste que le message.
  if (!calm) {
    try { ms = SHOWS[id](layer, innerWidth, innerHeight); } catch { /* une animation ratée ne doit jamais gêner l'app */ }
  }
  const msg = put(layer, pick(CHEERS)(n), {}, 'fx-msg');
  msg.animate(
    calm
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }]
      : [
        { opacity: 0, transform: 'translateX(-50%) scale(.6)' },
        { opacity: 1, transform: 'translateX(-50%) scale(1.08)', offset: 0.1 },
        { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.16 },
        { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.88 },
        { opacity: 0, transform: 'translateX(-50%) scale(.9)' },
      ],
    { duration: ms, fill: 'both' },
  );
  later(ms + 200, () => layer.remove());
}

// À appeler quand la journée vient d'être bouclée. Renvoie vrai si une surprise a été jouée.
export function surprise(tasks) {
  const t = today();
  if (memo.get('day') === t) return false; // une seule fois par jour
  const { n, start } = fullDays(tasks);
  if (!isMilestone(n, start)) return false;
  const ids = Object.keys(SHOWS).filter((id) => id !== memo.get('last'));
  const id = pick(ids);
  memo.set('day', t);
  memo.set('last', id);
  celebrate(n, id);
  return true;
}
