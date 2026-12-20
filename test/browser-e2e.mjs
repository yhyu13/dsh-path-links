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
const WIN_EXE = 'C:\\work\\tool.exe'
const WIN_MISSING = 'C:\\work\\missing.txt'
const FILES = [WIN_A, WIN_APP, WIN_XLSX, WIN_EXE]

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
  '<div id="chat">',
  '<p id="abs">Open ' + WIN_A + ' now</p>',
  '<p id="rel">See src/app.ts:42</p>',
  '<p id="hash">See src/app.ts#L77</p>',
  '<code id="code">' + WIN_XLSX + '</code>',
  '<p id="missing">Open ' + WIN_MISSING + ' now</p>',
  '<p id="url">Visit https://example.com/assets/pic.png now</p>',
  '<p id="exec">Run ' + WIN_EXE + ' now</p>',
  '<p id="interactive"><a id="link" href="#noop">' + WIN_A + '</a></p>',
  '<div id="composer" contenteditable="true">' + WIN_A + '</div>',
  '<button id="chip" class="fileMention_x1" title="' + WIN_A + '">a.txt</button>',
  '</div>',
  '</body></html>',
].join('\n')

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
  await page.evaluate(() => {
    window.__calls = { stat: [], sidebar: [], open: [] }
    window.__ModuleLoader__ = { load(registration) { window.__registration = registration } }
  })
  await page.addScriptTag({ content: clientCode })
  await page.evaluate(({ files, cwd, sid }) => {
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
  }, { files: FILES, cwd: CWD, sid: SID })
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
    assert.equal(status.version, '0.1.0')
    assert.equal(pageErrors.length, 0, pageErrors.join('; '))
    return 'bundle/guard/version=' + status.version
  })

  await check('hover: highlight and pointer only for an existing file', async () => {
    await reset()
    await hoverPath('#abs', WIN_A)
    const info = await overlay()
    assert.equal(info.cursor, 'pointer')
    assert.equal(info.highlight && info.highlight.display, 'block')
    assert.ok(info.highlight && info.highlight.width !== '0px')
    const hoverCalls = await calls()
    assert.ok(hoverCalls.stat.includes(WIN_A), 'host stat confirmed the file')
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

  await check('dispose: removes overlay/listeners so later clicks do nothing', async () => {
    await reset()
    await page.evaluate(() => window.__dispose())
    const status = await page.evaluate(() => ({
      guard: !!window.__dshPathLinksV1,
      layer: !!document.querySelector('[data-dsh-path-links-layer]'),
      cursor: document.body.style.cursor,
    }))
    assert.equal(status.guard, false)
    assert.equal(status.layer, false)
    assert.equal(status.cursor, '')
    await reset()
    await clickPath('#abs', WIN_A)
    await page.waitForTimeout(150)
    const all = await calls()
    assert.equal(all.sidebar.length, 0)
    assert.equal(all.open.length, 0)
    return 'listeners removed; guard/layer cleared'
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
