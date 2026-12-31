// index.html inside the course ZIP: one file that works straight from the
// folder, without a network. Names, addresses and texts come from Moodle, so
// everything is escaped here, the page's own policy allows only its one script
// (by a random number no file can know), and that script writes text, not HTML.
(function (MH) {
  'use strict';
  const { escapeHtml: esc, formatSize, splitExt } = MH;
  const safeHref = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '#');
  const fileHref = (p) => esc(p.split('/').map(encodeURIComponent).join('/'));

  const TYPES = [
    ['pdf', /^pdf$/], ['slides', /^(?:pp[ts][xm]?|pot[xm]?|odp|key)$/], ['docs', /^(?:do[ct][xm]?|odt|rtf|txt|md|tex|pages|epub)$/], ['sheets', /^(?:xl[st][xmb]?|ods|csv|tsv|sav|numbers)$/],
    ['media', /^(?:mp4|mkv|mov|webm|avi|wmv|m4v|mp3|m4a|wav|ogg|aac)$/], ['images', /^(?:png|jpe?g|gif|svg|webp|bmp|heic|tiff?)$/],
  ];
  const typeOf = (f) => { if (f.own) return 'pages'; const ext = splitExt(f.path)[1].slice(1).toLowerCase(); return TYPES.find(([, re]) => re.test(ext))?.[0] || 'other'; };

  // ----- The text of the files, for the search -----
  // Short enough to stay a quick page: 4 million characters, about 2 MB packed.
  const ALL = 4e6, LEAST = 15000;
  async function pack(files) {
    const list = files.map((f, i) => [i, f.text]).filter(([, text]) => text?.length);
    if (!list.length || typeof CompressionStream === 'undefined') return '';
    const share = Math.max(LEAST, ALL / list.length);
    let left = ALL;
    const out = [];
    for (const [i, pages] of list) {
      let own = Math.min(left, share);
      const kept = [];
      for (const { n, text } of pages) {
        if (own <= 0) break;
        const s = text.slice(0, own).replace(/[\u0591-\u05bd\u05bf-\u05c7]/g, '').replace(/\s+/g, ' ');
        own -= s.length; left -= s.length;
        kept.push([n, s]);
      }
      out.push([i, kept]);
    }
    const bytes = new Uint8Array(await new Response(new Blob([JSON.stringify(out)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // ----- The page -----
  async function courseIndex(d) {
    const files = d.sections.flatMap((s) => s.items.flatMap((it) => d.byItem.get(it) || [])), number = new Map(files.map((f, i) => [f, i]));
    const packed = await pack(files), nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const counts = {};
    // data-s: what the search looks in; data-t: the type; data-i: its text.
    const row = (type, name, body, i) => { counts[type] = (counts[type] || 0) + 1; return `<li data-t="${type}" data-s="${esc(name)}"${i === undefined ? '' : ` data-i="${i}"`}>${body}</li>`; };
    const source = (it) => (/^https?:/i.test(it.url || '') ? `<a class="src" href="${safeHref(it.url)}" aria-label="${esc(t('pack.source.of', { name: it.name }))}">${esc(t('pack.source'))}</a>` : '');
    const item = (it) => {
      const own = d.byItem.get(it) || [], err = d.errors.find((e) => e.item === it);
      const to = (d.linksOf.get(it) || []).find((l) => /^https?:/i.test(l.url));
      if (!own.length) return row(err || !to ? 'other' : to.kind === 'recording' ? 'media' : 'links', it.name, `<span class="k">${err ? '!' : ''}</span><span class="w">${to && !err ? `<a class="t" href="${safeHref(to.url)}"><bdi>${esc(it.name)}</bdi></a>` : `<bdi>${esc(it.name)}</bdi>`}</span>${err ? `<span class="m err">${esc(t('pack.failed', { why: moodleReason(MH_LANG, err.message) }))}</span>` : ''}${source(it)}`);
      return own.map((f) => {
        const parts = f.path.split('/'), base = parts.pop(), [name, ext] = splitExt(base), where = parts.slice(1).join(' / ');
        const about = where || (MH.squash(name) === MH.squash(it.name) ? '' : it.name);
        return row(typeOf(f), `${base} ${it.name} ${where}`, `<span class="k">${esc(ext.slice(1, 6))}</span><span class="w"><a class="t" href="${fileHref(f.path)}"><bdi>${esc(name)}</bdi></a>${about ? `<small><bdi>${esc(about)}</bdi></small>` : ''}</span>${f.md ? `<a class="src" href="${fileHref(f.md)}">MD</a>` : ''}<span class="m n"><bdi>${formatSize(f.size)}</bdi></span>${source(it)}`, number.get(f));
      }).join('');
    };
    const section = (title, rows, size) => (rows ? `<details open><summary><h2><bdi>${esc(title)}</bdi></h2>${size ? `<span class="m n"><bdi>${formatSize(size)}</bdi></span>` : ''}</summary><ul>${rows}</ul></details>` : '');
    const link = (type) => (r) => row(type, r.name || r.url, `<span class="k"></span><span class="w"><a class="t" href="${safeHref(r.url)}"><bdi>${esc(r.name || r.url)}</bdi></a></span>`);
    const when = (e) => new Date(e.start).toLocaleString(MH_LANG === 'en' ? 'en-GB' : 'he-IL', { dateStyle: 'medium', timeStyle: 'short' });
    // A link with a row of its own above needs no second one.
    const listed = new Set(d.items.filter((it) => !d.byItem.has(it)).flatMap((it) => d.linksOf.get(it) || []));
    const body = d.sections.map((s) => section(s.name || t('pack.general'), s.items.map(item).join(''), s.items.reduce((n, it) => n + (d.byItem.get(it) || []).reduce((k, f) => k + f.size, 0), 0))).join('')
      + section(t('pack.deadlines'), [...d.events].sort((a, b) => a.start - b.start).map((e) => row('other', e.summary, `<span class="k"></span><span class="w"><a class="t" href="${safeHref(e.url)}"><bdi>${esc(e.summary)}</bdi></a></span><span class="m"><bdi>${esc(when(e))}</bdi></span>`)).join(''))
      + section(t('pack.recordings'), d.recordings.filter((l) => !listed.has(l)).map(link('media')).join('')) + section(t('pack.links'), d.links.filter((l) => !listed.has(l)).map(link('links')).join(''));
    const kinds = Object.keys(counts).sort((a, b) => (a === 'other') - (b === 'other') || (a === 'links') - (b === 'links') || counts[b] - counts[a]);
    const chip = (id, label, n) => `<button type="button" data-f="${id}" aria-pressed="${!id}">${esc(label)} <span class="n">${n}</span></button>`;
    const total = files.reduce((n, f) => n + f.size, 0);
    const says = Object.fromEntries(['pack.none', 'pack.found', 'pack.found|1', 'pack.more', 'pack.more|1', 'pack.at.page', 'pack.at.slide', 'pack.at.part'].map((k) => [k, MH_STRINGS[k][MH_LANG === 'en' ? 1 : 0]]));
    const json = (x) => JSON.stringify(x).replace(/</g, '\\u003c');
    return `<!doctype html><html lang="${MH_LANG}" dir="${MH_LANG === 'en' ? 'ltr' : 'rtl'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.courseName)}</title><style nonce="${nonce}">${MH.campus.sheet(MH.campus.resolve(d.courseUrl, MH.campus.rules()))}${CSS}</style></head><body>
<header><h1><bdi>${esc(d.courseName)}</bdi></h1><p class="sum"><span>${esc(t('pack.files', { n: d.fileCount }))}</span><span class="n"><bdi>${formatSize(total)}</bdi></span><span>${esc(t('pack.date', { date: d.now.toLocaleDateString(MH_LANG === 'en' ? 'en-GB' : 'he-IL') }))}</span><a href="${safeHref(d.courseUrl)}">${esc(t('pack.moodle'))}</a></p></header>
<div class="bar"><input type="search" id="q" placeholder="${esc(t(packed ? 'pack.search.text' : 'pack.search.names'))}" aria-label="${esc(t('pack.search'))}" title="${esc(t('pack.search.keys'))}" autocomplete="off" spellcheck="false">
${kinds.length > 1 ? `<div class="chips" role="group" aria-label="${esc(t('pack.type'))}">${chip('', t('pack.type.all'), Object.values(counts).reduce((a, b) => a + b, 0))}${kinds.map((k) => chip(k, k === 'links' ? t('pack.links') : t(`pack.type.${k}`), counts[k])).join('')}</div>` : ''}<p id="state" role="status"></p></div>
<main>${body}</main>
<script type="application/json" id="says">${json(says)}</script><script type="application/octet-stream" id="text">${packed}</script>
<script nonce="${nonce}">(${page})();</script></body></html>`;
  }

  // Geometry as in ui/theme.css; the colours come from the campus of the course.
  const CSS = `*{box-sizing:border-box}[hidden]{display:none!important}html{border-top:3px solid var(--brand-mark);background:var(--bg-canvas)}
body{margin:0 auto;max-width:920px;padding:24px 20px 96px;color:var(--text-primary);font:14px/1.52 Rubik,Heebo,"Segoe UI Variable","Segoe UI",-apple-system,"Arial Hebrew",system-ui,sans-serif}
h1{margin:0 0 4px;font-size:22px;font-weight:650;line-height:1.35;overflow-wrap:anywhere}.sum{display:flex;flex-wrap:wrap;gap:4px 16px;margin:0 0 12px;color:var(--text-muted);font-size:13px}a{color:var(--accent-text);text-underline-offset:3px}.n{font-variant-numeric:tabular-nums}
.bar{position:sticky;top:0;z-index:1;margin-inline:-4px;padding:8px 4px;background:var(--bg-canvas)}input{width:100%;min-height:44px;padding:8px 14px;font:inherit;font-size:15px;color:inherit;background:var(--bg-surface);border:1px solid var(--border-control);border-radius:8px}input:hover{border-color:var(--border-strong)}input::placeholder{color:var(--text-muted);opacity:1}
:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}input:focus-visible{outline-offset:0;border-color:var(--focus-ring)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}button{min-height:32px;padding:3px 12px;font:inherit;font-size:13px;font-weight:500;color:var(--text-secondary);background:var(--bg-surface);border:1px solid var(--border-control);border-radius:99px;cursor:pointer;transition:background-color .14s,border-color .14s}button:hover{background:var(--bg-subtle);border-color:var(--border-strong);color:var(--text-primary)}
button[aria-pressed=true]{background:var(--accent-solid);border-color:var(--accent-edge);color:var(--accent-on-solid);font-weight:600}button[aria-pressed=true]:hover{background:var(--accent-solid-hover)}#state{margin:6px 0 0;font-size:13px;color:var(--text-muted)}#state:empty{display:none}
details{margin-top:10px;border:1px solid var(--border-subtle);border-radius:10px;background:var(--bg-surface);overflow:clip}summary{display:flex;align-items:center;gap:10px;min-height:48px;padding:8px 16px;cursor:pointer;list-style:none;border-radius:10px}summary:hover{background:var(--bg-subtle)}summary:focus-visible{outline-offset:-2px}summary::-webkit-details-marker{display:none}summary::before{content:"";width:7px;height:7px;margin:0 2px;flex:none;border:solid var(--text-muted);border-width:0 1.5px 1.5px 0;transform:rotate(-45deg);transition:transform .2s cubic-bezier(.4,0,.2,1)}[dir=rtl] summary::before{transform:rotate(135deg)}details[open]>summary::before{transform:rotate(45deg)}
h2{flex:1;margin:0;font-size:15px;font-weight:600;overflow-wrap:anywhere}ul{list-style:none;margin:0;padding:4px 0;border-top:1px solid var(--border-subtle)}li{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline;padding:8px 16px}li:not([hidden])~li{border-top:1px solid var(--border-subtle)}li:hover{background:var(--bg-subtle)}
.k{width:44px;flex:none;color:var(--text-muted);font:600 11px/1 "Cascadia Code",ui-monospace,Consolas,monospace;text-transform:uppercase}.w{flex:1 1 240px;min-width:0;overflow-wrap:anywhere}.w a{color:var(--text-primary);font-weight:500;text-decoration-color:var(--border-control)}.w a:hover{color:var(--accent-text);text-decoration-color:currentColor}.w small{display:block;color:var(--text-muted);font-size:12px}.m,.src{color:var(--text-muted);font-size:12px;white-space:nowrap}.err{padding:1px 8px;border:1px solid var(--status-danger-border);border-radius:6px;background:var(--status-danger-bg);color:var(--status-danger-fg);white-space:normal}
.hits{flex-basis:100%;margin:4px 0 2px;padding-inline-start:56px;font-size:13px;color:var(--text-secondary)}.hits a,.hits span{display:block;padding:3px 0;color:inherit;text-decoration:none;overflow-wrap:anywhere}.hits a:hover{color:var(--text-primary)}.hits b{color:var(--accent-text);font-weight:600;margin-inline-end:8px}mark{background:var(--mark);color:var(--mark-ink);border-radius:3px;padding:0 2px}
@media(max-width:560px){body{padding:16px 12px 64px}li,summary{padding-inline:12px}.k{width:34px}.w{flex-basis:150px}.hits{padding-inline-start:46px}}@media(prefers-reduced-motion:reduce){*,::before{transition:none!important}}
@media print{html{border:0;background:none}.bar,.src,.chips{display:none}body{max-width:none;padding:0;font-size:10pt}details{border:0;break-inside:auto}summary::before{display:none}summary,li{padding-inline:0}li{break-inside:avoid}h2{break-after:avoid}}`;

  // Runs inside the saved page, so it uses nothing from out here.
  function page() {
    const $ = (id) => document.getElementById(id), box = $('q'), says = JSON.parse($('says').textContent);
    const say = (key, n) => (n === 1 && says[key + '|1'] || says[key]).replace('{n}', n);
    // One character for one character, so places found here fit the original.
    const FINAL = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ', '״': '"', '”': '"', '“': '"', '׳': "'", '’': "'", '־': '-', '–': '-' };
    const plain = (s) => s.replace(/[A-Z]+/g, (c) => c.toLowerCase()).replace(/[ךםןףץ״”“׳’־–]/g, (c) => FINAL[c]);
    const rows = [...document.querySelectorAll('li')].map((el) => ({ el, name: plain(el.dataset.s), type: el.dataset.t, text: null, href: el.querySelector('a.t')?.getAttribute('href') || '' }));
    const byText = new Map(rows.filter((r) => r.el.dataset.i).map((r) => [Number(r.el.dataset.i), r]));
    let type = '', loading = null;

    function load() {
      const packed = $('text').textContent;
      if (!packed || typeof DecompressionStream === 'undefined') return Promise.resolve();
      return loading = loading || (async () => {
        const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
        const list = JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
        for (const [i, pages] of list) if (byText.has(i)) byText.get(i).text = pages.map(([n, s]) => ({ n, s, find: plain(s) }));
      })().catch(() => {});
    }

    function snippet(row, p, words) {
      // The place on the page where most of the words are close together.
      const WIDE = 150, start = (at) => (at < 50 ? 0 : p.s.lastIndexOf(' ', at - 40) + 1);
      let from = 0, best = 0;
      for (const w of words) for (let at = p.find.indexOf(w), tries = 0; at >= 0 && tries < 40; at = p.find.indexOf(w, at + 1), tries++) {
        const part = p.find.slice(start(at), start(at) + WIDE), n = words.filter((x) => part.includes(x)).length;
        if (n > best) { best = n; from = start(at); }
      }
      const cut = p.s.length > from + WIDE, end = cut ? Math.max(from + 40, p.s.lastIndexOf(' ', from + WIDE)) : p.s.length;
      const s = p.s.slice(from, end), find = p.find.slice(from, end);
      const pdf = /\.pdf$/i.test(row.href), el = document.createElement(row.href ? 'a' : 'span'), body = document.createElement('bdi');
      if (row.href) el.href = row.href + (pdf ? '#page=' + p.n : '');
      if (row.text.length > 1 || p.n > 1) { const b = document.createElement('b'); b.textContent = say(pdf || /\.do[ct]x$/i.test(row.href) ? 'pack.at.page' : /\.pp[ts]x$/i.test(row.href) ? 'pack.at.slide' : 'pack.at.part', p.n); el.append(b); }
      if (from) body.append('…');
      for (let i = 0; i < s.length;) {
        const next = words.map((w) => [find.indexOf(w, i), w.length]).filter((x) => x[0] >= 0).sort((a, b) => a[0] - b[0] || b[1] - a[1])[0];
        if (!next) { body.append(s.slice(i)); break; }
        const m = document.createElement('mark');
        m.textContent = s.slice(next[0], next[0] + next[1]);
        body.append(s.slice(i, next[0]), m);
        i = next[0] + next[1];
      }
      if (cut) body.append('…');
      el.append(body);
      return el;
    }

    let turn = 0;
    async function show() {
      const mine = ++turn, words = plain(box.value).split(/\s+/).filter(Boolean);
      const inside = words.join('').length > 1;
      if (inside) await load();
      if (mine !== turn) return;
      let found = 0;
      for (const r of rows) {
        r.el.querySelector('.hits')?.remove();
        const named = words.every((w) => r.name.includes(w)), right = !type || r.type === type;
        // All the words on one page; the name may stand in for some of them.
        const hits = right && inside && r.text ? r.text.filter((p) => words.some((w) => p.find.includes(w)) && words.every((w) => p.find.includes(w) || r.name.includes(w))) : [];
        r.el.hidden = !right || !named && !hits.length;
        if (r.el.hidden) continue;
        found++;
        if (!hits.length) continue;
        const list = document.createElement('div');
        list.className = 'hits';
        list.append(...hits.slice(0, 3).map((p) => snippet(r, p, words)));
        if (hits.length > 3) { const more = document.createElement('span'); more.textContent = say('pack.more', hits.length - 3); list.append(more); }
        r.el.append(list);
      }
      for (const d of document.querySelectorAll('details')) { d.hidden = !d.querySelector('li:not([hidden])'); if (words.length) d.open = true; }
      $('state').textContent = !words.length && !type ? '' : found ? say('pack.found', found) : says['pack.none'];
    }

    box.addEventListener('input', show);
    box.addEventListener('focus', load, { once: true });
    document.querySelector('.chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      type = b.dataset.f;
      for (const x of b.parentElement.children) x.setAttribute('aria-pressed', String(x === b));
      show();
    });
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '/' && document.activeElement !== box) { e.preventDefault(); box.focus(); box.select(); }
      else if (e.key === 'Escape' && (box.value || document.activeElement !== box)) { box.value = ''; box.focus(); show(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const links = [...document.querySelectorAll('li:not([hidden]) a.t, li:not([hidden]) .hits a')].filter((a) => a.offsetParent), i = links.indexOf(document.activeElement), to = i + (e.key === 'ArrowDown' ? 1 : -1);
        if (i < 0 && document.activeElement !== box && document.activeElement !== document.body) return;
        e.preventDefault();
        if (to < 0) box.focus(); else links[to]?.focus();
      }
    });
    if (box.value) show(); // the browser's "back" keeps what was typed
  }

  Object.assign(MH, { courseIndex });
})(self.MH = self.MH || {});
