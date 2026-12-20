// dsh-path-links — clickable file paths in DeepSeek Harness
// Left click: open the file in the built-in right sidebar preview.
// Ctrl / Cmd / Shift + click: open the file with the system default app.
// The plugin never rewrites React-rendered DOM: it reads the text under the
// pointer and draws its own fixed-position highlight overlay.
(function () {
  'use strict';
  if (window.__dshPathLinksBundle__ === true) return;
  if (!window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') return;
  try {
    window.__ModuleLoader__.load({
      id: 'dsh-path-links',
      factory: function (require) {
        var module = { exports: {} };
        var exports = module.exports;
        var VERSION = '0.1.0';
        var GUARD = '__dshPathLinksV1';
        var FILE_ADDRESS_PREFIX = 'dsh-resource://file/';
        var HOVER_DELAY_MS = 45;
        var OK_TTL_MS = 6000;
        var NO_TTL_MS = 20000;
        var STAT_TIMEOUT_MS = 2500;
        var MAX_CANDIDATES = 18;

        // Path-like text in one line. Backticks, quotes, angle brackets, pipes,
        // parentheses, brackets, braces and CJK sentence punctuation end a token.
        var URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s\x60"'<>]+/gi;
        var TOKEN_RE = /[^\s\x60"'<>|*?()\[\]{}，。；、]+/g;
        var ABS_ANCHOR_RE = /(?:[A-Za-z]:[\\/]|\\\\[^\\/\r\n]+[\\/][^\\/\r\n]+[\\/]?)/g;
        var TRIM_LEAD = /^[\s\x60"'“”‘’（(【\[]+/;
        var TRIM_TRAIL = /[\s\x60"'“”‘’）)】\]，。；：、,;:!?.]+$/;
        var EXEC_RISKY_RE = /\.(?:exe|msi|msp|mst|dll|sys|com|scr|cpl|ocx|drv|vxd|efi|so|dylib|ko|elf|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|lnk|url|reg|jar)$/i;

        // ── Pure path helpers ──────────────────────────────────────────────

        function isAbsolutePath(p) {
          if (!p) return false;
          if (/^[A-Za-z]:[\\/]/.test(p)) return true;
          return p.replace(/\\/g, '/').charAt(0) === '/';
        }

        function resolveWorkspacePath(base, p) {
          if (!p) return p;
          if (isAbsolutePath(p)) return p;
          if (!base) return p;
          var b = String(base).replace(/[/\\]+$/, '');
          var sep = (b.indexOf('\\') >= 0 || /^[A-Za-z]:/.test(b)) ? '\\' : '/';
          var rel = String(p).replace(/^(?:\.?[/\\])+/, '');
          return b + sep + rel;
        }

        function encodeSegment(segment) {
          return encodeURIComponent(segment).replace(/%3A/gi, ':');
        }

        function encodePath(p) {
          return p.split('/').map(encodeSegment).join('/');
        }

        function sessionFileAddress(sessionId, p) {
          var normalized = p.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
          return FILE_ADDRESS_PREFIX + 'session/' + encodeSegment(sessionId) + '/' + encodePath(normalized);
        }

        function fileAddressFor(sessionId, cwd, p) {
          var normalized = p.replace(/\\/g, '/');
          if (!isAbsolutePath(normalized)) return sessionFileAddress(sessionId, normalized);
          var root = cwd ? String(cwd).replace(/\\/g, '/').replace(/\/+$/, '') : '';
          if (root !== '' && normalized === root) return sessionFileAddress(sessionId, '');
          if (root !== '' && normalized.indexOf(root + '/') === 0) {
            return sessionFileAddress(sessionId, normalized.slice(root.length + 1));
          }
          return sessionFileAddress(sessionId, normalized);
        }

        function isUrlLike(raw) {
          if (!raw) return false;
          if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return true;
          return /^(?:mailto|tel|data|javascript|dsh-resource):/i.test(raw);
        }

        function looksPathLike(raw) {
          if (!raw || raw.length < 2 || raw.length > 1024) return false;
          if (/[\r\n]/.test(raw)) return false;
          if (isUrlLike(raw)) return false;
          if (/^[\\/]+$/.test(raw)) return false;
          if (/^[A-Za-z]:$/.test(raw)) return false;
          var hasSep = /[\\/]/.test(raw);
          var hasExt = /\.(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{1,12}$/.test(raw);
          return hasSep || hasExt;
        }

        function cleanRaw(raw) {
          return String(raw || '')
            .replace(TRIM_LEAD, '')
            .replace(TRIM_TRAIL, '')
            .trim();
        }

        function isRiskyExecutable(raw) {
          return EXEC_RISKY_RE.test(String(raw || ''));
        }

        function urlRanges(text) {
          var out = [];
          var m;
          URL_RE.lastIndex = 0;
          while ((m = URL_RE.exec(text))) out.push([m.index, m.index + m[0].length]);
          return out;
        }

        function inRanges(ranges, start, end) {
          for (var i = 0; i < ranges.length; i++) {
            if (start < ranges[i][1] && end > ranges[i][0]) return true;
          }
          return false;
        }

        function addRange(text, s, e, baseOffset, out, seen) {
          if (s < 0) s = 0;
          if (e > text.length) e = text.length;
          if (e - s < 2) return;
          while (s < e && /\s/.test(text.charAt(s))) s++;
          while (e > s && /\s/.test(text.charAt(e - 1))) e--;
          if (e - s < 2) return;

          var raw = text.slice(s, e);
          var lead = TRIM_LEAD.exec(raw);
          if (lead) { s += lead[0].length; raw = raw.slice(lead[0].length); }
          var trail = TRIM_TRAIL.exec(raw);
          if (trail) { e -= trail[0].length; raw = raw.slice(0, raw.length - trail[0].length); }
          if (!looksPathLike(raw)) return;

          var absStart = baseOffset + s;
          var key = raw + '\u0000' + String(absStart);
          if (seen[key]) return;
          seen[key] = true;
          out.push({ raw: raw, start: absStart, end: baseOffset + e });
        }

        function extractCandidates(text, offset, inInlineCode) {
          var out = [];
          var seen = {};
          if (!text || typeof text !== 'string') return out;
          if (offset < 0) offset = 0;
          if (offset > text.length) offset = text.length;

          // A backticked path can contain spaces; the whole inline-code text is
          // the best first guess. If it turns out to be a command, the line
          // tokenizer below still finds the path inside it.
          if (inInlineCode && text.length <= 1024 && !/[\r\n]/.test(text)) {
            var ts = 0;
            var te = text.length;
            while (ts < te && /\s/.test(text.charAt(ts))) ts++;
            while (te > ts && /\s/.test(text.charAt(te - 1))) te--;
            if (te - ts >= 2) addRange(text, ts, te, 0, out, seen);
          }

          var from = Math.max(0, offset - 1024);
          var to = Math.min(text.length, offset + 1024);
          var win = text.slice(from, to);
          var rel = offset - from;

          var lineStart = win.lastIndexOf('\n', Math.max(0, rel - 1)) + 1;
          var lineEnd = win.indexOf('\n', rel);
          if (lineEnd < 0) lineEnd = win.length;
          var line = win.slice(lineStart, lineEnd);
          var relLine = rel - lineStart;
          var urls = urlRanges(line);

          // Windows drive / UNC absolute path: anchor at the nearest drive
          // letter before the pointer, take the rest of the line, then try
          // shorter prefixes at whitespace and sentence punctuation.
          var anchors = [];
          var am;
          ABS_ANCHOR_RE.lastIndex = 0;
          while ((am = ABS_ANCHOR_RE.exec(line))) {
            if (am.index > relLine) break;
            if (inRanges(urls, am.index, am.index + am[0].length)) continue;
            anchors.push(am.index);
          }
          if (anchors.length > 0) {
            var a = anchors[anchors.length - 1];
            var lineTail = line.length;
            while (lineTail > a && /\s/.test(line.charAt(lineTail - 1))) lineTail--;
            if (lineTail - a >= 3) {
              addRange(win, lineStart + a, lineStart + lineTail, from, out, seen);
              var cuts = 0;
              for (var i = lineTail - 1; i > a + 2 && cuts < 12; i--) {
                var ch = line.charAt(i);
                if (/\s/.test(ch) || /[，。；：！？、,;]/.test(ch)) {
                  var cutEnd = i;
                  while (cutEnd > a && /\s/.test(line.charAt(cutEnd - 1))) cutEnd--;
                  if (cutEnd - a >= 3) {
                    addRange(win, lineStart + a, lineStart + cutEnd, from, out, seen);
                    cuts++;
                  }
                }
              }
            }
          }

          // POSIX absolute, relative paths, and bare file names with an
          // extension: the token that contains the pointer.
          TOKEN_RE.lastIndex = 0;
          var tm;
          while ((tm = TOKEN_RE.exec(line))) {
            var s = tm.index;
            var e = s + tm[0].length;
            if (relLine < s || relLine > e) continue;
            if (inRanges(urls, s, e)) continue;
            addRange(win, lineStart + s, lineStart + e, from, out, seen);
            // Chinese prose can run straight into a path with no space:
            // "见docs\\a.md". Try the ASCII tail as a smaller candidate.
            var lead = /^[^\x00-\x7F]+/.exec(tm[0]);
            if (lead && lead[0].length < tm[0].length - 1) {
              addRange(win, lineStart + s + lead[0].length, lineStart + e, from, out, seen);
            }
          }

          if (out.length > MAX_CANDIDATES) out.length = MAX_CANDIDATES;
          return out;
        }

        function lineSuffixVariants(raw) {
          var out = [];
          var seen = {};
          function add(path, line) {
            if (!path || path.length < 2) return;
            var key = path + '\u0000' + String(line || '');
            if (seen[key]) return;
            seen[key] = true;
            out.push({ path: path, line: line || null });
          }
          add(raw, null);
          var m = /^(.*?):(\d+)(?::\d+)?$/.exec(raw);
          if (m && m[1].length >= 2 && !/^[A-Za-z]:$/.test(m[1])) add(m[1], Number(m[2]));
          var m2 = /^(.*?)#L(\d+)$/i.exec(raw);
          if (m2 && m2[1].length >= 2) add(m2[1], Number(m2[2]));
          return out;
        }

        function buildLookupVariants(bases, raw) {
          var out = [];
          var seen = {};
          var roots = [];
          for (var i = 0; i < (bases || []).length; i++) {
            var b = bases[i];
            if (b && roots.indexOf(b) < 0) roots.push(b);
          }
          function add(path, line) {
            if (!path || path.length < 2) return;
            path = path.replace(/\u0000/g, '');
            if (path.length > 1024) return;
            if (!isAbsolutePath(path) && roots.length > 0) {
              for (var k = 0; k < roots.length; k++) {
                addResolved(resolveWorkspacePath(roots[k], path), line);
              }
            }
            // The host also accepts workspace-relative paths; keep the raw
            // relative spelling as the last fallback.
            addResolved(path, line);
          }
          function addResolved(path, line) {
            if (!path || path.length < 2) return;
            var key = path + '\u0000' + String(line || '');
            if (seen[key]) return;
            seen[key] = true;
            out.push({ path: path, line: line || null });
          }
          var rawVariants = [raw];
          var cleaned = cleanRaw(raw);
          if (cleaned && cleaned !== raw) rawVariants.push(cleaned);
          for (var r = 0; r < rawVariants.length; r++) {
            var suffixes = lineSuffixVariants(rawVariants[r]);
            for (var j = 0; j < suffixes.length; j++) add(suffixes[j].path, suffixes[j].line);
          }
          if (out.length > 24) out.length = 24;
          return out;
        }

        // ── Client-side services ───────────────────────────────────────────

        function svc(ctx, name) {
          try {
            if (typeof ctx.get === 'function') {
              var hit = ctx.get(name);
              if (hit) return hit;
            }
          } catch (e) { /* service not available */ }
          try { return ctx[name]; } catch (e) { return undefined; }
        }

        function activeSessionId(ctx) {
          var sidebar = svc(ctx, 'sidebarRight');
          var mounted = sidebar && sidebar.mounted;
          try {
            if (mounted && typeof mounted.getSnapshot === 'function') {
              var v = mounted.getSnapshot();
              if (typeof v === 'string' && v) return v;
              if (v && typeof v.sessionId === 'string' && v.sessionId) return v.sessionId;
            }
            if (mounted && typeof mounted.get === 'function') {
              var v2 = mounted.get();
              if (typeof v2 === 'string' && v2) return v2;
              if (v2 && typeof v2.sessionId === 'string' && v2.sessionId) return v2.sessionId;
            }
            if (typeof mounted === 'string' && mounted) return mounted;
          } catch (e) { /* fall through */ }
          return undefined;
        }

        function sessionInfo(ctx, sessionId) {
          var out = { cwd: undefined, workingDirectory: undefined };
          try {
            var sessions = svc(ctx, 'sessions');
            if (!sessions) return out;
            var snap = sessions.list && sessions.list.getSnapshot ? sessions.list.getSnapshot() : null;
            var row = snap && snap.byId ? snap.byId[sessionId] : null;
            if (row && typeof row.cwd === 'string' && row.cwd) out.cwd = row.cwd;
            if (typeof sessions.binding === 'function') {
              var binding = sessions.binding(sessionId);
              var face = binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function'
                ? binding.session.projections.faceOf('workingDirectory')
                : null;
              var wd = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null;
              if (typeof wd === 'string' && wd) out.workingDirectory = wd;
            }
          } catch (e) { /* keep cwd fallback */ }
          return out;
        }

        function basesFor(info) {
          var bases = [];
          if (info && info.workingDirectory) bases.push(info.workingDirectory);
          if (info && info.cwd && bases.indexOf(info.cwd) < 0) bases.push(info.cwd);
          return bases;
        }

        // ── Verification cache ─────────────────────────────────────────────

        var verifyCache = new Map();

        function cacheKey(sessionId, bases, raw) {
          return String(sessionId) + '\u0000' + (bases && bases[0] ? bases[0] : '') + '\u0000' + raw;
        }

        function cacheGet(key) {
          var entry = verifyCache.get(key);
          if (!entry) return null;
          if (Date.now() - entry.at > (entry.ok ? OK_TTL_MS : NO_TTL_MS)) {
            verifyCache.delete(key);
            return null;
          }
          return entry;
        }

        function cacheSet(key, value) {
          if (verifyCache.size >= 500) {
            var oldest = null;
            verifyCache.forEach(function (entry, k) {
              if (oldest === null || entry.at < verifyCache.get(oldest).at) oldest = k;
            });
            if (oldest !== null) verifyCache.delete(oldest);
          }
          verifyCache.set(key, { ok: !!value.ok, abs: value.abs || null, line: value.line || null, at: Date.now() });
        }

        function statValue(result) {
          if (!result) return null;
          if (result.ok === true && result.value && typeof result.value.absolutePath === 'string') return result.value;
          if (result.ok === false) return null;
          if (typeof result.absolutePath === 'string') return result;
          return null;
        }

        async function lookupRaw(ctx, sessionId, bases, raw, signal) {
          var variants = buildLookupVariants(bases, raw);
          var files = ctx.remote && ctx.remote.workspaceFiles;
          for (var i = 0; i < variants.length; i++) {
            if (signal && signal.aborted) return { ok: false, aborted: true };
            var v = variants[i];
            try {
              var result = await files.stat(sessionId, v.path, signal);
              var value = statValue(result);
              if (value) return { ok: true, abs: value.absolutePath, line: v.line };
            } catch (e) {
              if (signal && signal.aborted) return { ok: false, aborted: true };
              // Missing, unreadable, or non-regular paths are simply not links.
            }
          }
          return { ok: false, aborted: false };
        }

        async function resolveCandidates(ctx, sessionId, bases, candidates, signal) {
          for (var i = 0; i < candidates.length; i++) {
            if (signal && signal.aborted) return null;
            var cand = candidates[i];
            var key = cacheKey(sessionId, bases, cand.raw);
            var cached = cacheGet(key);
            if (cached) {
              if (cached.ok) return { abs: cached.abs, line: cached.line, raw: cand.raw, candidate: cand };
              continue;
            }
            var found = await lookupRaw(ctx, sessionId, bases, cand.raw, signal);
            if (found.aborted) return null;
            if (found.ok) {
              cacheSet(key, found);
              return { abs: found.abs, line: found.line, raw: cand.raw, candidate: cand };
            }
            cacheSet(key, { ok: false });
          }
          return null;
        }

        async function openInDefaultApp(ctx, abs) {
          var session = ctx.remote && ctx.remote.session;
          if (!session || typeof session.openWorkspacePath !== 'function') {
            return { ok: false, message: 'Default-app opening is unavailable in this client.' };
          }
          try {
            var result = await session.openWorkspacePath({ path: abs });
            if (result && result.ok) return { ok: true };
            var message = result && result.error && result.error.message ? result.error.message : 'The host refused to open this file.';
            return { ok: false, message: message };
          } catch (e) {
            return { ok: false, message: e && e.message ? e.message : String(e) };
          }
        }

        function openInSidebar(ctx, sessionId, abs, line) {
          var sidebar = svc(ctx, 'sidebarRight');
          if (!sidebar || typeof sidebar.openResource !== 'function') return false;
          var info = sessionInfo(ctx, sessionId);
          var address = fileAddressFor(sessionId, info.cwd, abs);
          try {
            if (line) sidebar.openResource(address, { params: { line: line } });
            else sidebar.openResource(address);
            return true;
          } catch (e) {
            return false;
          }
        }

        // ── DOM hit testing and overlay ────────────────────────────────────

        function elementAt(target) {
          if (!target) return null;
          return target.nodeType === 1 ? target : target.parentElement || null;
        }

        function closest(element, selector) {
          try { return element && element.closest ? element.closest(selector) : null; } catch (e) { return null; }
        }

        function inEditable(target) {
          var el = elementAt(target);
          if (!el) return false;
          if (closest(el, 'textarea,input,select,[role="textbox"],[data-lexical-editor],.ProseMirror')) return true;
          var ce = closest(el, '[contenteditable]');
          if (ce) {
            var value = ce.getAttribute('contenteditable');
            if (value !== 'false') return true;
          }
          return el.isContentEditable === true;
        }

        function interactiveAncestor(target) {
          var el = elementAt(target);
          if (!el) return null;
          return closest(el, 'a[href],button,[role="button"],[role="menuitem"],summary');
        }

        function chipPathAt(target) {
          var el = elementAt(target);
          if (!el) return null;
          var chip = closest(el, 'button[class*="fileMention"],button[class*="fileLink"]');
          if (!chip) return null;
          var t = chip.getAttribute('title') || chip.getAttribute('data-path') || '';
          if (!t) t = String(chip.textContent || '').trim();
          if (!t || t.length > 1024 || /[\r\n]/.test(t)) return null;
          if (t.indexOf('\u2026') >= 0 || t.indexOf('...') >= 0) return null;
          if (isUrlLike(t)) return null;
          if (!looksPathLike(t) && !isAbsolutePath(t)) return null;
          return t;
        }

        function hitAtPoint(x, y) {
          if (!document) return null;
          var range = null;
          try {
            if (typeof document.caretRangeFromPoint === 'function') {
              range = document.caretRangeFromPoint(x, y);
            } else if (typeof document.caretPositionFromPoint === 'function') {
              var pos = document.caretPositionFromPoint(x, y);
              if (pos && pos.offsetNode) range = { startContainer: pos.offsetNode, startOffset: pos.offset };
            }
          } catch (e) { return null; }
          if (!range || !range.startContainer) return null;
          var node = range.startContainer;
          var rawOffset = range.startOffset || 0;
          if (node.nodeType !== 3) {
            if (node.nodeType === 1 && node.firstChild && node.firstChild.nodeType === 3) {
              node = node.firstChild;
              rawOffset = 0;
            } else {
              return null;
            }
          }
          var text = node.nodeValue || '';
          if (!text) return null;
          var offset = Math.min(Math.max(0, rawOffset), text.length);
          var parent = node.parentElement || node.parentNode;
          var inInlineCode = false;
          try {
            inInlineCode = !!closest(parent, 'code') && !closest(parent, 'pre');
          } catch (e) { /* not an element */ }
          var candidates = extractCandidates(text, offset, inInlineCode);
          if (candidates.length === 0) return null;
          return { node: node, text: text, offset: offset, candidates: candidates };
        }

        function rectFor(node, start, end) {
          try {
            var range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, end);
            var rect = range.getBoundingClientRect();
            if (rect && rect.width > 0 && rect.height > 0) return rect;
          } catch (e) { /* detached or unsupported range */ }
          return null;
        }

        function apply(ctx) {
          if (!ctx || !ctx.remote || !ctx.remote.workspaceFiles || !ctx.remote.session) return;
          try {
            if (window[GUARD] && typeof window[GUARD].dispose === 'function') window[GUARD].dispose();
          } catch (e) { /* old instance already gone */ }

          var disposed = false;
          var hoverTimer = null;
          var hoverController = null;
          var hoverSeq = 0;
          var hoverState = null;
          var pointerX = 0;
          var pointerY = 0;
          var down = null;
          var pointerOn = false;
          var savedCursor = '';
          var layer = null;
          var highlight = null;
          var toast = null;
          var toastTimer = null;

          function ensureLayer() {
            if (layer && layer.parentNode) return layer;
            if (!document || !document.body) return null;
            layer = document.createElement('div');
            layer.setAttribute('data-dsh-path-links-layer', '1');
            layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000;';
            highlight = document.createElement('div');
            highlight.setAttribute('data-dsh-path-links-highlight', '1');
            highlight.style.cssText = [
              'position:fixed', 'display:none', 'pointer-events:none', 'box-sizing:border-box',
              'z-index:1', 'border-radius:3px', 'background:rgba(88,166,255,.16)',
              'transition:none'
            ].join(';');
            toast = document.createElement('div');
            toast.setAttribute('data-dsh-path-links-toast', '1');
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            toast.style.cssText = [
              'position:fixed', 'left:50%', 'bottom:36px', 'transform:translateX(-50%)',
              'display:none', 'max-width:min(560px,calc(100vw - 32px))', 'padding:8px 14px',
              'border-radius:10px', 'font:13px/1.5 system-ui,"Segoe UI","Microsoft YaHei",sans-serif',
              'background:var(--dsw-alias-bg-layer-2,#1f2328)', 'color:var(--dsw-alias-label-primary,#f2f4f7)',
              'border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.35))',
              'box-shadow:0 6px 20px rgba(0,0,0,.28)', 'pointer-events:none', 'z-index:2',
              'text-align:center', 'word-break:break-word'
            ].join(';');
            layer.appendChild(highlight);
            layer.appendChild(toast);
            document.body.appendChild(layer);
            return layer;
          }

          function showToast(message) {
            if (!document || !document.body) return;
            if (!ensureLayer()) return;
            toast.textContent = String(message || '');
            toast.style.display = 'block';
            if (toastTimer) clearTimeout(toastTimer);
            toastTimer = setTimeout(function () {
              toastTimer = null;
              if (toast) toast.style.display = 'none';
            }, 2800);
          }

          function hideToast() {
            if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
            if (toast) toast.style.display = 'none';
          }

          function showHighlight(rect) {
            if (!rect || !ensureLayer()) return;
            highlight.style.display = 'block';
            highlight.style.left = (rect.left - 3) + 'px';
            highlight.style.top = (rect.top - 1) + 'px';
            highlight.style.width = (rect.width + 6) + 'px';
            highlight.style.height = (rect.height + 2) + 'px';
          }

          function hideHighlight() {
            if (highlight) highlight.style.display = 'none';
          }

          function setPointer(on) {
            if (!document || !document.body) return;
            if (on === pointerOn) return;
            pointerOn = on;
            if (on) {
              savedCursor = document.body.style.cursor || '';
              document.body.style.cursor = 'pointer';
            } else {
              document.body.style.cursor = savedCursor || '';
              savedCursor = '';
            }
          }

          function clearHover(abort) {
            hoverSeq++;
            if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
            if (abort !== false && hoverController) {
              try { hoverController.abort(); } catch (e) { /* already aborted */ }
              hoverController = null;
            }
            hoverState = null;
            hideHighlight();
            setPointer(false);
          }

          function selectionText() {
            try {
              if (window.getSelection) return String(window.getSelection() || '');
              if (document.getSelection) return String(document.getSelection() || '');
            } catch (e) { /* no selection API */ }
            return '';
          }

          function currentTarget() {
            if (!document) return null;
            var x = pointerX;
            var y = pointerY;
            var under = null;
            try {
              if (typeof document.elementFromPoint === 'function') under = document.elementFromPoint(x, y);
            } catch (e) { /* unsupported */ }
            var hit = hitAtPoint(x, y);
            if (!hit) return null;
            if (!under) under = hit.node.parentElement;
            if (!under) return null;
            if (chipPathAt(under) || inEditable(under) || interactiveAncestor(under)) return null;
            var sid = activeSessionId(ctx);
            if (!sid) return null;
            var info = sessionInfo(ctx, sid);
            var bases = basesFor(info);
            var rect = rectFor(hit.node, hit.candidates[0].start, hit.candidates[0].end);
            return { hit: hit, sid: sid, bases: bases, rect: rect };
          }

          function hoverKey(hit) {
            var c = hit.candidates[0];
            return c.raw + '\u0000' + String(c.start) + '\u0000' + String(c.end);
          }

          function processHover() {
            if (disposed) return;
            if (selectionText().length > 0) { clearHover(); return; }
            var target = currentTarget();
            if (!target) { clearHover(); return; }
            var key = hoverKey(target.hit);
            if (hoverState && hoverState.node === target.hit.node && hoverState.key === key) {
              if (hoverState.status === 'ok') {
                if (target.rect) showHighlight(target.rect);
                setPointer(true);
                return;
              }
              if (hoverState.status === 'pending' && hoverController && !hoverController.signal.aborted) {
                return;
              }
              if (hoverState.status === 'failed' && Date.now() - hoverState.at < 1200) {
                hideHighlight();
                setPointer(false);
                return;
              }
            }
            clearHover();
            var seq = hoverSeq;
            var controller = new AbortController();
            hoverController = controller;
            hoverState = { node: target.hit.node, key: key, status: 'pending', at: Date.now() };
            var timer = setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, STAT_TIMEOUT_MS);
            resolveCandidates(ctx, target.sid, target.bases, target.hit.candidates, controller.signal).then(function (resolved) {
              clearTimeout(timer);
              if (disposed || seq !== hoverSeq || !hoverState || hoverState.status !== 'pending') return;
              if (hoverController === controller) hoverController = null;
              if (!resolved) {
                hoverState = { node: target.hit.node, key: key, status: 'failed', at: Date.now() };
                hideHighlight();
                setPointer(false);
                return;
              }
              var rect = rectFor(target.hit.node, resolved.candidate.start, resolved.candidate.end);
              if (!rect) {
                hoverState = { node: target.hit.node, key: key, status: 'failed', at: Date.now() };
                hideHighlight();
                setPointer(false);
                return;
              }
              // Only show the highlight while the pointer is still inside it.
              if (pointerX < rect.left - 4 || pointerX > rect.right + 4 || pointerY < rect.top - 4 || pointerY > rect.bottom + 4) return;
              hoverState = { node: target.hit.node, key: key, status: 'ok', at: Date.now(), target: resolved };
              showHighlight(rect);
              setPointer(true);
            }).catch(function () {
              clearTimeout(timer);
              if (disposed || seq !== hoverSeq || !hoverState || hoverState.status !== 'pending') return;
              hoverState = { node: target.hit.node, key: key, status: 'failed', at: Date.now() };
              hideHighlight();
              setPointer(false);
            });
          }

          function onMove(ev) {
            if (disposed) return;
            pointerX = ev.clientX;
            pointerY = ev.clientY;
            if (ev.buttons) { clearHover(); return; }
            if (hoverTimer) return;
            hoverTimer = setTimeout(function () {
              hoverTimer = null;
              processHover();
            }, HOVER_DELAY_MS);
          }

          function onLeave() {
            if (disposed) return;
            clearHover();
          }

          function onScroll() {
            if (disposed) return;
            clearHover();
          }

          function onMouseDown(ev) {
            if (disposed) return;
            if (ev.button !== 0) return;
            down = { x: ev.clientX, y: ev.clientY, selection: selectionText() };
          }

          function modifier(ev) {
            return !!(ev.ctrlKey || ev.metaKey || ev.shiftKey);
          }

          async function withClickSignal(task) {
            var controller = new AbortController();
            var timer = setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, STAT_TIMEOUT_MS);
            try { return await task(controller.signal); }
            finally { clearTimeout(timer); }
          }

          async function openResolvedDefault(target, raw, forceToast) {
            if (isRiskyExecutable(target.abs || raw)) {
              showToast('For safety, executable/script files are not opened with the default app. Left-click opens a read-only preview.');
              return false;
            }
            var result = await openInDefaultApp(ctx, target.abs);
            if (result.ok) return true;
            if (forceToast) showToast('Could not open with the default app: ' + (result.message || 'unknown error'));
            return false;
          }

          function handleTextClick(ev, hit) {
            var sid = activeSessionId(ctx);
            if (!sid) return;
            var info = sessionInfo(ctx, sid);
            var bases = basesFor(info);
            var isMod = modifier(ev);
            var raw0 = hit.candidates[0].raw;
            if (isMod) {
              // A modifier-click is an explicit "open with default app" gesture;
              // claim it before the host or the browser can use it for selection.
              try { ev.preventDefault(); ev.stopPropagation(); } catch (e) { /* ignore */ }
            }
            withClickSignal(function (signal) {
              return resolveCandidates(ctx, sid, bases, hit.candidates, signal);
            }).then(function (resolved) {
              if (disposed) return;
              if (!resolved) {
                if (isMod) showToast('No existing file was found for "' + raw0 + '".');
                return;
              }
              if (isMod) {
                void openResolvedDefault(resolved, resolved.raw || raw0, true);
                return;
              }
              var ok = openInSidebar(ctx, sid, resolved.abs, resolved.line);
              if (!ok) {
                showToast('Could not open the right sidebar preview for this file.');
              }
            }).catch(function () {
              if (disposed) return;
              if (isMod) showToast('Could not resolve that path.');
            });
          }

          function onClick(ev) {
            if (disposed || ev.button !== 0) return;
            if (down) {
              var moved = Math.abs((ev.clientX || 0) - down.x) > 4 || Math.abs((ev.clientY || 0) - down.y) > 4;
              down = null;
              if (moved) return;
            }
            if (inEditable(ev.target)) { clearHover(); return; }

            var chipRaw = chipPathAt(ev.target);
            if (chipRaw !== null) {
              if (!modifier(ev)) return; // left click stays with the host's own file chip
              try { ev.preventDefault(); ev.stopPropagation(); } catch (e) { /* ignore */ }
              var sid = activeSessionId(ctx);
              if (!sid) return;
              var info = sessionInfo(ctx, sid);
              var bases = basesFor(info);
              var candidate = { raw: chipRaw, start: 0, end: chipRaw.length };
              void withClickSignal(function (signal) {
                return resolveCandidates(ctx, sid, bases, [candidate], signal);
              }).then(function (resolved) {
                if (disposed) return;
                if (!resolved) { showToast('No existing file was found for "' + chipRaw + '".'); return; }
                void openResolvedDefault(resolved, resolved.raw || chipRaw, true);
              }).catch(function () {
                if (!disposed) showToast('Could not resolve that path.');
              });
              return;
            }

            if (interactiveAncestor(ev.target)) return;
            var hit = hitAtPoint(ev.clientX, ev.clientY);
            if (!hit) return;
            handleTextClick(ev, hit);
          }

          function dispose() {
            if (disposed) return;
            disposed = true;
            clearHover();
            if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
            try { document.removeEventListener('mousemove', onMove, true); } catch (e) { /* ignore */ }
            try { document.removeEventListener('mousedown', onMouseDown, true); } catch (e) { /* ignore */ }
            try { document.removeEventListener('click', onClick, true); } catch (e) { /* ignore */ }
            try { document.removeEventListener('mouseleave', onLeave, true); } catch (e) { /* ignore */ }
            try { document.removeEventListener('scroll', onScroll, true); } catch (e) { /* ignore */ }
            try { window.removeEventListener('blur', onLeave, true); } catch (e) { /* ignore */ }
            try { window.removeEventListener('resize', onLeave, true); } catch (e) { /* ignore */ }
            if (layer && layer.parentNode) {
              try { layer.parentNode.removeChild(layer); } catch (e) { /* ignore */ }
            }
            layer = null;
            highlight = null;
            toast = null;
            if (window[GUARD] && window[GUARD].dispose === dispose) {
              try { delete window[GUARD]; } catch (e) { window[GUARD] = undefined; }
            }
          }

          document.addEventListener('mousemove', onMove, true);
          document.addEventListener('mousedown', onMouseDown, true);
          document.addEventListener('click', onClick, true);
          document.addEventListener('mouseleave', onLeave, true);
          document.addEventListener('scroll', onScroll, true);
          window.addEventListener('blur', onLeave, true);
          window.addEventListener('resize', onLeave, true);

          var api = { apply: apply, dispose: dispose, version: VERSION };
          window[GUARD] = api;
          if (ctx && typeof ctx.effect === 'function') {
            try { ctx.effect(function () { return function () { dispose(); }; }, 'dsh-path-links: document listeners'); } catch (e) { /* ignore */ }
          }
          return dispose;
        }

        exports.apply = apply;
        exports.inject = ['sessions', 'sidebarRight', 'remote', 'remote.session', 'remote.workspaceFiles'];
        exports.version = VERSION;
        exports.__internals = {
          version: VERSION,
          extractCandidates: extractCandidates,
          buildLookupVariants: buildLookupVariants,
          cleanRaw: cleanRaw,
          looksPathLike: looksPathLike,
          isAbsolutePath: isAbsolutePath,
          resolveWorkspacePath: resolveWorkspacePath,
          fileAddressFor: fileAddressFor,
          sessionFileAddress: sessionFileAddress,
          isRiskyExecutable: isRiskyExecutable,
          statValue: statValue
        };
        return module.exports;
      }
    });
    window.__dshPathLinksBundle__ = true;
  } catch (err) {
    try { console.error('[dsh-path-links] client bundle load failed', err); } catch (e) { /* ignore */ }
  }
})();
