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
