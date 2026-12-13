// Écran Réglages : notifications de cet appareil, récap du matin, déconnexion.

import { $, h } from './ui.js';
import { VAPID_PUBLIC_KEY } from './config.js';

const isLocalHost = ['localhost', '127.0.0.1'].includes(location.hostname);

function keyBytes(base64url) {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function initSettings({ push, isLocal, toast }) {
  let busy = false;

  // Où en est cet appareil : 'demo' | 'local' | 'unsupported' | 'denied' | 'nosw' | 'off' | 'on'
  async function status() {
    if (isLocal) return { state: 'demo' };
    if (isLocalHost) return { state: 'local' };
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return { state: 'unsupported' };
    }
    if (Notification.permission === 'denied') return { state: 'denied' };
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return { state: 'nosw' };
    const sub = await reg.pushManager.getSubscription();
    return { state: sub && Notification.permission === 'granted' ? 'on' : 'off', reg, sub };
  }

  async function enable() {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return toast('Notifications refusées sur cet appareil.');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(VAPID_PUBLIC_KEY),
    });
    const { error } = await push.save(sub);
    if (error) throw error;
    toast('Notifications activées sur cet appareil 🎉');
  }

  async function disable(sub) {
    await push.remove(sub.endpoint);
    await sub.unsubscribe();
    toast('Notifications désactivées sur cet appareil.');
  }

  async function test() {
    const { data, error } = await push.test();
    if (error) throw error;
    toast(data?.sent ? 'Notification envoyée, elle arrive dans quelques secondes.' : "Aucun appareil abonné n'a pu être joint.");
  }

  // Lance une action en protégeant contre les doubles taps et en affichant les erreurs.
  const run = (fn) => async () => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (error) {
      console.error(error);
      toast(`Ça n'a pas marché : ${error.message ?? error}`);
    }
    busy = false;
    render();
  };

  const TEXT = {
    demo: 'Indisponible en mode démo.',
    local: "Indisponible sur l'adresse de test du PC. Utilise l'app en ligne.",
    unsupported: "Cet appareil ou ce navigateur ne permet pas les notifications. Sur iPhone, ouvre l'app depuis son icône sur l'écran d'accueil, pas depuis Safari.",
    denied: "Les notifications sont bloquées pour cette app. Réautorise-les dans les réglages de l'appareil, puis reviens ici.",
    nosw: "L'app n'a pas encore fini de s'installer sur cet appareil. Ferme-la, rouvre-la, et reviens ici.",
    off: 'Désactivées sur cet appareil.',
    on: 'Activées sur cet appareil.',
  };

  async function render() {
    const s = await status();
    const actions = [];
    if (s.state === 'off') {
      actions.push(h('button', { class: 'primary big', onclick: run(enable) }, 'Activer les notifications'));
    }
    if (s.state === 'on') {
      actions.push(h('button', { class: 'primary big', onclick: run(test) }, 'Envoyer une notification de test'));
      actions.push(h('button', { class: 'ghost', onclick: run(() => disable(s.sub)) }, 'Désactiver sur cet appareil'));
    }
    $('set-push').replaceChildren(
      h('p', { class: 'set-state' + (s.state === 'on' ? ' ok' : '') }, (s.state === 'on' ? '🔔 ' : '🔕 ') + TEXT[s.state]),
      ...actions,
    );

    // Récap du matin : réglage commun à tous les appareils.
    const usable = !['demo'].includes(s.state);
    $('set-digest-wrap').hidden = !usable;
    if (!usable) return;
    let hour = null;
    try { hour = (await push.settings())?.digest_hour ?? null; } catch { /* tables pas encore créées */ }
    const select = h('select', {
      'aria-label': 'Heure du récap du matin',
      onchange: run(async (e) => {
        const value = select.value === '' ? null : Number(select.value);
        const { error } = await push.setDigest(value);
        if (error) throw error;
        toast(value === null ? 'Récap du matin désactivé.' : `Récap du matin à ${value} h.`);
      }),
    },
      h('option', { value: '', selected: hour === null }, 'Désactivé'),
      ...[6, 7, 8, 9, 10].map((x) => h('option', { value: String(x), selected: hour === x }, `Tous les jours à ${x} h`)),
    );
    $('set-digest').replaceChildren(select);
  }

  return { render };
}
