import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const clientCode = fs.readFileSync(path.join(root, 'lib', 'client.js'), 'utf8')

const CWD = 'C:\\work'
const SID = 's1'
const WIN_A = 'C:\\work\\a.txt'
const WIN_APP = 'C:\\work\\src\\app.ts'
const WIN_XLSX = 'C:\\Program Files\\My App\\out.xlsx'
const WIN_SPACES = 'C:\\Program Files\\Git\\LICENSE.txt'
const WIN_EXE = 'C:\\work\\tool.exe'
const WIN_MISSING = 'C:\\work\\missing.txt'
const FILES = [WIN_A, WIN_APP, WIN_XLSX, WIN_SPACES, WIN_EXE]

function findChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  const cache = path.join(base, 'ms-playwright')
  if (!fs.existsSync(cache)) return undefined
  const dirs = fs.readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const dir of dirs) {
    const candidates = [
      path.join(cache, dir, 'chrome-win64', 'chrome.exe'),
      path.join(cache, dir, 'chrome-win', 'chrome.exe'),
      path.join(cache, dir, 'chrome-linux64', 'chrome'),
      path.join(cache, dir, 'chrome-linux', 'chrome'),
      path.join(cache, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
    ]
    for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate
  }
  return undefined
}

const html = [
  '<!doctype html><html><head><meta charset="utf-8"><style>',
  'html,body{margin:0;padding:0;background:#fff;color:#111;font:16px/1.6 system-ui,"Segoe UI","Microsoft YaHei",sans-serif}',
  '#chat{padding:24px 32px;width:1100px}',
  '#chat p,#chat code,#chat div{margin:10px 0}',
  '#chat code{font:15px/1.6 ui-monospace,Consolas,monospace;background:#f2f4f7;padding:2px 4px}',
  '#composer{margin:24px 32px;padding:12px;border:1px solid #bbb;width:620px;min-height:32px}',
  'button.fileMention_x1{border:1px solid #bbb;background:#f5f5f5;padding:4px 8px;font:15px system-ui}',
  '</style></head><body>',
  '<div id="chat" class="_markdown_test">',
  '<p id="abs">Open ' + WIN_A + ' now</p>',
  '<p id="sameLine">see ' + WIN_A + ' and src/app.ts now</p>',
  '<p id="rel">See src/app.ts:42</p>',
  '<p id="hash">See src/app.ts#L77</p>',
  '<code id="code">' + WIN_XLSX + '</code>',
  '<p id="inlineCodeMixed">run <code>' + WIN_A + '</code> then exit</p>',
  '<p id="inlineCodeMissing">run <code>C:\\work\\missing-inline.txt</code> then exit</p>',
  '<p id="inlineCodeCmd">run <code>cd ' + WIN_A + '</code> then exit</p>',
  '<p id="split"><span>C:\\Program</span><span> Files\\Git\\LICENSE.txt</span></p>',
  '<p id="missing">Open ' + WIN_MISSING + ' now</p>',
  '<p id="url">Visit https://example.com/assets/pic.png now</p>',
  '<p id="fileUrl">Open file:///C:/work/a.txt now</p>',
  '<p id="fileMd">Entry [report](file:///C:/Program%20Files/My%20App/out.xlsx) end</p>',
  '<p id="exec">Run ' + WIN_EXE + ' now</p>',
  '<p id="interactive"><a id="link" href="#noop">' + WIN_A + '</a></p>',
  '<p id="mixed">Plain <a id="mixedLink" href="#noop">' + WIN_A + '</a> and <span id="inlineEditable" contenteditable="true">' + WIN_APP + '</span> and ' + WIN_XLSX + '</p>',
  '<p id="bridge">mix C:\\work\\<a id="bridgeLink" href="#noop">zz</a>a.txt end</p>',
  '<div id="composer" contenteditable="true">' + WIN_A + '</div>',
  '<button id="chip" class="fileMention_x1" title="' + WIN_A + '">a.txt</button>',
  '</div>',
  '</body></html>',
].join('\n')

async function installHarness(targetPage, options = {}) {
  let highlightsDisabled = false
  if (options.withoutHighlights) {
    highlightsDisabled = await targetPage.evaluate(() => {
      try {
        Object.defineProperty(window, 'CSS', { value: {}, configurable: true, writable: true })
      } catch (e) {
        try { delete window.CSS.highlights } catch (e2) { /* ignore */ }
        try { Object.defineProperty(window.CSS, 'highlights', { value: undefined, configurable: true }) } catch (e3) { /* ignore */ }
      }
      return !(window.CSS && window.CSS.highlights)
    })
  }
  await targetPage.evaluate(() => {
    window.__calls = { stat: [], sidebar: [], open: [] }
    window.__statSeen = []
    window.__ModuleLoader__ = { load(registration) { window.__registration = registration } }
  })
  await targetPage.addScriptTag({ content: clientCode })
  await targetPage.evaluate(({ files, cwd, sid }) => {
    const existing = new Set(files.map(p => p.replace(/\//g, '\\')))
    const exports = window.__registration.factory(function () { throw new Error('unexpected require') })
    const sessions = {
      list: { getSnapshot: () => ({ byId: { [sid]: { cwd } } }) },
      binding: () => ({ session: { projections: { faceOf: (key) => ({ getSnapshot: () => key === 'workingDirectory' ? cwd : null }) } } }),
    }
    const sidebar = {
      mounted: { getSnapshot: () => sid },
      openResource(address, options) { window.__calls.sidebar.push({ address, options }) },
    }
    const remote = {
      workspaceFiles: {
        async stat(sessionId, p) {
          window.__calls.stat.push({ sessionId, path: p })
          const abs = String(p).replace(/\//g, '\\')
          if (!window.__statSeen.includes(abs)) window.__statSeen.push(abs)
          if (existing.has(abs)) return { ok: true, value: { absolutePath: abs, version: 'v1' } }
          return { ok: false, error: { message: 'not found' } }
        },
      },
      session: {
        async openWorkspacePath(request) {
          window.__calls.open.push(request)
          return { ok: true, value: { opened: true } }
        },
      },
    }
    const ctx = {
      get(name) {
        if (name === 'sessions') return sessions
        if (name === 'sidebarRight') return sidebar
        return undefined
      },
      remote, sessions, sidebar,
      effect(fn) { window.__registeredEffect = fn },
    }
    window.__dispose = exports.apply(ctx)
    window.__resetCalls = () => {
      window.__calls.stat.length = 0
      window.__calls.sidebar.length = 0
      window.__calls.open.length = 0
      const toast = document.querySelector('[data-dsh-path-links-toast]')
      if (toast) toast.style.display = 'none'
    }
    window.__rectOf = (selector, needle) => {
      const host = document.querySelector(selector)
      if (!host) return null
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) {
        const index = node.nodeValue.indexOf(needle)
        if (index < 0) continue
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + needle.length)
        const rect = range.getBoundingClientRect()
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, text: node.nodeValue }
      }
      return null
    }
    window.__overlay = () => {
      const highlight = document.querySelector('[data-dsh-path-links-highlight]')
      const toast = document.querySelector('[data-dsh-path-links-toast]')
      return {
        cursor: document.body.style.cursor,
        highlight: highlight ? { display: highlight.style.display, width: highlight.style.width, height: highlight.style.height } : null,
        toast: toast ? { display: toast.style.display, text: toast.innerText } : null,
        layer: !!document.querySelector('[data-dsh-path-links-layer]'),
      }
    }
    window.__persistentState = () => {
      const css = window.CSS
      const supported = !!(css && css.highlights && typeof css.highlights.has === 'function' && typeof css.highlights.get === 'function')
      const name = 'dsh-path-links-path'
      const has = supported && css.highlights.has(name)
      const styleEl = document.querySelector('style[data-dsh-path-links-style]')
      const ranges = []
      if (has) {
        let list = []
        const highlight = css.highlights.get(name)
        if (highlight) {
          if (typeof highlight.forEach === 'function') {
            highlight.forEach(range => list.push(range))
          } else if (typeof highlight[Symbol.iterator] === 'function') {
            list = Array.from(highlight)
          }
        }
        for (const entry of list) {
          let range = entry
          try { range = entry && typeof entry.cloneRange === 'function' ? entry.cloneRange() : entry } catch (e) { /* keep original */ }
          let text = ''
          try { text = String(range) } catch (e) { /* ignore */ }
          const touches = (selector) => {
            const el = document.querySelector(selector)
            if (!el || !range || typeof range.intersectsNode !== 'function') return false
            try { return range.intersectsNode(el) } catch (e) { return false }
          }
          ranges.push({
            text,
            inMissing: touches('#missing'),
            inUrl: touches('#url'),
            inComposer: touches('#composer'),
            inLink: touches('#link') || touches('#mixedLink'),
            inMixed: touches('#mixed'),
            inBridge: touches('#bridge'),
            inBridgeLink: touches('#bridgeLink'),
            inInlineEditable: touches('#inlineEditable'),
            inChat: touches('#chat'),
          })
        }
      }
      return {
        supported,
        has,
        name,
        count: ranges.length,
        texts: ranges.map(r => r.text),
        ranges,
        style: styleEl ? { present: true, text: styleEl.textContent || '' } : { present: false, text: '' },
      }
    }
  }, { files: FILES, cwd: CWD, sid: SID })
  return { highlightsDisabled }
}

const results = []
async function check(name, fn) {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail: detail || '' })
    console.log('PASS  ' + name + (detail ? ' — ' + detail : ''))
  } catch (error) {
    results.push({ name, ok: false, detail: error && error.message ? error.message : String(error) })
    console.log('FAIL  ' + name + ' — ' + (error && error.message ? error.message : String(error)))
  }
}

let browser
try {
  const executablePath = findChromium()
  browser = await chromium.launch(executablePath ? { headless: true, executablePath } : { headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.setContent(html, { waitUntil: 'load' })
  await installHarness(page)
  const chatHtmlBefore = await page.locator('#chat').innerHTML()

  async function rectOf(selector, needle) {
    const rect = await page.evaluate(({ selector, needle }) => window.__rectOf(selector, needle), { selector, needle })
    assert.ok(rect && rect.width > 0 && rect.height > 0, 'rect found for ' + selector)
    return rect
  }
  async function pointOf(selector, needle) {
    const rect = await rectOf(selector, needle)
    return { x: rect.x + Math.min(rect.width / 2, 100), y: rect.y + rect.height / 2, rect }
  }
  async function reset() {
    await page.evaluate(() => {
      const selection = window.getSelection()
      if (selection) selection.removeAllRanges()
      window.__resetCalls()
    })
    await page.mouse.move(5, 5)
    await page.waitForTimeout(90)
  }
  async function hoverPath(selector, needle) {
    const point = await pointOf(selector, needle)
    await page.mouse.move(point.x, point.y)
    await page.waitForTimeout(180)
    return point
  }
  async function clickPath(selector, needle, options = {}) {
    const point = await pointOf(selector, needle)
    if (options.ctrl) await page.keyboard.down('Control')
    await page.mouse.click(point.x, point.y, { button: options.button || 'left' })
    if (options.ctrl) await page.keyboard.up('Control')
    return point
  }
  async function waitForCall(kind, timeout = 1800) {
    await page.waitForFunction((k) => window.__calls[k].length > 0, kind, { timeout })
    return page.evaluate((k) => window.__calls[k][0], kind)
  }
  async function calls() {
    return page.evaluate(() => ({
      stat: window.__calls.stat.map(x => x.path),
      sidebar: window.__calls.sidebar,
      open: window.__calls.open,
    }))
  }
  async function overlay() {
    return page.evaluate(() => window.__overlay())
  }
  async function persistentState(target = page) {
    return target.evaluate(() => window.__persistentState())
  }
  async function waitForPersistent(predicate, timeout = 3000) {
    const started = Date.now()
    let state = await persistentState()
    while (Date.now() - started < timeout) {
      if (predicate(state)) return state
      await page.waitForTimeout(60)
      state = await persistentState()
    }
    return state
  }

  await check('client bundle registers and applies without page errors', async () => {
    const status = await page.evaluate(() => ({
      bundle: window.__dshPathLinksBundle__ === true,
      guard: !!window.__dshPathLinksV1,
      dispose: typeof window.__dispose === 'function',
      version: window.__dshPathLinksV1 && window.__dshPathLinksV1.version,
    }))
    assert.equal(status.bundle, true)
    assert.equal(status.guard, true)
    assert.equal(status.dispose, true)
    assert.equal(status.version, '0.2.4')
    assert.equal(pageErrors.length, 0, pageErrors.join('; '))
    return 'bundle/guard/version=' + status.version
  })

  await check('persistent decoration: existing paths only; missing, URL and editable skipped; style tag set', async () => {
    const state = await waitForPersistent(s => s && s.supported && s.has && s.texts.includes(WIN_A) && s.texts.includes(WIN_XLSX), 3000)
    const texts = (state && state.texts) || []
    assert.ok(state && state.supported, 'CSS.highlights API should be available in Chromium')
    assert.equal(state.has, true, 'CSS.highlights.has("dsh-path-links-path") should be true; texts=' + JSON.stringify(texts))
    assert.ok(texts.includes(WIN_A), 'expected decoration for ' + WIN_A + '; texts=' + JSON.stringify(texts))
    assert.ok(texts.includes(WIN_XLSX), 'expected decoration for ' + WIN_XLSX + '; texts=' + JSON.stringify(texts))
    assert.ok(state.count >= 2, 'expected at least 2 highlight ranges; count=' + state.count)
    assert.ok(!texts.some(t => t.includes('missing.txt')), 'missing path must not be decorated; texts=' + JSON.stringify(texts))
    assert.ok(!texts.some(t => /https?:\/\//.test(t) || t.includes('example.com')), 'http URL must not be decorated; texts=' + JSON.stringify(texts))
    assert.ok(!state.ranges.some(range => range.inMissing), 'no decoration inside #missing')
    assert.ok(!state.ranges.some(range => range.inUrl), 'no decoration inside #url')
    assert.ok(!state.ranges.some(range => range.inComposer), 'no decoration inside contenteditable #composer')
    assert.equal(state.style.present, true, 'style[data-dsh-path-links-style] should exist')
    assert.ok(state.style.text.includes('dsh-path-links-path'), 'style should target the named highlight; style=' + JSON.stringify(state.style.text))
    const boxes = await page.evaluate(() => document.querySelectorAll('[data-dsh-path-links-decor-box]').length)
    assert.equal(boxes, 0, 'native CSS highlights must be the only visual layer when supported; overlay boxes=' + boxes)
    return 'ranges=' + state.count + ' nativeCssHighlights=true overlayBoxes=' + boxes + ' texts=' + JSON.stringify(texts)
  })

  await check('decoration: link and inline contenteditable text excluded inside a mixed block', async () => {
    const state = await waitForPersistent(s => s && s.has && s.ranges.some(r => r.inMixed), 3000)
    assert.ok(state && state.ranges.some(r => r.inMixed && r.text === WIN_XLSX), 'normal path in a mixed block should still be decorated')
    assert.ok(!state.ranges.some(r => r.inLink), 'no highlight range may touch <a> text')
    assert.ok(!state.ranges.some(r => r.inInlineEditable), 'no highlight range may touch inline contenteditable text')
    return 'mixedRanges=' + state.ranges.filter(r => r.inMixed).length + ' linkTouched=false inlineEditableTouched=false'
  })

  await check('decoration: excluded link inside a path cannot be bridged by a Range', async () => {
    const state = await waitForPersistent(s => s && s.has && s.texts.includes(WIN_XLSX), 3000)
    assert.ok(!state.ranges.some(r => r.inBridgeLink), 'no range may bridge across or touch #bridgeLink')
    return 'bridgeLinkTouched=false'
  })

  await check('decoration: relative path after an absolute path on the same line is decorated', async () => {
    const state = await waitForPersistent(s => s && s.has && s.texts.includes('src/app.ts'), 3000)
    assert.ok(state.texts.includes(WIN_A), 'absolute path should decorate')
    assert.ok(state.texts.includes('src/app.ts'), 'relative path after anchor should decorate; texts=' + JSON.stringify(state.texts))
    return 'texts include absolute + same-line relative'
  })

  await check('hover: highlight and pointer only for an existing file', async () => {
    await reset()
    await hoverPath('#abs', WIN_A)
    const info = await overlay()
    assert.equal(info.cursor, 'pointer')
    assert.equal(info.highlight && info.highlight.display, 'block')
    assert.ok(info.highlight && info.highlight.width !== '0px')
    const hoverCalls = await calls()
    const statSeen = await page.evaluate(p => window.__statSeen.includes(p), WIN_A)
    assert.ok(hoverCalls.stat.includes(WIN_A) || statSeen, 'host stat confirmed the file')
    return 'cursor=pointer highlight=' + info.highlight.width + 'x' + info.highlight.height + ' stat=ok'
  })

  await check('left click: opens existing absolute path in right sidebar', async () => {
    await reset()
    await clickPath('#abs', WIN_A)
    const call = await waitForCall('sidebar')
    assert.equal(call.address, 'dsh-resource://file/session/s1/a.txt')
    assert.equal(call.options, undefined)
    const all = await calls()
    assert.equal(all.open.length, 0)
    return call.address
  })

  await check('Ctrl+click: sends openWorkspacePath and does not open sidebar', async () => {
    await reset()
    await clickPath('#abs', WIN_A, { ctrl: true })
    const call = await waitForCall('open')
    assert.equal(call.path, WIN_A)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    return 'POST openWorkspacePath path=' + call.path
  })

  await check('relative path with :42: resolves and passes line to sidebar', async () => {
    await reset()
    await clickPath('#rel', 'src/app.ts:42')
    const call = await waitForCall('sidebar')
    assert.equal(call.address, 'dsh-resource://file/session/s1/src/app.ts')
    assert.equal(call.options.params.line, 42)
    return call.address + ' line=42'
  })

  await check('relative path with #L77: resolves and passes line to sidebar', async () => {
    await reset()
    await clickPath('#hash', 'src/app.ts#L77')
    const call = await waitForCall('sidebar')
    assert.equal(call.address, 'dsh-resource://file/session/s1/src/app.ts')
    assert.equal(call.options.params.line, 77)
    return call.address + ' line=77'
  })

  await check('inline code path with spaces: full path opens in sidebar', async () => {
    await reset()
    await clickPath('#code', WIN_XLSX)
    const call = await waitForCall('sidebar')
    assert.match(call.address, /C:\/Program%20Files\/My%20App\/out\.xlsx$/)
    return call.address
  })

  await check('inline code inside a larger block uses only the code path as candidate', async () => {
    await reset()
    const point = await hoverPath('#inlineCodeMixed code', WIN_A)
    const info = await overlay()
    assert.equal(info.cursor, 'pointer')
    assert.ok(info.highlight && info.highlight.display === 'block')
    const highlightWidth = parseFloat(info.highlight.width)
    const codeWidth = point.rect.width + 6
    assert.ok(Math.abs(highlightWidth - codeWidth) <= 24, 'highlight should cover code path, not whole block: highlight=' + highlightWidth + ' code=' + codeWidth)
    await reset()
    await clickPath('#inlineCodeMissing code', 'C:\\work\\missing-inline.txt', { ctrl: true })
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-dsh-path-links-toast]')
      return t && t.style.display === 'block' && (t.innerText || '').length > 0
    }, undefined, { timeout: 2500 }).catch(() => {})
    const toast = (await overlay()).toast
    assert.ok(toast && toast.display === 'block', 'missing inline code Ctrl+click should toast')
    assert.ok(toast.text.includes('missing-inline.txt'), 'toast should name the code path, got: ' + toast.text)
    assert.ok(!toast.text.includes('then exit'), 'toast must not include surrounding prose: ' + toast.text)
    return 'hoverWidth=' + highlightWidth.toFixed(1) + ' codeWidth=' + codeWidth.toFixed(1) + ' toast=' + JSON.stringify(toast.text)
  })

  await check('inline code command: clicking the command word never opens the path argument', async () => {
    await reset()
    await clickPath('#inlineCodeCmd code', 'cd')
    await page.waitForTimeout(220)
    const all = await calls()
    assert.equal(all.sidebar.length, 0, 'clicking cd must not open sidebar; calls=' + JSON.stringify(all))
    assert.equal(all.open.length, 0, 'clicking cd must not open default app')
    return 'sidebar=0 open=0 for code command word cd'
  })

  await check('split-node path with space: hover highlights, left click opens sidebar, Ctrl+click opens default app', async () => {
    await reset()
    await hoverPath('#split', 'Files\\Git\\LICENSE.txt')
    const info = await overlay()
    assert.equal(info.cursor, 'pointer', 'hover should show pointer cursor')
    assert.equal(info.highlight && info.highlight.display, 'block', 'hover should show highlight overlay')
    assert.ok(info.highlight && info.highlight.width !== '0px', 'highlight overlay should have width')

    await reset()
    await clickPath('#split', 'Files\\Git\\LICENSE.txt')
    const sidebarCall = await waitForCall('sidebar')
    assert.equal(sidebarCall.address, 'dsh-resource://file/session/s1/C:/Program%20Files/Git/LICENSE.txt')
    assert.equal(sidebarCall.options, undefined)
    let all = await calls()
    assert.equal(all.open.length, 0)

    await reset()
    await clickPath('#split', 'Files\\Git\\LICENSE.txt', { ctrl: true })
    const openCall = await waitForCall('open')
    assert.equal(openCall.path, WIN_SPACES)
    all = await calls()
    assert.equal(all.sidebar.length, 0)
    return 'sidebar=' + sidebarCall.address + ' open=' + openCall.path
  })

  await check('missing path: no highlight and no click action', async () => {
    await reset()
    await hoverPath('#missing', WIN_MISSING)
    const info = await overlay()
    assert.notEqual(info.cursor, 'pointer')
    assert.ok(!info.highlight || info.highlight.display !== 'block')
    await clickPath('#missing', WIN_MISSING)
    await page.waitForTimeout(120)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    return 'cursor=' + (info.cursor || '(default)') + ' calls=0'
  })

  await check('http(s) URL: never treated as a path', async () => {
    await reset()
    await hoverPath('#url', 'https://example.com/assets/pic.png')
    const info = await overlay()
    assert.notEqual(info.cursor, 'pointer')
    await clickPath('#url', 'https://example.com/assets/pic.png', { ctrl: true })
    await page.waitForTimeout(120)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    return 'no highlight, no action'
  })

  await check('editable composer: never intercepted', async () => {
    await reset()
    await hoverPath('#composer', WIN_A)
    const info = await overlay()
    assert.notEqual(info.cursor, 'pointer')
    await clickPath('#composer', WIN_A)
    await clickPath('#composer', WIN_A, { ctrl: true })
    await page.waitForTimeout(120)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    return 'no hover, no click action'
  })

  await check('executable: Ctrl+click blocked with toast; left click still previews', async () => {
    await reset()
    await clickPath('#exec', WIN_EXE, { ctrl: true })
    await page.waitForFunction(() => {
      const toast = document.querySelector('[data-dsh-path-links-toast]')
      return toast && toast.style.display === 'block' && /For safety/.test(toast.innerText || '')
    }, undefined, { timeout: 2000 })
    let all = await calls()
    assert.equal(all.open.length, 0)
    assert.equal(all.sidebar.length, 0)
    const toast = (await overlay()).toast
    await reset()
    await clickPath('#exec', WIN_EXE)
    const call = await waitForCall('sidebar')
    assert.match(call.address, /tool\.exe$/)
    all = await calls()
    assert.equal(all.open.length, 0)
    return 'blocked toast; preview=' + call.address
  })

  await check('host file chip: left click left to host; Ctrl+click opens default app', async () => {
    await reset()
    await clickPath('#chip', 'a.txt')
    await page.waitForTimeout(120)
    let all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    await reset()
    await clickPath('#chip', 'a.txt', { ctrl: true })
    const call = await waitForCall('open')
    assert.equal(call.path, WIN_A)
    all = await calls()
    assert.equal(all.sidebar.length, 0)
    return 'chip ctrl -> openWorkspacePath path=' + call.path
  })

  await check('right click: no plugin action', async () => {
    await reset()
    await clickPath('#abs', WIN_A, { button: 'right' })
    await page.waitForTimeout(140)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    return 'contextmenu untouched'
  })

  await check('text selection: hover is suppressed while text is selected', async () => {
    await reset()
    await page.evaluate((needle) => {
      const host = document.querySelector('#abs')
      const node = host.firstChild
      const index = node.nodeValue.indexOf(needle)
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, index + needle.length)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }, WIN_A)
    await hoverPath('#abs', WIN_A)
    const info = await overlay()
    assert.notEqual(info.cursor, 'pointer')
    assert.ok(!info.highlight || info.highlight.display !== 'block')
    const selected = await page.evaluate(() => String(window.getSelection()))
    assert.equal(selected, WIN_A)
    return 'selection length=' + selected.length + ', no highlight'
  })

  await check('no DOM rewriting: #chat HTML is unchanged after interactions', async () => {
    const after = await page.locator('#chat').innerHTML()
    assert.equal(after, chatHtmlBefore)
    return 'innerHTML identical (' + after.length + ' chars)'
  })

  await check('stress: decoration stat probes are bounded on a large block', async () => {
    const stressPage = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const stressErrors = []
    stressPage.on('pageerror', error => stressErrors.push(error.message))
    let statCount = 0
    let decorated = false
    try {
      const hostileTokens = Array.from({ length: 600 }, (_, i) => 'a/b' + i).join(' ')
      const stressHtml = '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
        '<div id="chat" class="_markdown_test"><p id="stress">' + WIN_A + '</p><p id="hostile">' + hostileTokens + '</p></div></body></html>'
      await stressPage.setContent(stressHtml, { waitUntil: 'load' })
      await installHarness(stressPage)
      const started = Date.now()
      while (Date.now() - started < 3000) {
        const state = await stressPage.evaluate(() => {
          const h = window.CSS && CSS.highlights && CSS.highlights.get('dsh-path-links-path')
          return { stat: window.__calls.stat.length, texts: h ? Array.from(h).map(r => r.toString()) : [] }
        })
        statCount = state.stat
        decorated = state.texts.includes(WIN_A)
        if (decorated) break
        await stressPage.waitForTimeout(100)
      }
      assert.ok(statCount > 0, 'fixture should have triggered at least one stat probe')
      assert.ok(statCount <= 120, 'decoration stat calls must be bounded by DECOR_MAX_STAT_CALLS=120, got ' + statCount)
      assert.ok(decorated, 'the real leading path should still be decorated within the budget')
    } finally {
      await stressPage.close()
    }
    assert.equal(stressErrors.length, 0, stressErrors.join('; '))
    return 'statCalls=' + statCount + ' (budget 120), leading path decorated=' + decorated
  })

  await check('file:// URLs and literal markdown file links work when structured text exposes no anchor', async () => {
    const state = await waitForPersistent(s => s && s.supported && s.texts.some(t => t.includes('file:///C:/work/a.txt')) && s.texts.some(t => t.includes('file:///C:/Program%20Files/My%20App/out.xlsx')), 3000)
    const texts = (state && state.texts) || []
    assert.ok(texts.some(t => t.includes('file:///C:/work/a.txt')), 'bare file URL should decorate; texts=' + JSON.stringify(texts))
    assert.ok(texts.some(t => t.includes('file:///C:/Program%20Files/My%20App/out.xlsx')), 'literal markdown file link should decorate; texts=' + JSON.stringify(texts))
    async function clickText(needle) {
      const rect = await page.evaluate((needle) => {
        const el = document.getElementById(needle === 'fileUrl' ? 'fileUrl' : 'fileMd')
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
        while (n = w.nextNode()) { const i = n.nodeValue.indexOf('file://'); if (i < 0) continue; const m = /file:\/\/[^\s)]+/.exec(n.nodeValue.slice(i)); if (!m) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + m[0].length); const b = Array.from(r.getClientRects()).find(x => x.width > 20); if (b) return { x: b.x, y: b.y, w: b.width, h: b.height }; }
        return null
      }, needle)
      assert.ok(rect, 'rect for ' + needle)
      await page.mouse.click(rect.x + Math.min(30, rect.w / 2), rect.y + rect.h / 2)
      await page.waitForTimeout(300)
    }
    await clickText('fileUrl')
    await page.waitForFunction(() => window.__calls.sidebar.length > 0, undefined, { timeout: 1800 })
    const call1 = await page.evaluate(() => window.__calls.sidebar[0])
    assert.equal(call1.address, 'dsh-resource://file/session/s1/a.txt')
    await clickText('fileMd')
    await page.waitForFunction(() => window.__calls.sidebar.length > 1, undefined, { timeout: 1800 })
    const call2 = await page.evaluate(() => window.__calls.sidebar[1])
    assert.ok(call2.address.includes('Program%20Files/My%20App/out.xlsx'), 'markdown link preview address=' + call2.address)
    await reset()
    return 'bare file URL + markdown file link decorated and opened: ' + call1.address + ' | ' + call2.address
  })

  await check('degradation: missing CSS.highlights does not throw and click still works', async () => {
    const degradePage = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const degradeErrors = []
    let fallbackBoxes = 0
    degradePage.on('pageerror', error => degradeErrors.push(error.message))
    try {
      await degradePage.setContent(html, { waitUntil: 'load' })
      const harness = await installHarness(degradePage, { withoutHighlights: true })
      assert.equal(harness.highlightsDisabled, true, 'CSS.highlights should be absent for the degradation fixture')
      await degradePage.waitForTimeout(150)
      const rect = await degradePage.evaluate(({ selector, needle }) => window.__rectOf(selector, needle), { selector: '#abs', needle: WIN_A })
      assert.ok(rect && rect.width > 0 && rect.height > 0, 'rect found in degraded page')
      await degradePage.mouse.click(rect.x + Math.min(rect.width / 2, 100), rect.y + rect.height / 2)
      await degradePage.waitForFunction(() => window.__calls.sidebar.length > 0, undefined, { timeout: 1800 })
      const call = await degradePage.evaluate(() => window.__calls.sidebar[0])
      assert.equal(call.address, 'dsh-resource://file/session/s1/a.txt')
      const state = await degradePage.evaluate(() => window.__persistentState())
      assert.equal(state.supported, false)
      assert.equal(state.has, false)
      fallbackBoxes = await degradePage.evaluate(() => document.querySelectorAll('[data-dsh-path-links-decor-box]').length)
      assert.ok(fallbackBoxes > 0, 'persistent visual overlay must still render without CSS.highlights; boxes=' + fallbackBoxes)
      const disposed = await degradePage.evaluate(() => {
        window.__dispose()
        return typeof window.__dshPathLinksV1 === 'undefined'
      })
      assert.equal(disposed, true)
    } finally {
      await degradePage.close()
    }
    assert.equal(degradeErrors.length, 0, degradeErrors.join('; '))
    return 'no page errors without CSS.highlights; overlay boxes=' + fallbackBoxes + '; click opened sidebar'
  })

  await check('dispose: removes overlay/listeners and persistent decorations so later clicks do nothing', async () => {
    await reset()
    await page.evaluate(() => window.__dispose())
    await page.waitForTimeout(60)
    const status = await page.evaluate(() => ({
      guard: !!window.__dshPathLinksV1,
      layer: !!document.querySelector('[data-dsh-path-links-layer]'),
      cursor: document.body.style.cursor,
      highlight: !!(window.CSS && window.CSS.highlights && window.CSS.highlights.has('dsh-path-links-path')),
      style: !!document.querySelector('style[data-dsh-path-links-style]'),
      decorBoxes: document.querySelectorAll('[data-dsh-path-links-decor-box]').length,
    }))
    assert.equal(status.guard, false)
    assert.equal(status.layer, false)
    assert.equal(status.cursor, '')
    assert.equal(status.highlight, false, 'CSS.highlights must not contain dsh-path-links-path after dispose')
    assert.equal(status.style, false, 'style[data-dsh-path-links-style] must be removed after dispose')
    assert.equal(status.decorBoxes, 0, 'persistent overlay boxes must be removed with the layer on dispose')
    await reset()
    await clickPath('#abs', WIN_A)
    await page.waitForTimeout(150)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    return 'listeners removed; guard/layer/highlight/style cleared'
  })

  await check('no page errors during the whole run', async () => {
    assert.equal(pageErrors.length, 0, pageErrors.join(' | '))
    return '0 page errors'
  })

  const failed = results.filter(r => !r.ok)
  console.log('\nSUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed' + (failed.length ? ' — ' + failed.length + ' failed' : ''))
  if (failed.length) process.exitCode = 1
} catch (error) {
  console.error('SELF-TEST HARNESS ERROR:', error)
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
}
