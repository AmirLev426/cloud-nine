// Headless Brave over CDP: sign in to the demo, skin it with the Record shop look, take 2x screenshots.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const S = "/tmp/claude-1000/s/355413167956/scratchpad";
const BASE = "http://127.0.0.1:4640";
const pass = readFileSync(`${S}/demo-run/test-login.txt`, "utf8").match(/pass=(.*)/)[1];
const SKIN = readFileSync(`${S}/skin.css`, "utf8");
mkdirSync(`${S}/shots`, { recursive: true });
const br = spawn("brave", ["--headless=new", "--disable-gpu", `--user-data-dir=${S}/brave-prof`, "--no-first-run",
  "--remote-debugging-port=9335", "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver; for (let i = 0; i < 40 && !ver; i++) { try { ver = await (await fetch("http://127.0.0.1:9335/json/version")).json(); } catch { await sleep(250); } }
const tgt = await (await fetch("http://127.0.0.1:9335/json/new?about:blank", { method: "PUT" })).json();
const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pend = {};
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; } });
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
await cdp("Page.enable"); await cdp("Page.setBypassCSP", { enabled: true });
await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
const size = (w, h, dpr, mobile) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile });
const nav = async (url) => { await cdp("Page.navigate", { url }); await sleep(1800); };
const skin = () => ev(`(async()=>{if(!document.getElementById('cnskin')){const l=document.createElement('link');l.rel='stylesheet';l.href='https://fonts.googleapis.com/css2?family=Caprasimo&family=Atkinson+Hyperlegible:wght@400;700&display=swap';document.head.append(l);const s=document.createElement('style');s.id='cnskin';s.textContent=${JSON.stringify(SKIN)};document.head.append(s);}await new Promise(r=>setTimeout(r,900));await document.fonts.ready;return document.fonts.check('20px Caprasimo')})()`);
const shot = async (name) => { await skin(); await sleep(600); const r = await cdp("Page.captureScreenshot", { format: "png" }); writeFileSync(`${S}/shots/${name}.png`, Buffer.from(r.result.data, "base64")); console.log("shot", name); };
const hash = async (h) => { await ev(`location.hash=${JSON.stringify(h)}`); await sleep(1600); };

await size(1280, 800, 2, false);
await nav(`${BASE}/_cn/login`);
await ev(`document.querySelector('#u').value='admin';document.querySelector('input[type=password]').value=${JSON.stringify(pass)};document.querySelector('form').submit();1`);
await sleep(2000);
await nav(`${BASE}/`); await hash("#library"); await shot("d-library");
await hash("#albums"); await shot("d-albums");
// open ProleteR album and play it
const href = await ev(`[...document.querySelectorAll('a.card-album')].find(a=>/Curses/.test(a.textContent))?.getAttribute('href')`);
console.log("album", href);
await hash(href); await shot("d-album");
await ev(`[...document.querySelectorAll('button')].find(b=>/Play$/.test(b.textContent.trim()))?.click();1`); await sleep(2500);
await ev(`const a=document.querySelector('audio');a&&(a.currentTime=71);1`); await sleep(800);
await shot("d-album-playing");

await hash("#queue"); await shot("d-queue");
await hash("#playlists"); await shot("d-playlists");
await hash("#settings/people"); await shot("d-people");
// phone
await size(390, 844, 3, true); await nav(`${BASE}/`); await hash("#library"); await shot("p-library");
await hash(href); await ev(`[...document.querySelectorAll('button')].find(b=>/Play$/.test(b.textContent.trim()))?.click();1`); await sleep(2000);
await ev(`const a=document.querySelector('audio');a&&(a.currentTime=71);1`); await shot("p-album");

await hash("#playlists"); await shot("p-playlists");
br.kill(); process.exit(0);
