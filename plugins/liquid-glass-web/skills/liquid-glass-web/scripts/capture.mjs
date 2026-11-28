// capture.mjs - render a glass page in headless Chrome/Edge over the DevTools protocol.
// Part of the liquid-glass-web skill. Node 22+ (built-in fetch and WebSocket), no packages.
//
// Usage: node capture.mjs <page.html> <outDir> [view ...]
//   view = name=WIDTHxHEIGHT[,mobile][?query]
//   e.g. desktop=1440x900   mobile=390x844,mobile   allglass=1440x900?split=0
//   default: desktop=1440x900 mobile=390x844,mobile
//
// The page's folder is served over http://127.0.0.1 so images, video and secure-context
// APIs behave as on a real site (file:// pages cannot hand images to WebGL). The page must
// load glass-engine.js with hooks on (the default): window.__glassMeasure, __glassOff,
// __glassOn and __lgReady. ?measure is added to every view: it freezes animation.
//
// Per view: <name>.png, <name>-notext.png (text transparent, same frame),
// <name>-notext-off.png (refraction off), <name>.json (text and glass boxes); plus views.json.
// Set GLASS_BROWSER to a Chrome/Edge/Chromium executable if none is found.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFile, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';

const [pageArg, outArg, ...viewArgs] = process.argv.slice(2);
if (!pageArg || !outArg) {
  console.error('usage: node capture.mjs <page.html> <outDir> [name=WIDTHxHEIGHT[,mobile][?query] ...]');
  process.exit(2);
}
const PAGE = resolve(pageArg);
if (!existsSync(PAGE)) { console.error(`page not found: ${PAGE}`); process.exit(2); }
const ROOT = dirname(PAGE);
const OUT = resolve(outArg);

const BROWSER = [
  process.env.GLASS_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].filter(Boolean).find(p => existsSync(p));
if (!BROWSER) { console.error('No Chrome, Edge or Chromium found. Set GLASS_BROWSER to its executable.'); process.exit(2); }

const parseView = s => {
  const m = /^([\w-]+)=(\d+)x(\d+)(,mobile)?(?:\?(.*))?$/.exec(s);
  if (!m) throw new Error(`bad view "${s}" (expected name=WIDTHxHEIGHT[,mobile][?query])`);
  return { name: m[1], width: Number(m[2]), height: Number(m[3]), mobile: Boolean(m[4]), query: m[5] || '' };
};
const VIEWS = (viewArgs.length ? viewArgs : ['desktop=1440x900', 'mobile=390x844,mobile']).map(parseView);

/* ---------- a tiny static server for the page's folder ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};
const server = createServer((req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, 'http://local').pathname); } catch { res.writeHead(400); res.end(); return; }
  const file = normalize(join(ROOT, path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403); res.end(); return; }
  readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PAGE_URL = `http://127.0.0.1:${server.address().port}/${encodeURI(basename(PAGE))}`;

/* ---------- DevTools ---------- */
const PORT = 9300 + Math.floor(Math.random() * 600);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pageSocketUrl() {
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  throw new Error('the browser DevTools endpoint did not come up');
}

function connect(url) {
  return new Promise((resolveConn, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const listeners = new Set();
    let nextId = 0;
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      } else if (msg.method) {
        listeners.forEach(fn => fn(msg));
      }
    };
    ws.onerror = () => reject(new Error('WebSocket error'));
    ws.onopen = () => resolveConn({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = ++nextId;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      once(method) {
        return new Promise(res => {
          const fn = m => { if (m.method === method) { listeners.delete(fn); res(m.params); } };
          listeners.add(fn);
        });
      },
      on(fn) { listeners.add(fn); },
      close: () => ws.close(),
    });
  });
}

async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

const settle = `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))))`;

async function shot(cdp, file) {
  await evaluate(cdp, settle);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(file, Buffer.from(data, 'base64'));
}

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'glass-cdp-'));
const browser = spawn(BROWSER, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars',
  'about:blank',
], { stdio: 'ignore' });

let failed = false;
try {
  const cdp = await connect(await pageSocketUrl());
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const errors = [];
  cdp.on(msg => {                                  // the page's own errors and warnings, reported per view
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails || {};
      errors.push((d.exception && d.exception.description) || d.text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      errors.push(`console.${msg.params.type}: ` + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '));
    }
  });
  const manifest = [];
  for (const v of VIEWS) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: v.mobile });
    const loaded = cdp.once('Page.loadEventFired');
    const query = ['measure', v.query].filter(Boolean).join('&');
    await cdp.send('Page.navigate', { url: `${PAGE_URL}?${query}` });
    await loaded;
    const hooked = await evaluate(cdp, `typeof window.__glassMeasure === 'function'`);
    if (!hooked) throw new Error('the page has no window.__glassMeasure: load glass-engine.js and call LiquidGlass.create() (hooks are on by default)');
    await evaluate(cdp, `(document.fonts ? document.fonts.ready : Promise.resolve())
      .then(() => window.__lgReady || null)
      .then(() => new Promise(r => setTimeout(r, 400)))`);
    const data = await evaluate(cdp, 'window.__glassMeasure()');
    const status = await evaluate(cdp, 'window.__lgStatus ? window.__lgStatus() : null');
    await shot(cdp, join(OUT, `${v.name}.png`));
    await evaluate(cdp, `document.documentElement.classList.add('notext')`);
    await shot(cdp, join(OUT, `${v.name}-notext.png`));
    await evaluate(cdp, `window.__glassOff && window.__glassOff()`);
    await shot(cdp, join(OUT, `${v.name}-notext-off.png`));
    await evaluate(cdp, `window.__glassOn && window.__glassOn(); document.documentElement.classList.remove('notext')`);
    writeFileSync(join(OUT, `${v.name}.json`), JSON.stringify({ normal: { ...data, status } }));
    manifest.push({ name: v.name, modes: ['normal'], width: v.width, height: v.height, query });
    const gl = status ? (status.webgl2 ? `WebGL2, ${status.shapes} glass elements${status.error ? ', ERROR: ' + status.error : ''}` : `NO WebGL2 (CSS fallback): ${status.error}`) : 'no status';
    console.log(`captured ${v.name} (${v.width}x${v.height}, viewport ${data.vw}x${data.vh}, fonts ${data.font ? 'ready' : 'NOT ready'}, ${gl})`);
    if (errors.length) console.log('  page errors: ' + errors.splice(0).map(e => String(e).split('\n')[0]).join(' | '));
  }
  writeFileSync(join(OUT, 'views.json'), JSON.stringify({ page: PAGE, views: manifest }, null, 2));
  cdp.close();
} catch (err) {
  failed = true;
  console.error('capture failed:', err.message);
} finally {
  browser.kill();
  server.close();
  await sleep(600);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
