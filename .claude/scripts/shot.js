#!/usr/bin/env node
/*
 * shot.js - headless-Chrome screenshot / probe driver for this project.
 *
 * WHY THIS EXISTS
 *   The Claude desktop Browser pane is usually HIDDEN in these sessions. A
 *   hidden pane reports a 0x0 window, starves requestAnimationFrame (so Lenis,
 *   GSAP and the marquee freeze) and makes the pane's own screenshot action
 *   time out. ResizeObserver and `resize` events are never delivered either.
 *   This script drives a real, throwaway headless Chrome over the DevTools
 *   Protocol instead, so you can SEE the page at an exact viewport.
 *
 *   No npm install: Node 24 has global fetch() and WebSocket.
 *
 * USAGE
 *   node .claude/scripts/shot.js --url http://localhost:3000/ --out shots/en.png \
 *        --w 1440 --h 900 [--sel "#worldwide"] [--off -40] [--wait 3000] [--full]
 *
 *   node .claude/scripts/shot.js --url http://localhost:3000/ --w 1440 \
 *        --js "document.querySelectorAll('.testimonial-card').length"
 *
 * OPTIONS
 *   --url   <url>    page to open (required)
 *   --out   <path>   PNG output path (created recursively). Omit with --js.
 *   --w     <px>     viewport width  (default 1440)
 *   --h     <px>     viewport height (default 900)
 *   --sel   <css>    scroll this selector to the top before capturing
 *   --off   <px>     extra offset applied to --sel scroll (default 0)
 *   --wait  <ms>     extra settle time after load (default 2500)
 *   --full           full-page capture instead of viewport
 *   --js    <expr>   evaluate an expression (await supported) and PRINT the
 *                    returned value as JSON, prefixed with "--js -> ".
 *   --dpr   <n>      device pixel ratio (default 1)
 *   --mobile         emulate a touch/mobile device
 *   --keep           do not kill Chrome on exit (for manual poking)
 *
 * NOTE: never point this at the user's real Chrome profile - it always spawns
 * its own temporary profile directory. See memory note [[browser-profile]] for
 * when the real profile IS required (that is Chrome-MCP work, not this).
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

// ---------------------------------------------------------------- arg parsing
function parseArgs(argv) {
  const out = { w: 1440, h: 900, wait: 2500, off: 0, dpr: 1 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--full') { out.full = true; continue; }
    if (a === '--mobile') { out.mobile = true; continue; }
    if (a === '--keep') { out.keep = true; continue; }
    if (a.startsWith('--')) { out[a.slice(2)] = argv[++i]; continue; }
  }
  ['w', 'h', 'wait', 'off', 'dpr'].forEach(k => { out[k] = Number(out[k]); });
  return out;
}

const args = parseArgs(process.argv);
if (!args.url) {
  console.error('shot.js: --url is required');
  process.exit(2);
}

const CHROME = process.env.CHROME_PATH
  || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = Number(process.env.SHOT_PORT || 9223);

const sleep = ms => new Promise(r => setTimeout(r, ms));

// --------------------------------------------------------------- CDP plumbing
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('CDP timeout: ' + method));
        }
      }, 60000);
    });
  }
  // Evaluate in the page and return the plain JS value.
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error('page error: ' +
        (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result?.value;
  }
}

async function waitForEndpoint(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return await res.json();
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint never came up on port ' + port);
}

// ----------------------------------------------------------------------- main
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shotjs-'));
  const chromeArgs = [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--hide-scrollbars',
    '--force-device-scale-factor=' + args.dpr,
    `--window-size=${args.w},${args.h}`,
    'about:blank',
  ];

  const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
  let closed = false;
  const kill = () => {
    if (closed || args.keep) return;
    closed = true;
    try { chrome.kill(); } catch { /* already gone */ }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* best effort */ }
  };
  process.on('exit', kill);
  process.on('SIGINT', () => { kill(); process.exit(130); });

  try {
    await waitForEndpoint(PORT);

    // Open a fresh tab we own, and talk to that one.
    const newTab = await (await fetch(
      `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('about:blank')}`,
      { method: 'PUT' }
    )).json();

    const ws = new WebSocket(newTab.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    const cdp = new CDP(ws);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: args.w,
      height: args.h,
      deviceScaleFactor: args.dpr,
      mobile: !!args.mobile,
    });
    if (args.mobile) {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await cdp.send('Emulation.setUserAgentOverride', {
        userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 '
          + '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      });
    }

    // Navigate and wait for the load event.
    const loaded = new Promise(res => {
      const onMsg = ev => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.method === 'Page.loadEventFired') {
          ws.removeEventListener('message', onMsg);
          res();
        }
      };
      ws.addEventListener('message', onMsg);
    });
    await cdp.send('Page.navigate', { url: args.url });
    await Promise.race([loaded, sleep(30000)]);

    // Fonts matter on this site (self-hosted Nohemi) - wait for them.
    try { await cdp.eval('document.fonts.ready.then(() => true)'); } catch { /* ignore */ }
    await sleep(args.wait);

    // Scroll a section into view. Lenis owns desktop scroll here, so ask it
    // first; fall back to window.scrollTo when Lenis is absent (mobile widths).
    if (args.sel) {
      const scrolled = await cdp.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(args.sel)});
        if (!el) return { ok: false, reason: 'selector not found' };
        const y = el.getBoundingClientRect().top + window.scrollY + (${args.off});
        if (window.lenis && typeof window.lenis.scrollTo === 'function') {
          window.lenis.scrollTo(y, { immediate: true });
          return { ok: true, via: 'lenis', y };
        }
        window.scrollTo(0, y);
        return { ok: true, via: 'window', y };
      })()`);
      console.log('--sel ->', JSON.stringify(scrolled));
      await sleep(1200);
    }

    if (args.js) {
      const value = await cdp.eval(`(async () => (${args.js}))()`);
      console.log('--js ->', JSON.stringify(value, null, 2));
    }

    if (args.out) {
      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: !!args.full,
        ...(args.full ? {} : { clip: undefined }),
      });
      const outPath = path.resolve(args.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
      const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
      console.log(`wrote ${outPath} (${kb} KB, ${args.w}x${args.h}${args.full ? ' full-page' : ''})`);
    }

    ws.close();
  } catch (err) {
    console.error('shot.js failed:', err.message);
    kill();
    process.exit(1);
  }
  kill();
  process.exit(0);
})();
