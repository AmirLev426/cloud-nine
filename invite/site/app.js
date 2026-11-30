'use strict';
const $ = id => document.getElementById(id);
const stage = $('stage'), card = $('card'), gates = $('gates'), root = document.documentElement;
const rnd = (a, b) => a + Math.random() * (b - a);
const KNOCKS = 3;

// ── language: French phones get French, everyone else English (browser auto-translate is off: translate="no") ──
const FR = {
  tease: 'Une invitation t’attend…', enter: 'Touche pour entrer', knock: 'Frappe pour entrer',
  rarity: '✦ Accès légendaire ✦', title: 'Tu as été choisi(e)',
  unlimited: 'Musique illimitée.', free: 'Gratuite.', offline: 'Hors ligne.', noads: 'Sans pub.',
  s1: 'Installe Shelv Player', s1b: 'Appli gratuite sur l’App Store. Sur Android : n’importe quelle appli Subsonic.',
  s2: 'Ajoute ce serveur', s2b: 'Connecte-toi avec les infos de ton e-mail.', yours: 'Tes identifiants :',
  user: 'Identifiant', pass: 'Mot de passe', copy: 'Copier', copied: 'Copié', selected: 'Sélectionné', mute: 'Couper le son', unmute: 'Remettre le son',
  s3: 'Garde ta musique pour toujours', s3b: 'Touche la flèche de téléchargement sur un album pour l’écouter hors ligne.',
  s4: 'Ajoute tes playlists', s4b: 'Ouvre la page ci-dessous (même identifiant) → Monitor → colle le lien d’une playlist publique Spotify, Deezer ou YouTube Music. Elle se met ensuite à jour toute seule.',
  find: '✦ Ouvrir ma page musique', more: 'Tu peux aussi y chercher n’importe quel titre et le télécharger.',
  welcome: 'Bienvenue sur Cloud Nine', forgot: 'Mot de passe oublié ? Réponds à ton e-mail d’invitation.',
};
const EN = { yours: 'Your personal login:', copy: 'Copy', copied: 'Copied', selected: 'Selected', mute: 'Mute sound', unmute: 'Turn sound on' };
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
  if (!location.hash.startsWith('#x=')) history.replaceState(null, '', location.pathname);   // keep the password out of the address bar
})();

document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async e => {
  e.stopPropagation();
  const src = $(b.dataset.copy);
  try { await navigator.clipboard.writeText(src.textContent); b.textContent = t('copied'); }
  catch { const r = document.createRange(); r.selectNodeContents(src); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = t('selected'); }
  setTimeout(() => { b.textContent = t('copy'); }, 1800);
}));

// ── keep the card inside the screen ──
function fit() {
  const sw = card.offsetWidth, ch = card.offsetHeight;
  root.style.setProperty('--fit', Math.min(1, (innerHeight - 16) / ch, (innerWidth - 16) / sw).toFixed(3));
  root.style.setProperty('--ch', ch + 'px');
}
fit(); addEventListener('resize', fit); document.fonts?.ready.then(fit);

// ── golden sparks floating in the 3D world ──
const world = $('world');
for (let i = 0; i < 80; i++) {
  let x = rnd(-1400, 1400), y = rnd(-1000, 1000), z = rnd(-3600, 900);
  if (z > -3000 && Math.abs(x) < 650 && Math.abs(y) < 750) x = (x < 0 ? -1 : 1) * rnd(650, 1400);
  const s = document.createElement('i');
  s.className = 'spark';
  s.style.transform = `translate3d(${x}px, ${y}px, ${z}px) scale(${rnd(.6, 2.2)})`;
  s.style.setProperty('--tw', rnd(.8, 2.2) + 's');
  s.style.animationDelay = rnd(0, 2) + 's';
  world.insertBefore(s, world.firstChild);
}

// ── mute button (remembered on this device) ──
let muted = false;
try { muted = localStorage.getItem('cn-muted') === '1'; } catch {}
const muteBtn = $('mute');
function showMute() { muteBtn.setAttribute('aria-pressed', muted); muteBtn.setAttribute('aria-label', t(muted ? 'unmute' : 'mute')); muteBtn.title = t(muted ? 'unmute' : 'mute'); }
showMute();
muteBtn.addEventListener('click', e => {
  e.stopPropagation();
  muted = !muted; showMute();
  try { localStorage.setItem('cn-muted', muted ? '1' : '0'); } catch {}
  if (master) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, .05);
});

// ── sound: CC0 recordings (see source/sfx/CREDITS.txt), Web Audio ──
const AC = window.AudioContext || window.webkitAudioContext;
const NAMES = ['ambient', 'knock', 'gate', 'reveal'];
let ctx = null, master = null, ambGain = null, ambTries = 0; const buf = {}, bytes = {};
NAMES.forEach(n => fetch(`assets/sfx/${n}.mp3`).then(r => r.ok ? r.arrayBuffer() : null).then(b => { bytes[n] = b; }).catch(() => {}));
async function decodeAll() {
  for (const n of NAMES) if (!buf[n] && bytes[n]) { try { buf[n] = await ctx.decodeAudioData(bytes[n].slice(0)); } catch {} }
}
function play(name, { delay = 0, vol = 1, rate = 1, loop = false, out } = {}) {
  if (!ctx || !buf[name]) return null;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = buf[name]; s.loop = loop; s.playbackRate.value = rate; g.gain.value = vol;
  s.connect(g).connect(out || master); s.start(ctx.currentTime + delay);
  return g;
}
function startAmbient() {
  if (!ctx || ambGain) return;
  if (!buf.ambient) { if (++ambTries <= 10) setTimeout(async () => { await decodeAll(); startAmbient(); }, 400); return; }   // still downloading (give up after ~4 s)
  ambGain = ctx.createGain(); ambGain.gain.value = 0; ambGain.connect(master);
  play('ambient', { loop: true, out: ambGain });
  ambGain.gain.linearRampToValueAtTime(.55, ctx.currentTime + 3);
}
function ambientTo(v, secs) { if (ambGain) { ambGain.gain.cancelScheduledValues(ctx.currentTime); ambGain.gain.setValueAtTime(ambGain.gain.value, ctx.currentTime); ambGain.gain.linearRampToValueAtTime(v, ctx.currentTime + secs); } }

// ── light particles (white & gold only) ──
const fx = $('fx'), g2 = fx.getContext('2d');
let parts = [], running = false;
function sizeFx() { const d = Math.min(devicePixelRatio || 1, 2); fx.width = innerWidth * d; fx.height = innerHeight * d; g2.setTransform(d, 0, 0, d, 0, 0); }
sizeFx(); addEventListener('resize', sizeFx);
function sparkle(n, speed, spread = Math.PI * 2, from = -Math.PI / 2, cx = innerWidth / 2, cy = innerHeight / 2) {
  for (let i = 0; i < n; i++) {
    const a = from + rnd(-spread / 2, spread / 2), v = rnd(.3, 1) * speed;
    parts.push({ x: cx + rnd(-12, 12), y: cy + rnd(-30, 30), vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rnd(1.5, 4.5),
                 life: 1, decay: rnd(.008, .018), gold: Math.random() < .5, tw: rnd(0, 6) });
  }
  if (!running) { running = true; requestAnimationFrame(frame); }
}
function frame(t) {
  g2.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter(p => p.life > 0);
  for (const p of parts) {
    p.vx *= .96; p.vy = p.vy * .96 - .03; p.x += p.vx; p.y += p.vy; p.life -= p.decay;
    const a = Math.max(0, p.life) * (.6 + .4 * Math.sin(t / 90 + p.tw));
    g2.globalAlpha = a;
    const c = p.gold ? '255,214,120' : '255,255,250';
    const gr = g2.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3);
    gr.addColorStop(0, `rgba(${c},1)`); gr.addColorStop(1, `rgba(${c},0)`);
    g2.fillStyle = gr; g2.beginPath(); g2.arc(p.x, p.y, p.r * 3, 0, 6.283); g2.fill();
    g2.fillStyle = '#fff'; g2.fillRect(p.x - p.r * 1.6, p.y - .5, p.r * 3.2, 1); g2.fillRect(p.x - .5, p.y - p.r * 1.6, 1, p.r * 3.2);   // little star cross
  }
  g2.globalAlpha = 1;
  if (parts.length) requestAnimationFrame(frame); else { running = false; g2.clearRect(0, 0, innerWidth, innerHeight); }
}

// ── flow: start screen → approach → knock ×3 → gates open → you fly through → the invitation arrives ──
let state = 'idle', knocks = 0;
const dots = [...document.querySelectorAll('.dots i')];
$('enter').addEventListener('click', async e => {
  e.stopPropagation();
  if (state !== 'idle') return;
  state = 'approach';
  if (AC) { try { ctx = new AC(); master = ctx.createGain(); master.gain.value = muted ? 0 : 1; master.connect(ctx.destination); await ctx.resume(); await decodeAll(); } catch { ctx = null; } }
  startAmbient();
  stage.classList.add('started');
  setTimeout(atGate, 2650);
});
function atGate() {
  if (state !== 'approach') return;
  state = 'gate';
  stage.classList.add('at-gate');
}
function knock() {
  knocks++;
  dots.forEach((d, i) => d.classList.toggle('on', i < knocks));
  root.style.setProperty('--power', (knocks / KNOCKS).toFixed(2));
  play('knock', { rate: rnd(.9, 1.05), vol: .9 + knocks * .05 });
  navigator.vibrate?.(35 + knocks * 25);
  gates.classList.remove('knock'); void gates.offsetWidth; gates.classList.add('knock');
  sparkle(8 + knocks * 6, 3 + knocks);
  if (knocks >= KNOCKS) { state = 'opening'; setTimeout(openGates, 380); }   // lock: extra taps can't open twice
}
function openGates() {
  state = 'opening';
  stage.classList.remove('at-gate');
  stage.classList.add('opening');
  card.removeAttribute('aria-hidden');
  play('gate', { vol: .9 });
  ambientTo(.25, 1.5);
  navigator.vibrate?.([80, 60, 160]);
  setTimeout(arrive, 2200);
}
function arrive() {             // you are through the gates: the orb breathes in…
  state = 'arrived';
  stage.classList.add('arrived');
  setTimeout(reveal, 350);
}
function reveal() {             // …and bursts: the card spins out of the light (blur → sharp)
  state = 'revealed';
  stage.classList.add('revealed');
  play('reveal', { vol: 1 });
  card.addEventListener('animationend', e => { if (e.animationName === 'cardSpin') stage.classList.add('done'); });
  navigator.vibrate?.(60);
  const o = document.querySelector('.orb').getBoundingClientRect();
  sparkle(110, 12, Math.PI * 2, -Math.PI / 2, o.left + o.width / 2, o.top + o.height / 2);
  setTimeout(() => ambientTo(.45, 4), 2500);
}
stage.addEventListener('click', e => {
  if (e.target.closest('a,button')) return;
  if (state === 'gate') knock();          // no skipping: taps only count at the gates
});
addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && state === 'gate') { e.preventDefault(); knock(); } });

// debug for screenshots: #x=gate,0 | #x=knock2,0 | #x=opening,1500 | #x=arrived,200 | #x=revealed,300  (optional &k=…)
const dbg = ['localhost', '127.0.0.1'].includes(location.hostname) && location.hash.match(   // test server only
  /^#x=(idle|approach|gate|knock1|knock2|opening|arrived|revealed),(\d{1,5})(?:&k=[A-Za-z0-9_-]+)?$/);
if (dbg) addEventListener('load', () => {
  const [, st, ms] = dbg, late = /^(orbCharge|orbOut|shock|cardSpin|sweep|pop|shimmer)$/;   // these start at arrive/reveal, not at the gates
  const pauseAll = t => document.getAnimations().forEach(a => { a.pause(); a.currentTime = late.test(a.animationName) ? +ms : t; });
  if (st === 'idle') { requestAnimationFrame(() => requestAnimationFrame(() => pauseAll(+ms))); return; }
  stage.classList.add('started'); state = 'gate'; stage.classList.add('at-gate');
  if (st.startsWith('knock')) { for (let i = 0; i < +st.slice(5); i++) { knocks++; dots[i].classList.add('on'); } root.style.setProperty('--power', (knocks / KNOCKS).toFixed(2)); }
  if (['opening', 'arrived', 'revealed'].includes(st)) { root.style.setProperty('--power', 1); stage.classList.remove('at-gate'); stage.classList.add('opening'); }
  if (['arrived', 'revealed'].includes(st)) stage.classList.add('arrived');
  if (st === 'revealed') stage.classList.add('revealed');
  const t = st === 'opening' ? +ms : st === 'arrived' ? 2200 + +ms : st === 'revealed' ? 2550 + +ms : +ms;
  requestAnimationFrame(() => requestAnimationFrame(() => pauseAll(t)));
});
