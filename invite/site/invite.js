'use strict';
// Private invitation: reads the login from the link, then the reveal (tap → record → light → card).
const $ = id => document.getElementById(id);
const body = document.body, card = $('card'), t = window.CN.t;
const rnd = (a, b) => a + Math.random() * (b - a);

// ── personal login carried in the link fragment (#k=…): never sent to the server ──
(function readLogin() {
  const m = location.hash.match(/(?:^#|&)k=([A-Za-z0-9_-]{8,200})$/);
  if (!m) return;
  try {
    const [u, p] = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')).split('\n');
    if (/^[A-Za-z0-9._-]{2,32}$/.test(u) && /^[A-Za-z0-9]{6,64}$/.test(p)) window.CN.showLogin(u, p);   // also kept for this tab, so Get Started can show it
  } catch { /* malformed link: ignore */ }
  history.replaceState(null, '', location.pathname + location.search);   // keep the password out of the address bar
})();
$('setup').href = 'setup.html?device=' + window.CN.device;

// ── sound: synthesised with Web Audio (no files): a rising hum while the record spins, a bell chord at the burst ──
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
function tone(freq, start, dur, vol, out = master) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(vol, start + .015); g.gain.exponentialRampToValueAtTime(.0001, start + dur);
  o.connect(g).connect(out); o.start(start); o.stop(start + dur + .05);
}
function hum(secs) {
  const now = ctx.currentTime, g = ctx.createGain();
  g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(.12, now + secs * .8); g.gain.linearRampToValueAtTime(0, now + secs + .1);
  g.connect(master);
  [196, 294].forEach(f => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(f, now);
    o.frequency.exponentialRampToValueAtTime(f * 2, now + secs); o.connect(g); o.start(now); o.stop(now + secs + .2); });
}
function chime() {
  const now = ctx.currentTime, echo = ctx.createDelay(), fb = ctx.createGain(), wet = ctx.createGain();
  echo.delayTime.value = .23; fb.gain.value = .35; wet.gain.value = .5;
  echo.connect(fb).connect(echo); echo.connect(wet).connect(master);
  [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((f, i) => { tone(f, now + i * .06, 2.6, .09); tone(f * 2.01, now + i * .06, .9, .025, echo); });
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
    g2.fillStyle = '#fff'; g2.fillRect(p.x - p.r * 1.6, p.y - .5, p.r * 3.2, 1); g2.fillRect(p.x - .5, p.y - p.r * 1.6, 1, p.r * 3.2);
  }
  g2.globalAlpha = 1;
  if (parts.length) requestAnimationFrame(frame); else { running = false; g2.clearRect(0, 0, innerWidth, innerHeight); }
}

// ── flow: tap → the record slides out → spins into light → burst → the card spins in (no skipping) ──
const disc = () => { const r = document.querySelector('.rec').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
let opened = false;
$('open').addEventListener('click', async () => {
  if (opened) return;
  opened = true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) { try { ctx = new AC(); master = ctx.createGain(); master.gain.value = muted ? 0 : .8; master.connect(ctx.destination); await ctx.resume(); } catch { ctx = null; } }
  navigator.vibrate?.(30);
  body.classList.add('opening');
  setTimeout(() => { body.classList.add('spinning'); sfx(() => hum(1.3)); const [x, y] = disc(); sparkle(14, 3, x, y); }, 1000);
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
