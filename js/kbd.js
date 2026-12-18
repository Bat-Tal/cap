// Barre de touches posée au-dessus du clavier du téléphone pendant qu'on écrit dans une note :
// les touches qui manquent au clavier tactile (retrait, case de tâche, appel d'une page…).
// Chaque bouton rejoue la touche ou la saisie dans le champ en cours, qui garde le curseur.

const FIELDS = '#note-view .ln-input, #note-view .sub-input, #note-view .detail-input';
const touch = () => matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && innerWidth < 900);

const field = () => {
  const el = document.activeElement;
  return el?.matches?.(FIELDS) ? el : null;
};

const key = (el, k, shiftKey = false) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));

// Remplace [from, to[ par « text » puis place le curseur, comme une frappe.
function put(el, from, to, text, caret = from + text.length) {
  el.setRangeText(text, from, to, 'end');
  el.setSelectionRange(caret, caret);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
}

// Bornes de la ligne où se trouve le curseur (le détail d'une tâche tient sur plusieurs lignes).
function line(el) {
  const v = el.value;
  const c = el.selectionStart;
  const from = v.lastIndexOf('\n', c - 1) + 1;
  const to = v.indexOf('\n', c) < 0 ? v.length : v.indexOf('\n', c);
  return { from, to, text: v.slice(from, to), c };
}

const ACTIONS = {
  out: (el) => key(el, 'Tab', true),
  in: (el) => key(el, 'Tab'),
  // Case de tâche : la pose en tête de ligne, ou la retire si elle y est déjà.
  task(el) {
    if (el.matches('.sub-input')) { el.setSelectionRange(0, 0); return key(el, 'Backspace'); }
    const { from, text, c } = line(el);
    const had = text.match(/^(\s*)(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s*/);
    if (had) return put(el, from + had[1].length, from + had[0].length, '', Math.max(from + had[1].length, c - (had[0].length - had[1].length)));
    const pre = text.match(/^(\s*)(?:[-*•]\s+)?/);
    put(el, from + pre[1].length, from + pre[0].length, '[ ] ', c - (pre[0].length - pre[1].length) + 4);
  },
  // Case de rendez-vous : même bascule, avec « ( ) ».
  rdv(el) {
    if (el.matches('.sub-input')) return;
    const { from, text, c } = line(el);
    const had = text.match(/^(\s*)(?:[-*•]\s+)?(?:\[[ xX]?\]|\([ xX]?\))\s*/);
    if (had) return put(el, from + had[1].length, from + had[0].length, '', Math.max(from + had[1].length, c - (had[0].length - had[1].length)));
    const pre = text.match(/^(\s*)(?:[-*•]\s+)?/);
    put(el, from + pre[1].length, from + pre[0].length, '( ) ', c - (pre[0].length - pre[1].length) + 4);
  },
  // Puce de liste, même bascule.
  list(el) {
    const { from, text, c } = line(el);
    const had = text.match(/^(\s*)[-*•]\s+/);
    if (had) return put(el, from + had[1].length, from + had[0].length, '', Math.max(from + had[1].length, c - (had[0].length - had[1].length)));
    const pre = text.match(/^\s*/)[0].length;
    put(el, from + pre, from + pre, '- ', c + 2);
  },
  page(el) {
    const { selectionStart: s, selectionEnd: t } = el;
    put(el, s, t, `[[${el.value.slice(s, t)}]]`, t + 2);
  },
  hash: (el) => put(el, el.selectionStart, el.selectionEnd, '#'),
  pipe: (el) => put(el, el.selectionStart, el.selectionEnd, '|'),
  done: (el) => el.blur(),
};

export function initKbd(h) {
  const btn = (act, label, text, cls = '') =>
    h('button', { type: 'button', class: cls, 'data-act': act, 'aria-label': label, title: label }, text);
  const bar = h('div', { class: 'kbd-bar', id: 'kbd-bar', role: 'toolbar', 'aria-label': 'Touches de saisie', hidden: '' },
    btn('out', 'Sortir d\'un cran', '⇤'),
    btn('in', 'Mettre en retrait', '⇥'),
    btn('task', 'Case de tâche', '☐', 'only-text'),
    btn('rdv', 'Case de rendez-vous', '📅', 'only-line'),
    btn('list', 'Puce de liste', '•', 'only-line'),
    btn('page', 'Appeler une page', '[[', 'only-line'),
    btn('hash', 'Domaine', '#', 'only-line'),
    btn('pipe', 'Date', '|', 'only-line'),
    h('span', { class: 'spacer' }),
    btn('done', 'Fermer le clavier', 'OK', 'kbd-done'),
  );
  bar.hidden = true;
  document.body.append(bar);

  // Toucher la barre ne doit pas retirer le curseur du champ.
  for (const type of ['pointerdown', 'mousedown']) bar.addEventListener(type, (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const act = e.target.closest('button')?.dataset.act;
    const el = field();
    if (act && el) ACTIONS[act](el);
  });

  const vv = window.visualViewport;
  const root = document.documentElement;
  // iPhone et iPad posent leur propre barre flottante (champ précédent, suivant, valider) au-dessus du
  // clavier ; une page web ne peut pas la retirer. La nôtre se range juste au-dessus, sans son « OK ».
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  document.body.classList.toggle('ios', ios);

  // Clavier affiché : l'app se réduit à la partie visible de l'écran, au-dessus du clavier, et la barre
  // de navigation s'efface. La barre de touches est alors simplement la dernière ligne de l'app.
  function place() {
    const open = !!vv && vv.height < root.clientHeight - 120;
    document.body.classList.toggle('kbd-open', open);
    if (open) {
      root.style.setProperty('--vv-top', vv.offsetTop + 'px');
      root.style.setProperty('--vv-h', vv.height + 'px');
    } else {
      root.style.removeProperty('--vv-top');
      root.style.removeProperty('--vv-h');
    }
    if (bar.hidden) return;
    const el = field();
    // Le champ a parfois disparu sans prévenir (clavier refermé pendant qu'une suggestion était
    // ouverte, page redessinée) : la barre n'a plus rien à servir, elle se range.
    if (!el) return sync();
    // La ligne en cours reste lisible au-dessus de la barre, avec les suggestions affichées sous elle.
    const main = document.getElementById('note-main');
    if (!main) return;
    const box = el.closest('.ln-edit') ?? el;
    const over = box.getBoundingClientRect().bottom + 12 - bar.getBoundingClientRect().top;
    if (over > 0) main.scrollTop += over;
  }

  let timer;
  function sync() {
    clearTimeout(timer);
    const el = touch() ? field() : null;
    if (el) {
      bar.hidden = false;
      bar.classList.toggle('in-line', el.matches('.ln-input'));
      bar.classList.toggle('in-sub', el.matches('.sub-input'));
      document.body.classList.add('kbd-on');
      return place();
    }
    // Le champ change souvent de place (ligne suivante, sous-tâche enregistrée) : on attend qu'un
    // autre ait pris le curseur avant de ranger la barre, pour qu'elle ne clignote pas.
    timer = setTimeout(() => {
      if (touch() && field()) return sync();
      bar.hidden = true;
      document.body.classList.remove('kbd-on');
    }, 250);
  }

  // En capture : le champ est souvent retiré de la page dès qu'il perd le curseur, et « focusout »
  // ne remonterait alors plus jusqu'ici.
  document.addEventListener('focus', sync, true);
  document.addEventListener('blur', sync, true);
  vv?.addEventListener('resize', place);
  vv?.addEventListener('scroll', place);
  window.addEventListener('resize', place);
  // Après chaque frappe ou toucher : des suggestions ont pu s'ouvrir sous la ligne, ou le champ se fermer.
  const later = () => setTimeout(place, 30);
  for (const type of ['input', 'keyup', 'pointerup']) document.addEventListener(type, later, true);
}
