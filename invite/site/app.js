'use strict';
const $ = id => document.getElementById(id);
const root = document.documentElement;

// ── language: French phones get French, everyone else English (browser auto-translate is off: translate="no") ──
const FR = {
  eyebrow: 'Cloud Nine · invitation privée', title: 'Tu as été choisi(e)',
  lead: 'Cloud Nine est une bibliothèque musicale privée, partagée entre quelques amis. Tu as maintenant ton propre compte : écoute sur ton téléphone ou ton ordi, et télécharge ce que tu veux pour le garder.',
  p1: 'Gratuit', p1b: 'Sans abonnement, sans carte. Jamais.',
  p2: 'Hors ligne', p2b: 'La musique téléchargée se lit sans connexion.',
  p3: 'Sans pub', p3b: 'Rien entre les titres, personne ne te piste.',
  loginH: 'Tes identifiants', loginHint: 'Utilise l’identifiant et le mot de passe de ton e-mail d’invitation.',
  server: 'Serveur', user: 'Identifiant', pass: 'Mot de passe', copy: 'Copier', copied: 'Copié', selected: 'Sélectionné',
  yours: 'Ils sont déjà là, prêts à copier.',
  setupH: 'Installe-le en 3 minutes', ios: 'iPhone', android: 'Android', pc: 'Ordinateur',
  i1: 'Installe Shelv Player', i1b: 'Gratuit sur l’App Store.',
  i2: 'Ajoute ton serveur', i2b: 'Ouvre l’appli, ajoute un serveur, puis colle l’adresse du serveur, ton identifiant et ton mot de passe ci-dessus.',
  i3: 'Télécharge pour garder', i3b: 'Touche la flèche de téléchargement sur un album ou une playlist. Ça se lit ensuite sans internet.',
  a1: 'Installe Ultrasonic', a1b: 'Gratuit sur le Play Store ou F-Droid.',
  a2: 'Ajoute ton serveur', a2b: 'Ouvre l’appli, ajoute un serveur, puis colle l’adresse du serveur, ton identifiant et ton mot de passe ci-dessus.',
  a3: 'Télécharge pour garder', a3b: 'Appui long sur un album, puis Télécharger. Ça se lit ensuite sans internet.',
  c1: 'Ouvre l’adresse du serveur', c1b: 'Dans n’importe quel navigateur. Connecte-toi avec ton identifiant et ton mot de passe : c’est tout.',
  c2: 'Tu préfères une appli ?', c2b: 'Feishin (Windows, macOS, Linux) est gratuit. Ajoute un serveur avec les trois mêmes infos.',
  addH: 'Ajoute ta propre musique', addP: 'Ta page musique (mêmes identifiants) ajoute tout ce qui manque.',
  add1: 'Cherche n’importe quel titre ou album et télécharge-le dans la bibliothèque.',
  add2: 'Monitor → colle le lien d’une playlist publique Spotify, Deezer ou YouTube Music. Elle se met à jour toute seule.',
  find: 'Ouvrir ma page musique',
  faqH: 'Questions',
  q1: 'C’est vraiment gratuit ?', a1q: 'Oui. La musique est sur un ordinateur qui appartient à la personne qui t’a invité(e). Pas d’entreprise, pas d’abonnement, pas de pub.',
  q2: 'Je peux partager mes identifiants ?', a2q: 'Évite : il n’y a que quelques places. Demande plutôt à la personne qui t’a invité(e) d’en créer une pour ton ami(e).',
  q3: 'Un titre ne se lance pas.', a3q: 'Le serveur est peut-être éteint un moment. Réessaie un peu plus tard, ou écoute ce que tu as téléchargé.',
  q4: 'J’ai oublié mon mot de passe.', a4q: 'Réponds à ton e-mail d’invitation et tu en recevras un nouveau.',
  welcome: 'Bienvenue sur Cloud Nine',
};
const EN = { yours: 'They’re already here, ready to copy.', copy: 'Copy', copied: 'Copied', selected: 'Selected' };
const forced = new URLSearchParams(location.search).get('lang');   // ?lang=fr / ?lang=en to check a version
const L = forced === 'fr' ? FR : forced === 'en' ? EN : /^fr\b/i.test(navigator.language || '') ? FR : EN;
const t = k => L[k] || EN[k];
if (L === FR) { root.lang = 'fr'; document.querySelectorAll('[data-t]').forEach(el => { el.textContent = FR[el.dataset.t]; }); }

// ── server address follows wherever the page is served from (only *.ts.net over https is trusted);
//    elsewhere (local preview) it comes from config.js, which the installers write ──
const host = /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(location.hostname) && location.protocol === 'https:'
  ? `https://${location.hostname}` : (window.CLOUD_NINE_URL || 'https://your-server.your-tailnet.ts.net');
$('addr').replaceChildren(...host.split(/(?<=\.)/).flatMap((part, i) => i ? [document.createElement('wbr'), part] : [part]));   // line breaks only after a dot
$('find').href = host + ':8443';

// ── personal login carried in the link fragment (#k=…): never sent to the server ──
(function readLogin() {
  const m = location.hash.match(/(?:^#|&)k=([A-Za-z0-9_-]{8,200})$/);
  if (!m) return;
  try {
    const [u, p] = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')).split('\n');
    if (/^[A-Za-z0-9._-]{2,32}$/.test(u) && /^[A-Za-z0-9]{6,64}$/.test(p)) {
      $('cu').textContent = u; $('cp').textContent = p;
      $('creds').hidden = false;
      $('loginHint').textContent = t('yours');
    }
  } catch { /* malformed link: ignore */ }
  history.replaceState(null, '', location.pathname + location.search);   // keep the password out of the address bar
})();

// ── copy buttons ──
document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
  const src = $(b.dataset.copy);
  try { await navigator.clipboard.writeText(src.textContent); b.textContent = t('copied'); }
  catch { const r = document.createRange(); r.selectNodeContents(src); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = t('selected'); }
  b.classList.add('done');
  setTimeout(() => { b.textContent = t('copy'); b.classList.remove('done'); }, 1800);
}));

// ── device tabs: open the one that matches this device ──
const tabs = [...document.querySelectorAll('[role=tab]')];
function pick(tab, focus) {
  tabs.forEach(x => {
    const on = x === tab;
    x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1;
    $(x.getAttribute('aria-controls')).hidden = !on;
  });
  if (focus) tab.focus();
}
tabs.forEach((x, i) => {
  x.addEventListener('click', () => pick(x));
  x.addEventListener('keydown', e => {   // arrow keys move between tabs
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length], true); }
  });
});
const ua = navigator.userAgent;
const iOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
pick($(iOS ? 't-ios' : /Android/.test(ua) ? 't-android' : 't-pc'));
