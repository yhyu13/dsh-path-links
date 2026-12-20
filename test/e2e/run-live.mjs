// Isolated, real DSH E2E for dsh-path-links v0.2.0.
// Fresh DSH_HOME + temporary profile links this checkout as the plugin.
// Usage: node test/e2e/run-live.mjs [--screenshot path] [--report path]
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(here, '..', '..');
const require = createRequire(path.join(pluginRoot, 'package.json'));
const { chromium } = require('playwright-core');
const pluginRootFwd = pluginRoot.replace(/\\/g, '/');
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8')).version;
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const screenshotPath = path.resolve(arg('--screenshot', path.join(here, 'evidence', 'live-0.2.0.png')));
const reportPath = path.resolve(arg('--report', path.join(here, 'evidence', 'live-report.json')));

const DSH_CLI = process.env.DSH_CLI || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd');
function findChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const cache = path.join(base, 'ms-playwright');
  if (!fs.existsSync(cache)) return undefined;
  const dirs = fs.readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const dir of dirs) for (const sub of ['chrome-win64', 'chrome-win', 'chrome-linux64', 'chrome-linux']) {
    const c = path.join(cache, dir, sub, sub.startsWith('chrome-win') ? 'chrome.exe' : 'chrome');
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
  });
}
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: detail || '' }); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' — ' + detail : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const README = path.join(pluginRoot, 'README.md');
const SPACE = 'C:\\Program Files\\Git\\LICENSE.txt';
const CN = 'C:\\Git-repo-my\\个人成长\\deepseek-harness\\cases\\GC69ks1\\pkg-server-github\\package.json';
const LINE = path.join(pluginRoot, 'test', 'path-links.test.mjs') + ':42';

let tmpRoot = '';
let child = null;
let browser = null;
let report = null;
try {
  if (!fs.existsSync(DSH_CLI)) throw new Error('DSH CLI not found: ' + DSH_CLI + ' (set DSH_CLI)');
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-path-links-e2e-'));
  const home = path.join(tmpRoot, 'home');
  const profileDir = path.join(home, 'profiles', 'pathlinks-e2e');
  const modulesDir = path.join(profileDir, 'node_modules');
  fs.mkdirSync(modulesDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-pathlinks-e2e',
    private: true,
    dependencies: { 'dsh-path-links': 'link:' + pluginRootFwd },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-path-links'] } },
  }, null, 2) + '\n');
  fs.symlinkSync(pluginRoot, path.join(modulesDir, 'dsh-path-links'), process.platform === 'win32' ? 'junction' : 'dir');
  const port = await freePort();
  const dshArgs = ['--profile', 'pathlinks-e2e', '--no-open', '--host', '127.0.0.1', '--port', String(port)];
  const command = '"' + DSH_CLI + '" ' + dshArgs.map(a => /\s/.test(a) ? '"' + a + '"' : a).join(' ');
  child = spawn(process.platform === 'win32' ? 'cmd.exe' : DSH_CLI, process.platform === 'win32' ? ['/d', '/c', command] : dshArgs, {
    cwd: pluginRoot,
    env: { ...process.env, DSH_HOME: home, DEEPSEEK_API_KEY: 'sk-dummy-path-links-e2e' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments: process.platform === 'win32',
  });
  let output = '';
  child.stdout.on('data', d => { output += String(d); });
  child.stderr.on('data', d => { output += String(d); });
  let url = null;
  for (let i = 0; i < 120 && !url; i++) {
    const m = output.match(/https?:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/);
    if (m) url = m[0];
    else await sleep(250);
  }
  if (!url) throw new Error('DSH did not print an authenticated URL in time. Output tail: ' + output.slice(-1200));
  console.log('DSH URL ready on port ' + port);

  browser = await chromium.launch({ headless: true, executablePath: findChromium() });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  const intercepted = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.route('**/*', route => {
    const req = route.request();
    if (req.url().includes('openWorkspacePath')) {
      let body = null;
      try { body = req.postDataJSON(); } catch (e) { body = req.postData(); }
      intercepted.push({ url: req.url(), body });
      return route.abort('failed');
    }
    return route.continue();
  });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(3000);
  for (const label of ['继续', '开始', '知道了', '跳过']) {
    const b = page.getByRole('button', { name: label });
    if (await b.count()) { try { await b.first().click({ timeout: 1000 }); await sleep(300); } catch (e) {} }
  }
  const loaded = await page.evaluate(() => ({ bundle: !!window.__dshPathLinksBundle__, guard: !!window.__dshPathLinksV1, version: window.__dshPathLinksV1 && window.__dshPathLinksV1.version }));
  check('isolated real DSH loads current plugin bundle', loaded.bundle && loaded.guard && loaded.version === PLUGIN_VERSION, JSON.stringify(loaded) + ' expected=' + PLUGIN_VERSION);

  const composer = page.locator('[contenteditable="true"]').first();
  await composer.click();
  await page.keyboard.insertText('v0.2 真实路径验证');
  const lines = ['普通路径：' + README, '空格路径：' + SPACE, '中文长路径：' + CN, '带行号路径：' + LINE];
  for (const line of lines) { await page.keyboard.press('Shift+Enter'); await page.keyboard.insertText(line); }
  await page.keyboard.press('Enter');
  await page.waitForFunction(n => (document.body.innerText || '').includes(n), README, { timeout: 15000 });
  await sleep(1200);
  const beforeHtml = await page.evaluate((needle) => {
    const el = [...document.querySelectorAll('[class*="_bubble_"], [class*="_markdown_"]')].find(e => (e.innerText || '').includes(needle));
    return el ? el.innerHTML : null;
  }, README);
  check('message with four real paths rendered', !!beforeHtml, beforeHtml ? 'bubble html captured' : 'bubble not found');

  // Measure the actual rendered message DOM. This does not assume the host
  // splits or does not split the path; it records the observed shape so the
  // root-cause assumption (F2/Q1) is evidence, not folklore.
  const realMessageDom = await page.evaluate((target) => {
    const findText = (needle) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) if (n.nodeValue && n.nodeValue.includes(needle)) return n;
      return null;
    };
    const labelNode = findText('空格路径：');
    let bubble = labelNode ? labelNode.parentElement : null;
    while (bubble && !(bubble.matches && bubble.matches('[class*="_bubble_"], [class*="_markdown_"]'))) bubble = bubble.parentElement;
    if (!bubble) return { found: false, reason: 'bubble not found' };
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    const full = nodes.map(x => x.nodeValue).join('');
    const start = full.indexOf(target);
    if (start < 0) return { found: false, reason: 'path not found in bubble text', nodes: nodes.length };
    const end = start + target.length;
    let cursor = 0;
    const overlapping = [];
    const blocks = new Set();
    for (const node of nodes) {
      const len = node.nodeValue.length;
      const ns = cursor;
      const ne = cursor + len;
      if (ne > start && ns < end) {
        overlapping.push({ text: node.nodeValue, tag: node.parentElement && node.parentElement.tagName, cls: node.parentElement && node.parentElement.className });
        let el = node.parentElement;
        while (el && !/^(P|DIV|LI|PRE|BLOCKQUOTE|TD|TH|H[1-6])$/.test(el.tagName)) el = el.parentElement;
        if (el) blocks.add(el);
      }
      cursor = ne;
    }
    return { found: true, nodeCount: overlapping.length, sameBlock: blocks.size === 1, blockCount: blocks.size, nodes: overlapping.map(x => x.text) };
  }, SPACE);
  check('real DSH message DOM measured for space path', !!realMessageDom.found && realMessageDom.nodeCount >= 1, JSON.stringify(realMessageDom));

  const decor = await page.evaluate(() => {
    const h = window.CSS && CSS.highlights && CSS.highlights.get('dsh-path-links-path');
    return { has: !!(window.CSS && CSS.highlights && CSS.highlights.has('dsh-path-links-path')), style: !!document.querySelector('[data-dsh-path-links-style]'), ranges: h ? Array.from(h).map(r => r.toString()) : [], boxes: document.querySelectorAll('[data-dsh-path-links-decor-box]').length };
  });
  check('persistent decoration exists in real DSH', decor.has && decor.style && decor.ranges.length >= 4 && decor.boxes >= 4, JSON.stringify({ has: decor.has, style: decor.style, count: decor.ranges.length, boxes: decor.boxes, texts: decor.ranges }));
  const expected = [README, SPACE, CN, LINE];
  check('decorated ranges include all four full paths', expected.every(p => decor.ranges.includes(p)), JSON.stringify(decor.ranges));

  async function pointFor(needle, labelText) {
    return page.evaluate(({ needle, labelText }) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if (!n.nodeValue.includes(labelText || needle) || !n.nodeValue.includes(needle)) continue;
        const i = n.nodeValue.indexOf(needle);
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + needle.length);
        const rects = Array.from(range.getClientRects()).filter(b => b.width > 0 && b.height > 0 && b.x > 300);
        if (!rects.length) continue;
        const r = rects[0];
        return { x: r.x + Math.min(24, r.width / 2), y: r.y + r.height / 2, lines: rects.length };
      }
      return null;
    }, { needle, labelText });
  }
  const readmePoint = await pointFor(README, '普通路径：');
  await page.mouse.move(readmePoint.x, readmePoint.y);
  await sleep(500);
  const hover = await page.evaluate(() => { const h = document.querySelector('[data-dsh-path-links-highlight]'); return { cursor: document.body.style.cursor, display: h && h.style.display }; });
  check('hover still highlights in real DSH', hover.cursor === 'pointer' && hover.display === 'block', JSON.stringify(hover));
  await page.mouse.click(readmePoint.x, readmePoint.y);
  await page.waitForFunction(() => (document.body.innerText || '').includes('Clickable file paths in DeepSeek Harness. No prompt changes'), undefined, { timeout: 7000 }).catch(() => {});
  await sleep(700);
  const preview = await page.evaluate(() => (document.body.innerText || '').includes('Clickable file paths in DeepSeek Harness. No prompt changes'));
  check('left click README opens right sidebar preview', preview, preview ? 'README preview visible' : 'preview not found');

  const spacePoint = await pointFor(SPACE, '空格路径：');
  await page.mouse.move(spacePoint.x, spacePoint.y);
  await sleep(200);
  await page.keyboard.down('Control');
  await page.mouse.click(spacePoint.x, spacePoint.y);
  await page.keyboard.up('Control');
  await sleep(900);
  const openReq = intercepted.find(x => x.url.includes('openWorkspacePath'));
  let gotPath = null;
  if (openReq && openReq.body) {
    const b = openReq.body;
    gotPath = b && b.payload && b.payload.args && b.payload.args.request && b.payload.args.request.path;
  }
  check('Ctrl+click space path sends exact openWorkspacePath', gotPath === SPACE, gotPath ? gotPath : 'request not captured');

  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
  await page.screenshot({ path: screenshotPath });
  const afterHtml = await page.evaluate((needle) => {
    const el = [...document.querySelectorAll('[class*="_bubble_"], [class*="_markdown_"]')].find(e => (e.innerText || '').includes(needle));
    return el ? el.innerHTML : null;
  }, README);
  check('plugin did not rewrite message DOM', beforeHtml !== null && beforeHtml === afterHtml, beforeHtml === afterHtml ? 'innerHTML identical' : 'innerHTML changed');

  // Extra proof inside the real DSH page: inject a split inline-node
  // chat block (same shape as the DS Bot/PersonaMode risk) and verify it is
  // decorated, hovered and clicked through the real host services.
  await page.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'dsh-path-links-live-split';
    host.className = '_markdown_live_split';
    host.style.cssText = 'position:fixed;top:12px;left:20px;z-index:2147482000;padding:8px 12px;border:1px dashed #999;font:14px/1.6 system-ui;background:#fff;color:#111;';
    host.innerHTML = '<p>live split: <span>C:\\Program</span><span> Files\\Git\\LICENSE.txt</span></p>';
    document.body.appendChild(host);
  });
  await page.waitForFunction(() => {
    const h = window.CSS && CSS.highlights && CSS.highlights.get('dsh-path-links-path');
    return !!h && Array.from(h).filter(r => r.toString() === 'C:\\Program Files\\Git\\LICENSE.txt').length >= 2;
  }, undefined, { timeout: 6000 }).catch(() => {});
  const splitLive = await page.evaluate(() => {
    const h = window.CSS && CSS.highlights && CSS.highlights.get('dsh-path-links-path');
    const ranges = h ? Array.from(h).map(r => r.toString()) : [];
    const host = document.getElementById('dsh-path-links-live-split');
    const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const i = n.nodeValue.indexOf('Files');
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i); r.setEnd(n, i + 5);
      const b = r.getBoundingClientRect();
      return { count: ranges.filter(x => x === 'C:\\Program Files\\Git\\LICENSE.txt').length, x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }
    return null;
  });
  check('real DSH page: injected split-node path gets persistent decoration', !!splitLive && splitLive.count >= 2, JSON.stringify(splitLive));
  if (splitLive) {
    await page.mouse.move(splitLive.x, splitLive.y);
    await sleep(500);
    const splitHover = await page.evaluate(() => { const h = document.querySelector('[data-dsh-path-links-highlight]'); return { cursor: document.body.style.cursor, display: h && h.style.display }; });
    await page.mouse.click(splitLive.x, splitLive.y);
    await sleep(900);
    const splitPreview = await page.evaluate(() => (document.body.innerText || '').includes('GNU GENERAL PUBLIC LICENSE'));
    check('real DSH page: split-node path hover + left click opens LICENSE preview', splitHover.cursor === 'pointer' && splitHover.display === 'block' && splitPreview, JSON.stringify({ hover: splitHover, preview: splitPreview }));
  }

  const disposeResult = await page.evaluate(() => {
    try { window.__dshPathLinksV1.dispose(); } catch (e) { return { error: String(e) }; }
    return { guard: !!window.__dshPathLinksV1, highlight: !!(window.CSS && CSS.highlights && CSS.highlights.has('dsh-path-links-path')), style: !!document.querySelector('[data-dsh-path-links-style]'), layer: !!document.querySelector('[data-dsh-path-links-layer]') };
  });
  check('dispose clears highlights, style and layer in real DSH', !disposeResult.error && !disposeResult.guard && !disposeResult.highlight && !disposeResult.style && !disposeResult.layer, JSON.stringify(disposeResult));
  check('no page errors during live E2E', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ') || '0 errors');

  const failed = results.filter(r => !r.ok);
  report = { when: new Date().toISOString(), mode: 'isolated real DSH', dshVersion: process.env.DSH_E2E_VERSION || '0.2.2-rc.5', port, pluginVersion: loaded.version, realMessageDom, total: results.length, passed: results.length - failed.length, failed: failed.length, results, screenshot: screenshotPath };
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
  console.log('\nLIVE SUMMARY ' + report.passed + '/' + report.total + ' passed' + (failed.length ? ' — ' + failed.length + ' failed' : ''));
  if (failed.length) process.exitCode = 1;
} catch (e) {
  console.error('LIVE E2E HARNESS ERROR:', e && e.stack ? e.stack : e);
  process.exitCode = 1;
} finally {
  try { if (browser) await browser.close(); } catch (e) {}
  try {
    if (child && child.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGTERM');
    }
  } catch (e) {}
  await sleep(500);
  try { if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) {}
}
