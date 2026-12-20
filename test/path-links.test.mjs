import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { parseHTML } from 'linkedom'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const clientCode = fs.readFileSync(path.join(root, 'lib', 'client.js'), 'utf8')
const CWD = 'C:\\work'
const SID = 's1'

function loadClient() {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>')
  // linkedom windows share expando properties across parseHTML calls
  delete window.__dshPathLinksBundle__
  delete window.__dshPathLinksV1
  let factory
  window.__ModuleLoader__ = {
    load(registration) { factory = registration.factory },
  }
  const sandbox = {
    window, document, console, setTimeout, clearTimeout, AbortController,
    Map, Set, Promise, Date, Math, String, Number, Array, Object, RegExp, Error,
    URL, encodeURIComponent, decodeURIComponent,
  }
  vm.createContext(sandbox)
  vm.runInContext(clientCode, sandbox, { filename: 'client.js' })
  assert.equal(typeof factory, 'function', 'bundle registered a factory')
  const exports = factory((specifier) => {
    throw new Error('unexpected require: ' + specifier)
  })
  return { exports, window, document }
}

function normalize(p) {
  return String(p).replace(/\//g, '\\')
}

function setup(files, options = {}) {
  const { exports, window, document } = loadClient()
  const cwd = options.cwd ?? CWD
  const workingDirectory = options.workingDirectory === undefined ? cwd : options.workingDirectory
  const existing = new Set([...files].map(normalize))
  const calls = { stat: [], sidebar: [], open: [] }
  const sessions = {
    list: { getSnapshot: () => ({ byId: { [SID]: { cwd } } }) },
    binding: () => ({
      session: {
        projections: {
          faceOf: (key) => ({ getSnapshot: () => (key === 'workingDirectory' ? workingDirectory : null) }),
        },
      },
    }),
  }
  const sidebar = {
    mounted: { getSnapshot: () => SID },
    openResource(address, options) { calls.sidebar.push({ address, options }) },
  }
  const remote = {
    workspaceFiles: {
      async stat(sessionId, p) {
        calls.stat.push({ sessionId, path: p })
        const abs = normalize(p)
        if (existing.has(abs)) {
          return { ok: true, value: { absolutePath: abs, version: 'v1', bytes: 1 } }
        }
        return { ok: false, error: { message: 'not found' } }
      },
    },
    session: {
      async openWorkspacePath(request) {
        calls.open.push(request)
        return { ok: true, value: { opened: true } }
      },
    },
  }
  const effects = []
  const ctx = {
    get(name) {
      if (name === 'sessions') return sessions
      if (name === 'sidebarRight') return sidebar
      return undefined
    },
    remote, sessions, sidebar,
    effect(fn) { effects.push(fn) },
  }
  if (options.markdownHost) {
    const chat = document.createElement('div')
    chat.setAttribute('id', 'chat')
    chat.setAttribute('class', '_markdown_test')
    document.body.appendChild(chat)
  }
  const dispose = exports.apply(ctx)
  assert.equal(typeof dispose, 'function')
  window.getSelection = () => ({ toString: () => options.selection || '' })
  document.elementFromPoint = () => null
  return { exports, window, document, calls, dispose, ctx }
}

function addText(document, text, tag = 'p') {
  const host = document.querySelector('#chat') || (() => {
    const el = document.createElement('div')
    el.id = 'chat'
    document.body.appendChild(el)
    return el
  })()
  const el = document.createElement(tag)
  const node = document.createTextNode(text)
  el.appendChild(node)
  host.appendChild(el)
  return { el, node, text }
}

function attachCaret(window, document, node, offset) {
  window.getSelection = () => ({ toString: () => '' })
  document.caretRangeFromPoint = () => ({ startContainer: node, startOffset: offset })
  document.createRange = () => ({
    setStart() {}, setEnd() {},
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 140, bottom: 28, width: 130, height: 18 }),
  })
  document.elementFromPoint = () => node.parentElement
}

function fire(window, el, type, props = {}) {
  const ev = new window.Event(type, { bubbles: true, cancelable: true })
  Object.assign(ev, {
    button: 0, buttons: 0, clientX: 50, clientY: 20,
    ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
  }, props)
  el.dispatchEvent(ev)
  return ev
}

function click(window, el, props = {}) {
  fire(window, el, 'mousedown', props)
  return fire(window, el, 'click', props)
}

async function waitFor(predicate, timeoutMs = 800) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  return predicate()
}

test('pure: Windows absolute path with spaces and trailing prose yields the path candidate', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  const text = 'see C:\\Program Files\\My App\\out.xlsx now'
  const offset = text.indexOf('My App') + 2
  const candidates = api.extractCandidates(text, offset, false)
  assert.ok(candidates.some(c => c.raw === 'C:\\Program Files\\My App\\out.xlsx'), JSON.stringify(candidates))
  assert.equal(candidates[0].raw, 'C:\\Program Files\\My App\\out.xlsx now')
  assert.ok(!api.looksPathLike('https://example.com/a.png'))
})

test('pure: POSIX, relative, bare filename, quotes and trailing punctuation', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  const posix = 'open /home/me/note.md.'
  let c = api.extractCandidates(posix, 12, false)
  assert.ok(c.some(x => x.raw === '/home/me/note.md'), JSON.stringify(c))

  const rel = 'edit src/app.ts, please'
  c = api.extractCandidates(rel, 8, false)
  assert.ok(c.some(x => x.raw === 'src/app.ts'), JSON.stringify(c))

  const bare = 'read "README.md"。'
  c = api.extractCandidates(bare, 8, false)
  assert.ok(c.some(x => x.raw === 'README.md'), JSON.stringify(c))

  assert.equal(api.cleanRaw('  "C:\\a\\b.txt",  '), 'C:\\a\\b.txt')
})

test('pure: inline code path with spaces is the first candidate', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  const text = 'C:\\Program Files\\My App\\out.xlsx'
  const c = api.extractCandidates(text, 4, true)
  assert.equal(c[0].raw, text)
  assert.equal(c[0].start, 0)
  assert.equal(c[0].end, text.length)
})

test('pure: URLs never produce path candidates', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  const text = 'open https://example.com/assets/picture.png now'
  for (let i = 8; i < 45; i += 3) {
    const c = api.extractCandidates(text, i, false)
    assert.ok(c.every(x => !x.raw.includes('example.com')), JSON.stringify({ i, c }))
  }
})

test('pure: relative line suffix resolves to a host path with line number', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  const variants = api.buildLookupVariants(['C:\\work'], 'src\\app.ts:42')
  assert.ok(variants.some(v => v.path === 'C:\\work\\src\\app.ts' && v.line === 42), JSON.stringify(variants))
  assert.ok(api.isRiskyExecutable('C:\\tmp\\run.BAT'))
  assert.equal(api.isRiskyExecutable('C:\\tmp\\report.xlsx'), false)
})

test('pure: executable guard covers trailing dot/space, ADS and script extensions', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  for (const p of [
    'C:\\tmp\\run.BAT ',
    'C:\\tmp\\run.BAT.',
    'C:\\tmp\\run.BAT::$DATA',
    'C:\\tmp\\run.bat:stream',
    'C:\\tmp\\evil.hta',
    'C:\\tmp\\tool.py',
    'C:\\tmp\\run.sh',
    'C:\\tmp\\a.psd1',
    'C:\\tmp\\s.pif',
    'C:\\tmp\\s.scf',
    'C:\\tmp\\s.application',
  ]) assert.ok(api.isRiskyExecutable(p), p)
  for (const p of ['C:\\tmp\\report.xlsx', 'C:\\tmp\\notes.md', 'C:\\tmp\\archive.tar.gz']) {
    assert.equal(api.isRiskyExecutable(p), false, p)
  }
})

function withDisplayClient(fn) {
  const loaded = loadClient()
  const styleOf = (el) => {
    const tag = String((el && el.tagName) || '').toUpperCase()
    const inline = ['SPAN', 'A', 'CODE', 'STRONG', 'EM', 'B', 'I'].includes(tag)
    return { display: inline ? 'inline' : 'block' }
  }
  // Override only this document's defaultView (computedDisplay reads
  // el.ownerDocument.defaultView), never the linkedom window expando that is
  // shared across parseHTML calls. Restore the original descriptor afterwards.
  const doc = loaded.document
  const hadOwn = Object.prototype.hasOwnProperty.call(doc, 'defaultView')
  const previous = Object.getOwnPropertyDescriptor(doc, 'defaultView')
  Object.defineProperty(doc, 'defaultView', { configurable: true, value: { getComputedStyle: styleOf } })
  try {
    return fn(loaded, loaded.exports.__internals, doc)
  } finally {
    try {
      if (hadOwn && previous) Object.defineProperty(doc, 'defaultView', previous)
      else delete doc.defaultView
    } catch (e) { /* ignore */ }
  }
}

test('model: block model joins split spans and maps offsets to a DOM Range', () => {
  withDisplayClient(({ document }, api) => {
    const host = document.createElement('div')
    host.id = 'chat'
    host.className = '_markdown_test'
    const p = document.createElement('p')
    const s1 = document.createElement('span')
    s1.textContent = 'C:\\Program'
    const s2 = document.createElement('span')
    s2.textContent = ' Files\\Git\\LICENSE.txt'
    p.appendChild(s1)
    p.appendChild(s2)
    host.appendChild(p)
    document.body.appendChild(host)

    assert.equal(api.nearestBlock(s2), p)
    const model = api.buildBlockModel(p)
    assert.ok(model, 'model should be built')
    assert.equal(model.text, 'C:\\Program Files\\Git\\LICENSE.txt')
    assert.equal(api.modelOffsetFor(model, s2.firstChild, 0), 'C:\\Program'.length)
    const located = api.locateModelOffset(model, model.text.length)
    assert.equal(located.node, s2.firstChild)
    assert.equal(located.offset, s2.firstChild.nodeValue.length)
    const captured = {}
    const originalCreateRange = document.createRange
    document.createRange = () => ({
      setStart(node, offset) { captured.startNode = node; captured.startOffset = offset },
      setEnd(node, offset) { captured.endNode = node; captured.endOffset = offset },
    })
    try {
      const range = api.rangeForModel(model, 0, model.text.length)
      assert.ok(range, 'range should be built')
      assert.equal(captured.startNode, s1.firstChild)
      assert.equal(captured.startOffset, 0)
      assert.equal(captured.endNode, s2.firstChild)
      assert.equal(captured.endOffset, s2.firstChild.nodeValue.length)
    } finally {
      document.createRange = originalCreateRange
    }
    const fromNode = api.modelForTextNode(s2.firstChild)
    assert.ok(fromNode && fromNode.text === model.text)
  })
})

test('model: interactive/editable text is excluded from a mixed block model', () => {
  withDisplayClient(({ document }, api) => {
    const p = document.createElement('p')
    p.innerHTML = 'A <a href="#x">C:\\work\\a.txt</a> B <span contenteditable="true">C:\\work\\b.txt</span> C C:\\work\\c.txt'
    document.body.appendChild(p)
    const model = api.buildBlockModel(p)
    assert.ok(model)
    assert.ok(!model.text.includes('a.txt'), 'link text must not enter model: ' + model.text)
    assert.ok(!model.text.includes('b.txt'), 'inline editable text must not enter model: ' + model.text)
    assert.ok(model.text.includes('c.txt'), 'plain path must remain: ' + model.text)
    const link = p.querySelector('a')
    const editable = p.querySelector('span[contenteditable="true"]')
    assert.equal(api.isExcludedInlineTextNode(link.firstChild), true)
    assert.equal(api.isExcludedInlineTextNode(editable.firstChild), true)
    const bridge = document.createElement('p')
    bridge.innerHTML = 'mix C:\\work\\<a href="#y">zz</a>a.txt end'
    document.body.appendChild(bridge)
    const bridgeModel = api.buildBlockModel(bridge)
    assert.ok(bridgeModel, 'bridge model should exist')
    assert.ok(!bridgeModel.text.includes('C:\\work\\a.txt'), 'excluded node must break the path: ' + JSON.stringify(bridgeModel.text))
    assert.ok(bridgeModel.text.includes('\na.txt') && !bridgeModel.text.includes('C:\\work\\a.txt'), 'gap barrier newline expected: ' + JSON.stringify(bridgeModel.text))
  })
})

test('model: block text above 8192 characters falls back to null', () => {
  withDisplayClient(({ document }, api) => {
    const p = document.createElement('p')
    p.textContent = 'x'.repeat(8193)
    document.body.appendChild(p)
    assert.equal(api.buildBlockModel(p), null)
  })
})

test('pure: fileAddressFor matches the host resource address grammar', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  assert.equal(api.fileAddressFor(SID, CWD, 'C:\\work\\src\\app.ts'), 'dsh-resource://file/session/s1/src/app.ts')
  assert.equal(api.fileAddressFor(SID, CWD, 'src\\app.ts'), 'dsh-resource://file/session/s1/src/app.ts')
  assert.equal(api.fileAddressFor(SID, CWD, 'C:\\other\\x.txt'), 'dsh-resource://file/session/s1/C:/other/x.txt')
  assert.equal(api.resolveWorkspacePath('C:\\work', './src\\app.ts'), 'C:\\work\\src\\app.ts')
})

test('click: left click opens an existing absolute path in the right sidebar', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.equal(s.calls.sidebar.length, 1)
  assert.equal(s.calls.sidebar[0].address, 'dsh-resource://file/session/s1/a.txt')
  assert.equal(s.calls.sidebar[0].options, undefined)
  assert.equal(s.calls.open.length, 0)
})

test('click: Ctrl+click opens an existing absolute path with the default app', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  const ev = click(s.window, el, { ctrlKey: true })
  assert.equal(ev.defaultPrevented, true)
  assert.ok(await waitFor(() => s.calls.open.length > 0), 'default app opened')
  assert.equal(s.calls.open[0].path, 'C:\\work\\a.txt')
  assert.equal(s.calls.sidebar.length, 0)
})

test('click: relative path with :line passes the line to the sidebar preview', async () => {
  const s = setup(['C:\\work\\src\\app.ts'])
  const { el, node } = addText(s.document, 'See src/app.ts:42')
  attachCaret(s.window, s.document, node, 8)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.equal(s.calls.sidebar[0].address, 'dsh-resource://file/session/s1/src/app.ts')
  assert.equal(s.calls.sidebar[0].options.params.line, 42)
})

test('click: inline code with spaces opens the whole path', async () => {
  const s = setup(['C:\\Program Files\\My App\\out.xlsx'])
  const { el, node } = addText(s.document, 'C:\\Program Files\\My App\\out.xlsx', 'code')
  attachCaret(s.window, s.document, node, 5)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.match(s.calls.sidebar[0].address, /C:\/Program%20Files\/My%20App\/out\.xlsx$/)
})

test('click: text in an editable composer is never intercepted', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'C:\\work\\a.txt', 'div')
  el.setAttribute('contenteditable', 'true')
  attachCaret(s.window, s.document, node, 4)
  click(s.window, el)
  click(s.window, el, { ctrlKey: true })
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)
})

test('click: missing paths and URLs do nothing', async () => {
  const s = setup([])
  const { el, node } = addText(s.document, 'Open C:\\work\\missing.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\missing.txt'.length)
  click(s.window, el)
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)

  const url = addText(s.document, 'https://example.com/picture.png')
  attachCaret(s.window, s.document, url.node, 12)
  click(s.window, url.el, { ctrlKey: true })
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)
})

test('click: host file chip keeps left click and opens default app on Ctrl+click', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const host = s.document.createElement('div')
  const chip = s.document.createElement('button')
  chip.setAttribute('class', 'fileMention_x1')
  chip.setAttribute('title', 'C:\\work\\a.txt')
  chip.textContent = 'a.txt'
  host.appendChild(chip)
  s.document.body.appendChild(host)

  click(s.window, chip)
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(s.calls.sidebar.length, 0, 'left click is left to the host chip')
  assert.equal(s.calls.open.length, 0)

  click(s.window, chip, { ctrlKey: true })
  assert.ok(await waitFor(() => s.calls.open.length === 1), 'default app opened from chip')
  assert.equal(s.calls.open[0].path, 'C:\\work\\a.txt')
  assert.equal(s.calls.sidebar.length, 0)
})

test('click: executable files are not opened by the default app', async () => {
  const s = setup(['C:\\work\\tool.exe'])
  const { el, node } = addText(s.document, 'Run C:\\work\\tool.exe now')
  attachCaret(s.window, s.document, node, 'Run C:\\work\\tool.exe'.length)
  click(s.window, el, { ctrlKey: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(s.calls.open.length, 0)
})

test('hover: existing path gets highlight and pointer cursor', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  fire(s.window, el, 'mousemove', { clientX: 50, clientY: 20 })
  assert.ok(await waitFor(() => s.document.body.style.cursor === 'pointer'), 'pointer shown')
  const layer = s.document.querySelector('[data-dsh-path-links-layer]')
  assert.ok(layer)
  const highlight = s.document.querySelector('[data-dsh-path-links-highlight]')
  assert.equal(highlight.style.display, 'block')
  s.dispose()
  assert.equal(s.document.querySelector('[data-dsh-path-links-layer]'), null)
  assert.equal(s.document.body.style.cursor, '')
})

test('pure: #L suffix, UNC and forward-slash Windows paths are recognized', () => {
  const { exports } = loadClient()
  const api = exports.__internals
  const variants = api.buildLookupVariants(['C:\\work'], 'src\\app.ts#L77')
  assert.ok(variants.some(v => v.path === 'C:\\work\\src\\app.ts' && v.line === 77), JSON.stringify(variants))

  const unc = 'open \\\\server\\share\\file.txt now'
  const uncCandidates = api.extractCandidates(unc, 9, false)
  assert.ok(uncCandidates.some(x => x.raw === '\\\\server\\share\\file.txt'), JSON.stringify(uncCandidates))

  const fwd = 'open D:/work/out.pdf now'
  const fwdCandidates = api.extractCandidates(fwd, 8, false)
  assert.ok(fwdCandidates.some(x => x.raw === 'D:/work/out.pdf'), JSON.stringify(fwdCandidates))
})

for (const modifier of ['metaKey', 'shiftKey']) {
  test('click: ' + modifier + ' + click opens an existing path with the default app', async () => {
    const s = setup(['C:\\work\\a.txt'])
    const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
    attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
    click(s.window, el, { [modifier]: true })
    assert.ok(await waitFor(() => s.calls.open.length > 0), 'default app opened')
    assert.equal(s.calls.open[0].path, 'C:\\work\\a.txt')
    assert.equal(s.calls.sidebar.length, 0)
  })
}

test('click: #L suffix passes the line to the sidebar preview', async () => {
  const s = setup(['C:\\work\\src\\app.ts'])
  const { el, node } = addText(s.document, 'See src/app.ts#L77')
  attachCaret(s.window, s.document, node, 10)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.equal(s.calls.sidebar[0].address, 'dsh-resource://file/session/s1/src/app.ts')
  assert.equal(s.calls.sidebar[0].options.params.line, 77)
})

test('click: relative paths fall back to the session cwd when workingDirectory is null', async () => {
  const s = setup(['C:\\work\\src\\app.ts'], { workingDirectory: null })
  const { el, node } = addText(s.document, 'Open src/app.ts now')
  attachCaret(s.window, s.document, node, 8)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.equal(s.calls.sidebar[0].address, 'dsh-resource://file/session/s1/src/app.ts')
})

test('click: executable files still open in the sidebar on a plain left click', async () => {
  const s = setup(['C:\\work\\tool.exe'])
  const { el, node } = addText(s.document, 'Open C:\\work\\tool.exe now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\tool.exe'.length)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.match(s.calls.sidebar[0].address, /tool\.exe$/)
  assert.equal(s.calls.open.length, 0)
})

test('click: right click is left untouched', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  fire(s.window, el, 'mousedown', { button: 2 })
  fire(s.window, el, 'mouseup', { button: 2 })
  fire(s.window, el, 'contextmenu', { button: 2 })
  fire(s.window, el, 'click', { button: 2 })
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)
})

test('click: links and ordinary buttons are not intercepted', async () => {
  const s = setup(['C:\\work\\a.txt'])

  const link = s.document.createElement('a')
  link.setAttribute('href', 'https://example.com/')
  const linkText = s.document.createTextNode('C:\\work\\a.txt')
  link.appendChild(linkText)
  s.document.body.appendChild(link)
  attachCaret(s.window, s.document, linkText, 4)
  click(s.window, link)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)

  const button = s.document.createElement('button')
  const buttonText = s.document.createTextNode('C:\\work\\a.txt')
  button.appendChild(buttonText)
  s.document.body.appendChild(button)
  attachCaret(s.window, s.document, buttonText, 4)
  click(s.window, button)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)
})

test('click: a drag selection does not trigger a path click', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  fire(s.window, el, 'mousedown', { clientX: 10, clientY: 20 })
  fire(s.window, el, 'click', { clientX: 60, clientY: 20 })
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(s.calls.sidebar.length, 0)
  assert.equal(s.calls.open.length, 0)
})

test('hover: non-empty text selection suppresses hover highlighting', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  s.window.getSelection = () => ({ toString: () => 'selected text' })
  fire(s.window, el, 'mousemove', { clientX: 50, clientY: 20 })
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(s.document.body.style.cursor, '')
  const highlight = s.document.querySelector('[data-dsh-path-links-highlight]')
  assert.ok(!highlight || highlight.style.display !== 'block')
})

test('toast: Ctrl+click on a missing path reports that no file was found', async () => {
  const s = setup([])
  const { el, node } = addText(s.document, 'Open C:\\work\\missing.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\missing.txt'.length)
  click(s.window, el, { ctrlKey: true })
  assert.ok(await waitFor(() => {
    const toast = s.document.querySelector('[data-dsh-path-links-toast]')
    return toast && toast.style.display === 'block' && /No existing file/.test(toast.textContent || '')
  }), 'missing-file toast shown')
  assert.equal(s.calls.open.length, 0)
  assert.equal(s.calls.sidebar.length, 0)
})

test('toast: Ctrl+click on an executable is blocked with a safety message', async () => {
  const s = setup(['C:\\work\\tool.exe'])
  const { el, node } = addText(s.document, 'Run C:\\work\\tool.exe now')
  attachCaret(s.window, s.document, node, 'Run C:\\work\\tool.exe'.length)
  click(s.window, el, { ctrlKey: true })
  assert.ok(await waitFor(() => {
    const toast = s.document.querySelector('[data-dsh-path-links-toast]')
    return toast && toast.style.display === 'block' && /For safety/.test(toast.textContent || '')
  }), 'safety toast shown')
  assert.equal(s.calls.open.length, 0)
})

test('safety: interaction does not rewrite React-rendered DOM nodes', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  const before = el.innerHTML
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened')
  assert.equal(el.innerHTML, before)
  assert.equal(node.nodeValue, 'Open C:\\work\\a.txt now')
})

test('dispose: listeners and overlay are removed after cleanup', async () => {
  const s = setup(['C:\\work\\a.txt'])
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length === 1), 'first click worked')
  s.dispose()
  click(s.window, el)
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(s.calls.sidebar.length, 1)
  assert.equal(s.document.querySelector('[data-dsh-path-links-layer]'), null)
  assert.equal(s.document.body.style.cursor, '')
})

test('manifest: package and client bundle report version 0.2.3', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, '0.2.3')
  const { exports } = loadClient()
  assert.equal(exports.version, '0.2.3')
  assert.equal(exports.__internals.version, '0.2.3')
})

test('degradation: applies without CSS.highlights and leaves markdown DOM untouched', async () => {
  const s = setup(['C:\\work\\a.txt'], { markdownHost: true })
  assert.ok(!s.window.CSS || !s.window.CSS.highlights, 'linkedom sandbox exposes no CSS.highlights')
  const { el, node } = addText(s.document, 'Open C:\\work\\a.txt now')
  attachCaret(s.window, s.document, node, 'Open C:\\work\\a.txt'.length)
  const host = s.document.querySelector('#chat')
  assert.ok(host && /_markdown_/.test(host.getAttribute('class') || ''), 'markdown host fixture is present')
  const before = host.innerHTML
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(host.innerHTML, before)
  click(s.window, el)
  assert.ok(await waitFor(() => s.calls.sidebar.length > 0), 'sidebar opened in degraded mode')
  assert.equal(s.calls.sidebar[0].address, 'dsh-resource://file/session/s1/a.txt')
  s.dispose()
  assert.equal(s.document.querySelector('style[data-dsh-path-links-style]'), null)
})

test('manifest: client bundle is wired, host half is a no-op, no fetch or prompt injection', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-path-links')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.ok(pkg.dsh.bundle.patch === './cordis.patch.yml')
  const host = await import('../lib/index.js')
  assert.equal(host.name, 'dsh-path-links')
  assert.equal(typeof host.apply, 'function')
  assert.equal(host.apply(), undefined)
  assert.ok(!/\bfetch\s*\(/.test(clientCode), 'client bundle must not call fetch')
  assert.ok(!clientCode.includes('systemPrompt'), 'client bundle must not inject prompt text')
  const hostCode = fs.readFileSync(path.join(root, 'lib', 'index.js'), 'utf8')
  const hostCodeWithoutComments = hostCode.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok(!/\b(register|tool|systemPrompt|ctx\.)\b/.test(hostCodeWithoutComments), 'host half must not register routes or tools')
})

