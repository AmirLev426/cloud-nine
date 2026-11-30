'use strict';
const $ = id => document.getElementById(id);
const root = document.documentElement, body = document.body, card = $('card');
const rnd = (a, b) => a + Math.random() * (b - a);

// ── language: French phones get French, everyone else English (browser auto-translate is off: translate="no") ──
const FR = {
  tease: 'Une invitation t’attend', hint: 'Touche pour ouvrir',
  title: 'Tu as été choisi(e)', unlimited: 'Musique illimitée.', free: 'Gratuite.', offline: 'Hors ligne.', noads: 'Sans pub.',
  ios: 'iPhone', android: 'Android', pc: 'Ordinateur',
  s1: 'Installe l’appli', s1ios: 'Shelv Player, gratuite sur l’App Store.', s1and: 'Ultrasonic, gratuite sur le Play Store.',
  s1pc: 'Pas d’appli : ouvre simplement l’adresse du serveur ci-dessous.',
  s2: 'Connecte-toi', s2b: 'Avec les infos de ton e-mail.', yours: 'Tout est prêt, il n’y a qu’à copier.',
  server: 'Serveur', user: 'Identifiant', pass: 'Mot de passe', copy: 'Copier', copied: 'Copié', selected: 'Sélectionné',
  s3: 'Garde-la hors ligne', s3ios: 'Touche la flèche de téléchargement sur un album.', s3and: 'Appui long sur un album, puis Télécharger.',
  s3pc: 'Utilise le bouton de téléchargement d’un album.',
  find: '✦ Trouver n’importe quel titre', more: 'Cherche et télécharge ce que tu veux, ou colle un lien de playlist dans Monitor. Mêmes identifiants.',
  forgot: 'Mot de passe oublié ? Réponds à ton e-mail d’invitation.', mute: 'Couper le son', unmute: 'Remettre le son',
};
const EN = { yours: 'All set, just copy.', copy: 'Copy', copied: 'Copied', selected: 'Selected', mute: 'Mute sound', unmute: 'Turn sound on' };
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

// ── device switch: the steps show only this device's line (picked from the browser, changeable) ──
const devBtns = [...document.querySelectorAll('.tabs [data-dev]')];
function setDev(d) { body.dataset.dev = d; devBtns.forEach(b => b.setAttribute('aria-pressed', b.dataset.dev === d)); }
devBtns.forEach(b => b.addEventListener('click', () => setDev(b.dataset.dev)));
const ua = navigator.userAgent;
setDev(/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : 'pc');

// ── sound: synthesised with Web Audio (no files) — a rising hum while the record spins, a bell chord at the burst ──
let muted = false;
try { muted = localStorage.getItem('cn-muted') === '1'; } catch {}
const muteBtn = $('mute');
let ctx = null, master = null;
function showMute() { muteBtn.setAttribute('aria-pressed', muted); muteBtn.setAttribute('aria-label', t(muted ? 'unmute' : 'mute')); muteBtn.title = t(muted ? 'unmute' : 'mute'); }
showMute();
muteBtn.addEventListener('click', () => {
  muted = !muted; showMute();
  try { localStorage.setItem('cn-muted', muted ? '1' : '0'); } catch {}
  if (master) master.gain.setTargetAtTime(muted ? 0 : .8, ctx.currentTime, .05);
});
function tone(freq, start, dur, vol, type = 'sine', out = master) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(vol, start + .015); g.gain.exponentialRampToValueAtTime(.0001, start + dur);
  o.connect(g).connect(out); o.start(start); o.stop(start + dur + .05);
  return o;
}
function hum(secs) {                    // two soft voices sliding up an octave
  const now = ctx.currentTime, g = ctx.createGain();
  g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(.12, now + secs * .8); g.gain.linearRampToValueAtTime(0, now + secs + .1);
  g.connect(master);
  [196, 294].forEach(f => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(f, now);
    o.frequency.exponentialRampToValueAtTime(f * 2, now + secs); o.connect(g); o.start(now); o.stop(now + secs + .2); });
}
function chime() {                      // C major bell chord with a little echo
  const now = ctx.currentTime, echo = ctx.createDelay(), fb = ctx.createGain(), wet = ctx.createGain();
  echo.delayTime.value = .23; fb.gain.value = .35; wet.gain.value = .5;
  echo.connect(fb).connect(echo); echo.connect(wet).connect(master);
  [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((f, i) => {
    tone(f, now + i * .06, 2.6, .09); tone(f * 2.01, now + i * .06, .9, .025, 'sine', echo);
  });
  tone(130.81, now, 3, .12);
}
const sfx = fn => { if (ctx) try { fn(); } catch {} };

// ── light particles (white & gold only) ──
const fx = $('fx'), g2 = fx.getContext('2d');
let parts = [], running = false;
function sizeFx() { const d = Math.min(devicePixelRatio || 1, 2); fx.width = innerWidth * d; fx.height = innerHeight * d; g2.setTransform(d, 0, 0, d, 0, 0); }
sizeFx(); addEventListener('resize', sizeFx);
function sparkle(n, speed, cx, cy) {
  for (let i = 0; i < n; i++) {
    const a = rnd(0, Math.PI * 2), v = rnd(.3, 1) * speed;
    parts.push({ x: cx + rnd(-10, 10), y: cy + rnd(-10, 10), vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rnd(1.5, 4.5),
                 life: 1, decay: rnd(.012, .022), gold: Math.random() < .5, tw: rnd(0, 6) });
  }
  if (!running) { running = true; requestAnimationFrame(frame); }
}
function frame(ts) {
  g2.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter(p => p.life > 0);
  for (const p of parts) {
    p.vx *= .96; p.vy = p.vy * .96 - .03; p.x += p.vx; p.y += p.vy; p.life -= p.decay;
    g2.globalAlpha = Math.max(0, p.life) * (.6 + .4 * Math.sin(ts / 90 + p.tw));
    const c = p.gold ? '255,214,120' : '255,255,250';
    const gr = g2.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3);
    gr.addColorStop(0, `rgba(${c},1)`); gr.addColorStop(1, `rgba(${c},0)`);
    g2.fillStyle = gr; g2.beginPath(); g2.arc(p.x, p.y, p.r * 3, 0, 6.283); g2.fill();
    g2.fillStyle = '#fff'; g2.fillRect(p.x - p.r * 1.6, p.y - .5, p.r * 3.2, 1); g2.fillRect(p.x - .5, p.y - p.r * 1.6, 1, p.r * 3.2);   // little star cross
  }
  g2.globalAlpha = 1;
  if (parts.length) requestAnimationFrame(frame); else { running = false; g2.clearRect(0, 0, innerWidth, innerHeight); }
}

// ── flow: tap → the record slides out → spins into light → burst → the invitation spins in (no skipping) ──
const disc = () => { const r = document.querySelector('.rec').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
let opened = false;
$('open').addEventListener('click', async () => {
  if (opened) return;
  opened = true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) { try { ctx = new AC(); master = ctx.createGain(); master.gain.value = muted ? 0 : .8; master.connect(ctx.destination); await ctx.resume(); } catch { ctx = null; } }
  navigator.vibrate?.(30);
  body.classList.add('opening');
  setTimeout(() => {
    body.classList.add('spinning');
    sfx(() => hum(1.3));
    const [x, y] = disc(); sparkle(14, 3, x, y);
  }, 1000);
  setTimeout(() => {
    body.classList.add('burst');
    card.removeAttribute('aria-hidden');
    sfx(chime);
    navigator.vibrate?.([60, 40, 120]);
    const [x, y] = disc(); sparkle(120, 12, x, y);
    card.addEventListener('animationend', e => {
      if (e.animationName !== 'cardSpin') return;
      body.classList.remove('sealed'); body.classList.add('done');
      $('open').hidden = true;
    });
  }, 2300);
});
