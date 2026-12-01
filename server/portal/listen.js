// Cloud Nine player: the library in the browser, through the same server address as the music apps
// (/rest → Octo-Fiesta → Navidrome), so search also shows Deezer songs and playing one downloads it.
// No libraries, no build. The page gets this user's Subsonic login from /_cn/api/auth (same origin only).
"use strict";
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const main = $("#view"), audio = $("#audio");
  let auth = null, queue = [], pos = -1, starred = new Set();

  // ── Subsonic API ──
  const qs = (o) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const base = () => qs({ u: auth.u, t: auth.t, s: auth.s, v: "1.16.1", c: "CloudNine", f: "json" });
  async function api(method, params = {}) {
    const r = await fetch(`/rest/${method}?${base()}&${qs(params)}`, { credentials: "same-origin" });
    const j = (await r.json())["subsonic-response"];
    if (j.status !== "ok") throw new Error((j.error && j.error.message) || "error");
    return j;
  }
  const cover = (id, size = 300) => id ? `/rest/getCoverArt?${base()}&${qs({ id, size })}` : "";
  const streamUrl = (id) => `/rest/stream?${base()}&${qs({ id })}`;
  const time = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

  // ── tiny DOM helper (text is always set as text, never as HTML) ──
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const img = (id, size, cls = "art") => id ? h("img", { class: cls, src: cover(id, size), alt: "", loading: "lazy" }) : h("div", { class: cls + " blank" });

  // ── views ──
  function show(...nodes) { main.replaceChildren(...nodes); window.scrollTo(0, 0); }
  function busy() { show(h("p", { class: "muted" }, "Loading…")); }
  function fail(e) { show(h("p", { class: "bad" }, "Couldn't load this: " + e.message)); }

  function albumGrid(albums) {
    return h("div", { class: "grid" }, (albums || []).map((a) =>
      h("a", { class: "card-album", href: `#album/${encodeURIComponent(a.id)}` }, img(a.coverArt || a.id, 300),
        h("b", {}, a.name || a.title || ""), h("span", { class: "muted" }, a.artist || ""))));
  }
  function songList(songs, opts = {}) {
    songs = songs || [];
    return h("ol", { class: "songs" }, songs.map((s, i) =>
      h("li", { class: queue[pos] && queue[pos].id === s.id ? "now" : "" },
        h("button", { class: "row", onclick: () => play(songs, i), title: "Play" },
          opts.art ? img(s.coverArt || s.albumId, 80, "thumb") : h("span", { class: "n" }, s.track || i + 1),
          h("span", { class: "t" }, h("b", {}, s.title), h("span", { class: "muted" }, [s.artist, opts.art ? s.album : null].filter(Boolean).join(" · "))),
          h("span", { class: "muted d" }, time(s.duration))),
        h("button", { class: "star" + (starred.has(s.id) || s.starred ? " on" : ""), title: "Favourite", onclick: (e) => toggleStar(s, e.currentTarget) }, "★"))));
  }

  async function home() {
    busy();
    try {
      const [recent, pls, st] = await Promise.all([api("getAlbumList2", { type: "newest", size: 18 }),
        api("getPlaylists"), api("getStarred2")]);
      const playlists = (pls.playlists && pls.playlists.playlist) || [];
      const favs = (st.starred2 && st.starred2.song) || [];
      favs.forEach((s) => starred.add(s.id));
      show(
        h("h2", {}, "Recently added"), albumGrid(recent.albumList2 && recent.albumList2.album),
        playlists.length ? h("h2", {}, "Playlists") : null,
        playlists.length ? h("div", { class: "chips" }, playlists.map((p) => h("a", { class: "chip", href: `#playlist/${encodeURIComponent(p.id)}` }, `${p.name} · ${p.songCount}`))) : null,
        favs.length ? h("h2", {}, "Favourites") : null, favs.length ? songList(favs, { art: true }) : null);
    } catch (e) { fail(e); }
  }
  async function album(id) {
    busy();
    try {
      const a = (await api("getAlbum", { id })).album;
      show(h("div", { class: "head" }, img(a.coverArt || a.id, 400, "big"),
        h("div", {}, h("h1", {}, a.name), h("a", { href: `#artist/${encodeURIComponent(a.artistId || "")}` }, a.artist || ""),
          h("p", { class: "muted" }, [a.year, `${(a.song || []).length} songs`].filter(Boolean).join(" · ")),
          h("button", { onclick: () => play(a.song || [], 0) }, "▶ Play"),
          h("button", { class: "ghost", onclick: () => play(shuffle(a.song || []), 0) }, "Shuffle"))),
        songList(a.song));
    } catch (e) { fail(e); }
  }
  async function artist(id) {
    busy();
    try {
      const a = (await api("getArtist", { id })).artist;
      show(h("h1", {}, a.name), albumGrid(a.album));
    } catch (e) { fail(e); }
  }
  async function playlist(id) {
    busy();
    try {
      const p = (await api("getPlaylist", { id })).playlist;
      show(h("div", { class: "head" }, img(p.coverArt, 400, "big"),
        h("div", {}, h("h1", {}, p.name), h("p", { class: "muted" }, `${p.songCount} songs · ${time(p.duration)}`),
          h("button", { onclick: () => play(p.entry || [], 0) }, "▶ Play"),
          h("button", { class: "ghost", onclick: () => play(shuffle(p.entry || []), 0) }, "Shuffle"))),
        songList(p.entry, { art: true }));
    } catch (e) { fail(e); }
  }
  async function search(q) {
    if (!q) return home();
    busy();
    try {
      const r = (await api("search3", { query: q, artistCount: 8, albumCount: 12, songCount: 30 })).searchResult3 || {};
      show(h("p", { class: "muted" }, "Songs you don't have yet come from Deezer: playing one adds it to the library."),
        r.song && r.song.length ? h("h2", {}, "Songs") : null, r.song && r.song.length ? songList(r.song, { art: true }) : null,
        r.album && r.album.length ? h("h2", {}, "Albums") : null, r.album && r.album.length ? albumGrid(r.album) : null,
        r.artist && r.artist.length ? h("h2", {}, "Artists") : null,
        r.artist && r.artist.length ? h("div", { class: "chips" }, r.artist.map((a) => h("a", { class: "chip", href: `#artist/${encodeURIComponent(a.id)}` }, a.name))) : null,
        !(r.song || r.album || r.artist) ? h("p", {}, "Nothing found.") : null);
    } catch (e) { fail(e); }
  }
  function route() {
    const [kind, ...rest] = location.hash.slice(1).split("/");
    const arg = decodeURIComponent(rest.join("/"));
    ({ album, artist, playlist, search }[kind] || home)(arg);
  }

  // ── favourites ──
  async function toggleStar(s, btn) {
    const on = !(starred.has(s.id) || s.starred);
    try {
      await api(on ? "star" : "unstar", { id: s.id });
      s.starred = on ? new Date().toISOString() : undefined;
      on ? starred.add(s.id) : starred.delete(s.id);
      btn.classList.toggle("on", on);
    } catch (e) { alert("Couldn't change the favourite: " + e.message); }
  }

  // ── playback ──
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  function play(list, i) { queue = list.slice(); pos = i; load(true); }
  function load(autoplay) {
    const s = queue[pos];
    if (!s) return;
    audio.src = streamUrl(s.id);
    if (autoplay) audio.play().catch(() => {});
    $("#np-title").textContent = s.title || "";
    $("#np-artist").textContent = [s.artist, s.album].filter(Boolean).join(" · ");
    const art = $("#np-art"); art.src = cover(s.coverArt || s.albumId, 120); art.hidden = !(s.coverArt || s.albumId);
    $("#player").hidden = false;
    document.title = `${s.title} · Cloud Nine`;
    document.querySelectorAll(".songs li.now").forEach((li) => li.classList.remove("now"));
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: s.title || "", artist: s.artist || "", album: s.album || "",
        artwork: s.coverArt ? [{ src: cover(s.coverArt, 512), sizes: "512x512" }] : [] });
    }
    api("scrobble", { id: s.id, submission: false }).catch(() => {});
  }
  const next = () => { if (pos < queue.length - 1) { pos++; load(true); } };
  const prev = () => { if (audio.currentTime > 3 || pos === 0) audio.currentTime = 0; else { pos--; load(true); } };
  audio.addEventListener("ended", () => { const s = queue[pos]; if (s) api("scrobble", { id: s.id }).catch(() => {}); next(); });
  audio.addEventListener("play", () => { $("#pp").textContent = "❚❚"; $("#pp").title = "Pause"; });
  audio.addEventListener("pause", () => { $("#pp").textContent = "▶"; $("#pp").title = "Play"; });
  audio.addEventListener("timeupdate", () => {
    const d = audio.duration || (queue[pos] && queue[pos].duration) || 0;
    $("#cur").textContent = time(audio.currentTime); $("#dur").textContent = time(d);
    if (!seeking) $("#seek").value = d ? (audio.currentTime / d) * 1000 : 0;
  });
  let seeking = false;
  const seek = $("#seek");
  seek.addEventListener("input", () => { seeking = true; const d = audio.duration || (queue[pos] && queue[pos].duration) || 0; $("#cur").textContent = time((seek.value / 1000) * d); });
  seek.addEventListener("change", () => { const d = audio.duration || (queue[pos] && queue[pos].duration) || 0; if (d) audio.currentTime = (seek.value / 1000) * d; seeking = false; });
  $("#pp").addEventListener("click", () => (audio.paused ? audio.play() : audio.pause()));
  $("#next").addEventListener("click", next);
  $("#prev").addEventListener("click", prev);
  $("#vol").addEventListener("input", (e) => { audio.volume = e.target.value / 100; });
  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", () => audio.play());
    navigator.mediaSession.setActionHandler("pause", () => audio.pause());
    navigator.mediaSession.setActionHandler("nexttrack", next);
    navigator.mediaSession.setActionHandler("previoustrack", prev);
    navigator.mediaSession.setActionHandler("seekto", (e) => { audio.currentTime = e.seekTime; });
  }
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea")) return;
    if (e.code === "Space") { e.preventDefault(); audio.paused ? audio.play() : audio.pause(); }
  });

  // ── search box ──
  let timer;
  document.querySelector("form.search").addEventListener("submit", (e) => {
    e.preventDefault(); clearTimeout(timer);
    const q = $("#q").value.trim(); location.hash = q ? `search/${encodeURIComponent(q)}` : "";
  });
  $("#q").addEventListener("input", (e) => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    timer = setTimeout(() => { location.hash = q ? `search/${encodeURIComponent(q)}` : ""; }, 350);
  });
  window.addEventListener("hashchange", route);

  fetch("/_cn/api/auth", { credentials: "same-origin" }).then((r) => r.ok ? r.json() : Promise.reject(new Error("not signed in")))
    .then((a) => { auth = a; route(); })
    .catch(() => { location.href = "/_cn/login?next=/_cn/listen"; });
})();
