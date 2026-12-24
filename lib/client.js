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
        var VERSION = '0.2.4';
        var GUARD = '__dshPathLinksV1';
        var FILE_ADDRESS_PREFIX = 'dsh-resource://file/';
        var HOVER_DELAY_MS = 45;
        var OK_TTL_MS = 6000;
        var NO_TTL_MS = 20000;
        var STAT_TIMEOUT_MS = 2500;
        var MAX_CANDIDATES = 18;
        var HIGHLIGHT_NAME = 'dsh-path-links-path';
        var STYLE_ATTR = 'data-dsh-path-links-style';
        var DECOR_SCAN_DELAY_MS = 160;
        var DECOR_MAX_TEXT = 8192;
        var DECOR_MAX_BLOCKS = 160;
        var DECOR_MAX_GROUPS = 80;
        var DECOR_MAX_GROUPS_PER_BLOCK = 12;
        var DECOR_MAX_CANDIDATES = 10;
        var DECOR_MAX_SCAN_MS = 2500;
        var DECOR_MAX_STAT_CALLS = 120;
        var DECOR_MIN_SCAN_INTERVAL_MS = 500;
        // Chat/message containers in DSH, PersonaMode cards and DS Bot bubbles.
        var CHAT_ROOT_SELECTOR = [
          '[data-conversation-scroll]',
          '[data-chat-flow-kind]',
          '[data-chat-flow-key]',
          '[data-chat-anchor-key]',
          '[data-step-process-content]',
          '[data-step-process-body]',
          '[data-slot="conversation.chat.flow"]',
          '[data-slot="conversation.chat.node"]',
          '[role="log"]',
          '[class*="_markdown_"]',
          '[class*="_bubble_"]',
          '[class*="_plainRun_"]',
          '[class*="assistantContent"]',
          '[class*="userStack"]',
          '[class*="userRow"]',
          '[class*="flowItem"]',
          '[class*="transcript"]',
          '[class*="Transcript"]',
          '[class*="trajectory"]',
          '[class*="Trajectory"]',
          '.bt-bubble',
          '.bt-ububble',
          '.bt-msg'
        ].join(',');
        var HIGHLIGHT_CSS = '::highlight(' + HIGHLIGHT_NAME + '){background-color:rgba(64,144,255,.14);text-decoration-line:underline;text-decoration-style:dotted;text-decoration-color:rgba(64,144,255,.95);text-decoration-thickness:1.5px;text-underline-offset:2.5px;color:inherit;}';

        // Path-like text in one line. Backticks, quotes, angle brackets, pipes,
        // parentheses, brackets, braces and CJK sentence punctuation end a token.
        var URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s\x60"'<>]+/gi;
        var FILE_URL_RE = /\bfile:\/\/[^\s\x60"'<>|*?()\[\]{}，。；、]+/gi;
        var FILE_MARKDOWN_RE = /\[([^\]\r\n]{1,300})\]\(\s*(file:\/\/[^\s)]+)\s*\)/gi;
        var TOKEN_RE = /[^\s\x60"'<>|*?()\[\]{}，。；、]+/g;
        var ABS_ANCHOR_RE = /(?:[A-Za-z]:[\\/]|\\\\[^\\/\r\n]+[\\/][^\\/\r\n]+[\\/]?)/g;
        var TRIM_LEAD = /^[\s\x60"'“”‘’（(【\[]+/;
        var TRIM_TRAIL = /[\s\x60"'“”‘’）)】\]，。；：、,;:!?.]+$/;
        var EXEC_RISKY_RE = /\.(?:exe|msi|msp|mst|dll|sys|com|scr|cpl|ocx|drv|vxd|efi|so|dylib|ko|elf|bat|cmd|ps1|psm1|psd1|ps2|ps1xml|vbs|vbe|js|jse|wsf|wsh|lnk|url|reg|jar|hta|pif|scf|application|appref-ms|website|gadget|jnlp|library-ms|search-ms|py|pyw|pl|rb|sh|bash|zsh|command|scpt|app|msc|inf|chm|cdxml|mof)$/i;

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
          var value = String(raw || '').trim();
          // Windows ignores trailing dots/spaces on file names. NTFS alternate
          // data streams (foo.bat::$DATA) must not hide the executable suffix.
          value = value.replace(/[. ]+$/g, '');
          var slash = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'));
          var colon = value.lastIndexOf(':');
          if (colon > slash) value = value.slice(0, colon);
          value = value.replace(/[:. ]+$/g, '');
          return EXEC_RISKY_RE.test(value);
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

        // dsh-structured/PersonaMode renders card text through a small
        // formatter that handles ** and backticks but not Markdown links.
        // A literal [label](file:///...) or bare file:// URL therefore lands
        // in a plain text node. Treat the file URL as its local path so the
        // existing sidebar/default-app actions still work without relying on
        // host anchor handling.
        function fileUrlToPath(raw) {
          var s = String(raw || '').trim();
          if (!/^file:\/\//i.test(s)) return '';
          var rest = s.slice(7);
          rest = rest.replace(/^localhost(?=\/)/i, '');
          var hash = rest.indexOf('#');
          if (hash >= 0) rest = rest.slice(0, hash);
          var q = rest.indexOf('?');
          if (q >= 0) rest = rest.slice(0, q);
          var decoded = rest;
          try { decoded = decodeURIComponent(rest); } catch (e) { decoded = rest.replace(/%20/gi, ' '); }
          decoded = decoded.replace(/[.,;:]+$/, '');
          if (/^\/[A-Za-z]:[\\/]/.test(decoded)) return decoded.slice(1).replace(/\//g, '\\');
          if (/^[A-Za-z]:[\\/]/.test(decoded)) return decoded.replace(/\//g, '\\');
          if (rest.charAt(0) === '/') return decoded;
          return decoded ? '\\\\' + decoded.replace(/\//g, '\\') : '';
        }

        function collectFileUrlMatches(line) {
          var out = [];
          var m;
          FILE_MARKDOWN_RE.lastIndex = 0;
          while ((m = FILE_MARKDOWN_RE.exec(line))) {
            var p = fileUrlToPath(m[2]);
            if (p) out.push({ start: m.index, end: m.index + m[0].length, path: p });
          }
          FILE_URL_RE.lastIndex = 0;
          while ((m = FILE_URL_RE.exec(line))) {
            var inside = false;
            for (var i = 0; i < out.length; i++) {
              if (m.index >= out[i].start && m.index < out[i].end) { inside = true; break; }
            }
            if (inside) continue;
            var p2 = fileUrlToPath(m[0]);
            if (p2) out.push({ start: m.index, end: m.index + m[0].length, path: p2 });
          }
          return out;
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

          // Literal file:// URLs and [label](file://...) links (including
          // dsh-structured card text) resolve as local paths.
          var fileMatches = collectFileUrlMatches(line);
          for (var fmi = 0; fmi < fileMatches.length; fmi++) {
            var fm = fileMatches[fmi];
            if (relLine < fm.start || relLine > fm.end) continue;
            var fstart = from + lineStart + fm.start;
            var fend = from + lineStart + fm.end;
            var fkey = fm.path + '\u0000' + String(fstart);
            if (seen[fkey]) continue;
            seen[fkey] = true;
            out.push({ raw: fm.path, start: fstart, end: fend });
          }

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
          // The right sidebar is optional and its "mounted" resource is not the
          // conversation currently being read. Prefer the session identity the
          // chat view itself publishes; fall back to the old sidebar signal for
          // hosts/fixtures that do not expose the attribute.
          try {
            var host = document.querySelector('[data-conversation-session]');
            var domSid = host && host.getAttribute('data-conversation-session');
            if (domSid) return domSid;
          } catch (e) { /* ignore */ }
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
          var baseKey = '';
          if (bases) {
            for (var i = 0; i < bases.length; i++) baseKey += (i ? '|' : '') + bases[i];
          }
          return String(sessionId) + '\u0000' + baseKey + '\u0000' + raw;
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

        async function lookupRaw(ctx, sessionId, bases, raw, signal, budget) {
          var variants = buildLookupVariants(bases, raw);
          var files = ctx.remote && ctx.remote.workspaceFiles;
          for (var i = 0; i < variants.length; i++) {
            if (signal && signal.aborted) return { ok: false, aborted: true };
            if (budget && budget.remaining <= 0) return { ok: false, aborted: true, budgetExceeded: true };
            if (budget) budget.remaining--;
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

        async function resolveCandidates(ctx, sessionId, bases, candidates, signal, budget) {
          for (var i = 0; i < candidates.length; i++) {
            if (signal && signal.aborted) return null;
            if (budget && budget.remaining <= 0) return null;
            var cand = candidates[i];
            var key = cacheKey(sessionId, bases, cand.raw);
            var cached = cacheGet(key);
            if (cached) {
              if (cached.ok) return { abs: cached.abs, line: cached.line, raw: cand.raw, candidate: cand };
              continue;
            }
            var found = await lookupRaw(ctx, sessionId, bases, cand.raw, signal, budget);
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

        function inlineCodeModelCandidates(model, node, offset, codeEl) {
          if (!model || !codeEl) return null;
          var codeText = '';
          var codeStart = -1;
          var localOffset = -1;
          for (var i = 0; i < model.nodes.length; i++) {
            var n = model.nodes[i];
            var c = closest(n.parentElement, 'code');
            if (!c || c !== codeEl || closest(n.parentElement, 'pre')) continue;
            if (codeStart < 0) codeStart = model.starts[i];
            // offset is already a block-model offset (hitAtPoint replaced the
            // node-local offset before calling us); convert it to code-local.
            if (n === node) localOffset = offset - codeStart;
            codeText += n.nodeValue || '';
          }
          if (codeStart < 0 || localOffset < 0 || localOffset > codeText.length || !codeText || codeText.length > 1024 || /[\r\n]/.test(codeText)) return null;
          var cands = extractCandidates(codeText, localOffset, true);
          if (!cands.length) return null;
          for (var j = 0; j < cands.length; j++) {
            cands[j].start += codeStart;
            cands[j].end += codeStart;
          }
          return cands;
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
          // v0.2: chat renderers can split a path into several inline nodes.
          // Resolve against the nearest block flow so spaces stay part of the path.
          var model = null;
          try {
            model = modelForTextNode(node);
            if (model && model.text && model.text.length <= DECOR_MAX_TEXT) {
              var modelOffset = modelOffsetFor(model, node, offset);
              if (modelOffset >= 0) {
                text = model.text;
                offset = modelOffset;
              } else {
                model = null;
              }
            } else {
              model = null;
            }
          } catch (e) { model = null; }
          // When the pointer is inside inline code inside a larger block, the
          // whole block is not the candidate: extract from this code element
          // and shift the candidate offsets into block-model coordinates.
          var candidates = [];
          if (model && inInlineCode) {
            var codeEl = null;
            try { codeEl = closest(parent, 'code'); } catch (e) { codeEl = null; }
            var codeCandidates = inlineCodeModelCandidates(model, node, offset, codeEl);
            candidates = codeCandidates || [];
          } else {
            candidates = extractCandidates(text, offset, inInlineCode);
          }
          if (candidates.length === 0) return null;
          return { node: node, text: text, offset: offset, candidates: candidates, model: model };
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

        // ── Cross-node inline text model (v0.2) ───────────────────────────
        // Chat renderers (DS Bot, streamdown, PersonaMode cards) may split one
        // visible path into several adjacent inline nodes. Build the text of the
        // nearest block flow and map offsets back to a DOM Range, so the path
        // remains one clickable unit without rewriting React's DOM.

        function computedDisplay(el) {
          try {
            var doc = el && el.ownerDocument ? el.ownerDocument : document;
            var win = doc && doc.defaultView ? doc.defaultView : window;
            if (!win || typeof win.getComputedStyle !== 'function') return '';
            return String(win.getComputedStyle(el).display || '');
          } catch (e) { return ''; }
        }

        function isInlineFlowDisplay(display) {
          return display === 'inline' || display === 'contents' || display === 'inline-block' ||
            display === 'inline-flex' || display === 'inline-grid' || display === 'inline-table' ||
            display === 'ruby' || display === 'ruby-base' || display === 'ruby-text' ||
            display === 'ruby-base-container' || display === 'ruby-text-container';
        }

        function nearestBlock(el) {
          var doc = document;
          while (el && el.nodeType === 1) {
            if (el === doc.body || el === doc.documentElement) return el;
            var display = computedDisplay(el);
            if (!display) return null;
            if (!isInlineFlowDisplay(display)) return el;
            el = el.parentElement;
          }
          return null;
        }

        function isExcludedInlineTextNode(node) {
          var el = node && node.parentElement;
          if (!el) return true;
          try {
            if (closest(el, '[data-dsh-path-links-layer],[data-dsh-path-links-style],textarea,input,select,option,script,style,noscript,button,a[href],[role="button"],[role="menuitem"],[role="textbox"],summary,.ProseMirror,[data-lexical-editor],[contenteditable="true"]')) return true;
            var ce = closest(el, '[contenteditable]');
            if (ce && ce.getAttribute('contenteditable') !== 'false') return true;
            if (el.isContentEditable === true) return true;
          } catch (e) { return true; }
          return false;
        }

        function buildBlockModel(root) {
          if (!root || root.nodeType !== 1) return null;
          var doc = root.ownerDocument || document;
          var walker;
          try { walker = doc.createTreeWalker(root, 4, null, false); } catch (e) { return null; }
          var nodes = [];
          var starts = [];
          var text = '';
          var node;
          while ((node = walker.nextNode())) {
            var value = node.nodeValue || '';
            if (!value) continue;
            if (nearestBlock(node.parentElement) !== root) continue;
            // v0.2.1/security fix: never let a block model (or its decoration
            // Range) include text from links, buttons, menus or editable nodes.
            // Insert a newline barrier so text on both sides of an excluded
            // node cannot be concatenated into a fake path or a bridging Range.
            if (isExcludedInlineTextNode(node)) {
              if (text && text.charAt(text.length - 1) !== '\n') {
                if (text.length + 1 > DECOR_MAX_TEXT) return null;
                text += '\n';
              }
              continue;
            }
            if (text.length + value.length > DECOR_MAX_TEXT) return null;
            nodes.push(node);
            starts.push(text.length);
            text += value;
          }
          if (!nodes.length) return null;
          return { root: root, nodes: nodes, starts: starts, text: text };
        }

        function modelForTextNode(node) {
          if (!node || node.nodeType !== 3 || !node.parentElement) return null;
          var root = nearestBlock(node.parentElement);
          if (!root) return null;
          var model = buildBlockModel(root);
          if (!model) return null;
          if (model.nodes.indexOf(node) < 0) return null;
          return model;
        }

        function modelOffsetFor(model, node, offset) {
          if (!model) return -1;
          var index = model.nodes.indexOf(node);
          if (index < 0) return -1;
          var length = (node.nodeValue || '').length;
          return model.starts[index] + Math.max(0, Math.min(offset || 0, length));
        }

        function locateModelOffset(model, offset) {
          if (!model || !model.nodes.length) return null;
          var at = Math.max(0, Math.min(offset, model.text.length));
          for (var i = 0; i < model.nodes.length; i++) {
            var node = model.nodes[i];
            var length = (node.nodeValue || '').length;
            var start = model.starts[i];
            if (at <= start + length) {
              return { node: node, offset: Math.max(0, Math.min(length, at - start)) };
            }
          }
          var last = model.nodes.length - 1;
          return { node: model.nodes[last], offset: (model.nodes[last].nodeValue || '').length };
        }

        function rangeForModel(model, start, end) {
          if (!model) return null;
          var from = Math.max(0, Math.min(start, model.text.length));
          var to = Math.max(from, Math.min(end, model.text.length));
          var a = locateModelOffset(model, from);
          var b = locateModelOffset(model, to);
          if (!a || !b) return null;
          try {
            var doc = (model.root && model.root.ownerDocument) || document;
            var range = doc.createRange();
            range.setStart(a.node, a.offset);
            range.setEnd(b.node, b.offset);
            return range;
          } catch (e) { return null; }
        }

        function rectForModel(model, start, end) {
          var range = rangeForModel(model, start, end);
          if (!range) return null;
          try {
            var rect = range.getBoundingClientRect();
            if (rect && rect.width > 0 && rect.height > 0) return rect;
          } catch (e) { /* unsupported range geometry */ }
          return null;
        }

        function rectForHit(hit, start, end) {
          if (hit && hit.model) return rectForModel(hit.model, start, end);
          if (hit) return rectFor(hit.node, start, end);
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
          var decorOverlay = null;
          var decorRanges = [];
          var decorPositionRaf = null;
          var toast = null;
          var toastTimer = null;
          var styleEl = null;
          var decorTimer = null;
          var decorObserver = null;
          var decorGeneration = 0;
          var decorAbort = null;
          var registeredHighlight = null;
          var lastDecorScanAt = 0;
          var decorSupported = !!(window.CSS && window.CSS.highlights && typeof Highlight === 'function');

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
            decorOverlay = document.createElement('div');
            decorOverlay.setAttribute('data-dsh-path-links-decor-layer', '1');
            decorOverlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:0;';
            layer.appendChild(decorOverlay);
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

          // ── Persistent clickable-path decoration (v0.2) ───────────────────
          // CSS Custom Highlight API paints validated ranges without inserting
          // spans or touching React-owned DOM. Unsupported clients fall back to
          // the hover overlay only.

          function ensureStyle() {
            if (!decorSupported) return;
            if (styleEl && styleEl.parentNode) return;
            try {
              styleEl = document.createElement('style');
              styleEl.setAttribute(STYLE_ATTR, '1');
              styleEl.textContent = HIGHLIGHT_CSS;
              (document.head || document.body || document.documentElement).appendChild(styleEl);
            } catch (e) { styleEl = null; }
          }

          function removeStyle() {
            if (styleEl && styleEl.parentNode) {
              try { styleEl.parentNode.removeChild(styleEl); } catch (e) { /* ignore */ }
            }
            styleEl = null;
          }

          function clearDecorHighlights() {
            if (!decorSupported || !window.CSS || !window.CSS.highlights) return;
            try {
              // Only delete the registration this instance owns; a stale
              // disposer must never remove a newer instance's highlight.
              if (registeredHighlight !== null && typeof window.CSS.highlights.get === 'function' && window.CSS.highlights.get(HIGHLIGHT_NAME) === registeredHighlight) {
                window.CSS.highlights.delete(HIGHLIGHT_NAME);
              }
            } catch (e) { /* ignore */ }
            registeredHighlight = null;
          }

          function renderDecorOverlay() {
            // Native CSS highlights move with their text without any per-frame
            // layout work. Only use fixed overlay boxes when the host lacks
            // CSS.highlights; driving both created lag/flicker on scroll.
            if (decorSupported) {
              if (decorOverlay) {
                try { while (decorOverlay.firstChild) decorOverlay.removeChild(decorOverlay.firstChild); } catch (e) { /* ignore */ }
              }
              return;
            }
            if (!ensureLayer() || !decorOverlay) return;
            try {
              while (decorOverlay.firstChild) decorOverlay.removeChild(decorOverlay.firstChild);
            } catch (e) { return; }
            for (var i = 0; i < decorRanges.length; i++) {
              var rects;
              try { rects = decorRanges[i].getClientRects(); } catch (e) { continue; }
              if (!rects) continue;
              for (var j = 0; j < rects.length; j++) {
                var rect = rects[j];
                if (!rect || !(rect.width > 0) || !(rect.height > 0)) continue;
                var box = document.createElement('div');
                box.setAttribute('data-dsh-path-links-decor-box', '1');
                box.style.cssText = 'position:fixed;box-sizing:border-box;pointer-events:none;border-radius:2px;background:rgba(64,144,255,.13);border-bottom:1.5px dotted rgba(64,144,255,.95);';
                box.style.left = String(rect.left - 1) + 'px';
                box.style.top = String(rect.top) + 'px';
                box.style.width = String(rect.width + 2) + 'px';
                box.style.height = String(rect.height) + 'px';
                decorOverlay.appendChild(box);
              }
            }
          }

          function scheduleDecorPosition() {
            if (disposed || decorSupported) return;
            if (decorPositionRaf != null) return;
            var raf = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : null;
            var run = function () { decorPositionRaf = null; if (!disposed) renderDecorOverlay(); };
            if (raf) decorPositionRaf = raf(run); else decorPositionRaf = setTimeout(run, 16);
          }

          function applyDecorRanges(ranges) {
            decorRanges = ranges || [];
            renderDecorOverlay();
            if (!decorSupported || !window.CSS || !window.CSS.highlights) return;
            if (!decorRanges.length) { clearDecorHighlights(); return; }
            try {
              var hl = new Highlight();
              for (var i = 0; i < decorRanges.length; i++) hl.add(decorRanges[i]);
              window.CSS.highlights.set(HIGHLIGHT_NAME, hl);
              registeredHighlight = hl;
              ensureStyle();
            } catch (e) { /* highlight API unavailable */ }
          }

          function decorSkipNode(node) {
            return isExcludedInlineTextNode(node);
          }

          function collectDecorModels() {
            var blockRoots = [];
            var seenBlocks = [];
            function collectFrom(root) {
              if (!root) return;
              var walker;
              try { walker = document.createTreeWalker(root, 4, null, false); } catch (e) { return; }
              var node;
              while ((node = walker.nextNode())) {
                if (!node.nodeValue || !node.nodeValue.trim()) continue;
                if (decorSkipNode(node)) continue;
                var blockRoot = nearestBlock(node.parentElement);
                if (!blockRoot || blockRoot === document.body || blockRoot === document.documentElement) continue;
                if (closest(blockRoot, 'pre')) continue;
                if (seenBlocks.indexOf(blockRoot) >= 0) continue;
                seenBlocks.push(blockRoot);
                blockRoots.push(blockRoot);
              }
            }
            var roots = [];
            try { roots = document.querySelectorAll(CHAT_ROOT_SELECTOR); } catch (e) { roots = []; }
            for (var r = 0; r < roots.length; r++) collectFrom(roots[r]);
            // Fallback for host/plugin chat renderers whose containers use
            // unknown class names: if no known chat root matched, scan the
            // document for visible text blocks instead of silently showing
            // nothing. Budget and exclusion rules still apply.
            if (blockRoots.length === 0 && document.body) collectFrom(document.body);
            // Long sessions can contain hundreds of blocks. Scanning only the
            // first N blocks starves the latest PersonaMode/structured cards
            // (each structured card creates many block nodes). Prefer blocks in
            // the viewport, newest first, then fill the remaining budget with
            // the most recent blocks; scrolling triggers a fresh scan.
            var vh = 0;
            try { vh = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0; } catch (e) { vh = 0; }
            var visible = [];
            var rest = [];
            for (var b = 0; b < blockRoots.length; b++) {
              var vis = false;
              try {
                var rect = blockRoots[b].getBoundingClientRect();
                if (rect && rect.width > 0 && rect.height > 0 && rect.bottom > -240 && rect.top < vh + 240) vis = true;
              } catch (e) { vis = false; }
              if (vis) visible.push(blockRoots[b]); else rest.push(blockRoots[b]);
            }
            var ordered = visible.slice().reverse();
            for (var rv = rest.length - 1; rv >= 0 && ordered.length < DECOR_MAX_BLOCKS; rv--) ordered.push(rest[rv]);
            if (ordered.length > DECOR_MAX_BLOCKS) ordered = ordered.slice(0, DECOR_MAX_BLOCKS);
            var models = [];
            for (var k = 0; k < ordered.length; k++) {
              var model = buildBlockModel(ordered[k]);
              if (model && model.text.trim()) models.push(model);
            }
            return models;
          }

          function decorGroups(model) {
            var text = model.text;
            var groups = [];
            var seen = {};
            function push(cands) {
              if (!cands || !cands.length) return;
              if (cands.length > DECOR_MAX_CANDIDATES) cands = cands.slice(0, DECOR_MAX_CANDIDATES);
              var key = String(cands[0].start) + ':' + String(cands[0].end) + ':' + cands[0].raw;
              if (seen[key]) return;
              seen[key] = true;
              groups.push(cands);
            }

            // Inline code keeps spaces as one candidate.
            for (var i = 0; i < model.nodes.length; i++) {
              var node = model.nodes[i];
              var el = node.parentElement;
              var inCode = false;
              try { inCode = !!closest(el, 'code') && !closest(el, 'pre'); } catch (e) { /* ignore */ }
              if (!inCode) continue;
              var local = extractCandidates(node.nodeValue || '', 0, true);
              if (!local.length) continue;
              var shift = model.starts[i];
              var shifted = [];
              for (var j = 0; j < local.length; j++) {
                shifted.push({ raw: local[j].raw, start: local[j].start + shift, end: local[j].end + shift });
              }
              push(shifted);
            }

            var lineStart = 0;
            while (lineStart <= text.length) {
              var nl = text.indexOf('\n', lineStart);
              var lineEnd = nl < 0 ? text.length : nl;
              var line = text.slice(lineStart, lineEnd);
              var urls = urlRanges(line);
              var fileMatches = collectFileUrlMatches(line);
              for (var fi = 0; fi < fileMatches.length; fi++) {
                var fm = fileMatches[fi];
                push([{ raw: fm.path, start: lineStart + fm.start, end: lineStart + fm.end }]);
              }
              var anchors = [];
              var am;
              ABS_ANCHOR_RE.lastIndex = 0;
              while ((am = ABS_ANCHOR_RE.exec(line))) {
                if (inRanges(urls, am.index, am.index + am[0].length)) continue;
                anchors.push(am.index);
              }
              for (var a = 0; a < anchors.length; a++) {
                var anchorCands = extractCandidates(text, lineStart + anchors[a], false);
                if (anchorCands.length) push(anchorCands);
              }
              // Collect tokens before calling extractCandidates: it reuses the
              // same global TOKEN_RE, so re-entering it mid-iteration would reset
              // lastIndex and spin forever on the first token.
              var tokens = [];
              var tm;
              TOKEN_RE.lastIndex = 0;
              while ((tm = TOKEN_RE.exec(line))) tokens.push({ index: tm.index, text: tm[0] });
              for (var ti = 0; ti < tokens.length; ti++) {
                var s = tokens[ti].index;
                var e = s + tokens[ti].text.length;
                if (inRanges(urls, s, e)) continue;
                var covered = false;
                for (var ai = 0; ai < anchors.length; ai++) {
                  var fromAnchor = anchors[ai];
                  // Skip only a token that starts before and straddles an
                  // absolute anchor (for example "Doc: C:\Program Files\...").
                  // A relative path later on the same line must still be
                  // decorated, so tokens after an anchor are not blanket-skipped.
                  if (s <= fromAnchor && e > fromAnchor) { covered = true; break; }
                }
                if (covered) continue;
                if (!looksPathLike(cleanRaw(tokens[ti].text))) continue;
                var tokenCands = extractCandidates(text, lineStart + s, false);
                // Keep only candidates bounded by this token: extractCandidates
                // also returns an earlier absolute-path anchor on the same line,
                // which would otherwise shadow the relative path the token names.
                var own = [];
                var tokenStart = lineStart + s;
                var tokenEnd = lineStart + e;
                for (var tc = 0; tc < tokenCands.length; tc++) {
                  if (tokenCands[tc].start >= tokenStart && tokenCands[tc].end <= tokenEnd) own.push(tokenCands[tc]);
                }
                if (own.length) push(own);
              }
              if (nl < 0) break;
              lineStart = nl + 1;
            }
            return groups;
          }

          async function scanDecoration(gen) {
            if (disposed || gen !== decorGeneration) return;
            lastDecorScanAt = Date.now();
            var sid = activeSessionId(ctx);
            if (!sid) { applyDecorRanges([]); return; }
            var info = sessionInfo(ctx, sid);
            var bases = basesFor(info);
            var models = collectDecorModels();
            if (!models.length) { applyDecorRanges([]); return; }
            var controller = null;
            try { controller = new AbortController(); } catch (e) { controller = null; }
            decorAbort = controller;
            var ranges = [];
            var scanStarted = Date.now();
            var groupCount = 0;
            var stop = false;
            var statBudget = { remaining: DECOR_MAX_STAT_CALLS };
            var deadlineTimer = null;
            if (controller) {
              deadlineTimer = setTimeout(function () {
                try { controller.abort(); } catch (e) { /* ignore */ }
              }, DECOR_MAX_SCAN_MS);
            }
            try {
              for (var m = 0; m < models.length && !stop; m++) {
                if (disposed || gen !== decorGeneration) return;
                if (controller && controller.signal.aborted) break;
                var model = models[m];
                var groups = decorGroups(model);
                var intervals = [];
                var blockGroupStart = groupCount;
                for (var g = 0; g < groups.length; g++) {
                  if (disposed || gen !== decorGeneration) return;
                  if (controller && controller.signal.aborted) { stop = true; break; }
                  if (blockGroupStart >= 0 && groupCount - blockGroupStart >= DECOR_MAX_GROUPS_PER_BLOCK) break;
                  if (groupCount >= DECOR_MAX_GROUPS || Date.now() - scanStarted > DECOR_MAX_SCAN_MS) { stop = true; break; }
                  if (statBudget.remaining <= 0) { stop = true; break; }
                  groupCount++;
                  var resolved = null;
                  try {
                    resolved = await resolveCandidates(ctx, sid, bases, groups[g], controller ? controller.signal : undefined, statBudget);
                  } catch (e) { resolved = null; }
                  if (controller && controller.signal.aborted) { stop = true; break; }
                  if (statBudget.remaining <= 0) { stop = true; break; }
                  if (!resolved || !resolved.candidate) continue;
                  var start = resolved.candidate.start;
                  var end = resolved.candidate.end;
                  if (!(end > start) || start < 0 || end > model.text.length) continue;
                  var overlap = false;
                  for (var k = 0; k < intervals.length; k++) {
                    if (start < intervals[k][1] && end > intervals[k][0]) { overlap = true; break; }
                  }
                  if (overlap) continue;
                  var range = rangeForModel(model, start, end);
                  if (!range) continue;
                  intervals.push([start, end]);
                  ranges.push(range);
                }
              }
              if (deadlineTimer) { clearTimeout(deadlineTimer); deadlineTimer = null; }
              if (disposed || gen !== decorGeneration) return;
              decorAbort = null;
              applyDecorRanges(ranges);
            } catch (e) {
              decorAbort = null;
              if (gen === decorGeneration) { /* keep previous decoration */ }
            } finally {
              if (deadlineTimer) { clearTimeout(deadlineTimer); deadlineTimer = null; }
            }
          }

          function scheduleDecoration(delay) {
            if (disposed) return;
            if (decorAbort) {
              try { decorAbort.abort(); } catch (e) { /* ignore */ }
              decorAbort = null;
            }
            if (decorTimer) clearTimeout(decorTimer);
            var gen = ++decorGeneration;
            var wait = typeof delay === 'number' ? delay : DECOR_SCAN_DELAY_MS;
            // Throttle full rescans during streaming: never run more than about
            // two decoration scans per second even if the mutation stream is hot.
            var since = Date.now() - lastDecorScanAt;
            if (lastDecorScanAt && since >= 0 && since < DECOR_MIN_SCAN_INTERVAL_MS) {
              wait = Math.max(wait, DECOR_MIN_SCAN_INTERVAL_MS - since);
            }
            decorTimer = setTimeout(function () {
              decorTimer = null;
              if (disposed || gen !== decorGeneration) return;
              void scanDecoration(gen);
            }, wait);
          }

          function startDecorObserver() {
            if (decorObserver || typeof MutationObserver === 'undefined' || !document.body) return;
            decorObserver = new MutationObserver(function (mutations) {
              if (disposed) return;
              var external = false;
              for (var i = 0; i < mutations.length; i++) {
                var mutation = mutations[i];
                var target = mutation.target;
                var el = target && target.nodeType === 1 ? target : target && target.parentElement;
                // Ignore our own overlay/style mutations; otherwise rendering
                // boxes would retrigger the observer on every frame.
                try {
                  if (el && el.closest && el.closest('[data-dsh-path-links-layer],[data-dsh-path-links-style]')) continue;
                } catch (e) { /* ignore */ }
                external = true;
                var relevant = false;
                if (el && el.closest && el.closest(CHAT_ROOT_SELECTOR)) relevant = true;
                if (!relevant) {
                  var added = mutation.addedNodes || [];
                  for (var a = 0; a < added.length && !relevant; a++) {
                    var an = added[a];
                    if (an && an.nodeType === 1 && (an.matches && an.matches(CHAT_ROOT_SELECTOR) || an.querySelector && an.querySelector(CHAT_ROOT_SELECTOR))) relevant = true;
                  }
                }
                if (!relevant) {
                  var removed = mutation.removedNodes || [];
                  for (var r = 0; r < removed.length && !relevant; r++) {
                    var rn = removed[r];
                    if (rn && rn.nodeType === 1 && (rn.matches && rn.matches(CHAT_ROOT_SELECTOR) || rn.querySelector && rn.querySelector(CHAT_ROOT_SELECTOR))) relevant = true;
                  }
                }
                if (!relevant) continue;
                scheduleDecoration(DECOR_SCAN_DELAY_MS);
                return;
              }
              // Layout can change without chat mutations (right sidebar, window
              // resize, host panels); keep overlay boxes aligned.
              if (external) scheduleDecorPosition();
            });
            try { decorObserver.observe(document.body, { childList: true, subtree: true, characterData: true }); } catch (e) { decorObserver = null; }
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
            var rect = rectForHit(hit, hit.candidates[0].start, hit.candidates[0].end);
            return { hit: hit, sid: sid, bases: bases, rect: rect };
          }

          function hoverKey(hit) {
            var c = hit.candidates[0];
            return c.raw + '\u0000' + String(c.start) + '\u0000' + String(c.end);
          }

          function hoverOwner(hit) {
            return hit && hit.model ? hit.model.root : hit && hit.node;
          }

          function processHover() {
            if (disposed) return;
            if (selectionText().length > 0) { clearHover(); return; }
            var target = currentTarget();
            if (!target) { clearHover(); return; }
            var key = hoverKey(target.hit);
            if (hoverState && hoverState.node === hoverOwner(target.hit) && hoverState.key === key) {
              if (hoverState.status === 'ok') {
                var shownRect = hoverState.rect || target.rect;
                if (shownRect) showHighlight(shownRect);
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
            hoverState = { node: hoverOwner(target.hit), key: key, status: 'pending', at: Date.now() };
            var timer = setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, STAT_TIMEOUT_MS);
            resolveCandidates(ctx, target.sid, target.bases, target.hit.candidates, controller.signal).then(function (resolved) {
              clearTimeout(timer);
              if (disposed || seq !== hoverSeq || !hoverState || hoverState.status !== 'pending') return;
              if (hoverController === controller) hoverController = null;
              if (!resolved) {
                hoverState = { node: hoverOwner(target.hit), key: key, status: 'failed', at: Date.now() };
                hideHighlight();
                setPointer(false);
                return;
              }
              var rect = rectForHit(target.hit, resolved.candidate.start, resolved.candidate.end);
              if (!rect) {
                hoverState = { node: hoverOwner(target.hit), key: key, status: 'failed', at: Date.now() };
                hideHighlight();
                setPointer(false);
                return;
              }
              // Only show the highlight while the pointer is still inside it.
              if (pointerX < rect.left - 4 || pointerX > rect.right + 4 || pointerY < rect.top - 4 || pointerY > rect.bottom + 4) return;
              hoverState = { node: hoverOwner(target.hit), key: key, status: 'ok', at: Date.now(), target: resolved, rect: rect };
              showHighlight(rect);
              setPointer(true);
            }).catch(function () {
              clearTimeout(timer);
              if (disposed || seq !== hoverSeq || !hoverState || hoverState.status !== 'pending') return;
              hoverState = { node: hoverOwner(target.hit), key: key, status: 'failed', at: Date.now() };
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
            scheduleDecorPosition();
          }

          function onScroll() {
            if (disposed) return;
            clearHover();
            scheduleDecorPosition();
            // A long chat virtualizes/fades old content; re-prioritize the
            // viewport after scrolling so off-keyboard cards are not starved
            // by the block budget.
            scheduleDecoration(DECOR_SCAN_DELAY_MS);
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
            decorGeneration++;
            if (decorTimer) { clearTimeout(decorTimer); decorTimer = null; }
            if (decorAbort) { try { decorAbort.abort(); } catch (e) { /* ignore */ } decorAbort = null; }
            if (decorObserver) { try { decorObserver.disconnect(); } catch (e) { /* ignore */ } decorObserver = null; }
            if (decorPositionRaf != null) {
              try {
                if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(decorPositionRaf);
                else clearTimeout(decorPositionRaf);
              } catch (e) { /* ignore */ }
              decorPositionRaf = null;
            }
            decorRanges = [];
            clearDecorHighlights();
            removeStyle();
            try { verifyCache.clear(); } catch (e) { /* ignore */ }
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
            decorOverlay = null;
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

          if (decorSupported) ensureStyle();
          startDecorObserver();
          scheduleDecoration(0);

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
          isExcludedInlineTextNode: isExcludedInlineTextNode,
          nearestBlock: nearestBlock,
          buildBlockModel: buildBlockModel,
          modelForTextNode: modelForTextNode,
          modelOffsetFor: modelOffsetFor,
          locateModelOffset: locateModelOffset,
          rangeForModel: rangeForModel,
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
