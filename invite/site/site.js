'use strict';
// Shared by every page: language, server links, login panel, copy buttons, device switch.
(function () {
  const body = document.body, root = document.documentElement;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };

  // ── language: ?lang= → remembered choice → device language ──
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked === 'fr' || asked === 'en') store('cn-lang', asked);
  let lang = store('cn-lang') || ((navigator.languages || [navigator.language || '']).some(l => /^fr\b/i.test(l)) ? 'fr' : 'en');
  const t = k => (lang === 'fr' && window.CN_FR[k]) || window.CN_EN[k] || '';
  function applyLang() {
    root.lang = lang;
    document.querySelectorAll('[data-t]').forEach(el => {
      if (el.dataset.en === undefined) el.dataset.en = el.textContent;
      el.textContent = (lang === 'fr' && window.CN_FR[el.dataset.t]) || el.dataset.en;
    });
    const sw = document.getElementById('lang');
    if (sw) { sw.textContent = t('langSwitch'); sw.lang = lang === 'fr' ? 'en' : 'fr'; }
  }
  applyLang();
  document.getElementById('lang')?.addEventListener('click', () => { lang = lang === 'fr' ? 'en' : 'fr'; store('cn-lang', lang); applyLang(); });

  // ── server address follows wherever the page is served from (only *.ts.net over https is trusted);
  //    elsewhere (local preview) it comes from config.js, which the installers write ──
  const host = /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(location.hostname) && location.protocol === 'https:'
    ? `https://${location.hostname}` : (window.CLOUD_NINE_URL || 'https://your-server.your-tailnet.ts.net');
  document.querySelectorAll('[data-player]').forEach(a => { a.href = host + '/'; });
  document.querySelectorAll('[data-music]').forEach(a => { a.href = host + ':8443'; });
  document.querySelectorAll('[data-host]').forEach(c => c.replaceChildren(...host.split(/(?<=\.)/).flatMap((p, i) => i ? [document.createElement('wbr'), p] : [p])));   // breaks only after a dot

  // ── login: shown where a page has [data-creds]; kept for this tab only (sessionStorage) ──
  function showLogin(u, p) {
    if (u) { try { sessionStorage.setItem('cn-login', JSON.stringify([u, p])); } catch {} }
    else { try { [u, p] = JSON.parse(sessionStorage.getItem('cn-login')) || []; } catch {} }
    if (!u) return;
    document.querySelectorAll('[data-user]').forEach(c => { c.textContent = u; });
    document.querySelectorAll('[data-pass]').forEach(c => { c.textContent = p; });
    document.querySelectorAll('[data-creds]').forEach(c => { c.hidden = false; });
    const h = document.getElementById('loginHint'); if (h) { h.dataset.t = 'ready'; h.dataset.en = window.CN_EN.ready; h.textContent = t('ready'); }
  }
  showLogin();

  // ── copy buttons copy the code next to them ──
  document.querySelectorAll('.copy').forEach(b => b.addEventListener('click', async () => {
    const src = b.parentElement.querySelector('code');
    try { await navigator.clipboard.writeText(src.textContent); b.textContent = t('copied'); }
    catch { const r = document.createRange(); r.selectNodeContents(src); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = t('selected'); }
    b.classList.add('done');
    setTimeout(() => { b.textContent = t('copy'); b.classList.remove('done'); }, 1800);
  }));

  // ── device: from ?device=, else guessed from the browser; the switch keeps it in the URL ──
  const ua = navigator.userAgent;
  const guess = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : 'pc';
  const asked2 = new URLSearchParams(location.search).get('device');
  const btns = [...document.querySelectorAll('.switch [data-dev]')];
  function setDev(d, push) {
    body.dataset.dev = d;
    btns.forEach(b => b.setAttribute('aria-pressed', b.dataset.dev === d));
    if (push) { const q = new URLSearchParams(location.search); q.set('device', d); history.replaceState(null, '', '?' + q); }
  }
  btns.forEach(b => b.addEventListener('click', () => setDev(b.dataset.dev, true)));
  setDev(['ios', 'android', 'pc'].includes(asked2) ? asked2 : guess);

  // ── current page in the header ──
  const page = body.dataset.page;
  document.querySelectorAll('.top nav a').forEach(a => { if (a.getAttribute('href') === page + '.html') a.setAttribute('aria-current', 'page'); });

  // old invitation links pointed at the home page: send them to the invitation
  if (page === 'home' && /(?:^#|&)k=/.test(location.hash)) location.replace('invite.html' + location.search + location.hash);

  window.CN = { t, showLogin, device: guess };
})();
