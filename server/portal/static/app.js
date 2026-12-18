// Cloud Nine app: one page (Home, Library, Playlists, Apps), so the player at the bottom never stops between them.
// Music goes through the same address as the music apps (/rest → the Sources add-on if on → Navidrome): with the
// add-on, search also shows songs outside the library, and playing one downloads it. No libraries, no build step. Text is always set as text, never as HTML.
"use strict";
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const view = $("#view"), backBtn = $("#back"), bar = $("#player"), menuEl = $("#menu"), toastEl = $("#toast");
  let me = null, auth = null;

  // ───────── small helpers ─────────
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const ICONS = {
    down: ["M6.4 8.6 12 14.2l5.6-5.6L19 10l-7 7-7-7z", 1],
    play: ["M7 4.5v15l12.5-7.5z", 1], pause: ["M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z", 1],
    prev: ["M6 5h2.2v14H6zM19.5 5v14L9.2 12z", 1], next: ["M15.8 5H18v14h-2.2zM4.5 5v14l10.3-7z", 1],
    shuffle: ["M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"], repeat: ["M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"],
    queue: ["M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"], lyrics: ["M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"],
    vol: ["M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"], mute: ["M11 5 6 9H2v6h4l5 4zM23 9l-6 6M17 9l6 6"],
    star: ["M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z", 1],
    more: ["M5 12h.01M12 12h.01M19 12h.01"], settings: ["M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"],
    left: ["M15 18l-6-6 6-6"], right: ["M9 18l6-6-6-6"], radio: ["M4.9 19.1a10 10 0 0 1 0-14.2M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M19.1 4.9a10 10 0 0 1 0 14.2M12 12h.01"],
    grip: ["M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"], x: ["M18 6 6 18M6 6l12 12"],
  };
  function icon(name) {
    const [d, fill] = ICONS[name], ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("class", "icon"); svg.setAttribute("aria-hidden", "true");
    p.setAttribute("d", d);
    if (fill) p.setAttribute("fill", "currentColor");
    else { p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", name === "more" || name === "grip" ? "3.2" : "2"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round"); }
    svg.append(p); return svg;
  }
  // replaceChildren() prints null/false as text ("nullnull"): every view goes through this instead
  const put = (el, ...nodes) => el.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
  const ib = (name, title, onclick, extra = {}) => h("button", { class: "ib", type: "button", title, "aria-label": title, onclick, ...extra }, icon(name));
  const time = (s) => { s = Math.max(0, Math.floor(s || 0)); const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (hh ? `${hh}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(s % 60).padStart(2, "0")}`; };
  const ago = (iso) => { if (!iso) return "not yet"; const m = Math.round((Date.now() - new Date(iso)) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  };
  let toastTimer;
  function toast(text) { toastEl.textContent = text; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3500); }

  // ───────── server off: a banner with Retry instead of a sign-in page ─────────
  const OFF = "Cloud Nine isn't answering right now (the server may be off or restarting).";
  let offBox = null;
  function offline() {
    if (offBox) return;
    offBox = h("div", { class: "offline", role: "alert" }, h("span", {}, OFF), h("button", { class: "ghost", type: "button", onclick: () => location.reload() }, "Retry"));
    document.body.append(offBox);
  }
  function online() { if (offBox) { offBox.remove(); offBox = null; } }
  // ───────── server calls ─────────
  const qs = (o) => Object.entries(o).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${encodeURIComponent(k)}=${encodeURIComponent(x)}`)).join("&");
  const base = () => qs({ u: auth.u, t: auth.t, s: auth.s, v: "1.16.1", c: "CloudNine", f: "json" });
  async function api(method, params = {}) {
    let r;
    try { r = await fetch(`/rest/${method}?${base()}&${qs(params)}`, { credentials: "same-origin" }); } catch { offline(); throw new Error(OFF); }
    if (!(r.headers.get("Content-Type") || "").includes("json")) { offline(); throw new Error(OFF); }
    online();
    const j = (await r.json())["subsonic-response"];
    if (j.status !== "ok") throw new Error((j.error && j.error.message) || "error");
    return j;
  }
  // The same as api(), sent as a form (for long song lists: reordering a big playlist)
  async function apiPost(method, params = {}) {
    let r;
    try { r = await fetch(`/rest/${method}?${base()}`, { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs(params) }); } catch { offline(); throw new Error(OFF); }
    if (!(r.headers.get("Content-Type") || "").includes("json")) { offline(); throw new Error(OFF); }
    const j = (await r.json())["subsonic-response"];
    if (j.status !== "ok") throw new Error((j.error && j.error.message) || "error");
    return j;
  }
  async function cn(path, method = "GET", body) {
    let r;
    try {
      r = await fetch(`/_cn/api/${path}`, { method, credentials: "same-origin",
        headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-CSRF-Token": me.csrf },
        body: body ? JSON.stringify(body) : undefined });
    } catch { offline(); throw new Error(OFF); }
    if (r.redirected && new URL(r.url).pathname.startsWith("/_cn/login")) { location.href = "/_cn/login"; throw new Error("signed out"); }
    if (!(r.headers.get("Content-Type") || "").includes("json")) { offline(); throw new Error(OFF); }
    online();
    const j = await r.json();
    if (r.status === 428 && j.terms && method !== "GET" && await askTerms()) return cn(path, method, body);
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  // ───────── the downloads notice: the host accepts it once, before the first download ─────────
  function askTerms() {
    return new Promise((done) => {
      const ok = h("button", { type: "submit", disabled: "" }, "Turn on downloads");
      const tick = h("input", { type: "checkbox", id: "termsTick" });
      tick.addEventListener("change", () => { ok.disabled = !tick.checked; });
      const no = h("button", { type: "button", class: "ghost" }, "Not now");
      const form = h("form", { method: "dialog" },
        h("h2", { id: "termsH" }, "Before the first download"),
        h("p", {}, "Cloud Nine is a tool, and you're the host: you decide what goes in it and who gets in."),
        h("ul", {},
          h("li", {}, "Downloading from Spotify, YouTube, Deezer or other services may break their terms and copyright law where you live."),
          h("li", {}, "You're responsible for what you download and share."),
          h("li", {}, "Keep your server private: invite only people you know, never sell access or publish the files."),
          h("li", {}, "Buy the music you love when you can: it's how artists get paid.")),
        h("label", { class: "tick", for: "termsTick" }, tick, " I understand, and I'm responsible for what I download and share."),
        h("div", { class: "row" }, no, ok));
      const dlg = h("dialog", { class: "terms", "aria-labelledby": "termsH" }, form);
      document.body.append(dlg);
      const end = (v) => { dlg.close(); dlg.remove(); done(v); };
      no.addEventListener("click", () => end(false));
      dlg.addEventListener("cancel", (e) => { e.preventDefault(); end(false); });
      form.addEventListener("submit", async (e) => {
        e.preventDefault(); ok.disabled = true;
        try { await cn("terms", "POST", {}); me.terms = true; end(true); }
        catch (err) { toast(err.message); ok.disabled = false; }
      });
      dlg.showModal();
    });
  }
  // ───────── supporting artists (Bandcamp, their shop, Patreon…: /_cn/api/support) ─────────
  const supportCache = new Map();
  function supportLinks(name, id = "") {
    const k = name.toLowerCase();
    if (!supportCache.has(k)) supportCache.set(k, cn(`support?${qs({ name, id: id || "" })}`).then((d) => d.links || []).catch(() => { supportCache.delete(k); return []; }));
    return supportCache.get(k);
  }
    async function supportMenu(name, id, anchor) {
    if (!name) return;
    const links = await supportLinks(name, id);
    openMenu(anchor, [`Support ${name}`, ...links.filter((l) => web(l.url)).map((l) => [`${l.label} ↗`, () => window.open(l.url, "_blank", "noopener")]),
      null, "Buying their music or merch is how artists get paid."]);
  }
  const PLACEHOLDER = "/_cn/static/cover.jpg";
  const cover = (id, size = 300) => id ? `/rest/getCoverArt?${base()}&${qs({ id, size })}` : PLACEHOLDER;
  const noCover = (e) => { if (!e.target.src.endsWith(PLACEHOLDER)) e.target.src = PLACEHOLDER; };
  // only http(s) links from the server go into href (MusicBrainz and add-on data are not ours)
  const web = (u) => /^https?:\/\//i.test(u || "") ? u : null;
  function img(id, size, cls = "art") {
    return h("img", { class: cls, src: cover(id, size), alt: "", width: size, height: size, loading: "lazy", decoding: "async", onerror: noCover });
  }

  // ───────── settings (this browser) ─────────
  const BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const PRESETS = { Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "Bass boost": [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], Treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
    Vocal: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1], Rock: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4], Pop: [-1, 1, 3, 4, 3, 0, -1, -1, 0, 1],
    Electronic: [5, 4, 1, 0, -2, 1, 0, 2, 4, 5], "Hip-hop": [5, 4, 2, 3, -1, -1, 1, 0, 2, 3], Acoustic: [3, 2, 1, 1, 2, 2, 3, 3, 2, 1], Loudness: [5, 3, 0, 0, -1, 0, 0, 0, 3, 5] };
  const cfg = Object.assign({ crossfade: 0, eqOn: false, eq: PRESETS.Flat.slice(), preset: "Flat", rg: true, rgMode: "track", quality: "0", notify: false,
    speed: 1, volume: 1, muted: false, autoplay: true, theme: "system", lang: "" }, LS.get("cn-settings", {}));
  const applyTheme = () => { if (cfg.theme === "light" || cfg.theme === "dark") document.documentElement.dataset.theme = cfg.theme; else delete document.documentElement.dataset.theme; };
  applyTheme();
  const saveCfg = () => LS.set("cn-settings", cfg);

  // ───────── language: French loads fr.js and translates text as the page draws it (names, titles and lyrics are left alone) ─────────
  const LANG = cfg.lang || ((navigator.language || "").toLowerCase().startsWith("fr") ? "fr" : "en");
  const setLang = (v) => { cfg.lang = v; saveCfg(); location.reload(); };
  const SKIP_TR = ".t b, .t .muted, .card-album:not(.mix) b, .head h1, .now h1, .now .meta, .lyrics, .now-about p, #np-title, #np-artist, .topres b, .livelist b, .gtile b, .sorts.genres a, code, pre, textarea, [translate=no]";
  let FR = null;
  function tr(s) {
    if (!FR || typeof s !== "string") return s;
    const k = s.trim(); if (!k) return s;
    if (FR.t[k]) return s.replace(k, () => FR.t[k]);
    for (const [re, to] of FR.re) { const m = k.match(re); if (m) return s.replace(k, () => to.replace(/\$(\d)/g, (_, i) => (m[i] ? tr(m[i]) : ""))); }
    return s;
  }
  const TR_ATTRS = ["title", "aria-label", "placeholder"];
  function trNode(n) {
    if (n.nodeType === 3) { const p = n.parentElement; if (p && !p.closest(SKIP_TR)) { const v = tr(n.data); if (v !== n.data) n.data = v; } return; }
    if (n.nodeType !== 1) return;
    const walk = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) trNode(t);
    for (const el of [n, ...n.querySelectorAll("[title],[aria-label],[placeholder]")]) trAttrs(el);
  }
  function trAttrs(el) {
    if (!el.getAttribute || el.closest(SKIP_TR)) return;
    for (const a of TR_ATTRS) { const v = el.getAttribute(a); if (v) { const w = tr(v); if (w !== v) el.setAttribute(a, w); } }
  }
  const langReady = LANG !== "fr" ? Promise.resolve() : new Promise((ok) => {
    document.documentElement.lang = "fr"; document.documentElement.style.visibility = "hidden";
    const s = document.createElement("script"); s.src = "/_cn/static/fr.js?v=2"; s.onload = s.onerror = ok; document.head.append(s);
    setTimeout(ok, 3000);
  }).then(() => {
    document.documentElement.style.visibility = "";
    const d = window.CN_PLAYER_FR; if (!d || FR) return;
    FR = { t: d.t, re: d.p.map(([r, to]) => [new RegExp(r), to]) };
    for (const f of ["confirm", "prompt", "alert"]) { const orig = window[f].bind(window); window[f] = (m, ...x) => orig(tr(String(m ?? "")), ...x); }
    trNode(document.documentElement);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "childList") m.addedNodes.forEach(trNode);
        else if (m.type === "characterData") trNode(m.target);
        else trAttrs(m.target);
      }
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: TR_ATTRS });
  });

  // ───────── navigation (Back = the previous view of this page, else Home) ─────────
  let leave = null;          // the current view's clean-up (timers)
  function go(hash, replace = false) {
    const d = (history.state && history.state.d) || 0;
    history[replace ? "replaceState" : "pushState"]({ d: replace ? d : d + 1 }, "", hash || "#");
    route();
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (a.classList.contains("skip")) { view.setAttribute("tabindex", "-1"); view.focus(); return; }
    const href = a.getAttribute("href");
    if (href === (location.hash || "#")) return route();
    go(href, a.hasAttribute("data-replace"));          // sections of one page (Settings, Library tabs): Back leaves the page
  });
  window.addEventListener("popstate", route);
  // Queue, Now playing and player settings: the same button closes them, and moving between them doesn't pile up Back steps
  const PANELS = ["#queue", "#now", "#settings"];
  function panel(hash) {
    const here = location.hash || "#";
    if (here === hash || (hash === "#settings" && here.startsWith("#settings/"))) { if ((history.state && history.state.d) > 0) history.back(); else go("#", true); }
    else go(hash, PANELS.some((p) => here === p || here.startsWith(p + "/")));
  }
  backBtn.addEventListener("click", (e) => { e.preventDefault(); if ((history.state && history.state.d) > 0) history.back(); else go("#", true); });

  function show(title, ...nodes) {
    if (typeof clearSel === "function") clearSel();
    put(view, nodes);
    viewTitle = title; setTitle();
  }
  // returns its placeholder: an async view that finds it detached was left meanwhile and must not draw
  const busy = (text = "Loading…") => { const p = h("p", { class: "sky" }, text); put(view, p); return p; };
  const NUM = new Intl.NumberFormat(LANG), fmt = (n) => NUM.format(Number(n || 0));
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fail = (e) => put(view, h("div", { class: "panel" }, h("p", { class: "bad" }, "Couldn't load this: " + e.message)));
  let viewTitle = "Home";
  function setTitle() { const s = queue[pos]; document.title = s && !A().paused ? `${s.title} · ${s.artist || ""}` : `${viewTitle} · Cloud Nine`; }

  function route() {
    if (leave) { leave(); leave = null; }
    closeMenu(); clearSel();
    const [kind, ...rest] = location.hash.replace(/^#\/?/, "").split("/");
    const arg = decodeURIComponent(rest.join("/"));
    backBtn.hidden = !kind || kind === "home";
    if (kind !== "search" && document.activeElement !== $("#q")) $("#q").value = "";
    const views = { home, library, albums, genres, artists: artistsView, years: yearsView, favourites, history: historyView, album, artist,
      playlist, synced, playlists, import: importView, search, apps, queue: queueView, now: nowView, settings: settingsView, mix: mixView };
    window.scrollTo(0, 0);
    (views[kind] || home)(arg);
  }

  // ───────── views ─────────
  // A row of cards that scrolls sideways, with ‹ › buttons (and "Show all" to the full page)
  function shelf(title, cards, href, sub) {
    cards = (cards || []).filter(Boolean);
    if (!cards.length) return null;
    const track = h("div", { class: "shelf" }, cards);
    const step = (dir) => track.scrollBy({ left: dir * Math.max(200, track.clientWidth * 0.85), behavior: calm() ? "auto" : "smooth" });
    const l = ib("left", "Back", () => step(-1)), r = ib("right", "Next", () => step(1));
    const upd = () => { l.disabled = track.scrollLeft <= 2; r.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2; };
    track.addEventListener("scroll", upd, { passive: true });
    requestAnimationFrame(upd); setTimeout(upd, 400);
    return h("section", { class: "shelf-wrap" }, h("div", { class: "shelf-head" }, h("div", {}, h("h2", {}, title), sub ? h("p", { class: "muted" }, sub) : null),
      h("div", { class: "shelf-nav" }, href ? h("a", { href, class: "showall" }, "Show all") : null, l, r)), track);
  }
  const albumGrid = (list, opts) => h("div", { class: "grid" }, albumCards(list, opts));
  const artistGrid = (list) => h("div", { class: "grid" }, artistCards(list));
  function songCards(list) {
    return (list || []).map((s, i) => h("button", { class: "card-album", type: "button", title: "Play", onclick: () => play(list, i) }, img(s.coverArt || s.albumId, 300), h("b", {}, s.title), h("span", { class: "muted" }, s.artist || "")));
  }
  function playlistCards(list) {
    return (list || []).map((p) => h("a", { class: "card-album", href: `#playlist/${encodeURIComponent(p.id)}`, "data-menu": "playlist", "data-id": p.id, "data-name": p.name,
      "data-mine": p.owner === me.user && !p.readonly ? "" : null }, img(p.coverArt, 300), h("b", {}, p.name),
      h("span", { class: "muted" }, `${p.songCount} songs${p.owner !== me.user ? ` · ${p.owner}` : ""}`)));
  }
  function albumCards(list, opts = {}) {
    return (list || []).map((a) =>
      h("a", { class: "card-album", href: `#album/${encodeURIComponent(a.id)}`, "data-menu": "album", "data-id": a.id, "data-name": a.name || a.title || "" }, img(a.coverArt || a.id, 300),
        h("b", {}, a.name || a.title || ""), h("span", { class: "muted" }, opts.year ? (a.year || "") : (a.artist || "")),
        h("button", { class: "playover", title: "Play", "aria-label": `Play ${a.name || ""}`, onclick: (e) => { e.preventDefault(); e.stopPropagation(); playAlbum(a.id); } }, icon("play"))));
  }
  function artistCards(list) {
    return (list || []).map((a) =>
      h("a", { class: "card-album round", href: `#artist/${encodeURIComponent(a.id)}`, "data-menu": "artist", "data-id": a.id, "data-name": a.name || "" }, img(a.coverArt || a.id, 300),
        h("b", {}, a.name), h("span", { class: "muted" }, a.fans ? `${fmt(a.fans)} fans` : a.albumCount != null ? `${a.albumCount} album${a.albumCount === 1 ? "" : "s"}` : "Artist")));
  }
  function songList(songs, opts = {}) {
    songs = songs || [];
    const ol = h("ol", { class: "songs" }, songs.map((s, i) =>
      h("li", { class: cur() && cur().id === s.id ? "now" : "", "data-id": s.id, "data-i": i, draggable: opts.reorder || !finePointer ? null : "true",
        ondragstart: (e) => dragOut(e, ol, i) },
        opts.reorder ? h("span", { class: "handle", title: "Drag to move", onpointerdown: (e) => dragRows(e, ol, (order) => opts.reorder(order.map((k) => songs[k]))) }, icon("grip")) : null,
        h("button", { class: "row", type: "button", title: "Play (Ctrl/⌘ or Shift + click to select)", onclick: (e) => { if (pressed(e) || selectClick(e, ol, i)) return; (opts.onplay || play)(songs, i); },
          onpointerdown: (e) => longPress(e, ol, i) },
          opts.art ? img(s.coverArt || s.albumId, 80, "thumb") : h("span", { class: "n" }, s.track || i + 1),
          h("span", { class: "t" }, h("b", {}, s.title, String(s.id).startsWith("ext-") ? h("span", { class: "ext", title: "Not in the library yet: playing it adds it" }, "Not in library") : null,
              s.userRating ? h("span", { class: "rate", title: `Your rating: ${s.userRating} of 5` }, `★${s.userRating}`) : null),
            h("span", { class: "muted" }, s.artist || "")),
          opts.album !== false ? h("span", { class: "muted alb" }, s.album || "") : null,
          h("span", { class: "muted d" }, time(s.duration))),
        h("button", { class: "ib star" + (isStarred(s) ? " on" : ""), title: "Favourite", "aria-label": "Favourite", onclick: (e) => toggleStar(s, e.currentTarget) }, icon("star")),
        h("button", { class: "ib", title: "More", "aria-label": "More", onclick: (e) => openMenu(e.currentTarget, inSel(ol, i) ? selItems() : songMenu(s, opts, i)) }, icon("more")))));
    ol.cnSongs = songs; ol.cnOpts = opts;
    return ol;
  }
  // ───────── several songs at once: Ctrl/⌘ + click, Shift + click for a range, long-press on phones ─────────
  let sel = null, lpT = 0, lpFired = false;
  const selBar = h("div", { class: "selbar", hidden: true, role: "toolbar", "aria-label": "Selected songs" });
  document.body.append(selBar);
  const inSel = (ol, i) => !!(sel && sel.ol === ol && sel.set.has(i) && sel.set.size > 1);
  const selSongs = () => (sel ? [...sel.set].sort((a, b) => a - b).map((k) => sel.ol.cnSongs[k]) : []);
  function selectClick(e, ol, i) {
    const active = sel && sel.ol === ol && sel.set.size;
    if (!(e.ctrlKey || e.metaKey || e.shiftKey || active)) return false;
    if (!sel || sel.ol !== ol) { clearSel(); sel = { ol, set: new Set(), last: i }; }
    if (e.shiftKey && sel.last != null) { for (let k = Math.min(sel.last, i); k <= Math.max(sel.last, i); k++) sel.set.add(k); }
    else { if (sel.set.has(i)) sel.set.delete(i); else sel.set.add(i); sel.last = i; }
    paintSel();
    return true;
  }
  let lastTouch = 0;
  const finePointer = matchMedia("(pointer: fine)").matches;
  function longPress(e, ol, i) {
    if (e.pointerType !== "touch") return;
    lastTouch = Date.now(); clearTimeout(lpT); lpFired = false;
    const t = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
    const off = () => { clearTimeout(lpT); t.removeEventListener("pointerup", off); t.removeEventListener("pointercancel", off); t.removeEventListener("pointermove", moved); };
    const moved = (ev) => { if (Math.abs(ev.clientX - x0) > 10 || Math.abs(ev.clientY - y0) > 10) off(); };   // a still finger still moves 1–2 px
    t.addEventListener("pointerup", off); t.addEventListener("pointercancel", off); t.addEventListener("pointermove", moved);
    lpT = setTimeout(() => { off(); lpFired = true; selectClick({ ctrlKey: true }, ol, i); if (navigator.vibrate) navigator.vibrate(15); }, 500);
  }
  const pressed = (e) => { if (lpFired) { lpFired = false; e.preventDefault(); return true; } return false; };   // the click after a long-press
  function paintSel() {
    document.querySelectorAll("ol.songs li.sel").forEach((li) => li.classList.remove("sel"));
    if (!sel || !sel.set.size || !document.contains(sel.ol)) { sel = null; selBar.hidden = true; return; }
    sel.ol.querySelectorAll("li[data-i]").forEach((li) => li.classList.toggle("sel", sel.set.has(+li.dataset.i)));
    const n = sel.set.size, list = selSongs();
    put(selBar, h("b", {}, `${n} selected`),
      h("button", { type: "button", onclick: () => { play(list, 0); clearSel(); } }, "▶ Play"),
      h("button", { type: "button", class: "ghost", onclick: () => { addNext(list); clearSel(); } }, "Play next"),
      h("button", { type: "button", class: "ghost", onclick: () => { addQueue(list); clearSel(); } }, "Add to queue"),
      h("button", { type: "button", class: "ghost", onclick: (e) => openMenu(e.currentTarget, selItems()) }, "More…"),
      ib("x", "Clear the selection", clearSel));
    selBar.hidden = false;
    selBar.style.bottom = `${(bar.hidden ? 0 : bar.offsetHeight) + 10}px`;     // just above the player bar
  }
  function clearSel() { sel = null; paintSel(); }
  function selItems() {
    const list = selSongs(), lib = list.filter((x) => !String(x.id).startsWith("ext-"));
    return [`${list.length} songs`, ["Play", () => { play(list, 0); clearSel(); }], ["Play next", () => { addNext(list); clearSel(); }],
      ["Add to queue", () => { addQueue(list); clearSel(); }], ["Add to playlist…", () => { pickPlaylist(lib); clearSel(); }], null,
      ["♥ Add to favourites", () => { starAll(list, true); clearSel(); }], ["Remove from favourites", () => { starAll(list, false); clearSel(); }],
      lib.length && lib.length <= 10 ? ["Download files", () => { lib.forEach((x, k) => setTimeout(() => download(x.id, songFile(x)), k * 400)); clearSel(); }] : null];
  }
  // Drag rows to reorder (queue, your playlists): pointer events, so it works by touch too
  function dragRows(e, ol, done) {
    e.preventDefault();
    const li = e.currentTarget.closest("li");     // listen on document: moving the row would drop a pointer capture
    li.classList.add("drag");
    const move = (ev) => {
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      const t = over && over.closest("li[data-i]");
      if (!t || t === li || t.parentNode !== ol) return;
      const r = t.getBoundingClientRect();
      ol.insertBefore(li, ev.clientY < r.top + r.height / 2 ? t : t.nextSibling);
    };
    const up = () => {
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up);
      li.classList.remove("drag");
      const order = [...ol.children].map((x) => +x.dataset.i);
      if (order.some((k, j) => k !== j)) done(order);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  }
  // Drag songs (or the selection) onto the Queue button or a playlist card of yours (mouse)
  let dragging = null;
  function dragOut(e, ol, i) {
    dragging = inSel(ol, i) ? selSongs() : [ol.cnSongs[i]];
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData("text/plain", dragging.map((x) => `${x.title} — ${x.artist || ""}`).join("\n"));
    const end = () => { dragging = null; document.querySelectorAll(".dropok").forEach((x) => x.classList.remove("dropok")); };
    e.currentTarget.addEventListener("dragend", end, { once: true });
  }
  const dropTarget = (t) => t && t.closest && (t.closest("#qbtn") || t.closest('[data-menu="playlist"][data-mine]'));
  document.addEventListener("dragover", (e) => { const t = dragging && dropTarget(e.target); if (!t) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; t.classList.add("dropok"); });
  document.addEventListener("dragleave", (e) => { const t = dropTarget(e.target); if (t && !t.contains(e.relatedTarget)) t.classList.remove("dropok"); });
  document.addEventListener("drop", async (e) => {
    const t = dragging && dropTarget(e.target); if (!t) return;
    e.preventDefault(); t.classList.remove("dropok");
    const list = dragging; dragging = null; clearSel();
    if (t.id === "qbtn") return addQueue(list);
    const ids = list.filter((x) => !String(x.id).startsWith("ext-")).map((x) => x.id);
    try { await api("updatePlaylist", { playlistId: t.dataset.id, songIdToAdd: ids }); toast(`Added ${ids.length === 1 ? "1 song" : ids.length + " songs"} to “${t.dataset.name}”.`); }
    catch (err) { toast(err.message); }
  });
  // Right-click: the same menus as ⋯ (songs, albums, artists, playlists). Shift + right-click: the browser's own.
  document.addEventListener("contextmenu", (e) => {
    if (!view.contains(e.target) || e.shiftKey) return;
    if (Date.now() - lastTouch < 1000) { if (e.target.closest("ol.songs li[data-i]")) e.preventDefault(); return; }   // a long-press selects instead
    const li = e.target.closest("ol.songs li[data-i]"), card = e.target.closest("[data-menu]");
    const at = { x: e.clientX, y: e.clientY };
    if (li && li.parentNode.cnSongs) {
      e.preventDefault();
      const ol = li.parentNode, i = +li.dataset.i;
      openMenu(at, inSel(ol, i) ? selItems() : songMenu(ol.cnSongs[i], ol.cnOpts, i));
    } else if (card) { e.preventDefault(); openMenu(at, cardMenu(card)); }
  });
  function cardMenu(card) {
    const { menu, id, name } = card.dataset, ext = String(id).startsWith("ext-");
    const songsOf = async () => menu === "album" ? ((await api("getAlbum", { id })).album.song || []) : ((await api("getPlaylist", { id })).playlist.entry || []);
    const later = (f) => async () => { try { f(await songsOf()); } catch (err) { toast(err.message); } };
    const artistSongs = async () => { const a = (await api("getArtist", { id })).artist;
      return (await Promise.all((a.album || []).slice(0, 30).map((al) => api("getAlbum", { id: al.id }).then((r) => r.album.song || []).catch(() => [])))).flat(); };
    const all = (f) => async () => { try { f(await artistSongs()); } catch (err) { toast(err.message); } };
    if (menu === "artist") return [name, ["Open", () => go(`#artist/${encodeURIComponent(id)}`)], ext ? null : ["Start radio", () => startRadio({ artist: id }, `${name} radio`)],
      ext ? null : ["Shuffle all songs", all((l) => play(shuffled(l), 0))], ext ? null : ["Add all to queue", all(addQueue)], ext ? null : ["Add all to playlist…", all((l) => pickPlaylist(l))]];
    return [name, ["Play", later((l) => play(l, 0))], ["Shuffle", later((l) => play(shuffled(l), 0))], ["Play next", later(addNext)], ["Add to queue", later(addQueue)],
      ext ? null : ["Add to playlist…", later((l) => pickPlaylist(l))], null,
      ["Open", () => go(`#${menu}/${encodeURIComponent(id)}`)], ext ? null : [menu === "album" ? "Download album (zip)" : "Download playlist (zip)", () => download(id, `${name}.zip`)],
      ext ? null : ["Share link…", () => share(id, `${menu === "album" ? "the album" : "the playlist"} “${name}”`)]];
  }
  // Downloads: the file itself (an album or playlist comes as a zip), straight from the server
  const fileName = (t) => String(t || "Cloud Nine").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
  function download(id, name) {
    const a = h("a", { href: `/_cn/api/download?${qs({ id })}`, download: name ? fileName(name) : "" });
    document.body.append(a); a.click(); a.remove();
  }
  const songFile = (x) => `${x.artist ? x.artist + " - " : ""}${x.title || "song"}.${x.suffix || "mp3"}`;
  // Share: a public link (Navidrome's share page: anyone with it can listen, no account), copied for you
  async function share(id, what) {
    try {
      const r = await api("createShare", { id, description: what });
      let url = (((r.shares || {}).share || [])[0] || {}).url || "";
      if (!url) throw new Error("No link came back.");
      if (me.url) { try { const u = new URL(url), pub = new URL(me.url); u.protocol = pub.protocol; u.hostname = pub.hostname; u.port = pub.port; url = u.href; } catch { /* keep it */ } }
      const field = h("input", { type: "text", readonly: true, value: url, "aria-label": "Share link" });
      const copy = async () => { try { await navigator.clipboard.writeText(url); toast("Link copied."); } catch { field.select(); document.execCommand("copy"); toast("Link copied."); } };
      const dlg = h("dialog", { class: "dlg", onclose: () => dlg.remove() }, h("form", { method: "dialog" },
        h("h2", {}, "Share"), h("p", { class: "muted" }, `Anyone with this link can listen to ${what}, without an account. To stop a link: `,
          h("a", { href: "/app/?nd#/share", target: "_blank", rel: "noopener" }, "your shared links"), "."),
        field, h("div", { class: "acts" }, h("button", { type: "button", onclick: copy }, "Copy link"),
          navigator.share ? h("button", { type: "button", class: "ghost", onclick: () => navigator.share({ title: what, url }).catch(() => {}) }, "Share…") : null,
          h("button", { class: "ghost" }, "Done"))));
      document.body.append(dlg); dlg.showModal(); field.select(); copy();
    } catch (e) { toast(`Couldn't make a link: ${e.message}`); }
  }
  // Ratings, 1 to 5 stars (songs and albums)
  function rateMenu(x, what) {
    const set = async (n) => { try { await api("setRating", { id: x.id, rating: n }); x.userRating = n || undefined; toast(n ? `Rated ${"★".repeat(n)}` : "Rating removed.");
      document.querySelectorAll(`ol.songs li[data-id="${CSS.escape(x.id)}"] .t b`).forEach((t) => {
        let r = t.querySelector(".rate"); if (!r && n) { r = h("span", { class: "rate" }); t.append(r); }
        if (r) { r.textContent = n ? `★${n}` : ""; r.title = n ? `Your rating: ${n} of 5` : ""; } }); } catch (err) { toast(err.message); } };
    openMenu(null, [`Rate ${what}`, ...[5, 4, 3, 2, 1].map((n) => [`${"★".repeat(n)}${"☆".repeat(5 - n)}`, () => set(n)]), x.userRating ? null : undefined, x.userRating ? ["Remove rating", () => set(0)] : null]);
  }
  function markNow() {
    const id = cur() && cur().id;
    document.querySelectorAll(".songs li[data-id]").forEach((li) => li.classList.toggle("now", li.dataset.id === id));
  }

  function home() {
    const disc = h("div", { class: "discover" }, h("p", { class: "muted" }, "Making your mixes…"));
    const live = h("div", { class: "live" });
    show("Home", h("h1", { class: "title" }, `Welcome, ${me.user}`), tiles(), live, disc, supportEntry());
    discoverShelves(disc);
    listening(live);
    const t = setInterval(() => { if (!document.hidden) listening(live); }, 30000);
    leave = () => clearInterval(t);
  }
  // Discovery on Home: one mix per genre you play (your artists first, plus new songs of that genre),
  // a Discover mix, new artists like yours, and library artists like yours that you don't play yet
  async function discoverShelves(box) {
    const [t, d] = await Promise.all([cn("taste").catch(() => null), cn("discover").catch(() => null)]);
    if (!box.isConnected) return;
    const mixCard = (key, m) => { MIXES.set(key, Object.assign(MIXES.get(key) || {}, m));
      return h("a", { class: "card-album mix", href: `#mix/${encodeURIComponent(key)}`, title: `Open ${m.title}` }, img(m.cover, 300), h("b", {}, m.title), h("span", { class: "muted" }, m.sub)); };
    const mixes = [
      ...((t && t.genres) || []).slice(0, 6).map((g) => mixCard(g.name, { title: `${g.name} mix`, sub: me.sources ? "Your artists + new songs (added as they play)" : "From your library", cover: g.cover,
        load: () => cn(`radio?${qs({ genre: g.all || g.name })}`).then((r) => r.songs || []) })),
      d && d.songs && d.songs.length ? mixCard("discover", { title: "Discover mix", sub: d.sources ? "New to you: added to the library as they play" : "Library artists you don't play yet",
        cover: d.songs[0].coverArt || d.songs[0].albumId, songs: d.songs, load: () => cn("discover").then((r) => r.songs || []) }) : null];
    const because = (list) => artistCards(list).map((c, i) => { const s = c.querySelector("span"); if (s && list[i].because) s.textContent = `Like ${list[i].because}`; return c; });
    put(box, shelf("Mixes for you", mixes, null, "Made from your favourites and what you play"),
      d && d.artists && d.artists.length ? shelf("New for you", because(d.artists), null, "Artists not in the library yet: open one to listen (it's added when played)") : null,
      d && d.again && d.again.length ? shelf("In your library, like what you play", because(d.again)) : null,
      !mixes.filter(Boolean).length ? h("div", { class: "panel" }, h("p", {}, "Play and favourite some music: your mixes show up here.")) : null);
  }
  // A mix as a page (like a playlist): its songs are made once per visit of the site; Refresh makes new ones
  const MIXES = new Map();
  async function mixView(key, fresh) {
    let m = MIXES.get(key);
    const b = busy("Making your mix…");
    try {
      if (!m) {          // opened from a link or after a reload: find the mix again
        if (key === "discover") m = { title: "Discover mix", sub: "", load: () => cn("discover").then((r) => r.songs || []) };
        else { const g = (((await cn("taste")).genres) || []).find((x) => x.name === key);
          if (!g) throw new Error("This mix isn't there any more.");
          m = { title: `${g.name} mix`, sub: "", cover: g.cover, load: () => cn(`radio?${qs({ genre: g.all || g.name })}`).then((r) => r.songs || []) }; }
        MIXES.set(key, m);
      }
      if (fresh || !m.songs) m.songs = await m.load();
      if (!b.isConnected) return;
      const songs = m.songs;
      if (!songs.length) { put(view, h("div", { class: "panel" }, h("p", {}, "Nothing to play for this radio yet."))); return; }
      const p = { kind: "Mix", name: m.title, comment: m.sub, coverArt: m.cover || songs[0].coverArt || songs[0].albumId, songCount: songs.length,
        duration: songs.reduce((t, x) => t + (x.duration || 0), 0) };
      const lib = songs.filter((x) => !String(x.id).startsWith("ext-"));
      show(m.title, playlistHead(p, songs, [ib("radio", "New songs for this mix", () => mixView(key, true)),
        lib.length ? ib("more", "More", (e) => openMenu(e.currentTarget, [["Add all to queue", () => addQueue(songs)], ["Save as playlist…", () => pickPlaylist(lib)]])) : null]),
        songList(songs, { art: true }));
    } catch (e) { if (b.isConnected) fail(e); }
  }
  // Listening now: what the others on this server are playing (Navidrome's now-playing list, every 30 s on Home)
  async function listening(box) {
    const list = await api("getNowPlaying").then((r) => ((r.nowPlaying || {}).entry || [])).catch(() => []);
    if (!box.isConnected) return;
    const others = list.filter((x) => x.username !== me.user && (x.minutesAgo ?? 0) < 15);
    const seen = new Set(), rows = others.filter((x) => !seen.has(x.username) && seen.add(x.username));
    put(box, rows.length ? h("section", { class: "shelf-wrap" }, h("div", { class: "shelf-head" }, h("div", {}, h("h2", {}, "Listening now"),
        h("p", { class: "muted" }, "On this server, right now"))),
      h("ul", { class: "livelist" }, rows.map((x) => h("li", {}, img(x.coverArt || x.albumId, 80, "thumb"),
        h("span", { class: "t" }, h("b", {}, x.username), h("span", { class: "muted" }, `${x.title} · ${x.artist || ""}`)),
        h("button", { class: "ghost", type: "button", title: `Play “${x.title}” too`, onclick: () => play([x], 0) }, "▶ Play"),
        h("button", { class: "ghost", type: "button", onclick: () => startRadio({ song: x.id }, `“${x.title}” radio`) }, "Radio"))))) : null);
  }
  // Radio from a song, an artist or a genre (server-side: Deezer + the library)
  async function startRadio(from, label) {
    toast(`Starting ${label}…`);
    try {
      const r = await cn(`radio?${qs(from)}`);
      if (r.songs && r.songs.length) play(r.songs, 0); else toast("Nothing to play for this radio yet.");
    } catch (e) { toast(e.message); }
  }
  // One quiet line under the tiles; opening it shows your most played artists and where to buy their music.
  function supportEntry() {
    if (!me.support_card) return null;
    const body = h("div", { class: "support-body" }, h("p", { class: "muted" }, "Loading…"));
    const box = h("details", { class: "support-mini" }, h("summary", {}, "Support your favorite artists"), body);
    box.addEventListener("toggle", async () => {
      if (!box.open || box.dataset.loaded) return;
      box.dataset.loaded = "1";
      const most = await api("getAlbumList2", { type: "frequent", size: 30 }).then((r) => (r.albumList2 && r.albumList2.album) || []).catch(() => []);
      const names = [...new Map(most.filter((a) => a.artist && a.artistId).map((a) => [a.artist.toLowerCase(), a])).values()].slice(0, 6);
      const rows = (await Promise.all(names.map(async (a) => ({ a, links: (await supportLinks(a.artist, a.artistId)).filter((l) => web(l.url)) }))))
        .filter((r) => r.links.length).slice(0, 4);
      put(body, rows.length ? [h("p", {}, "Songs don't make themselves: buying their music is how artists get paid. From your most played:"),
        h("ul", { class: "support-list" }, rows.map(({ a, links }) => h("li", {}, h("a", { href: `#artist/${encodeURIComponent(a.artistId)}` }, h("b", {}, a.artist)),
          links.slice(0, 3).map((l) => h("a", { href: l.url, target: "_blank", rel: "noopener" }, `${l.label} ↗`)))))]
        : h("p", { class: "muted" }, "Play some music first: your most played artists show up here, with where to buy their music."));
    });
    return box;
  }
  // "New playlist", from Library and Playlists: opens the new playlist (or calls done) once it's made
  function askName(title = "New playlist", label = "Name", value = "") {
    return new Promise((done) => {
      let out = null;
      const name = h("input", { type: "text", id: "ask-n", required: true, maxlength: 200, value, placeholder: "My playlist" });
      const dlg = h("dialog", { class: "dlg", onclose: () => { dlg.remove(); done(out); } }, h("form", { onsubmit: (e) => { e.preventDefault(); out = name.value.trim() || null; dlg.close(); } },
        h("h2", {}, title), h("label", { for: "ask-n" }, label), name,
        h("div", { class: "acts" }, h("button", { type: "submit" }, "Create"), h("button", { type: "button", class: "ghost", onclick: () => dlg.close() }, "Cancel"))));
      document.body.append(dlg); dlg.showModal(); name.focus();
    });
  }
  async function newPlaylist(done) {
    const n = await askName();
    if (!n || !n.trim()) return;
    try {
      const r = await api("createPlaylist", { name: n.trim() });
      toast("Playlist created. Add songs with ⋯ → Add to playlist.");
      if (done) done(); else if (r.playlist && r.playlist.id) go(`#playlist/${encodeURIComponent(r.playlist.id)}`);
    } catch (err) { toast(err.message); }
  }
  // Page title with a one-line "what this page is for"
  const pageHead = (title, sub, ...acts) => h("div", { class: "pagehead" }, h("div", {}, h("h1", { class: "title" }, title), h("p", { class: "sky sub" }, sub)),
    acts.length ? h("div", { class: "acts" }, acts) : null);
  const addMusicBtn = () => h("a", { class: "btn", href: "#playlists/add" }, "+ Add music");
  function tiles() {
    return h("div", { class: "tiles" },
      h("a", { class: "tile", href: "#library" }, h("b", {}, "Library"), h("span", { class: "muted" }, "Listen: albums, genres, favourites and what you played.")),
      h("a", { class: "tile", href: "#playlists" }, h("b", {}, "Playlists"), h("span", { class: "muted" }, "Add music: paste a Spotify, Deezer or YouTube Music playlist and it stays synced. Make your own too.")),
      h("a", { class: "tile", href: "#apps" }, h("b", {}, "Apps"), h("span", { class: "muted" }, "Listen on your phone or computer, offline too.")),
      h("a", { class: "tile", href: "#settings" }, h("b", {}, "Settings"), h("span", { class: "muted" }, me.admin
        ? "Player (equaliser, crossfade, sleep timer) and the server: people, address, sources, status." : "Player: equaliser, crossfade, quality, sleep timer.")));
  }
  const libHead = () => pageHead("Library", "Everything on the server, to listen to. To add music, sync or import playlists: Playlists.",
    addMusicBtn(), h("button", { class: "ghost", onclick: () => newPlaylist() }, "+ New playlist"));
  const libTabs = (on) => h("nav", { class: "tabs" }, [["#library", "Overview", "overview"], ["#albums", "Albums", "albums"], ["#artists", "Artists", "artists"],
    ["#genres", "Genres", "genres"], ["#years", "Years", "years"],
    ["#favourites", "Favourites", "favourites"], ["#history", "History", "history"]].map(([href, t, k]) => h("a", { href, "data-replace": true, class: k === on ? "on" : "" }, t)));

  async function library() {
    const b = busy();
    try {
      const list = (type) => api("getAlbumList2", { type, size: 24 }).then((r) => (r.albumList2 && r.albumList2.album) || []).catch(() => []);
      const [played, added, most, random, st, pls] = await Promise.all([list("recent"), list("newest"), list("frequent"), list("random"),
        api("getStarred2").then((r) => r.starred2 || {}).catch(() => ({})), api("getPlaylists").then((r) => (r.playlists && r.playlists.playlist) || []).catch(() => [])]);
      (st.song || []).forEach((x) => starred.add(x.id));
      const seen = new Set(), yours = [];
      for (const a of [...(st.artist || []), ...most, ...played].map((x) => x.artistId ? { id: x.artistId, name: x.artist, coverArt: `ar-${x.artistId}` } : x)) {
        if (a.id && !seen.has(a.id)) { seen.add(a.id); yours.push(a); }
      }
      if (!b.isConnected) return;
      const hist = LS.get(histKey(), []).slice(0, 24);
      show("Library", libHead(), libTabs("overview"),
        shelf("Recently played", albumCards(played), "#albums/recent"),
        shelf("Your last songs", songCards(hist), "#history", "In this browser"),
        shelf("Recently added", albumCards(added), "#albums/newest"),
        shelf("Your artists", artistCards(yours.slice(0, 24))),
        shelf("Most played", albumCards(most), "#albums/frequent"),
        shelf("Favourite songs", songCards((st.song || []).slice(0, 24)), "#favourites"),
        shelf("Favourite albums", albumCards(st.album), "#favourites"),
        shelf("Playlists", playlistCards(pls), "#playlists"),
        shelf("Discover", albumCards(random), "#albums/random", "Random albums from the library"),
        !played.length && !added.length ? h("div", { class: "panel" }, h("p", {}, "The library is empty for now."), addMusicBtn()) : null);
    } catch (e) { if (b.isConnected) fail(e); }
  }
  const SORTS = [["newest", "Recently added"], ["recent", "Recently played"], ["frequent", "Most played"], ["alphabeticalByName", "A–Z"],
    ["alphabeticalByArtist", "By artist"], ["byYear", "By year"], ["highest", "Top rated"], ["random", "Random"]];
  async function albums(sort) {
    sort = SORTS.some(([k]) => k === sort) ? sort : "newest";
    busy();
    let offset = 0;
    const grid = h("div", { class: "grid" }), more = h("button", { class: "ghost more", onclick: () => load() }, "Show more");
    async function load() {
      more.disabled = true;
      try {
        const r = (await api("getAlbumList2", { type: sort, size: 60, offset, ...(sort === "byYear" ? { fromYear: 9999, toYear: 0 } : {}) })).albumList2;
        const list = (r && r.album) || [];
        if (!grid.isConnected) return;
        grid.append(...albumCards(list, sort === "byYear" ? { year: true } : undefined)); offset += list.length;
        more.hidden = list.length < 60 || sort === "random"; more.disabled = false;
        if (!offset) grid.replaceWith(h("div", { class: "panel" }, h("p", {}, sort === "highest" ? "No rated albums yet: rate one from its ⋯ menu (Rate the album…)." : "No albums here yet.")));
      } catch (e) { if (grid.isConnected) fail(e); }
    }
    show("Albums", libHead(), libTabs("albums"),
      h("div", { class: "sorts" }, SORTS.map(([k, t]) => h("a", { href: `#albums/${k}`, "data-replace": true, class: k === sort ? "on" : "" }, t))), grid, more);
    await load();
  }
  // Artists A–Z, with a letter bar to jump
  async function artistsView() {
    const b = busy();
    try {
      const idx = (((await api("getArtists")).artists || {}).index || []).filter((i) => i.artist && i.artist.length);
      if (!b.isConnected) return;
      if (!idx.length) { show("Artists", libHead(), libTabs("artists"), h("div", { class: "panel" }, h("p", {}, "No artists in the library yet."))); return; }
      const total = idx.reduce((n, i) => n + i.artist.length, 0);
      const jump = h("nav", { class: "sorts letters", "aria-label": "Jump to letter" }, idx.map((i) =>
        h("button", { class: "ghost", type: "button", onclick: () => document.getElementById(`ix-${i.name}`)?.scrollIntoView({ behavior: calm() ? "auto" : "smooth" }) }, i.name)));
      show("Artists", libHead(), libTabs("artists"), h("p", { class: "muted" }, `${fmt(total)} artist${total === 1 ? "" : "s"}`), jump,
        idx.map((i) => [h("h2", { class: "sky letter", id: `ix-${i.name}` }, i.name), artistGrid(i.artist)]));
    } catch (e) { if (b.isConnected) fail(e); }
  }
  // Years: one decade's albums, newest first
  async function yearsView(dec) {
    const now = new Date().getFullYear(), decs = [];
    for (let d = now - (now % 10); d >= 1950; d -= 10) decs.push(d);
    decs.push(0);                                    // "Older"
    const cur = decs.includes(+dec) && dec !== "" ? +dec : decs[0];
    const label = (d) => (d ? `${d}s` : "Older");
    const range = cur ? { fromYear: cur + 9, toYear: cur } : { fromYear: 1949, toYear: 1 };
    busy();
    let offset = 0;
    const grid = h("div", { class: "grid" }), more = h("button", { class: "ghost more", hidden: true, onclick: () => load() }, "Show more");
    async function load() {
      more.disabled = true;
      try {
        const r = (await api("getAlbumList2", { type: "byYear", size: 60, offset, ...range })).albumList2;
        const list = (r && r.album) || [];
        if (!grid.isConnected) return;
        grid.append(...albumCards(list, { year: true })); offset += list.length;
        more.hidden = list.length < 60; more.disabled = false;
        if (!offset) grid.replaceWith(h("div", { class: "panel" }, h("p", {}, `No albums from the ${label(cur)} in the library.`)));
      } catch (e) { if (grid.isConnected) fail(e); }
    }
    show(`Years: ${label(cur)}`, libHead(), libTabs("years"),
      h("div", { class: "sorts" }, decs.map((d) => h("a", { href: `#years/${d}`, "data-replace": true, class: d === cur ? "on" : "" }, label(d)))), grid, more);
    await load();
  }
  // Genres: the library's own tags, biggest first; one genre's albums below (Recently added and Most played are album sorts already)
  async function genres(name) {
    const b = busy();
    try {
      const all = (((await api("getGenres")).genres || {}).genre || []).filter((g) => g.value && g.albumCount)
        .sort((x, y) => y.albumCount - x.albumCount);
      if (!b.isConnected) return;
      if (!all.length) { show("Genres", libHead(), libTabs("genres"), h("div", { class: "panel" }, h("p", {}, "No genres in the library's tags yet."))); return; }
      const cur = all.find((g) => g.value === name) || all[0], TOP = 18;
      const chip = (g) => h("a", { href: `#genres/${encodeURIComponent(g.value)}`, "data-replace": true, class: g === cur ? "on" : "" }, g.value, h("span", { class: "n" }, ` ${g.albumCount}`));
      const top = all.slice(0, TOP), rest = all.slice(TOP).filter((g) => g !== cur);
      const chips = h("div", { class: "sorts genres" }, (top.includes(cur) ? top : [...top, cur]).map(chip),
        rest.length ? h("button", { class: "ghost", onclick: (e) => { e.currentTarget.replaceWith(...rest.map(chip)); } }, `+ ${rest.length} more`) : null);
      let offset = 0;
      const grid = h("div", { class: "grid" }), more = h("button", { class: "ghost more", hidden: true, onclick: () => load() }, "Show more");
      async function load() {
        more.disabled = true;
        try {
          const r = (await api("getAlbumList2", { type: "byGenre", genre: cur.value, size: 60, offset })).albumList2;
          const list = (r && r.album) || [];
          if (!grid.isConnected) return;
          grid.append(...albumCards(list)); offset += list.length;
          more.hidden = list.length < 60; more.disabled = false;
        } catch (e) { if (grid.isConnected) fail(e); }
      }
      show(`Genre: ${cur.value}`, libHead(), libTabs("genres"), chips,
        h("div", { class: "head", style: "align-items:center" }, h("h2", { class: "sky", style: "margin:0" }, `${cur.value} · ${cur.albumCount} album${cur.albumCount === 1 ? "" : "s"}`),
          h("div", { class: "acts" }, h("button", { onclick: () => startRadio({ genre: cur.value }, `${cur.value} radio`) }, icon("radio"), ` ${cur.value} radio`))),
        h("p", { class: "muted" }, me.sources ? "The radio mixes your favourite artists of this genre with new songs of it (a new song is added to the library when it plays)." : "The radio plays this genre from the library, your favourite artists first."),
        grid, more);
      await load();
    } catch (e) { if (b.isConnected) fail(e); }
  }
  async function favourites() {
    const b = busy();
    try {
      const st = (await api("getStarred2")).starred2 || {};
      if (!b.isConnected) return;
      (st.song || []).forEach((s) => starred.add(s.id));
      show("Favourites", libHead(), libTabs("favourites"),
        st.song && st.song.length ? [h("h2", { class: "sky" }, "Songs"), h("div", { class: "head", style: "align-items:center" },
          h("div", {}, h("b", {}, `${st.song.length} favourite songs`)), h("div", { class: "acts" },
            h("button", { onclick: () => play(st.song, 0) }, "▶ Play"), h("button", { class: "ghost", onclick: () => play(shuffled(st.song), 0) }, "Shuffle"))),
          songList(st.song, { art: true })] : h("div", { class: "panel" }, h("p", {}, "No favourites yet: tap ★ next to a song.")),
        st.album && st.album.length ? [h("h2", {}, "Albums"), albumGrid(st.album)] : null,
        st.artist && st.artist.length ? [h("h2", {}, "Artists"), artistGrid(st.artist)] : null);
    } catch (e) { if (b.isConnected) fail(e); }
  }
  function historyView() {
    const list = LS.get(histKey(), []);
    const everywhere = h("div", {});
    api("getAlbumList2", { type: "recent", size: 30 }).then((r) => { if (everywhere.isConnected) put(everywhere,
      shelf("Albums you played, on every device", albumCards((r.albumList2 && r.albumList2.album) || []), "#albums/recent", "From the server: this browser, your apps and other computers")); }).catch(() => {});
    show("History", libHead(), libTabs("history"), everywhere,
      list.length ? [h("div", { class: "head", style: "align-items:center" }, h("div", {}, h("b", {}, `Your last ${list.length} songs`),
        h("p", { class: "muted", style: "margin:0" }, "Kept in this browser.")), h("div", { class: "acts" },
        h("button", { class: "ghost", onclick: () => { if (confirm("Clear the history in this browser?")) { LS.set(histKey(), []); historyView(); } } }, "Clear"))),
      songList(list, { art: true })] : h("div", { class: "panel" }, h("p", {}, "Nothing played yet in this browser.")));
  }
  async function album(id) {
    const b = busy();
    try {
      const a = (await api("getAlbum", { id })).album, songs = a.song || [];
      if (!b.isConnected) return;
      show(a.name, h("div", { class: "head" }, img(a.coverArt || a.id, 500, "big"),
        h("div", {}, h("p", { class: "src" }, "Album"), h("h1", {}, a.name),
          h("p", {}, h("a", { href: `#artist/${encodeURIComponent(a.artistId || "")}` }, a.artist || "")),
          h("p", { class: "muted" }, [a.year, a.genre, `${songs.length} songs`, time(a.duration)].filter(Boolean).join(" · ")),
          h("div", { class: "acts" }, h("button", { onclick: () => play(songs, 0) }, "▶ Play"),
            h("button", { class: "ghost", onclick: () => play(shuffled(songs), 0) }, "Shuffle"),
            ib("star", "Favourite album", async (e) => { const b = e.currentTarget, on = !b.classList.contains("on");
              try { await api(on ? "star" : "unstar", { albumId: a.id }); b.classList.toggle("on", on); } catch (err) { toast(err.message); } }, { class: "ib" + (a.starred ? " on" : "") }),
            ib("more", "More", (e) => openMenu(e.currentTarget, [["Play next", () => addNext(songs)], ["Add to queue", () => addQueue(songs)],
              ["Add to playlist…", () => pickPlaylist(songs)], null, ...favItems(songs), null, ["Rate the album…", () => rateMenu(a, "the album")],
              ["Download album (zip)", () => download(a.id, `${a.artist ? a.artist + " - " : ""}${a.name}.zip`)], ["Share link…", () => share(a.id, `the album “${a.name}”`)], ["Go to artist", () => go(`#artist/${encodeURIComponent(a.artistId || "")}`)]]))))),
        songList(songs, { album: false }));
    } catch (e) { if (b.isConnected) fail(e); }
  }
  const kindOf = (al) => {
    const t = (al.releaseTypes || []).map((x) => String(x).toLowerCase());
    if (t.includes("compilation") || al.isCompilation) return "Compilations";
    if (t.includes("single") || t.includes("ep") || (!t.length && al.songCount && al.songCount <= 6)) return "Singles and EPs";
    return "Albums";
  };
  async function artist(id) {
    const b = busy(me.sources ? "Loading the artist… The first time, this can take a few seconds (the whole discography is fetched too)." : "Loading the artist…");
    try {
      const a = (await api("getArtist", { id })).artist;
      if (!b.isConnected) return;
      const all = (a.album || []).slice().sort((x, y) => (y.year || 0) - (x.year || 0));
      const groups = {}; all.forEach((al) => { (groups[kindOf(al)] = groups[kindOf(al)] || []).push(al); });
      const popular = h("div", {}, h("p", { class: "muted" }, "Loading the most played songs worldwide…"));
      const similar = h("div", {}), about = h("div", {}), support = h("div", { class: "support-row" });
      const fans = h("p", { class: "muted", style: "margin:0 0 6px" }, `${all.length} release${all.length === 1 ? "" : "s"}`);
      const radioBtn = h("button", { class: "ghost", hidden: true }, icon("radio"), " Radio");
      show(a.name, h("div", { class: "head artist" }, img(a.coverArt || a.id, 500, "big round"),
        h("div", {}, h("p", { class: "src" }, "Artist"), h("h1", { class: "huge" }, a.name), fans,
          h("div", { class: "acts" }, h("button", { onclick: () => playArtist(a, false) }, "▶ Play"), h("button", { class: "ghost", onclick: () => playArtist(a, true) }, "Shuffle"), radioBtn,
            ib("star", "Follow (favourite artist)", async (e) => { const b = e.currentTarget, on = !b.classList.contains("on");
              try { await api(on ? "star" : "unstar", { artistId: a.id }); b.classList.toggle("on", on); toast(on ? "Added to your artists." : "Removed from your artists."); } catch (err) { toast(err.message); } },
            { class: "ib" + (a.starred ? " on" : "") })), support)),
        popular,
        ["Albums", "Singles and EPs", "Compilations"].map((k) => shelf(k, albumCards(groups[k], { year: true }))),
        similar, about);
      const myView = view.firstChild;
      supportLinks(a.name, String(id).startsWith("ext-") ? "" : id).then((links) => {
        links = links.filter((l) => web(l.url));
        if (view.firstChild !== myView || !links.length) return;
        put(support, h("span", { class: "muted" }, `Support ${a.name}:`), links.map((l) => h("a", { href: l.url, target: "_blank", rel: "noopener" }, `${l.label} ↗`)));
      });
      const [extra, info] = await Promise.all([cn(`artist?${qs({ name: a.name, id: String(id).startsWith("ext-") ? id : "" })}`).catch(() => ({})),
        api("getArtistInfo2", { id, count: 0 }).then((r) => r.artistInfo2 || {}).catch(() => ({}))]);
      if (view.firstChild !== myView) return;              // you went elsewhere meanwhile
      if (extra.fans) fans.textContent = `${fmt(extra.fans)} fans · ${all.length} release${all.length === 1 ? "" : "s"}`;
      const mine = (x) => me.sources || !String(x.id).startsWith("ext-");    // without the add-on, only what's in the library plays
      const top = (extra.top || []).filter(mine);
      if (top.length) {
        let open = false;
        const listBox = h("div", {});
        const draw = () => put(listBox, songList(open ? top : top.slice(0, 5), { art: true }),
          top.length > 5 ? h("button", { class: "ghost", style: "margin-top:10px", onclick: () => { open = !open; draw(); } }, open ? "Show less" : "Show more") : null);
        draw();
        put(popular, h("h2", {}, "Popular"), h("p", { class: "muted" }, me.sources ? "Most played worldwide. Songs marked “Not in library”: playing one adds it." : "Their most played songs worldwide that are in the library."), listBox);
      } else put(popular);
      if (extra.deezer && me.sources) { radioBtn.hidden = false; radioBtn.onclick = () => artistRadio(extra.deezer, a.name); }
      else if (!String(id).startsWith("ext-")) { radioBtn.hidden = false; radioBtn.onclick = () => startRadio({ artist: id, ...(extra.deezer ? { d: extra.deezer } : {}) }, `${a.name} radio`); }
      put(similar, shelf("Fans also like", artistCards((extra.similar || []).filter(mine))));
      const bio = (info.biography || "").replace(/<a[^>]*>.*?<\/a>/g, "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
      if (bio || extra.fans) {
        put(about, h("section", { class: "panel about" }, h("h2", {}, "About"),
          extra.fans ? h("p", {}, h("b", { class: "bignum" }, fmt(extra.fans)), " fans") : null,
          bio ? h("p", { class: "bio", title: "Show more", onclick: (e) => e.currentTarget.classList.toggle("open") }, bio) : null,
          web(extra.link) ? h("p", { class: "muted" }, h("a", { href: extra.link, target: "_blank", rel: "noopener" }, "More about them ↗")) : null));
      }
    } catch (e) { if (b.isConnected) fail(e); }
  }
  async function artistRadio(did, name) {
    toast(`Starting ${name} radio…`);
    try { const r = await cn(`radio?d=${encodeURIComponent(did)}`); if (r.songs && r.songs.length) play(r.songs, 0); else toast("No radio for this artist."); }
    catch (e) { toast(e.message); }
  }
  async function playArtist(a, mix) {
    try {
      const lists = await Promise.all((a.album || []).slice(0, 30).map((al) => api("getAlbum", { id: al.id }).then((r) => r.album.song || []).catch(() => [])));
      const songs = lists.flat();
      if (songs.length) play(mix ? shuffled(songs) : songs, 0);
    } catch (e) { toast(e.message); }
  }
  async function playAlbum(id) {
    try { const songs = (await api("getAlbum", { id })).album.song || []; if (songs.length) play(songs, 0); } catch (e) { toast(e.message); }
  }
  function playlistHead(p, songs, extra) {
    return h("div", { class: "head" }, img(p.coverArt, 500, "big"),
      h("div", {}, h("p", { class: "src" }, p.kind || "Playlist", p.public ? h("span", { class: "pub" }, " · Public") : null), h("h1", {}, p.name), p.comment && !/^Auto-imported/.test(p.comment) ? h("p", { class: "muted" }, p.comment) : null,
        h("p", { class: "muted" }, [p.owner && p.owner !== me.user ? `by ${p.owner}` : null, `${p.songCount ?? songs.length} songs`, time(p.duration)].filter(Boolean).join(" · ")),
        h("div", { class: "acts" }, h("button", { onclick: () => play(songs, 0) }, "▶ Play"), h("button", { class: "ghost", onclick: () => play(shuffled(songs), 0) }, "Shuffle"), extra)));
  }
  // Name, description, public: a small dialog
  function editPlaylist(p, done) {
    const auto = /^Auto-imported/.test(p.comment || "");          // synced playlists keep their marker
    const name = h("input", { type: "text", id: "pl-n", required: true, maxlength: 200, value: p.name });
    const desc = h("textarea", { id: "pl-d", rows: 3, maxlength: 1000 }, auto ? "" : p.comment || "");
    const pub = h("input", { type: "checkbox", id: "pl-p", checked: !!p.public });
    const close = () => dlg.close();
    const dlg = h("dialog", { class: "dlg", onclose: () => dlg.remove() }, h("form", { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api("updatePlaylist", { playlistId: p.id, name: name.value.trim() || p.name, ...(auto ? {} : { comment: desc.value.trim() }), public: String(pub.checked) });
        close(); toast("Saved."); done();
      } catch (err) { toast(err.message); }
    } }, h("h2", {}, "Edit playlist"), h("label", { for: "pl-n" }, "Name"), name,
      auto ? null : [h("label", { for: "pl-d" }, "Description"), desc],
      h("div", { class: "row" }, pub, h("label", { for: "pl-p" }, "Public: everyone on this server can see and play it")),
      h("div", { class: "acts" }, h("button", { type: "submit" }, "Save"), h("button", { type: "button", class: "ghost", onclick: close }, "Cancel"))));
    document.body.append(dlg); dlg.showModal(); name.focus();
  }
  async function playlist(id) {
    const b = busy();
    try {
      const p = (await api("getPlaylist", { id })).playlist, songs = p.entry || [];
      if (!b.isConnected) return;
      const mine = p.owner === me.user && !p.readonly;
      const more = ib("more", "More", (e) => openMenu(e.currentTarget, [["Add all to queue", () => addQueue(songs)], ...favItems(songs), null,
        mine ? null : ["Copy to a playlist of mine…", () => pickPlaylist(songs)],
        mine ? ["Edit details…", () => editPlaylist(p, () => playlist(id))] : null,
        ["Duplicate", async () => { try { const r = await apiPost("createPlaylist", { name: `${p.name} (copy)`, songId: songs.map((x) => x.id) }); toast("Copy made.");
          if (r.playlist && r.playlist.id) go(`#playlist/${encodeURIComponent(r.playlist.id)}`); } catch (err) { toast(err.message); } }],
        songs.length ? ["Download (zip)", () => download(p.id, `${p.name}.zip`)] : null,
        songs.length ? ["Share link…", () => share(p.id, `the playlist “${p.name}”`)] : null,
        mine ? ["Delete playlist", async () => { if (confirm(`Delete the playlist “${p.name}”? The songs stay in the library.`)) { try { await api("deletePlaylist", { id: p.id }); go("#playlists", true); } catch (err) { toast(err.message); } } }] : null]));
      const reorder = mine && songs.length > 1 && !/^Auto-imported/.test(p.comment || "") ? async (order) => {
        try { await apiPost("createPlaylist", { playlistId: p.id, songId: order.map((x) => x.id) }); toast("Order saved."); } catch (err) { toast(err.message); }
        playlist(id);
      } : null;
      show(p.name, playlistHead(p, songs, [songs.length ? h("button", { class: "ghost", onclick: () => starAll(songs, true) }, "♥ Favourite all") : null, more]),
        reorder ? h("p", { class: "muted" }, "Drag ⠿ to reorder. Ctrl/⌘ or Shift + click (long-press on a phone) to select several songs.") : null,
        songs.length ? songList(songs, { art: true, playlist: mine ? p.id : null, reload: () => playlist(id), reorder })
        : h("div", { class: "panel" }, h("p", {}, "Empty for now: add songs with ⋯ → Add to playlist.")));
    } catch (e) { if (b.isConnected) fail(e); }
  }
  async function synced(wid) {
    const b = busy();
    try {
      const p = await cn(`sync/${encodeURIComponent(wid)}/songs`), songs = p.entry || [];
      if (!b.isConnected) return;
      show(p.name, playlistHead(p, songs, [h("button", { class: "ghost", onclick: () => starAll(songs, true) }, "♥ Favourite all"),
        ib("more", "More", (e) => openMenu(e.currentTarget, [["Add all to queue", () => addQueue(songs)], ["Copy to a playlist of mine…", () => pickPlaylist(songs)], null, ...favItems(songs)]))]),
        songList(songs, { art: true }));
    } catch (e) { if (b.isConnected) fail(e); }
  }

  // Playlists: the synced ones (Downtify, behind the scenes) and your own
  async function playlists(arg) {
    busy();
    const input = h("input", { type: "url", name: "playlist-url", inputmode: "url", autocomplete: "off", spellcheck: "false", required: true,
      placeholder: "https://open.spotify.com/playlist/…", "aria-label": "Spotify, Deezer or YouTube Music playlist link" });
    const add = h("form", { class: "addpl", onsubmit: async (e) => {
      e.preventDefault(); const btn = add.querySelector("button"); btn.disabled = true;
      try { const r = await cn("sync", "POST", { url: input.value.trim() }); toast(`Added${r.name ? `: ${r.name}` : ""}. Its songs download in the background.`); input.value = ""; await refresh(); }
      catch (err) { toast(err.message); } finally { btn.disabled = false; }
    } }, input, h("button", { type: "submit" }, "Add"));
    const syncBox = h("div", {}, h("p", { class: "muted" }, "Loading…")), dlBox = h("div", {}), ownBox = h("div", {}, h("p", { class: "muted" }, "Loading…"));
    const addPanel = h("div", { class: "panel", id: "add-music" }, h("h2", {}, "Add music"),
      h("p", {}, "Paste a Spotify, Deezer or YouTube Music playlist link. Its songs are downloaded into the library and it stays in sync: songs added to it later come too. ", h("a", { href: "#import" }, "Import your music from Spotify, Deezer and others…")), add,
      h("p", { class: "muted", style: "margin:10px 0 0" }, "Just one song? ", me.sources
        ? "Search it at the top of the page: songs marked “Not in library” are added when you play them."
        : "Put it in a playlist on Spotify, Deezer or YouTube Music and paste that playlist's link here.",
        me.admin && me.downtify ? [" Admins: ", h("a", { href: me.downtify, target: "_blank", rel: "noopener" }, "Downtify's page ↗"), " takes single songs and albums too, and has every setting."] : null));
    show("Playlists", pageHead("Playlists", "Add music, sync and import playlists, make your own. To listen to what's already here: Library."),
      addPanel,
      h("div", { class: "panel" }, h("h2", {}, "Synced playlists"), dlBox, syncBox),
      h("div", { class: "panel" }, h("div", { class: "row", style: "justify-content:space-between" }, h("h2", { style: "margin:0" }, "Your playlists"),
        h("button", { class: "ghost", style: "margin:0", onclick: () => newPlaylist(ownRefresh) }, "+ New playlist")), ownBox));
    if (arg === "add") { addPanel.scrollIntoView({ block: "start" }); input.focus({ preventScroll: true }); }
    async function refresh() {
      if (document.hidden) return;
      let d;
      try { d = await cn("sync"); } catch (e) { put(syncBox, h("p", { class: "bad" }, e.message)); return; }
      if (!d.ready) { put(syncBox, h("p", {}, "Playlist syncing isn't ready for your account yet. Sign out and in again; if it keeps happening, ask the admin.")); return; }
      const q = d.queue || {};
      put(dlBox, ...(q.now || []).map((j) => h("div", { style: "margin:0 0 10px" }, h("span", { class: "muted" }, `Downloading: ${j.title}${j.artist ? ` — ${j.artist}` : ""}`),
        h("div", { class: "prog" }, h("i", { style: `width:${Math.max(3, j.progress)}%` })))),
        q.waiting ? h("p", { class: "muted" }, `${q.waiting} song${q.waiting === 1 ? "" : "s"} waiting to download.`) : null);
      const list = d.watches || [];
      if (syncBox.contains(document.activeElement)) return;   // redrawing would drop keyboard focus
      put(syncBox, ...(list.length ? list.map((w) => h("div", { class: "watch" }, img(w.cover, 128, ""),
        h("div", { class: "w" }, h("span", { class: "src" }, { spotify: "Spotify", deezer: "Deezer", youtube: "YouTube Music", ytmusic: "YouTube Music" }[w.source] || w.source || ""),
          h("b", {}, w.name || w.url), h("span", { class: "muted" }, [`${w.files} of ${w.tracks} songs in the library`, w.failing ? `${w.failing} not found` : null,
            `synced ${ago(w.checked)}`, w.owner && w.owner !== me.user ? `added by ${w.owner}` : null].filter(Boolean).join(" · "))),
        h("div", { class: "acts" }, h("a", { class: "btn", href: `#synced/${encodeURIComponent(w.id)}` }, "Open"),
          h("button", { class: "ghost", onclick: async (e) => { e.currentTarget.disabled = true; try { await cn(`sync/${w.id}/check`, "POST"); toast("Syncing now: new songs show up as they download."); } catch (err) { toast(err.message); } } }, "Sync now"),
          h("button", { class: "ghost", onclick: async () => { if (!confirm(`Stop syncing “${w.name}”? Songs already downloaded stay in the library.`)) return;
            try { await cn(`sync/${w.id}`, "DELETE"); toast("Stopped syncing it."); refresh(); } catch (err) { toast(err.message); } } }, "Remove"))))
        : [h("p", {}, "None yet: paste a playlist link in Add music above.")]));
    }
    async function ownRefresh() {
      try {
        const all = ((await api("getPlaylists")).playlists || {}).playlist || [];
        const mine = all.filter((p) => p.owner === me.user), theirs = all.filter((p) => p.owner !== me.user);
        put(ownBox, mine.length ? h("div", { class: "grid", style: "margin-top:14px" }, playlistCards(mine))
          : h("p", { style: "margin-top:12px" }, "None yet. Make one with New playlist, then add songs from the Library with ⋯ → Add to playlist."),
          theirs.length ? [h("h2", { style: "margin-top:22px" }, "From others on this server"),
            h("p", { class: "muted" }, "Their public playlists. Open one to listen, or ⋯ → Copy to a playlist of mine."),
            h("div", { class: "grid" }, playlistCards(theirs))] : null);
      } catch (e) { put(ownBox, h("p", { class: "bad" }, e.message)); }
    }
    await Promise.all([refresh(), ownRefresh()]);
    if (!syncBox.isConnected) return;     // left during the load: don't overwrite the next view's clean-up
    const t = setInterval(refresh, 5000);
    leave = () => clearInterval(t);
  }

  // Import from other services (portal.py import_start): Deezer from a public profile; Spotify from its
  // "Download your data" file; anything else from a CSV. Files are read here: only the song list is sent.
  async function unzip(file, want) {          // {name: text} for the entries want(name) accepts (deflate or stored)
    const b = new Uint8Array(await file.arrayBuffer()), dv = new DataView(b.buffer), out = {};
    let e = b.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error("That isn't a ZIP file.");
    for (let i = 0, p = dv.getUint32(e + 16, true); i < dv.getUint16(e + 10, true); i++) {
      const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), lo = dv.getUint32(p + 42, true);
      p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
      if (!want(name) || (method !== 0 && method !== 8)) continue;
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = b.subarray(start, start + size);
      out[name] = method === 0 ? new TextDecoder().decode(raw)
        : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    return out;
  }
  function csvRows(text) {                    // RFC 4180-ish: quotes, "" escapes, commas or semicolons
    text = text.replace(/^﻿/, "");
    const sep = (text.split("\n")[0].match(/;/g) || []).length > (text.split("\n")[0].match(/,/g) || []).length ? ";" : ",";
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }
  const LIKED_RE = /liked|favou?rite|loved|coups? de c|j.aime|library songs|bibliot/i;
  function fromCsv(name, text) {              // TuneMyMusic, Soundiiz, Exportify, YouTube Music Takeout…: {list name: songs}
    const rows = csvRows(text); if (rows.length < 2) return {};
    const head = rows[0].map((x) => x.trim().toLowerCase()), col = (re) => head.findIndex((x) => re.test(x));
    const t = col(/^(track ?name|track title|song ?title|song ?name|title|track|name|titre)$/), a = col(/^(artist ?name(\(s\)| 1)?|artists?|artiste?s?|creator)$/);
    const pl = col(/^playlist( ?name)?$/), id = col(/^(track uri|spotify ?(uri|id)|uri|video ?id)$/);
    if (t < 0) return {};
    const lists = {}, base = name.replace(/\.csv$/i, "").replace(/^.*\//, "");
    for (const r of rows.slice(1)) {
      if (!(r[t] || "").trim()) continue;
      const key = pl >= 0 && r[pl] ? r[pl].trim() : base;
      (lists[key] = lists[key] || []).push({ t: r[t].trim(), a: a >= 0 ? (r[a] || "").trim() : "", id: id >= 0 ? (r[id] || "").trim().replace(/^spotify:track:/, "") : "" });
    }
    return lists;
  }
  async function readFiles(files) {          // -> {source, name, liked, artists, albums, playlists: [{name, items}]}
    const texts = {};
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) Object.assign(texts, await unzip(f, (n) => /\.(json|csv)$/i.test(n) && !/streaming|history|inferences|search|payments|userdata|identity|follow|marquee|wrapped/i.test(n)));
      else texts[f.name] = await f.text();
    }
    const r = { source: "file", name: files.length === 1 ? files[0].name.replace(/\.\w+$/, "") : "files", liked: [], artists: [], albums: [], playlists: [] };
    for (const [n, text] of Object.entries(texts)) {
      if (/\.json$/i.test(n)) {
        let j; try { j = JSON.parse(text.replace(/^﻿/, "")); } catch { continue; }
        if (j && Array.isArray(j.tracks) && ("artists" in j || "albums" in j)) {       // Spotify: YourLibrary.json
          r.source = "spotify"; r.name = "Spotify";
          r.liked.push(...j.tracks.map((x) => ({ t: x.track, a: x.artist, id: String(x.uri || "").replace(/^spotify:track:/, "") })));
          r.artists.push(...(j.artists || []).map((x) => ({ t: x.name })));
          r.albums.push(...(j.albums || []).map((x) => ({ t: x.album, a: x.artist })));
        } else if (j && Array.isArray(j.playlists)) {                                   // Spotify: Playlist1.json…
          r.source = "spotify"; r.name = "Spotify";
          for (const p of j.playlists) r.playlists.push({ name: p.name, items: (p.items || []).map((x) => x.track).filter(Boolean)
            .map((x) => ({ t: x.trackName, a: x.artistName, id: String(x.trackUri || "").replace(/^spotify:track:/, "") })) });
        }
      } else for (const [ln, items] of Object.entries(fromCsv(n, text))) {
        if (LIKED_RE.test(ln)) r.liked.push(...items); else r.playlists.push({ name: ln, items });
      }
    }
    r.playlists = r.playlists.filter((p) => p.name && p.items.length);
    if (!r.liked.length && !r.artists.length && !r.albums.length && !r.playlists.length)
      throw new Error("No songs found in that file. For Spotify, use the “Account data” file (my_spotify_data.zip); for other services, a CSV export.");
    return r;
  }

  async function importView(tab) {
    tab = ["spotify", "other"].includes(tab) ? tab : "deezer";
    const pick = h("div", {}), state = h("div", {});
    const cb = (id, label, on = true) => h("div", { class: "row" }, h("input", { type: "checkbox", id, checked: on }), h("label", { for: id }, label));
    const v = (id) => { const el = document.getElementById(id); return !!(el && el.checked); };
    // the checkboxes, then Import: sends what's ticked
    function preview(p, send) {
      const go = h("button", { type: "button", onclick: async () => {
        go.disabled = true;
        try {
          const r = await cn("import", "POST", send());
          toast(`Import started: ${fmt(r.songs || r.queued)} items${r.synced && r.synced.length ? `, ${r.synced.length} playlist(s) syncing` : ""}.`);
          put(pick); status();
        } catch (err) { toast(err.message); go.disabled = false; }
      } }, "Import");
      const n = (x) => (Array.isArray(x) ? x.length : x);
      put(pick, h("p", { style: "margin:14px 0 6px" }, "From: ", h("b", {}, p.name)),
        n(p.liked) ? cb("im-liked", `Liked songs (${fmt(n(p.liked))}): downloaded and added to your favourites`) : null,
        n(p.artists) ? cb("im-artists", `Followed artists (${fmt(n(p.artists))}): added to your favourites when they're in the library`) : null,
        n(p.albums) ? cb("im-albums", `Saved albums (${fmt(n(p.albums))}): added to your favourites when they're in the library`) : null,
        p.lists.length ? [h("h3", {}, p.listsTitle), p.lists.map((x, i) => cb(`im-pl-${i}`, `${x.title} (${fmt(x.tracks)})`, x.on))] : null,
        h("p", { class: "muted" }, "Songs download in the background; they're added to your favourites and playlists as they arrive (checked every 15 minutes for a week)."), go);
    }
    function deezerPanel() {
      const input = h("input", { type: "url", inputmode: "url", autocomplete: "off", spellcheck: "false", required: true,
        placeholder: "https://www.deezer.com/profile/…", "aria-label": "Your Deezer profile link" });
      const form = h("form", { class: "addpl", onsubmit: async (e) => {
        e.preventDefault(); const btn = form.querySelector("button"); btn.disabled = true;
        try {
          const p = await cn(`import?${qs({ profile: input.value.trim() })}`), pls = p.playlists.filter((x) => !x.loved);
          preview({ ...p, listsTitle: "Playlists to sync", lists: pls.map((x) => ({ title: x.title, tracks: x.tracks, on: x.mine })) },
            () => ({ source: "deezer", profile: p.id, liked: v("im-liked"), artists: v("im-artists"), albums: v("im-albums"),
              playlists: pls.filter((x, i) => v(`im-pl-${i}`)).map((x) => x.id) }));
        } catch (err) { put(pick, h("p", { class: "bad" }, err.message)); }
        finally { btn.disabled = false; }
      } }, input, h("button", { type: "submit" }, "Look"));
      return [form, h("p", { class: "muted", style: "margin:10px 0 0" }, "In Deezer, open your profile and copy its link (Share → Copy link). Your profile must be public: Settings → Privacy.")];
    }
    function filePanel(spotify) {
      const input = h("input", { type: "file", multiple: true, accept: spotify ? ".zip,.json" : ".csv,.zip,.json", "aria-label": "Export file" });
      input.addEventListener("change", async () => {
        if (!input.files.length) return;
        put(pick, h("p", { class: "muted" }, "Reading…"));
        try {
          const r = await readFiles([...input.files]);
          preview({ name: r.name, liked: r.liked, artists: r.artists, albums: r.albums, listsTitle: "Playlists (yours, here)",
            lists: r.playlists.map((x) => ({ title: x.name, tracks: x.items.length, on: true })) },
            () => ({ source: r.source, name: r.name, liked: v("im-liked") ? r.liked : [], artists: v("im-artists") ? r.artists : [],
              albums: v("im-albums") ? r.albums : [], playlists: r.playlists.filter((x, i) => v(`im-pl-${i}`)) }));
        } catch (err) { put(pick, h("p", { class: "bad" }, err.message)); }
      });
      return [input, spotify
        ? h("p", { class: "muted", style: "margin:10px 0 0" }, "On spotify.com: Account → Privacy settings → “Download your data” → tick ", h("b", {}, "Account data"),
          " and request it. Spotify emails you a link within a few days: choose that file (my_spotify_data.zip) here. It includes liked songs, followed artists, saved albums and all your playlists, private ones too.")
        : h("p", { class: "muted", style: "margin:10px 0 0" }, "Apple Music, YouTube Music, Tidal, Amazon Music…: export your playlists to a CSV file with a free tool like TuneMyMusic or Soundiiz, then choose it here (several at once is fine). A YouTube Music Takeout or an Exportify CSV works too. Lists named like “Liked songs” go to your favourites; the others become your own playlists.")];
    }
    const tabs = h("div", { class: "tabs" }, [["deezer", "Deezer"], ["spotify", "Spotify"], ["other", "Other services"]]
      .map(([k, label]) => h("a", { href: `#import/${k}`, class: k === tab ? "on" : null }, label)));
    async function status() {
      let d; try { d = await cn("import"); } catch { return; }
      if (!d.started) return put(state);
      const w = d.waiting, s = d.starred, left = w.song + w.album + w.artist + d.lists.reduce((n, l) => n + l.total - l.found, 0);
      put(state, h("div", { class: "panel" }, h("h2", {}, `Last import: ${d.name}`),
        h("p", {}, `Added to your favourites: ${fmt(s.song)} songs, ${fmt(s.album)} albums, ${fmt(s.artist)} artists.`),
        d.lists.length ? h("p", {}, "Your playlists: ", d.lists.map((l, i) => [i ? ", " : "", l.id ? h("a", { href: `#playlist/${encodeURIComponent(l.id)}` }, l.name) : l.name, ` (${fmt(l.found)}/${fmt(l.total)})`])) : null,
        left ? h("p", { class: "muted" }, `Not in the library yet: ${fmt(w.song)} songs, ${fmt(w.album)} albums, ${fmt(w.artist)} artists to favourite. `,
          d.active ? `Checked ${d.checked ? ago(new Date(d.checked * 1000).toISOString()) : "soon"}; again every 15 minutes.` : "No longer checked (a week has passed).") : null,
        d.synced.length ? h("p", { class: "muted" }, "Synced playlists: ", d.synced.map((x) => `${x.title}${x.note ? ` (${x.note})` : ""}`).join(", ")) : null));
    }
    show("Import", h("h1", { class: "title" }, "Import your music"), tabs,
      h("div", { class: "panel" }, h("h2", {}, { deezer: "Your Deezer profile", spotify: "Your Spotify data", other: "A CSV export" }[tab]),
        tab === "deezer" ? deezerPanel() : filePanel(tab === "spotify"), pick),
      state);
    status();
    const t = setInterval(() => { if (state.isConnected) status(); }, 15000);
    leave = () => clearInterval(t);
  }

  // ───────── search, like the big apps: tabs (All, Songs, Artists, Albums, Playlists, Genres), a top result,
  // recent searches; an empty search shows Browse (genres, decades) ─────────
  const fold = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const recentKey = () => `cn-recent-${me.user}`;
  function remember(q) { q = q.trim(); if (!q) return; LS.set(recentKey(), [q, ...LS.get(recentKey(), []).filter((x) => fold(x) !== fold(q))].slice(0, 10)); }
  let searchTab = "all", lastQ = "";
  async function search(q) {
    if (!q) return browse();
    if (fold(q).split(" ")[0] !== fold(lastQ).split(" ")[0]) searchTab = "all";      // a new search starts on All
    lastQ = q;
    $("#q").value = q;
    const b = busy("Searching…");
    try {
      const f = fold(q);
      const [r, pls, gens] = await Promise.all([
        api("search3", { query: q, artistCount: 30, albumCount: 40, songCount: 60 }).then((x) => x.searchResult3 || {}),
        api("getPlaylists").then((x) => (x.playlists && x.playlists.playlist) || []).catch(() => []),
        api("getGenres").then((x) => (x.genres && x.genres.genre) || []).catch(() => [])]);
      if (!b.isConnected) return;               // a newer search (or another page) is showing
      const songs = r.song || [], artists = r.artist || [], albums = r.album || [];
      const playlists = pls.filter((p) => fold(p.name).includes(f) || fold(p.comment).includes(f));
      const genresHit = gens.filter((g) => g.value && g.albumCount && fold(g.value).includes(f)).sort((x, y) => y.albumCount - x.albumCount);
      const tabs = [["all", "All", 1], ["songs", "Songs", songs.length], ["artists", "Artists", artists.length], ["albums", "Albums", albums.length],
        ["playlists", "Playlists", playlists.length], ["genres", "Genres", genresHit.length]].filter(([, , n]) => n);
      if (!tabs.some(([k]) => k === searchTab)) searchTab = "all";
      const nothing = tabs.length === 1;
      // Top result: an exact name first (artist, album, playlist, genre), else the first song
      const ex = (t) => fold(t) === f, pre = (t) => fold(t).startsWith(f), lib = (x) => !String(x.id).startsWith("ext-");
      const pick = (k, list, test) => { const a = list.find((x) => lib(x) && test(x)) || null; return a && { k, a }; };
      const top = pick("Artist", artists, (a) => ex(a.name)) || pick("Genre", genresHit.map((g) => ({ ...g, id: g.value })), (g) => ex(g.value)) ||
        pick("Playlist", playlists, (p) => ex(p.name)) || pick("Album", albums, (a) => ex(a.name)) ||
        pick("Playlist", playlists, (p) => pre(p.name)) || pick("Artist", artists, (a) => pre(a.name)) ||
        pick("Song", songs, () => true) || pick("Album", albums, () => true) ||
        (artists[0] && { k: "Artist", a: artists[0] }) || (songs[0] && { k: "Song", a: songs[0] }) || (albums[0] && { k: "Album", a: albums[0] }) || null;
      const topCard = () => {
        if (!top) return null;
        const { k, a } = top;
        const [href, art, name, sub, go1] = {
          Artist: [`#artist/${encodeURIComponent(a.id)}`, img(a.coverArt || a.id, 300, "art round"), a.name, "Artist", () => startRadio({ artist: a.id }, `${a.name} radio`)],
          Album: [`#album/${encodeURIComponent(a.id)}`, img(a.coverArt || a.id, 300), a.name, `Album · ${a.artist || ""}`, () => playAlbum(a.id)],
          Playlist: [`#playlist/${encodeURIComponent(a.id)}`, img(a.coverArt, 300), a.name, `Playlist · ${a.songCount} songs`, null],
          Genre: [`#genres/${encodeURIComponent(a.value)}`, h("div", { class: "art gtile-art" }, icon("radio")), a.value, `Genre · ${a.albumCount} albums`, () => startRadio({ genre: a.value }, `${a.value} radio`)],
          Song: [a.albumId ? `#album/${encodeURIComponent(a.albumId)}` : "#", img(a.coverArt || a.albumId, 300), a.title, `Song · ${a.artist || ""}`, () => play(songs, Math.max(0, songs.indexOf(a)))],
        }[k];
        return h("div", { class: "topres" }, h("a", { href, class: "topres-in" }, art, h("div", {}, h("b", {}, name), h("span", { class: "muted" }, sub))),
          go1 ? h("button", { class: "playover big-play", title: k === "Artist" || k === "Genre" ? "Play radio" : "Play", "aria-label": `Play ${name}`, onclick: go1 }, icon("play")) : null);
      };
      const genreChips = (list) => h("div", { class: "sorts genres" }, list.map((g) => h("a", { href: `#genres/${encodeURIComponent(g.value)}` }, g.value, h("span", { class: "n" }, ` ${g.albumCount}`))));
      const seeAll = (k, t) => h("button", { class: "ghost more", onclick: () => { searchTab = k; draw(); window.scrollTo(0, 0); } }, t);
      const box = h("div", {});
      function draw() {
        clearSel();
        const bar = h("nav", { class: "tabs" }, tabs.map(([k, t, n]) => h("a", { href: "#", class: k === searchTab ? "on" : "",
          onclick: (e) => { e.preventDefault(); searchTab = k; draw(); } }, k === "all" ? t : `${t} ${n}`)));
        const body = {
          all: () => [h("div", { class: "search-top" }, h("div", {}, h("h2", {}, "Top result"), topCard()),
              songs.length ? h("div", {}, h("h2", {}, "Songs"), songList(songs.slice(0, 5), { art: true, album: false, onplay: (l, i) => play(songs, i) }),
                songs.length > 5 ? seeAll("songs", `All ${songs.length} songs`) : null) : null),
            shelf("Artists", artistCards(artists), null), shelf("Albums", albumCards(albums), null), shelf("Playlists", playlistCards(playlists), null),
            genresHit.length ? [h("h2", {}, "Genres"), genreChips(genresHit)] : null],
          songs: () => [h("div", { class: "acts", style: "margin:0 0 10px" }, h("button", { onclick: () => play(songs, 0) }, "▶ Play all"),
              h("button", { class: "ghost", onclick: () => play(shuffled(songs), 0) }, "Shuffle")), songList(songs, { art: true })],
          artists: () => artistGrid(artists),
          albums: () => albumGrid(albums),
          playlists: () => h("div", { class: "grid" }, playlistCards(playlists)),
          genres: () => [genreChips(genresHit), h("p", { class: "muted" }, "Open a genre to see its albums and start its radio.")],
        }[searchTab]();
        put(box, bar, body);
      }
      show(`Search: ${q}`, h("h1", { class: "title" }, `“${q}”`),
        me.sources ? h("p", { class: "sky" }, "Songs marked “Not in library”: playing one adds it.") : null,
        nothing ? h("div", { class: "panel" }, h("p", {}, "Nothing found in the library."), addMusicBtn()) : box);
      if (!nothing) draw();
      const here = location.hash;
      view.addEventListener("click", (e) => { if (location.hash === here && e.target.closest("a, button")) remember(q); }, { once: true, capture: true });
    } catch (e) { if (b.isConnected) fail(e); }
  }
  // Browse: what an empty search shows (recent searches, genres, decades)
  async function browse() {
    $("#q").value = "";
    const b = busy();
    const gens = await api("getGenres").then((x) => ((x.genres && x.genres.genre) || []).filter((g) => g.value && g.albumCount)).catch(() => []);
    if (!b.isConnected) return;
    gens.sort((x, y) => y.albumCount - x.albumCount);
    const recent = LS.get(recentKey(), []);
    const now = new Date().getFullYear(), decs = [];
    for (let d = now - (now % 10); d >= 1950; d -= 10) decs.push(d);
    const recentBox = recent.length ? h("section", {}, h("div", { class: "shelf-head" }, h("h2", { style: "margin:0" }, "Recent searches"),
        h("button", { class: "ghost", onclick: () => { LS.set(recentKey(), []); browse(); } }, "Clear")),
      h("div", { class: "sorts" }, recent.map((r) => h("a", { href: `#search/${encodeURIComponent(r)}` }, r)))) : null;
    show("Browse", h("h1", { class: "title" }, "Browse"), h("p", { class: "sky sub" }, "Type above to search songs, artists, albums, playlists and genres."),
      recentBox,
      gens.length ? [h("h2", {}, "Genres"), h("div", { class: "gtiles" }, gens.slice(0, 40).map((g, i) =>
        h("a", { class: `gtile c${i % 6}`, href: `#genres/${encodeURIComponent(g.value)}` }, h("b", {}, g.value), h("span", {}, `${g.albumCount} album${g.albumCount === 1 ? "" : "s"}`))))] : null,
      h("h2", {}, "Decades"), h("div", { class: "sorts" }, decs.map((d) => h("a", { href: `#years/${d}` }, `${d}s`))));
  }

  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
  // The password: hidden until "Show" (it's fetched then; sessions from before this change don't have it).
  function passField() {
    let pw = null;
    const val = h("code", { translate: "no" }, "••••••••");
    const get = async () => { if (pw === null) { try { pw = (await cn("pass")).pass || ""; } catch { pw = ""; } } return pw; };
    const missing = () => { val.replaceWith(h("span", { class: "pw" }, "Sign out and in again to see it here (or use the one from your invitation).")); btns.remove(); };
    const show = h("button", { class: "copy ghost", type: "button", "aria-pressed": "false", onclick: async () => {
      const on = show.getAttribute("aria-pressed") !== "true";
      if (on && !(await get())) return missing();
      val.textContent = on ? pw : "••••••••"; show.textContent = on ? "Hide" : "Show"; show.setAttribute("aria-pressed", String(on));
    } }, "Show");
    const copy = h("button", { class: "copy", type: "button", onclick: async () => {
      if (!(await get())) return missing();
      try { await navigator.clipboard.writeText(pw); }
      catch { const t = h("textarea", { style: "position:fixed;opacity:0" }, pw); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
      copy.textContent = "Copied"; copy.classList.add("done"); setTimeout(() => { copy.textContent = "Copy"; copy.classList.remove("done"); }, 1600);
    } }, "Copy");
    const btns = h("span", { class: "pwbtns" }, show, copy);
    return h("div", { class: "field" }, h("span", { class: "k" }, "Password"), val, btns);
  }
  function apps() {
    // The same picks, order and words as the step-by-step guide (invite/site/setup.html): iPhone, Android, computer.
    const more = me.sources ? " Songs outside the library show up too." : "";
    const list = [["Shelv Player", "iPhone, iPad", `Free on the App Store. Searches the server.${more} Download to keep: tap the arrow on an album or playlist.`],
      ["Ultrasonic", "Android", `Free on the Play Store and F-Droid. Searches the server.${more} Download to keep: long-press an album → Download.`],
      ["Feishin", "Computer (Windows, macOS, Linux)", "This page is a player too (below). Want an app instead? Feishin is free: gapless, crossfade, lyrics."]];
    const standalone = matchMedia("(display-mode: standalone)").matches;
    show("Apps", h("h1", { class: "title" }, "Apps"),
      h("div", { class: "panel set login" }, h("h2", {}, "Your login"),
        h("p", { class: "muted" }, "Any Subsonic music app works: sign in with these three."),
        copyField("Server address", me.url || ""), !me.url ? h("p", { class: "muted" }, "The public address isn't ready yet.") : null,
        copyField("Username", me.user), passField()),
      h("h2", { class: "sky" }, "Music apps"),
      h("div", { class: "appgrid" }, list.map(([n, plat, d]) => h("div", { class: "appcard" },
        h("div", { class: "row" }, h("b", { translate: "no" }, n)), h("span", { class: "src" }, plat), h("p", {}, d)))),
      h("p", { class: "muted" }, "Any other Subsonic app works too, with the same login."),
      me.guide ? h("p", {}, h("a", { class: "btn ghost", href: "/welcome/setup.html", target: "_blank", rel: "noopener" }, "Step-by-step guide")) : null,
      h("div", { class: "panel" }, h("h2", {}, "This page is a player too"),
        h("p", {}, "Install it as an app: it opens in its own window, with the media keys and a taskbar or home-screen icon."),
        standalone ? h("p", { class: "ok" }, "✓ Installed.") : installEvt ? h("button", { onclick: async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; apps(); } }, "Install Cloud Nine")
          : h("p", { class: "muted" }, "On a computer: the install icon at the right of the address bar (Chrome, Edge, Brave). On iPhone: Share → Add to Home Screen.")));
  }

  function queueView() {
    const list = h("ol", { class: "songs" });
    function draw() {
      put(list, ...queue.map((s, i) => h("li", { class: i === pos ? "now" : "", "data-i": i, "data-id": s.id },
        h("span", { class: "handle", title: "Drag to move", onpointerdown: (e) => dragRows(e, list, (order) => {
          const playing = queue[pos]; queue = order.map((k) => queue[k]); pos = queue.indexOf(playing); origQueue = null; dropPreload(); saveState(true); draw(); }) }, icon("grip")),
        h("button", { class: "row", type: "button", title: "Play", onclick: () => { pos = i; load(true); draw(); } }, img(s.coverArt || s.albumId, 80, "thumb"),
          h("span", { class: "t" }, h("b", {}, s.title), h("span", { class: "muted" }, s.artist || "")), h("span", { class: "muted d" }, time(s.duration))),
        h("button", { class: "ib", title: "More", "aria-label": "More", onclick: (e) => openMenu(e.currentTarget, [
          i !== pos ? ["Play next", () => moveTo(i, i < pos ? pos : pos + 1)] : null, i > 0 ? ["Move up", () => moveTo(i, i - 1)] : null,
          i < queue.length - 1 ? ["Move down", () => moveTo(i, i + 1)] : null, null, ["Remove from the queue", () => { removeAt(i); draw(); }]]) }, icon("more")))));
    }
    function moveTo(from, to) {
      const playing = queue[pos], [s] = queue.splice(from, 1); queue.splice(to, 0, s);
      pos = queue.indexOf(playing); origQueue = null; dropPreload(); saveState(true); draw();
    }
    draw();
    show("Queue", h("h1", { class: "title" }, "Queue"),
      h("div", { class: "head", style: "align-items:center" }, h("div", {}, h("b", {}, queue.length ? `${queue.length} songs · ${time(queue.reduce((t, s) => t + (s.duration || 0), 0))}` : "The queue is empty."),
        h("p", { class: "muted", style: "margin:0" }, "Drag ⠿ to reorder.")),
        h("div", { class: "acts" }, h("button", { class: "ghost", onclick: () => { setShuffle(!shuffleOn); draw(); } }, shuffleOn ? "Unshuffle" : "Shuffle"),
          h("button", { class: "ghost", onclick: () => { if (queue.length) pickPlaylist(queue.slice()); } }, "Save as playlist"),
          h("button", { class: "ghost", onclick: () => { if (queue.length < 2 || confirm(`Clear the queue (${queue.length} songs)?`)) { clearQueue(); draw(); } } }, "Clear"))), list);
    const onTrack = () => draw();
    document.addEventListener("cn-track", onTrack);
    leave = () => document.removeEventListener("cn-track", onTrack);
  }

  // Now playing: big cover and lyrics (synced ones follow the song; tap a line to jump there)
  const lyricsCache = new Map();
  // 1–5 stars you can click (Now playing); clicking the current rating again removes it
  function stars(x) {
    const box = h("div", { class: "stars", role: "group", "aria-label": "Your rating" });
    const draw = () => put(box, [1, 2, 3, 4, 5].map((n) => h("button", { type: "button", class: "ib" + (n <= (x.userRating || 0) ? " on" : ""),
      title: `${n} star${n > 1 ? "s" : ""}`, "aria-label": `Rate ${n} of 5`, "aria-pressed": String(n === x.userRating),
      onclick: async () => { const v = n === x.userRating ? 0 : n;
        try { await api("setRating", { id: x.id, rating: v }); x.userRating = v || undefined; draw(); saveState(true); } catch (err) { toast(err.message); } } }, "★")));
    draw();
    return box;
  }
  function nowView() {
    const s = cur();
    if (!s) { show("Now playing", h("div", { class: "panel" }, h("p", {}, "Nothing playing. Pick something in the "), h("a", { href: "#library" }, "Library"))); return; }
    const lyr = h("div", { class: "lyrics" }, h("p", { class: "muted" }, "Looking for lyrics…"));
    const up = queue.slice(pos + 1, pos + 6);
    const about = h("div", { class: "now-about" });
    document.body.classList.add("nowmode");
    document.body.style.setProperty("--nowart", `url("${cover(s.coverArt || s.albumId, 300)}")`);
    const close = () => { if ((history.state && history.state.d) > 0) history.back(); else go("#", true); };
    show(s.title, h("div", { class: "now-top" }, ib("down", "Close (Esc)", close, { class: "ib now-close" }), h("span", { class: "muted" }, "Now playing")),
      h("div", { class: "now" }, h("div", {}, h("img", { class: "cover", src: cover(s.coverArt || s.albumId, 900), alt: "", onerror: noCover }),
      h("h1", {}, s.title), h("p", { class: "meta" }, h("a", { href: `#artist/${encodeURIComponent(s.artistId || "")}` }, s.artist || ""),
        s.album ? [" · ", h("a", { href: `#album/${encodeURIComponent(s.albumId || "")}` }, s.album)] : null),
      String(s.id).startsWith("ext-") ? null : stars(s),
      s.artist ? h("p", { class: "muted support-line" }, h("a", { href: "#", onclick: (e) => { e.preventDefault(); supportMenu(s.artist, String(s.artistId || "").startsWith("ext-") ? "" : s.artistId, e.currentTarget); } }, `Support ${s.artist} →`)) : null,
      up.length ? [h("h2", {}, "Up next"), songList(up, { art: true, album: false, onplay: (_, i) => { pos = pos + 1 + i; load(true); } })] : null),
      h("div", {}, h("div", { class: "panel" }, h("h2", {}, "Lyrics"), lyr), about)));
    // About the artist and the album (Navidrome's info: Last.fm / Spotify when the server has them, else the tags)
    if (!String(s.id).startsWith("ext-")) Promise.all([
      s.artistId ? api("getArtistInfo2", { id: s.artistId, count: 0 }).then((r) => r.artistInfo2 || {}).catch(() => ({})) : {},
      s.albumId ? api("getAlbumInfo2", { id: s.albumId }).then((r) => r.albumInfo || {}).catch(() => ({})) : {}]).then(([ai, al]) => {
      if (!about.isConnected || cur() !== s) return;
      const clean = (t) => String(t || "").replace(/<a[^>]*>.*?<\/a>/g, "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
      const bio = clean(ai.biography), notes = clean(al.notes);
      put(about, bio ? h("div", { class: "panel" }, h("h2", {}, `About ${s.artist}`), h("p", { class: "clamp", title: "Show all", onclick: (e) => e.currentTarget.classList.toggle("open") }, bio),
          h("a", { href: `#artist/${encodeURIComponent(s.artistId)}` }, "Go to the artist →")) : null,
        notes && notes !== bio ? h("div", { class: "panel" }, h("h2", {}, s.album || "The album"), h("p", { class: "clamp", title: "Show all", onclick: (e) => e.currentTarget.classList.toggle("open") }, notes)) : null);
    });
    // Phones: swipe down from the top of the page to close
    let y0 = null;
    const swDown = (e) => { y0 = window.scrollY <= 0 && !e.target.closest(".lyrics") ? e.touches[0].clientY : null; };
    const swUp = (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 110 && location.hash === "#now") close(); y0 = null; };
    view.addEventListener("touchstart", swDown, { passive: true });
    view.addEventListener("touchend", swUp, { passive: true });
    let lines = [], on = -1, userScroll = 0;
    lyr.addEventListener("wheel", () => { userScroll = Date.now(); }, { passive: true });
    lyr.addEventListener("touchmove", () => { userScroll = Date.now(); }, { passive: true });
    const got = (d) => {
      if (cur() !== s) return;
      lines = d.lines || [];
      if (!lines.length) { put(lyr, h("p", { class: "muted" }, "No lyrics found for this song.")); return; }
      lyr.classList.toggle("plain", !d.synced);
      put(lyr, ...lines.map((x) => h("p", { onclick: d.synced ? () => seekTo(x.t / 1000) : null }, x.l || "♪")),
        d.source === "LRCLIB" ? h("p", { class: "muted", style: "font-size:12px;cursor:default" }, "Lyrics from LRCLIB") : null);
      if (!d.synced) lines = [];
      tick();
    };
    const tick = () => {
      if (!lines.length) return;
      const t = position() * 1000 + 250;
      let i = -1; for (let k = 0; k < lines.length && lines[k].t <= t; k++) i = k;
      if (i === on) return;
      const ps = lyr.children; if (ps[on]) ps[on].classList.remove("on"); on = i;
      if (ps[i]) { ps[i].classList.add("on"); if (Date.now() - userScroll > 4000) lyr.scrollTop = ps[i].offsetTop - lyr.clientHeight / 2 + ps[i].clientHeight / 2; }
    };
    if (lyricsCache.has(s.id)) got(lyricsCache.get(s.id));
    else cn(`lyrics?id=${encodeURIComponent(s.id)}`).then((d) => { lyricsCache.set(s.id, d); got(d); }).catch(() => got({ lines: [] }));
    const onTrack = () => { if (leave) { leave(); leave = null; } nowView(); };
    els.forEach((a) => a.addEventListener("timeupdate", tick));
    document.addEventListener("cn-track", onTrack);
    leave = () => { els.forEach((a) => a.removeEventListener("timeupdate", tick)); document.removeEventListener("cn-track", onTrack); view.removeEventListener("touchstart", swDown); view.removeEventListener("touchend", swUp); document.body.classList.remove("nowmode"); };
  }

  function playerSection(sec) {
    const chk = (key, label, after) => h("div", { class: "row" }, h("input", { type: "checkbox", id: `c-${key}`, checked: !!cfg[key],
      onchange: (e) => { cfg[key] = e.target.checked; saveCfg(); after && after(e.target.checked); } }), h("label", { for: `c-${key}` }, label));
    const xfLabel = h("span", {}, cfg.crossfade ? `${cfg.crossfade} s` : "off");
    const sliders = BANDS.map((f, i) => h("div", {}, h("input", { type: "range", min: -12, max: 12, step: 1, value: cfg.eq[i], "aria-label": `${f} Hz`,
      oninput: (e) => { cfg.eq[i] = +e.target.value; cfg.preset = "Custom"; preset.value = "Custom"; applyEq(); saveCfg(); } }),
      h("span", {}, f >= 1000 ? `${f / 1000}k` : f)));
    const preset = h("select", { id: "pr", onchange: (e) => { if (PRESETS[e.target.value]) { cfg.eq = PRESETS[e.target.value].slice(); cfg.preset = e.target.value;
      sliders.forEach((d, i) => { d.firstChild.value = cfg.eq[i]; }); applyEq(); saveCfg(); } } },
      [...Object.keys(PRESETS), "Custom"].map((k) => h("option", { value: k, selected: cfg.preset === k }, k)));
    const sleepLabel = h("span", { class: "muted" }, sleepText());
    const sleepBtns = [["Off", 0], ["15 min", 15], ["30 min", 30], ["45 min", 45], ["1 hour", 60], ["End of this song", -1]].map(([t, m]) =>
      h("button", { class: "ghost", onclick: () => { setSleep(m); sleepLabel.textContent = sleepText(); } }, t));
    if (sec === "equaliser") return [chk("eqOn", "On", () => applyEq()), h("label", { for: "pr" }, "Preset"), preset, h("div", { class: "eq" }, sliders),
      h("p", { class: "muted" }, "On iPhone, the equaliser can stop the music when the screen locks: leave it off there.")];
    if (sec === "shortcuts") return h("div", { class: "keys" },
        [["Space", "Play / pause"], ["← →", "Back / forward 10 s"], ["Shift + ← →", "Previous / next song"], ["N / P", "Next / previous song"],
          ["↑ ↓", "Volume"], ["M", "Mute"], ["S", "Shuffle"], ["R", "Repeat"], ["L", "Now playing and lyrics"], ["Q", "Queue"], ["/", "Search"]]
          .map(([k, t]) => [h("kbd", {}, k), h("span", {}, t)]));
    return [h("p", { class: "muted" }, "These settings are for this browser only. Music apps have their own."),
        h("h3", {}, "Appearance"),
        h("label", { for: "th" }, "Theme"),
        h("select", { id: "th", onchange: (e) => { cfg.theme = e.target.value; saveCfg(); applyTheme(); } },
          [["system", "Same as the device"], ["light", "Light"], ["dark", "Dark"]].map(([v, t]) => h("option", { value: v, selected: cfg.theme === v }, t))),
        h("label", { for: "lg" }, "Language"),
        h("select", { id: "lg", onchange: (e) => { setLang(e.target.value); } },
          [["", "Same as the browser"], ["en", "English"], ["fr", "Français"]].map(([v, t]) => h("option", { value: v, selected: (cfg.lang || "") === v }, t))),
        h("h3", {}, "Sound"),
        h("label", { for: "ql" }, "Streaming quality"),
        h("select", { id: "ql", onchange: (e) => { cfg.quality = e.target.value; saveCfg(); toast("Applies from the next song."); } },
          [["0", "Original (best)"], ["320", "MP3 320 kbps"], ["192", "MP3 192 kbps (saves data)"], ["128", "MP3 128 kbps"]].map(([v, t]) => h("option", { value: v, selected: cfg.quality === v }, t))),
        h("p", { class: "muted" }, "Lower quality uses less mobile data.", me.admin ? [" Music apps: admins can set it per app in ",
          h("a", { href: "/app/?nd#/player", target: "_blank", rel: "noopener" }, "Navidrome's Players"), "."] : null),
        h("label", {}, "Volume levelling"),
        chk("rg", "Use ReplayGain tags so songs play at the same loudness", () => applyVolume()),
        h("label", { for: "rgm" }, "Level by"),
        h("select", { id: "rgm", onchange: (e) => { cfg.rgMode = e.target.value; saveCfg(); applyVolume(); } },
          [["track", "Song (each song the same loudness)"], ["album", "Album (keeps an album's quiet and loud parts)"]].map(([v, t]) => h("option", { value: v, selected: cfg.rgMode === v }, t))),
        h("p", { class: "muted" }, "Only songs that carry ReplayGain tags are levelled (most downloads don't have them yet). Quiet songs are turned up only while the equaliser is on, and never past clipping."),
        h("h3", {}, "Between songs"),
        h("label", { for: "xf" }, "Crossfade: ", xfLabel),
        h("input", { id: "xf", type: "range", min: 0, max: 12, step: 1, value: cfg.crossfade, oninput: (e) => { cfg.crossfade = +e.target.value; xfLabel.textContent = cfg.crossfade ? `${cfg.crossfade} s` : "off"; saveCfg(); } }),
        h("p", { class: "muted" }, "Without crossfade, the next song is loaded in advance and starts right away (gapless at Original quality)."),
        chk("autoplay", "When the queue ends, keep playing similar music"),
        h("label", { for: "sp" }, "Speed"),
        h("select", { id: "sp", onchange: (e) => { cfg.speed = +e.target.value; els.forEach((a) => { a.playbackRate = cfg.speed; }); saveCfg(); } },
          [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map((v) => h("option", { value: v, selected: cfg.speed === v }, v === 1 ? "Normal" : `${v}×`))),
        h("h3", {}, "Sleep timer"),
        h("p", { class: "muted" }, "Pauses the music here after a while, for falling asleep. ", sleepLabel), h("div", { class: "seg" }, sleepBtns),
        h("h3", {}, "Notifications"),
        chk("notify", "Show the song when it changes while this tab is in the background", async (on) => {
          if (on && "Notification" in window && Notification.permission !== "granted") {
            const p = await Notification.requestPermission();
            if (p !== "granted") { cfg.notify = false; saveCfg(); toast("The browser blocked notifications."); settingsView("playback"); }
          }
        })];
  }
  // Settings: one place, sections on the side (like Spotify, GitHub or Apple's settings). Player for everyone,
  // the server's sections for admins.
  function copyField(label, value, opts = {}) {
    const btn = h("button", { class: "copy", type: "button", onclick: async () => {
      try { await navigator.clipboard.writeText(value); }
      catch { const t = h("textarea", { style: "position:fixed;opacity:0" }, value); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
      btn.textContent = "Copied"; btn.classList.add("done"); setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("done"); }, 1600);
    } }, "Copy");
    return h("div", { class: "field" + (opts.block ? " block" : "") }, h("span", { class: "k" }, label),
      opts.block ? h("pre", {}, value) : h("code", { translate: "no" }, value), value ? btn : null);
  }
  const SECTIONS = [["playback", "Playback"], ["equaliser", "Equaliser"], ["shortcuts", "Keyboard shortcuts"]];
  // Admins: grouped by what they're about. The keys are the #settings/<key> addresses, so they stay as they are.
  const ADMIN_GROUPS = [["People", [["people", "People"], ["email", "Invitation email"]]],
    ["Music", [["library", "Library"], ["sources", "Sources"]]],
    ["Server", [["status", "Status"], ["address", "Public address"], ["schedule", "On-hours"]]]];
  const ADMIN_SECTIONS = ADMIN_GROUPS.flatMap(([, l]) => l);
  async function settingsView(sec) {
    const secs = [...SECTIONS, ...(me.admin ? ADMIN_SECTIONS : [])];
    if (!secs.some(([k]) => k === sec)) sec = "playback";
    const links = (l) => l.map(([k, t]) => h("a", { href: `#settings/${k}`, "data-replace": true, class: k === sec ? "on" : "", "aria-current": k === sec ? "page" : null }, t));
    const nav = h("nav", { class: "setnav", "aria-label": "Settings sections" }, h("p", { class: "navh" }, "Player"), links(SECTIONS),
      me.admin ? ADMIN_GROUPS.map(([g, l]) => [h("p", { class: "navh" }, g), links(l)]) : null);
    const body = h("div", { class: "setbody" }, h("p", { class: "muted" }, "Loading…"));
    show("Settings", h("h1", { class: "title" }, "Settings"), h("div", { class: "setwrap" }, nav, body));
    const title = secs.find(([k]) => k === sec)[1];
    if (SECTIONS.some(([k]) => k === sec)) { put(body, h("div", { class: "panel set" }, h("h2", {}, title), playerSection(sec))); return; }
    let st;
    try { st = await cn("admin"); } catch (e) { put(body, h("div", { class: "panel" }, h("p", { class: "bad" }, e.message))); return; }
    if (!body.isConnected) return;
    put(body, adminSection(sec, st, title));
  }
  async function act(fields, after) {
    try {
      const r = await cn("admin", "POST", fields);
      if (r.note) toast(r.note);
      if (after) after(r); else settingsView(location.hash.split("/")[1]);
      return r;
    } catch (e) { toast(e.message); }
  }
  function form(fields, submitLabel, onsubmit, cls = "") {
    const f = h("form", { class: "sform " + cls, onsubmit: async (e) => { e.preventDefault(); const b = f.querySelector("button[type=submit]"); b.disabled = true;
      try { await onsubmit(Object.fromEntries(new FormData(f).entries()), f); } finally { b.disabled = false; } } }, fields, h("button", { type: "submit" }, submitLabel));
    return f;
  }
  const inp = (id, label, attrs = {}) => [h("label", { for: id }, label), h("input", { id, name: id, autocomplete: "off", spellcheck: "false", ...attrs })];
  function adminSection(sec, st, title) {
    const P = (...k) => h("div", { class: "panel set", translate: "no" }, h("h2", {}, title), ...k);
    if (sec === "people") {
      const result = h("div", {});
      const showInvite = (r) => {
        const v = r.invite; if (!v) return settingsView("people");
        const what = v.kind === "invite" ? "Invitation" : "New password";
        put(result, h("div", { class: "panel set invite" }, h("h2", {}, `${what} for ${v.user}`),
          v.sent ? h("p", { class: "ok" }, `✉ Emailed to ${v.email}.`) : h("p", {}, v.failed ? "The email couldn't be sent (check Email). Send this yourself, only to them:" : "Send this to them yourself (only to them):"),
          copyField("Username", v.user), copyField("Password", v.pass), !v.sent ? copyField("Message to send", v.text, { block: true }) : null,
          h("p", { class: "muted" }, "This is the only time the password is shown.")));
        result.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
      };
      return [result, P(h("ul", { class: "people" }, st.people.map((u) => h("li", {},
          h("div", { class: "who" }, h("b", { translate: "no" }, u.user), u.admin ? h("span", { class: "tag" }, "admin") : null, u.email ? h("span", { class: "muted" }, u.email) : null),
          u.admin ? (u.user === me.user && st.me_id ? h("a", { class: "btn ghost", href: `/app/?nd#/user/${encodeURIComponent(st.me_id)}`, target: "_blank", rel: "noopener" }, "Change my password")
            : h("span", { class: "muted" }, "Changed in Navidrome")) : h("div", { class: "acts" },
            h("button", { class: "ghost", onclick: () => { if (confirm(`Make a new password for ${u.user}? Their old one stops working.`)) act({ act: "reset", user: u.user }, showInvite); } }, "New password"),
            h("button", { class: "ghost danger-t", onclick: () => { const c = prompt(`Remove ${u.user}, with their playlists, likes and history? Type ${u.user} to confirm.`); if (c !== null) act({ act: "delete", user: u.user, confirm: c }); } }, "Remove"))))),
        h("h3", {}, "Invite someone"),
        form([inp("user", "Username", { required: true, pattern: "[A-Za-z0-9._\\-]{2,32}", autocapitalize: "none", placeholder: "e.g. alex…" }),
          inp("email", "Email (optional: for the invitation and password resets)", { type: "email", placeholder: "alex@example.com" })],
          "Create and invite", (d, f) => act({ act: "add", ...d }, (r) => { if (r.invite) { f.reset(); showInvite(r); } })))];
    }
    if (sec === "address") {
      const ts = st.ts;
      return P(!ts.reachable ? h("p", { class: "bad" }, "Tailscale isn't answering yet (starting?). Check again in a few seconds.")
        : ts.state === "Running" && ts.url ? [copyField("Public address", ts.url),
          h("ul", { class: "checks" }, h("li", { class: ts.https ? "ok" : "bad" }, ts.https ? "✓ HTTPS certificates allowed" : "✗ HTTPS is off: login.tailscale.com → DNS → enable MagicDNS and HTTPS Certificates."),
            h("li", { class: ts.funnel ? "ok" : "bad" }, ts.funnel ? "✓ Public access (Funnel) allowed" : "✗ Public access (Funnel) isn't allowed yet: login.tailscale.com → Access controls → add the funnel node attribute."))]
        : ts.auth_url ? [h("p", {}, "Sign in to Tailscale (free account) to switch the public address on:"), h("a", { class: "btn", href: ts.auth_url, target: "_blank", rel: "noopener" }, "Sign in to Tailscale")]
        : h("p", { class: "muted" }, "Waiting for Tailscale's sign-in link…"),
        st.desktop_edition ? h("p", { class: "muted" }, "The name is set in Tailscale on this PC (tailscale set --hostname=…).")
          : form(inp("name", "Name of the address", { required: true, pattern: "[a-z0-9-]+", value: ts.name || "" }), "Change name", (d) => act({ act: "name", ...d })),
        h("button", { class: "ghost", onclick: () => settingsView("address") }, "Check again"));
    }
    if (sec === "sources") {
      const x = st.sources || {};
      if (x.busy) setTimeout(() => { if (location.hash === "#settings/sources") settingsView("sources"); }, 3000);
      return P(h("p", {}, "Optional. Sources lets search find songs that aren't in the library yet, in music apps and on this page. "
          + "They're marked “Not in library”; playing one downloads it into the library, for everyone."),
        h("p", { class: "muted" }, "It needs an add-on: a small program from someone else that does the finding and downloading. "
          + "Cloud Nine doesn't include or recommend one: you choose it, and you're responsible for what it downloads."),
        x.busy ? h("p", { class: "sky" }, "Downloading and checking the add-on…")
          : x.error ? h("p", { class: "bad" }, x.error)
          : x.on ? h("p", { class: x.up ? "ok" : "bad" }, x.up ? `✓ On: ${x.name || "add-on"} ${x.version || ""}` : `${x.name || "The add-on"} is installed but not answering yet (starting?).`)
          : h("p", { class: "muted" }, "Off: music apps only see the library."),
        form([inp("line", x.on ? "Update: paste the new line from the add-on's release" : "The line from the add-on's release (https://…#sha256=…)", { placeholder: "https://…/sources.json#sha256=…", required: !x.on }),
          inp("key", `Key, if the add-on needs one${x.key ? " (saved; leave empty to keep it)" : ""}`, { type: "password" })],
          x.on ? "Save" : "Turn on", (d, f) => act({ act: "sources", ...d }, () => { f.reset(); settingsView("sources"); })),
        h("p", { class: "muted" }, `The sha256 part pins the exact files: anything else is refused. This machine: ${x.arch || "?"}.`),
        x.key ? h("button", { class: "ghost", onclick: () => { if (confirm("Remove the saved key?")) act({ act: "sources", clear_key: true }); } }, "Remove the key") : null,
        x.on ? h("button", { class: "ghost danger-t", onclick: () => { if (confirm("Turn the add-on off and remove it? Songs it already saved stay in the library.")) act({ act: "sources_off" }); } }, "Turn off") : null);
    }
    if (sec === "schedule") {
      const x = st.schedule || {}, host = x.host;
      const cb = (id, label, on) => h("div", { class: "row" }, h("input", { type: "checkbox", id, name: id, checked: !!on }), h("label", { for: id }, label));
      return P(h("p", {}, "Turns the whole server on and off at set times, to save power. Outside these hours nobody can stream "
          + "(music apps and this page stop working), but songs downloaded on phones still play."),
        form([cb("on", "On a schedule", x.on),
          inp("start", "Starts at (this machine's time)", { type: "time", required: true, value: x.start || "08:00" }),
          inp("stop", "Stops at", { type: "time", required: true, value: x.stop || "01:00" }),
          cb("sleep", "Also put this machine to sleep when it stops, and wake it up at the start time (not while someone is using it)", x.sleep)],
          "Save", (d) => act({ act: "schedule", on: !!d.on, start: d.start, stop: d.stop, sleep: !!d.sleep })),
        host ? h("p", { class: "ok" }, host.active ? `✓ This machine follows it: now ${host.state === "on" ? "on" : "off"}, next start ${String(host.next_start || "").replace("T", " ")}.${host.sleep ? " Sleep and wake: on." : ""}`
          : "✓ This machine is ready to follow the on-hours.")
          : h("p", { class: "bad" }, st.image ? "The one-container image can't start or stop itself: use your NAS's own power schedule instead."
            : "This machine has no on-hours timer yet. On Linux with systemd, run the installer again as root (sudo sh server/install.sh, or bash setup.sh on the desktop edition). Not available on Windows or most NAS systems."));
    }
    if (sec === "email") {
      return P(h("p", {}, "Optional. Your email account sends invitations and new passwords for you."),
        h("p", { class: st.email.set ? "ok" : "muted" }, st.email.set ? `✓ Invitations are emailed from ${st.email.user}.` : "Off: invitations are shown for you to send."),
        h("p", { class: "muted" }, "Gmail, Outlook, Yahoo and iCloud need an app password (made in your account's security settings), not your usual one. The server is found by itself for common providers."),
        form([inp("gmail", "Email address", { type: "email", value: st.email.user || "", autocomplete: "email" }),
          inp("apppass", `Password or app password${st.email.has_pass ? " (leave empty to keep it)" : ""}`, { type: "password" }),
          inp("server", "Server (optional)", { value: st.email.server || "", placeholder: "smtp.example.com:587", autocapitalize: "none", spellcheck: "false" })],
          "Save", (d) => act({ act: "email", ...d })));
    }
    if (sec === "library") {
      const c = st.covers;
      return [h("div", { class: "panel set" }, h("h2", {}, "Album covers"),
          h("p", {}, c.at ? `${c.checked} album${c.checked === 1 ? "" : "s"} without a picture at the last check · ${c.found} cover${c.found === 1 ? "" : "s"} found so far.` : "Not checked yet."),
          c.missing.length ? h("ul", { class: "plain" }, c.missing.slice(0, 12).map((a) => h("li", { class: "muted" }, `${a.artist} — ${a.name}`))) : null,
          h("p", { class: "muted" }, "Albums without a picture get one from Deezer by themselves (every 30 minutes), saved as cover.jpg in the album's folder. Untagged files can't be looked up."),
          h("button", { class: "ghost", onclick: () => act({ act: "covers" }) }, c.running ? "Looking…" : "Look for missing covers now")),
        h("div", { class: "panel set" }, h("h2", {}, "Supporting artists"),
          h("p", {}, "Artist pages, Now playing and the song menu link to where people can pay the artist (Bandcamp, their shop, Patreon…), found on MusicBrainz."),
          form(h("div", { class: "row" }, h("input", { type: "checkbox", id: "scard", name: "on", checked: st.support_card }), h("label", { for: "scard" }, "Once a month, show each person a card on Home for one of their most played artists")),
            "Save", (d) => act({ act: "support_card", on: !!d.on })),
          h("h3", {}, "Fix an artist's links"),
          form([inp("artist", "Artist (exact name)", { required: true }),
            h("label", { for: "links" }, "Links, one per line (empty: back to the ones found by itself)"), h("textarea", { id: "links", name: "links", rows: 3, spellcheck: "false", placeholder: "https://artist.bandcamp.com" })],
            "Save links", (d, f) => act({ act: "support", ...d }, () => { f.reset(); supportCache.clear(); settingsView("library"); })),
          st.support_links && st.support_links.length ? h("p", { class: "muted" }, `Fixed by hand: ${st.support_links.join(", ")}`) : null)];
    }
    // status
    return [P(h("ul", { class: "checks" }, st.status.map((x) => h("li", { class: x.ok ? "ok" : "bad" }, h("span", { class: "dot", "aria-hidden": "true" }), h("b", {}, x.name), h("span", { class: "muted" }, ` — ${x.what}${x.ok ? "" : " (not answering)"}`)))),
        !st.dtpass ? [h("p", { class: "bad" }, "Downtify's admin password isn't known, so playlist accounts can't be prepared:"),
          form(inp("pass", "Downtify admin password", { type: "password" }), "Save", (d) => act({ act: "dtpass", ...d }))] : null,
        h("p", { class: "muted" }, st.image ? "Logs: docker logs cloudnine. Back up the /data folder (with secrets.env) with your music."
          : "Logs: ./cn logs navidrome (or sources, downtify, tailscale, portal) in the server folder. Back up server/data and server/secrets.env with your music."),
        h("p", { class: "muted" }, "Rarely needed, for experts: ", h("a", { href: "/app/?nd", target: "_blank", rel: "noopener" }, "Navidrome's own page"),
          st.downtify ? [" · ", h("a", { href: st.downtify, target: "_blank", rel: "noopener" }, "Downtify's own page")] : null, ".")),
      st.desktop ? h("div", { class: "panel set" }, h("h2", {}, "This PC"), h("p", { class: "muted" }, "Cloud Nine runs on demand on this computer."),
        form([h("div", { class: "row" }, h("input", { type: "checkbox", id: "feishin", name: "feishin", checked: st.desktop.feishin }), h("label", { for: "feishin" }, "Start Cloud Nine when Feishin opens, stop it when Feishin closes")),
          h("div", { class: "row" }, h("input", { type: "checkbox", id: "idle", name: "idle", checked: st.desktop.idle }), h("label", { for: "idle" }, "Sync playlists while the PC is idle (15 min)"))],
          "Save", (d) => act({ act: "desktop", feishin: !!d.feishin, idle: !!d.idle }))) : null];
  }
  // ───────── menus ─────────
  function openMenu(anchor, items) {
    const list = items.filter((x) => x !== undefined && x !== false);
    const nodes = []; let lastSep = true;
    for (const it of list) {
      if (it === null) { if (!lastSep) nodes.push(h("hr")); lastSep = true; continue; }
      if (typeof it === "string") { nodes.push(h("div", { class: "mt" }, it)); lastSep = false; continue; }
      nodes.push(h("button", { type: "button", onclick: () => { closeMenu(); it[1](); } }, it[0])); lastSep = false;
    }
    if (nodes.length && nodes[nodes.length - 1].tagName === "HR") nodes.pop();
    const point = anchor && !anchor.getBoundingClientRect;          // right-click: {x, y}
    menuFrom = point ? null : anchor; put(menuEl, ...nodes); menuEl.hidden = false;
    const r = point ? { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y } : anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 110, right: innerWidth / 2 + 110, top: innerHeight / 3, bottom: innerHeight / 3 };
    const mw = menuEl.offsetWidth, mh = menuEl.offsetHeight;
    menuEl.style.left = `${Math.max(8, Math.min(innerWidth - mw - 8, point ? r.left : r.right - mw))}px`;
    menuEl.style.top = `${r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6}px`;
    const first = menuEl.querySelector("button"); if (first) first.focus({ preventScroll: true });
  }
  let menuFrom = null;
  function closeMenu() { if (menuEl.hidden) return; menuEl.hidden = true; if (menuFrom && document.contains(menuFrom)) menuFrom.focus({ preventScroll: true }); menuFrom = null; }
  menuEl.addEventListener("keydown", (e) => {
    const bs = [...menuEl.querySelectorAll("button")], i = bs.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length].focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closeMenu(); }
  });
  document.addEventListener("pointerdown", (e) => { if (!menuEl.hidden && !menuEl.contains(e.target)) closeMenu(); }, true);
  window.addEventListener("scroll", closeMenu, { passive: true });

  function songMenu(s, opts, i) {
    return [["Play next", () => addNext([s])], ["Add to queue", () => addQueue([s])], ["Add to playlist…", () => pickPlaylist([s])],
      String(s.id).startsWith("ext-") ? null : ["Start song radio", () => startRadio({ song: s.id }, `“${s.title}” radio`)], null,
      s.albumId ? ["Go to album", () => go(`#album/${encodeURIComponent(s.albumId)}`)] : null,
      s.artistId ? ["Go to artist", () => go(`#artist/${encodeURIComponent(s.artistId)}`)] : null,
      s.artist ? ["Support the artist…", () => supportMenu(s.artist, String(s.artistId || "").startsWith("ext-") ? "" : s.artistId)] : null,
      String(s.id).startsWith("ext-") ? null : ["Rate…", () => rateMenu(s, `“${s.title}”`)],
      String(s.id).startsWith("ext-") ? null : ["Download file", () => download(s.id, songFile(s))],
      String(s.id).startsWith("ext-") ? null : ["Share link…", () => share(s.id, `“${s.title}”`)],
      opts.playlist ? null : undefined,
      opts.playlist ? ["Remove from this playlist", async () => { try { await api("updatePlaylist", { playlistId: opts.playlist, songIndexToRemove: i }); toast("Removed."); opts.reload && opts.reload(); } catch (e) { toast(e.message); } }] : null];
  }
  async function pickPlaylist(songs) {
    let mine = [];
    try { mine = (((await api("getPlaylists")).playlists || {}).playlist || []).filter((p) => p.owner === me.user && !p.readonly); } catch (e) { toast(e.message); return; }
    const ids = songs.map((s) => s.id);
    const addTo = async (p) => { try { await api("updatePlaylist", { playlistId: p.id, songIdToAdd: ids }); toast(`Added to “${p.name}”.`); } catch (e) { toast(e.message); } };
    openMenu(null, [`Add ${songs.length === 1 ? "“" + songs[0].title + "”" : songs.length + " songs"} to…`,
      ["＋ New playlist…", async () => { const n = await askName(); if (!n || !n.trim()) return;
        try { await api("createPlaylist", { name: n.trim(), songId: ids }); toast(`Playlist “${n.trim()}” created.`); } catch (e) { toast(e.message); } }],
      mine.length ? null : undefined, ...mine.map((p) => [p.name, () => addTo(p)])]);
  }

  // ───────── favourites ─────────
  const starred = new Set();
  const isStarred = (s) => starred.has(s.id) || (!!s.starred && !unstarred.has(s.id));
  const unstarred = new Set();
  async function starAll(songs, on = true) {
    const set = new Set(songs.map((s) => s.id).filter((id) => !String(id).startsWith("ext-"))), ids = [...set];
    if (!ids.length) return;
    toast(on ? `Adding ${ids.length} songs to favourites…` : `Removing ${ids.length} songs from favourites…`);
    try {
      for (let i = 0; i < ids.length; i += 60) await api(on ? "star" : "unstar", { id: ids.slice(i, i + 60) });
      ids.forEach((id) => { if (on) { starred.add(id); unstarred.delete(id); } else { starred.delete(id); unstarred.add(id); } });
      document.querySelectorAll(".songs li[data-id]").forEach((li) => { if (set.has(li.dataset.id)) { const b = li.querySelector(".star"); if (b) b.classList.toggle("on", on); } });
      toast(on ? `${ids.length} songs added to favourites.` : `${ids.length} songs removed from favourites.`);
    } catch (e) { toast("Stopped: " + e.message); }
  }
  const favItems = (songs) => [["♥ Add all to favourites", () => starAll(songs, true)], ["Remove all from favourites", () => {
    if (confirm(`Remove these ${songs.length} songs from your favourites?`)) starAll(songs, false); }]];
  async function toggleStar(s, btn) {
    const on = !isStarred(s);
    try {
      await api(on ? "star" : "unstar", { id: s.id });
      if (on) { starred.add(s.id); unstarred.delete(s.id); } else { starred.delete(s.id); unstarred.add(s.id); }
      document.querySelectorAll(`.songs li[data-id="${CSS.escape(s.id)}"] .star`).forEach((b) => b.classList.toggle("on", on));
      if (btn) btn.classList.toggle("on", on);
      if (cur() && cur().id === s.id) $("#np-star").classList.toggle("on", on);
    } catch (e) { toast("Couldn't change the favourite: " + e.message); }
  }

  // ───────── the player ─────────
  // Two <audio> elements: the next song is loaded in the other one (near-gapless start, and crossfade).
  const els = [new Audio(), new Audio()];
  els.forEach((a) => { a.preload = "auto"; a.cnOffset = 0; });
  let ci = 0;
  const A = () => els[ci], B = () => els[1 - ci];
  let queue = [], pos = -1, origQueue = null, shuffleOn = false, repeat = "off", fade = null, sleepAt = 0, sleepEnd = false;
  const cur = () => queue[pos];
  const shuffled = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const KEEP = ["id", "title", "artist", "artistId", "album", "albumId", "coverArt", "duration", "track", "starred", "replayGain", "genre", "userRating", "suffix"];
  const slim = (s) => Object.fromEntries(KEEP.filter((k) => s[k] != null).map((k) => [k, s[k]]));
  const qKey = () => `cn-queue-${me.user}`, histKey = () => `cn-history-${me.user}`;
  let saveT = 0;
  function saveState(now) {
    if (!me) return;
    if (!now && Date.now() - saveT < 4000) return;
    saveT = Date.now();
    LS.set(qKey(), { queue, pos, t: position(), shuffleOn, origQueue, repeat, at: Date.now() });
    if (now) syncQueue();
  }
  // The queue on the server too (Subsonic play queue): other devices and apps that support it continue from here
  let syncT = 0, syncedKey = "";
  let played = false;              // only after something played here: opening the page mustn't overwrite another device's queue
  function syncQueue(beacon) {
    if (!played) return;
    const ids = queue.map((x) => x.id).filter((id) => !String(id).startsWith("ext-")).slice(0, 1000), c = cur();
    if (!ids.length || !c || String(c.id).startsWith("ext-")) return;
    const params = { id: ids, current: c.id, position: Math.floor(position() * 1000) }, key = `${ids.join()}|${c.id}`;
    if (beacon) { try { navigator.sendBeacon(`/rest/savePlayQueue?${base()}`, new URLSearchParams(qs(params))); } catch { /* best effort */ } return; }
    clearTimeout(syncT);
    syncT = setTimeout(() => { apiPost("savePlayQueue", params).then(() => { syncedKey = key; }).catch(() => {}); }, key === syncedKey ? 15000 : 2000);
  }
  // On start: if another device saved a newer queue, offer to continue from it
  async function offerResume(localAt) {
    try {
      const pq = (await api("getPlayQueue")).playQueue;
      if (!pq || !pq.entry || !pq.entry.length || !pq.current) return;
      const changed = Date.parse(pq.changed || 0), c = pq.entry.find((x) => x.id === pq.current);
      if (!c || pq.changedBy === "CloudNine" && changed <= (localAt || 0) + 60000) return;
      if (changed <= (localAt || 0) || (cur() && cur().id === pq.current)) return;
      const box = h("div", { class: "resume", role: "status" }, h("span", {}, `Continue “${c.title}” from ${pq.changedBy === "CloudNine" ? "another browser" : pq.changedBy || "another device"}?`),
        h("button", { type: "button", onclick: () => { box.remove(); queue = pq.entry.map(slim); pos = Math.max(0, pq.entry.indexOf(c)); origQueue = null; shuffleOn = false;
          $("#shuf").classList.remove("on"); load(false, (pq.position || 0) / 1000); updateTimeSoon((pq.position || 0) / 1000); saveState(true); toast("Ready: press play."); } }, "Continue"),
        ib("x", "No thanks", () => box.remove()));
      document.body.append(box); setTimeout(() => box.remove(), 30000);
    } catch { /* no saved queue */ }
  }
  const transcode = () => cfg.quality !== "0";
  const streamUrl = (s, off = 0) => `/rest/stream?${base()}&${qs({ id: s.id, ...(transcode() ? { maxBitRate: cfg.quality, format: "mp3" } : {}), ...(off ? { timeOffset: Math.floor(off) } : {}) })}`;
  const position = () => (A().cnOffset || 0) + (A().currentTime || 0);
  const duration = () => (cur() && cur().duration) || ((A().duration && isFinite(A().duration)) ? A().duration + (A().cnOffset || 0) : 0);

  function play(list, i) {
    queue = list.map(slim); pos = i; origQueue = null;
    if (shuffleOn) { const first = queue[pos]; origQueue = queue.slice(); queue = [first, ...shuffled(queue.filter((_, k) => k !== pos))]; pos = 0; }
    load(true);
  }
  function addNext(list) {
    if (!queue.length) return play(list, 0);
    queue.splice(pos + 1, 0, ...list.map(slim)); if (origQueue) origQueue.push(...list.map(slim));
    dropPreload(); saveState(true); toast(list.length === 1 ? "Plays next." : `${list.length} songs play next.`);
  }
  function addQueue(list) {
    if (!queue.length) return play(list, 0);
    queue.push(...list.map(slim)); if (origQueue) origQueue.push(...list.map(slim));
    dropPreload(); saveState(true); toast(list.length === 1 ? "Added to the queue." : `${list.length} songs added to the queue.`);
  }
  function removeAt(i) {
    if (i === pos) { queue.splice(i, 1); if (!queue.length) return clearQueue(); if (pos >= queue.length) pos = 0; load(!A().paused); }
    else { queue.splice(i, 1); if (i < pos) pos--; dropPreload(); }
    saveState(true);
  }
  function clearQueue() {
    stopFade(); els.forEach((a) => { a.pause(); a.removeAttribute("src"); a.load(); delete a.dataset.id; });
    queue = []; pos = -1; origQueue = null; bar.hidden = true; saveState(true); setTitle(); markNow();
    document.dispatchEvent(new Event("cn-track"));
  }
  function dropPreload() { if (!fade) { const b = B(); if (b.dataset.id) { b.removeAttribute("src"); delete b.dataset.id; } } }
  function setShuffle(on) {
    shuffleOn = on;
    if (queue.length) {
      const s = cur();
      if (on) { origQueue = queue.slice(); queue = [...queue.slice(0, pos + 1), ...shuffled(queue.slice(pos + 1))]; }
      else if (origQueue) { queue = origQueue; origQueue = null; pos = Math.max(0, queue.indexOf(s)); }
      dropPreload();
    }
    $("#shuf").classList.toggle("on", on); $("#shuf").setAttribute("aria-pressed", String(on)); saveState(true);
  }
  function setRepeat(r) {
    repeat = r; const b = $("#rep");
    b.classList.toggle("on", r !== "off"); b.title = { off: "Repeat: off", all: "Repeat: all", one: "Repeat: this song" }[r];
    b.setAttribute("aria-label", b.title); b.setAttribute("aria-pressed", String(r !== "off"));
    b.querySelector(".badge")?.remove();
    if (r === "one") b.append(h("span", { class: "badge" }, "1"));
    saveState(true);
  }

  function load(autoplay, at = 0) {
    const s = cur(); if (!s) return;
    stopFade();
    const a = A();
    dropPreload();
    a.cnOffset = transcode() && at ? at : 0;
    a.src = streamUrl(s, a.cnOffset); a.dataset.id = s.id;
    if (!transcode() && at) a.addEventListener("loadedmetadata", () => { a.currentTime = at; }, { once: true });
    a.playbackRate = cfg.speed; a.cnWant = false; applyVolume();
    if (autoplay) startPlay(a);
    trackChanged();
  }
  function startPlay(a) { a.cnWant = true; played = true; applyEq(); a.play().catch(() => {}); }

  let scrobbled = false, listened = 0, lastT = 0;
  function trackChanged() {
    const s = cur(); if (!s) return;
    bar.hidden = false; scrobbled = false; listened = 0; lastT = 0;
    $("#np-title").textContent = s.title || ""; $("#np-artist").textContent = s.artist || "";
    $("#np-artist").setAttribute("href", s.artistId ? `#artist/${encodeURIComponent(s.artistId)}` : "#");
    const art = $("#np-art"); art.src = cover(s.coverArt || s.albumId, 150);
    $("#np-star").classList.toggle("on", isStarred(s));
    $("#dur").textContent = time(s.duration);
    setTitle(); markNow(); saveState(true);
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: s.title || "", artist: s.artist || "", album: s.album || "",
        artwork: [{ src: new URL(cover(s.coverArt || s.albumId, 512), location.href).href, sizes: "512x512" }] });
    }
    api("scrobble", { id: s.id, submission: false }).catch(() => {});
    const hist = LS.get(histKey(), []).filter((x) => x.id !== s.id); hist.unshift(slim(s)); LS.set(histKey(), hist.slice(0, 200));
    if (cfg.notify && document.hidden && "Notification" in window && Notification.permission === "granted") {
      try { new Notification(s.title || "Cloud Nine", { body: [s.artist, s.album].filter(Boolean).join(" · "), icon: cover(s.coverArt || s.albumId, 128), silent: true, tag: "cn-now" }); } catch { /* not allowed here */ }
    }
    document.dispatchEvent(new Event("cn-track"));
  }
  function nextIndex() {
    if (pos + 1 < queue.length) return pos + 1;
    return repeat === "all" && queue.length ? 0 : -1;
  }
  function next() { const n = nextIndex(); if (n < 0) return; pos = n; load(true); }
  function prev() { if (position() > 3 || pos <= 0) { seekTo(0); if (A().paused) startPlay(A()); } else { pos--; load(true); } }
  function advance() {               // a song ended by itself
    const s = cur();
    if (s && !scrobbled) { scrobbled = true; api("scrobble", { id: s.id }).catch(() => {}); }
    if (sleepEnd) { sleepEnd = false; updateSleepBadge(); A().pause(); return; }
    if (repeat === "one") { seekTo(0); startPlay(A()); return; }
    const n = nextIndex();
    if (n < 0) { A().pause(); seekTo(0); keepPlaying(); return; }
    const nextSong = queue[n];
    if (B().dataset.id === nextSong.id && B().getAttribute("src")) {       // preloaded: start it at once
      const old = A(); ci = 1 - ci; pos = n;
      A().playbackRate = cfg.speed; applyVolume(); startPlay(A());
      old.pause(); old.removeAttribute("src"); delete old.dataset.id;
      trackChanged();
    } else { pos = n; load(true); }
  }
  // Gapless: "timeupdate" comes only ~4 times a second and "ended" late, so in the last second a timer starts the
  // preloaded next song right on the real end of this one (the file's own length, not the rounded tag)
  function gapless(a) {
    if (a.cnGapT || transcode() || cfg.crossfade || fade || repeat === "one" || sleepEnd || a.paused || !isFinite(a.duration)) return;
    const left = (a.duration - a.currentTime) / (a.playbackRate || 1), n = nextIndex(), b = B();
    if (left > 1 || left <= 0 || n < 0 || b.dataset.id !== queue[n].id || b.readyState < 3) return;
    a.cnGapT = setTimeout(() => {
      a.cnGapT = 0;
      if (a !== A() || a.paused || a.duration - a.currentTime > 0.25) return;       // paused or sought back meanwhile
      advance();
    }, Math.max(0, left * 1000 - 30));
  }
  // The queue ran out: carry on with similar music (setting "Keep playing", on by default)
  let keeping = false;
  async function keepPlaying() {
    const last = cur();
    if (!cfg.autoplay || keeping || !last || sleepEnd) return;
    keeping = true;
    try {
      const have = new Set(queue.map((s) => s.id));
      let more = [];
      const pick = async (p) => ((await api("getRandomSongs", { size: 30, ...p }).catch(() => null))?.randomSongs?.song || []).filter((s) => !have.has(s.id));
      if (!String(last.id).startsWith("ext-")) more = ((await cn(`radio?${qs({ song: last.id })}`).catch(() => null))?.songs || [])
        .filter((s) => !have.has(s.id) && !String(s.id).startsWith("ext-"));        // library only: nothing is downloaded unasked
      if (more.length < 5 && last.genre) more = more.concat(await pick({ genre: last.genre }));
      if (more.length < 5) more = more.concat(await pick({}));
      more = more.filter((s, i, a) => a.findIndex((y) => y.id === s.id) === i).slice(0, 25).map(slim);
      if (!more.length || cur() !== last || !A().paused) return;
      const at = queue.length;
      queue.push(...more); if (origQueue) origQueue.push(...more);
      pos = at; load(true);
      toast(`Keeps playing: music like “${last.title}”.`);
      if (location.hash === "#queue") route();
    } finally { keeping = false; }
  }
  function preload() {
    const n = nextIndex(); if (n < 0 || repeat === "one") return;
    const s = queue[n], b = B();
    if (b.dataset.id === s.id) return;
    b.cnOffset = 0; b.src = streamUrl(s); b.dataset.id = s.id; b.load();
  }
  function startFade() {
    const n = nextIndex(); if (n < 0) return;
    preload();
    const from = A(); ci = 1 - ci; pos = n;
    const to = A(); to.playbackRate = cfg.speed; setVol(to, 0); startPlay(to);
    const len = cfg.crossfade * 1000, t0 = performance.now(), v0 = getVol(from);
    fade = { from, timer: setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / len);
      setVol(from, Math.max(0, v0 * (1 - k))); setVol(to, Math.max(0, targetVolume() * k));
      if (k >= 1) stopFade();
    }, 50) };
    trackChanged();
  }
  function stopFade() {
    if (!fade) return;
    clearInterval(fade.timer); fade.from.pause(); fade.from.removeAttribute("src"); delete fade.from.dataset.id;
    fade = null; applyVolume();
  }
  function setVol(a, v) {
    a.cnVol = v;
    if (a.cnGain) { a.volume = 1; a.cnGain.gain.value = v; } else a.volume = Math.min(1, v);
  }
  const getVol = (a) => (a.cnVol ?? a.volume);
  function targetVolume() {
    const s = cur(); let g = 1;
    const top = actx ? 2 : 1;          // above 100 % only through Web Audio (an <audio> volume stops at 1)
    if (cfg.rg && s && s.replayGain) {
      const r = s.replayGain, album = cfg.rgMode === "album";
      const db = album ? (r.albumGain ?? r.trackGain) : (r.trackGain ?? r.albumGain), peak = album ? (r.albumPeak ?? r.trackPeak) : (r.trackPeak ?? r.albumPeak);
      if (typeof db === "number" && db) {
        g = Math.pow(10, db / 20);
        if (typeof peak === "number" && peak > 0) g = Math.min(g, 1 / peak);     // never push a song past clipping
        g = Math.min(g, top);
      }
    }
    return cfg.muted ? 0 : Math.max(0, Math.min(top, cfg.volume * g));
  }
  function applyVolume() {
    if (!fade) setVol(A(), targetVolume());
    const v = $("#vol"); if (v) v.value = Math.round(cfg.volume * 100);
    const m = $("#mute"); if (m) { put(m, icon(cfg.muted || cfg.volume === 0 ? "mute" : "vol")); m.title = cfg.muted ? "Unmute" : "Mute"; }
  }
  function seekTo(t) {
    const s = cur(); if (!s) return;
    t = Math.max(0, Math.min(t, (duration() || t + 1) - 0.5));
    if (transcode()) { const a = A(), was = !a.paused; a.cnOffset = t; a.src = streamUrl(s, t); if (was) startPlay(a); }
    else A().currentTime = t;
    updateTime();
  }

  // Equaliser (Web Audio): only built once it's switched on, so phones keep plain playback otherwise
  let actx = null, filters = [];
  function applyEq() {
    if (!cfg.eqOn && !actx) return;
    try {
      if (!actx) {
        actx = new (window.AudioContext || window.webkitAudioContext)();
        filters = BANDS.map((f, i) => { const b = actx.createBiquadFilter(); b.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking"; b.frequency.value = f; b.Q.value = 1.1; return b; });
        filters.reduce((x, y) => { x.connect(y); return y; }); filters[filters.length - 1].connect(actx.destination);
        els.forEach((a) => { a.cnGain = actx.createGain(); actx.createMediaElementSource(a).connect(a.cnGain); a.cnGain.connect(filters[0]); setVol(a, getVol(a)); });
      }
      filters.forEach((f, i) => { f.gain.value = cfg.eqOn ? cfg.eq[i] : 0; });
      if (actx.state === "suspended") actx.resume();
    } catch (e) { console.warn("equaliser", e); }
  }

  // Sleep timer
  let sleepTimer = 0;
  function setSleep(min) {
    clearTimeout(sleepTimer); sleepAt = 0; sleepEnd = false;
    if (min > 0) { sleepAt = Date.now() + min * 60000; sleepTimer = setTimeout(() => { A().pause(); sleepAt = 0; updateSleepBadge(); toast("Sleep timer: paused."); }, min * 60000); }
    if (min < 0) sleepEnd = true;
    updateSleepBadge(); toast(min ? "Sleep timer set." : "Sleep timer off.");
  }
  function sleepText() { return sleepEnd ? "(at the end of this song)" : sleepAt ? `(pauses in ${Math.max(1, Math.round((sleepAt - Date.now()) / 60000))} min)` : "(off)"; }
  function updateSleepBadge() { const b = $("#set"); if (b) b.classList.toggle("on", !!(sleepAt || sleepEnd)); }

  // Player bar
  function buildBar() {
    const seek = h("input", { id: "seek", type: "range", min: 0, max: 1000, value: 0, "aria-label": "Position" });
    bar.append(h("div", { class: "in" },
      h("div", { class: "left" }, h("img", { id: "np-art", alt: "Now playing", title: "Now playing and lyrics", onclick: () => panel("#now"), onerror: noCover }),
        h("div", { class: "np" }, h("a", { id: "np-title", href: "#now", onclick: (e) => { e.preventDefault(); panel("#now"); } }), h("a", { id: "np-artist", href: "#" })),
        h("button", { class: "ib star", id: "np-star", title: "Favourite", "aria-label": "Favourite", onclick: () => cur() && toggleStar(cur()) }, icon("star"))),
      h("div", { class: "mid" }, h("div", { class: "ctl" },
        ib("shuffle", "Shuffle", () => setShuffle(!shuffleOn), { id: "shuf" }), ib("prev", "Previous", prev),
        h("button", { class: "ib", id: "pp", title: "Play", "aria-label": "Play", onclick: () => togglePlay() }, icon("play")),
        ib("next", "Next", next), ib("repeat", "Repeat: off", () => setRepeat({ off: "all", all: "one", one: "off" }[repeat]), { id: "rep" })),
        h("div", { class: "bar" }, h("span", { id: "cur" }, "0:00"), seek, h("span", { id: "dur" }, "0:00"))),
      h("div", { class: "right" }, ib("lyrics", "Now playing and lyrics", () => panel("#now"), { class: "ib wide" }),
        ib("queue", "Queue (drop songs here to add them)", () => panel("#queue"), { id: "qbtn" }), ib("settings", "Player settings: equaliser, crossfade, sleep timer", () => panel("#settings"), { id: "set" }),
        h("button", { class: "ib", id: "mute", title: "Mute", "aria-label": "Mute", onclick: () => { cfg.muted = !cfg.muted; saveCfg(); applyVolume(); } }, icon("vol")),
        h("input", { id: "vol", type: "range", min: 0, max: 100, value: Math.round(cfg.volume * 100), "aria-label": "Volume",
          oninput: (e) => { cfg.volume = e.target.value / 100; cfg.muted = false; applyVolume(); saveCfg(); } }))));
    let sx = null, sy = 0;
    const left = bar.querySelector(".left");
    left.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    left.addEventListener("touchend", (e) => {
      if (sx == null) return; const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dx < 0) next(); else prev(); }
      else if (dy < -50 && Math.abs(dy) > Math.abs(dx)) go("#now");                 // swipe up: Now playing
    }, { passive: true });
    seek.addEventListener("input", () => { seeking = true; $("#cur").textContent = time((seek.value / 1000) * duration()); });
    seek.addEventListener("change", () => { seekTo((seek.value / 1000) * duration()); seeking = false; });
    applyVolume(); updateSleepBadge();
  }
  let seeking = false;
  function togglePlay() { if (!cur()) return; if (A().paused) { if (!A().getAttribute("src")) load(true, 0); else startPlay(A()); } else A().pause(); }
  function updateTime() {
    const d = duration(), t = position();
    $("#cur").textContent = time(t); $("#dur").textContent = time(d);
    if (!seeking) $("#seek").value = d ? Math.min(1000, (t / d) * 1000) : 0;
  }
  els.forEach((a) => {
    a.addEventListener("timeupdate", () => {
      if (a !== A()) return;
      updateTime();
      const t = position(), d = duration();
      if (t > lastT && t - lastT < 2) listened += t - lastT;
      lastT = t;
      const s = cur();
      if (s && !scrobbled && d && (listened >= d / 2 || listened >= 240)) { scrobbled = true; api("scrobble", { id: s.id }).catch(() => {}); }
      if (d && d - t < 20) preload();
      gapless(a);
      if (cfg.crossfade && !fade && d > cfg.crossfade * 3 && d - t <= cfg.crossfade && repeat !== "one" && !sleepEnd && nextIndex() >= 0 && !a.paused) startFade();
      if ("mediaSession" in navigator && navigator.mediaSession.setPositionState && d) {
        try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(t, d), playbackRate: a.playbackRate }); } catch { /* ignore */ }
      }
      saveState();
    });
    a.addEventListener("ended", () => { if (a === A()) advance(); });
    a.addEventListener("play", () => { if (a === A()) { put($("#pp"), icon("pause")); $("#pp").title = "Pause"; $("#pp").setAttribute("aria-label", "Pause"); setTitle(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing"; } });
    a.addEventListener("pause", () => { if (a === A() && !fade) { put($("#pp"), icon("play")); $("#pp").title = "Play"; $("#pp").setAttribute("aria-label", "Play"); setTitle(); saveState(true); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; } });
    a.addEventListener("error", () => {
      if (a !== A() || !a.getAttribute("src") || !a.cnWant) return;
      // A dropped connection (the browser pauses the download now and then, and the link can be cut meanwhile):
      // pick the song up again where it stopped instead of skipping it. Only a song that can't be read is skipped.
      const s = cur(), at = position(), code = a.error ? a.error.code : 0;
      if (a.cnRetryFor !== s.id) { a.cnRetryFor = s.id; a.cnRetries = 0; }
      if (code !== 4 && a.cnRetries < 3) {
        a.cnRetries++;
        console.warn("stream dropped, resuming", { song: s.id, at, code, message: a.error && a.error.message });
        setTimeout(() => {
          if (a !== A() || cur() !== s) return;
          a.cnOffset = transcode() ? at : 0;
          a.src = streamUrl(s, a.cnOffset);
          if (!transcode() && at) a.addEventListener("loadedmetadata", () => { a.currentTime = at; }, { once: true });
          a.playbackRate = cfg.speed; startPlay(a);
        }, 500 * a.cnRetries);
        return;
      }
      toast("This song couldn't be played: skipping it.");
      if (nextIndex() >= 0) setTimeout(next, 800);
    });
  });
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession, set = (k, f) => { try { ms.setActionHandler(k, f); } catch { /* unsupported */ } };
    set("play", () => togglePlay()); set("pause", () => A().pause());
    set("nexttrack", next); set("previoustrack", prev);
    set("seekto", (e) => seekTo(e.seekTime)); set("seekforward", () => seekTo(position() + 10)); set("seekbackward", () => seekTo(position() - 10));
  }
  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) {
      if (e.key === "Escape") { closeMenu(); e.target.blur && e.target.blur(); }
      return;
    }
    const k = e.key, act = {
      " ": () => togglePlay(), ArrowRight: () => (e.shiftKey ? next() : seekTo(position() + 10)), ArrowLeft: () => (e.shiftKey ? prev() : seekTo(position() - 10)),
      ArrowUp: () => { cfg.volume = Math.min(1, cfg.volume + 0.05); cfg.muted = false; applyVolume(); saveCfg(); },
      ArrowDown: () => { cfg.volume = Math.max(0, cfg.volume - 0.05); applyVolume(); saveCfg(); },
      n: next, p: prev, m: () => { cfg.muted = !cfg.muted; applyVolume(); saveCfg(); }, s: () => setShuffle(!shuffleOn),
      r: () => setRepeat({ off: "all", all: "one", one: "off" }[repeat]), l: () => panel("#now"), q: () => panel("#queue"), "/": () => $("#q").focus(),
      Escape: () => { if (!menuEl.hidden || sel) { closeMenu(); clearSel(); } else if (location.hash === "#now") { if ((history.state && history.state.d) > 0) history.back(); else go("#", true); } },
    }[k.length === 1 ? k.toLowerCase() : k];
    if (!act) return;
    if (e.target.closest && e.target.closest("button, a, [role=button]") && (k === " " || k === "Enter")) return;
    e.preventDefault(); act();
  });

  // Search box: results while typing (one history entry per search)
  let timer;
  $("form.search").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); const q = $("#q").value.trim(); if (q) remember(q); go(q ? `#search/${encodeURIComponent(q)}` : "#search", location.hash.startsWith("#search")); $("#q").blur(); });
  $("#q").addEventListener("focus", () => { if (!$("#q").value.trim() && !location.hash.startsWith("#search")) go("#search"); });
  $("#q").addEventListener("input", (e) => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    timer = setTimeout(() => { const onSearch = location.hash.startsWith("#search"); go(q ? `#search/${encodeURIComponent(q)}` : "#search", onSearch); }, 350);
  });
  window.addEventListener("pagehide", () => { saveState(); syncQueue(true); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveState(true); });

  // ───────── start ─────────
  Promise.all([fetch("/_cn/api/me", { credentials: "same-origin" }), fetch("/_cn/api/auth", { credentials: "same-origin" }), langReady])
    .then(async ([m, a]) => {
      const json = (r) => (r.headers.get("Content-Type") || "").includes("json");
      if (m.redirected || a.redirected || m.status === 401 || m.status === 403) throw new Error("not signed in");
      if (!m.ok || !a.ok || !json(m) || !json(a)) throw new Error(OFF);
      me = await m.json(); auth = await a.json();
    })
    .then(() => {
      buildBar();
      const st = LS.get(qKey(), null);
      if (st && Array.isArray(st.queue) && st.queue.length && st.queue[st.pos]) {     // back where you left off (paused)
        queue = st.queue; pos = st.pos; origQueue = st.origQueue || null; shuffleOn = !!st.shuffleOn;
        $("#shuf").classList.toggle("on", shuffleOn); $("#shuf").setAttribute("aria-pressed", String(shuffleOn)); setRepeat(st.repeat || "off");
        load(false, st.t || 0); updateTimeSoon(st.t || 0);
      }
      if (!history.state) history.replaceState({ d: 0 }, "", location.hash || "#");
      route();
      offerResume(st && st.at);
    })
    .catch((e) => { console.error(e); if (e && e.message === "not signed in") location.href = "/_cn/login"; else { offline(); put(view, h("div", { class: "panel" }, h("p", { class: "bad" }, OFF))); } });
  function updateTimeSoon(t) { $("#cur").textContent = time(t); const d = duration(); $("#seek").value = d ? (t / d) * 1000 : 0; }
})();
