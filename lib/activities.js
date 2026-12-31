// Moodle activities beyond files: quizzes, forums, glossaries, wikis and more,
// each saved as a page that reads offline. MH.fetchItem (lib/moodle.js) calls
// MH.activities[type](item, ctx).
//
// What a fetcher returns, for the pack and the study page:
//   { path, blob }           a file; `path` is relative to the section's folder
//   { path, blob, text }     a page made here. text: [{ n, text }] is what it
//                            says, ready for the `docs` store as `pages`:
//                              page, assign, coursepage  one per page / section
//                              book, wiki                one per chapter / page
//                              forum                     one per discussion
//                              glossary, data            one per entry; in a glossary the first line is the term
//                              quiz                      one per question; a file per attempt
//                            Own submissions and feedback carry no text, or an
//                            empty list: they are not course material.
//   { path, blob, linked }   a file such a page points at by its name: do not
//                            rename it, and keep it in the page's folder
//   { kind: 'link' }         nothing could or may be saved, only the address
//   { kind: 'problem' }      one file or part failed
//   { kind: 'print' }        a fingerprint, to notice changes next time
//
// Only looking is allowed. Never open an address that starts an attempt,
// answers, or saves a preference. Checked in Moodle's source:
//   lesson/view.php          starts the lesson and its clock for a student
//   scorm/view.php           may go straight on to the player
//   forum mode= and o=, glossary/data/assign perpage=, lesson/edit.php mode=
//                            are saved as the user's preference
(function (MH) {
  'use strict';
  const { MHError, squash, cleanText, parseHtml } = MH;
  const { PARALLEL, getHtml, isFileAddress, mainOf, nameOf, named, folderOf, printOf, pageUrl, snapshot, plainText, offlinePage, isBlank, act, hrefs } = MH.moodlePage;

  const load = async (url, ctx) => { const p = await getHtml(url, { signal: ctx.signal }); return Object.assign(parseHtml(p.html, p.url), { at: p.url }); };
  const only = (item) => [{ kind: 'link', type: item.type, name: item.name, url: item.url }];
  const el = (doc, tag, cls, ...kids) => { const e = doc.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((k) => k != null && k !== '')); return e; };
  // Addresses are always built here, from numbers found in links. A link itself
  // is never followed: anyone can write one in a post.
  const idIn = (url, name) => param(url, name).match(/^\d+$/)?.[0] || '';
  const param = (url, name) => { try { return new URL(url).searchParams.get(name) || ''; } catch { return ''; } };
  const print = (item, doc) => ({ kind: 'print', print: printOf(item, doc) });
  const intro = (doc) => { const i = doc.querySelector('#intro, .activity-description, [data-region="activity-description"]'); const s = i && snapshot(i); return s && !isBlank(s) ? s : null; };
  // Fetches many pages; one that fails is named at the end of the file.
  async function loadAll(list, ctx, failed, read) {
    return (await MH.pool(list, PARALLEL, async (x) => {
      try { return await read(x); } catch (e) {
        if (e.code === 'cancelled' || e.code === 'auth') throw e;
        failed.push({ name: x.name || x.url, message: e.message });
        return null;
      }
    })).filter(Boolean);
  }
  const problems = (failed) => failed.map((f) => ({ kind: 'problem', name: f.name, message: f.message }));

  // ----- Quizzes -----
  const MARKS = [[/grade_correct|text-success|fa-check/, '✓', 'mh-ok'], [/grade_incorrect|text-danger|fa-(?:times|xmark|remove)/, '✗', 'mh-no'], [/grade_partial|text-warning/, '◐', 'mh-half']];
  // Answer fields become text, so what was chosen can be read, printed,
  // searched and copied.
  function answersAsText(root) {
    const doc = root.ownerDocument, say = (cls, text) => el(doc, 'span', cls, text);
    for (const n of root.querySelectorAll('.feedbacktrigger')) {
      const tip = new DOMParser().parseFromString(n.dataset.content || n.dataset.bsContent || '', 'text/html').body;
      tip.querySelectorAll('br').forEach((b) => b.replaceWith(', '));
      const mark = n.querySelector('i, img');
      n.replaceWith(...(mark ? [mark] : []), say('mh-fb', ` (${squash(tip.textContent)}) `));
    }
    for (const n of root.querySelectorAll('i.icon, img.icon, img.questioncorrectnessicon')) {
      const m = MARKS.find(([re]) => re.test(`${n.className} ${n.getAttribute('src') || ''}`));
      if (m) n.replaceWith(say(m[2], ` ${m[1]} `));
    }
    // Words dragged into gaps, or onto a picture.
    for (const n of root.querySelectorAll('input.placeinput')) {
      const place = n.className.match(/\bplace(\d+)\b/)?.[1], group = n.className.match(/\bgroup(\d+)\b/)?.[1], scope = n.closest('.formulation') || root;
      const home = scope.querySelector(`.draghome.choice${CSS.escape(n.value)}.group${group}`);
      const text = (home && (squash(home.textContent) || home.alt)) || act('act.noAnswer'), gap = scope.querySelector(`.drop.place${place}`);
      if (gap) gap.replaceWith(say('mh-in', text)); else n.replaceWith(el(doc, 'div', '', `${place}. `, say('mh-in', text)));
    }
    for (const n of root.querySelectorAll('input, textarea, select')) {
      const type = n.localName === 'input' ? (n.getAttribute('type') || 'text') : n.localName;
      if (type === 'radio' || type === 'checkbox') n.replaceWith(say(n.hasAttribute('checked') ? 'mh-ok-pick' : '', (type === 'radio' ? (n.hasAttribute('checked') ? '◉' : '○') : n.hasAttribute('checked') ? '☑' : '☐') + ' '));
      else if (type === 'select') { const o = n.querySelector('option[selected]'); n.replaceWith(say('mh-in', o && !/^0?$/.test(o.value) ? squash(o.textContent) : o && o.value === '0' && n.closest('.subquestion') ? squash(o.textContent) : act('act.noAnswer'))); }
      else if (type === 'textarea') { const d = el(doc, 'div', 'mh-in', n.textContent || act('act.noAnswer')); d.style.whiteSpace = 'pre-wrap'; n.replaceWith(d); }
      else if (type === 'text' || type === 'number') n.replaceWith(say('mh-in', n.getAttribute('value') || act('act.noAnswer')));
      else n.remove();
    }
  }
  const STATE = { correct: 'mh-ok', partiallycorrect: 'mh-half', incorrect: 'mh-no', notanswered: 'mh-no' };
  function question(que) {
    const doc = que.ownerDocument, box = el(doc, 'section', 'mh-item');
    const info = que.querySelector('.info'), body = que.querySelector('.content') || que;
    const state = cleanText(info?.querySelector('.state')), cls = Object.keys(STATE).find((k) => que.classList.contains(k));
    box.append(el(doc, 'h2', '', cleanText(info?.querySelector('.no'))));
    const meta = [state && el(doc, 'span', STATE[cls] || '', state), cleanText(info?.querySelector('.grade'))].filter(Boolean);
    if (meta.length) box.append(el(doc, 'p', 'mh-meta', ...meta.flatMap((m, i) => (i ? [' · ', m] : [m]))));
    const copy = snapshot(body, '.questionflag, .im-controls, .submitbtns, .answercontainer .draghome.dragplaceholder', answersAsText);
    copy.querySelectorAll('.rightanswer').forEach((n) => n.classList.add('mh-right'));
    // A label is a block in Moodle's layout; here the mark and the answer
    // belong on one line.
    copy.querySelectorAll('.answer .d-flex, .answer .flex-fill, .answer .flex-fill > p:only-child').forEach((n) => { n.style.display = 'inline'; });
    box.append(...copy.childNodes);
    return box;
  }

  async function quiz(item, ctx) {
    // What somebody answered is theirs, and an exam should not be passed on.
    if (ctx.shareMode) return only(item);
    const view = named(item, await load(item.url, ctx)), attempts = new Map();
    for (const a of mainOf(view).querySelectorAll('a[href*="/mod/quiz/review.php"]')) {
      const id = idIn(a.href, 'attempt'), row = a.closest('tr');
      const n = cleanText(a.closest('.card')?.querySelector('.card-title, .card-header') || row?.cells[0]).match(/\d+/)?.[0];
      if (id && !attempts.has(id)) attempts.set(id, { id, n: +n || 0 });
    }
    const list = [...attempts.values()].sort((a, b) => a.id - b.id), failed = [], used = new Set(), out = [];
    const got = await loadAll(list.map((a, i) => ({ ...a, n: a.n || i + 1, name: act('act.attempt', { n: a.n || i + 1 }), url: `${MH.site.baseOf(item.url)}/mod/quiz/review.php?attempt=${a.id}&cmid=${item.id}&showall=1` })), ctx, failed, async (a) => ({ ...a, doc: await load(a.url, ctx) }));
    const folder = folderOf(item);
    for (const { n, doc, url } of got) {
      const ques = [...doc.querySelectorAll('.que')];
      if (!ques.length) continue;
      const root = el(doc, 'div');
      const summary = doc.querySelector('table.quizreviewsummary');
      if (summary) root.append(snapshot(summary, 'caption'));
      const boxes = ques.map(question);
      root.append(...boxes);
      const text = boxes.map((b, i) => ({ n: i + 1, text: plainText(b) }));
      out.push(...await offlinePage({ ...item, url }, root, ctx, { path: list.length > 1 ? `${folder}/${act('act.attempt', { n })}.html` : '', title: list.length > 1 ? act('act.quiz.title', { name: item.name || nameOf(view), n }) : item.name || nameOf(view), text, used }));
    }
    return [...(out.length ? out : only(item)), ...problems(failed), print(item, view)];
  }

  // ----- Forums -----
  const DISCUSSIONS = 500;
  const POST = '[data-region="post"], .forumpost';
  function postOf(post, share) {
    // The post itself, without the replies that sit inside its element.
    const mine = (sel) => [...post.querySelectorAll(sel)].find((n) => n.closest(POST) === post || n.closest('[data-region="post"]') === post);
    const time = mine('time') || mine('.author');
    const author = mine('a[href*="/user/view.php"], a[href*="/user/profile.php"]');
    const body = mine('.post-content-container, .post-message, .posting, .content') || null;
    const files = [...post.querySelectorAll('a[href*="/mod_forum/attachment/"], .attachedimages img')].filter((n) => (n.closest('[data-region="post"]') || n.closest(POST)) === post);
    return {
      id: post.dataset.postId || post.id.replace(/\D/g, ''), subject: cleanText(mine('[data-region-content="forum-post-core-subject"], .subject')),
      author: share ? '' : cleanText(author), date: time?.localName === 'time' ? cleanText(time) : '', body, files,
    };
  }
  // Posts of a page with their depth. Moodle nests replies in several ways.
  function postsOf(doc, share) {
    const all = [...mainOf(doc).querySelectorAll('[data-region="post"]')];
    const posts = all.length ? all : [...mainOf(doc).querySelectorAll('.forumpost')];
    return posts.map((p) => {
      let depth = 0;
      for (let up = p.parentElement; up; up = up.parentElement) if (up.matches('.indent, [data-region="replies-container"]')) depth++;
      return { ...postOf(p, share), depth };
    });
  }

  async function forum(item, ctx) {
    const view = named(item, await load(item.url, ctx)), main = mainOf(view), failed = [];
    const found = new Map(); // discussion id -> title
    const collect = (doc) => {
      for (const a of mainOf(doc).querySelectorAll('a[href*="/mod/forum/discuss.php"]')) {
        const d = idIn(a.href, 'd'), title = idIn(a.href, 'parent') || /#p\d/.test(a.href) ? '' : squash(a.title) || cleanText(a);
        if (d && !found.get(d)) found.set(d, title);
      }
    };
    collect(view);
    // Only id, p and s: the sort order in Moodle's own links would be saved.
    const pages = [...main.querySelectorAll('a[href*="/mod/forum/view.php"]')].map((a) => ({ p: +param(a.href, 'p'), s: idIn(a.href, 's') })).filter((x) => x.p > 0);
    const last = Math.min(Math.max(0, ...pages.map((x) => x.p)), 100), size = pages[0]?.s;
    const more = Array.from({ length: last }, (_, i) => ({ url: `${item.url}&p=${i + 1}${size ? `&s=${size}` : ''}` }));
    for (const doc of await loadAll(more, ctx, failed, (x) => load(x.url, ctx))) collect(doc);

    const origin = MH.site.baseOf(item.url), list = [...found].map(([d, name]) => ({ d, name, url: `${origin}/mod/forum/discuss.php?d=${d}` }));
    // "A single simple discussion" is shown on the forum's own page.
    const own = list.length ? [] : postsOf(view, ctx.shareMode);
    const threads = own.length ? [{ d: '0', name: item.name, posts: own }] : await loadAll(list.slice(0, DISCUSSIONS), ctx, failed, async (x) => {
      const doc = await load(x.url, ctx);
      let posts = postsOf(doc, ctx.shareMode);
      // The "threaded" view shows only the titles of replies, each with a page
      // of its own.
      const have = new Set(posts.filter((p) => p.body).map((p) => p.id)), rest = new Map();
      for (const a of mainOf(doc).querySelectorAll('a[href*="parent="], a[href*="#p"]')) { const id = idIn(a.href, 'parent'); if (id && idIn(a.href, 'd') === x.d && !have.has(id)) { let depth = 0; for (let up = a.parentElement; up; up = up.parentElement) if (up.matches('.indent, ul ul')) depth++; rest.set(id, { url: `${x.url}&parent=${id}`, name: cleanText(a), id, depth: Math.max(1, depth) }); } }
      posts.push(...await loadAll([...rest.values()], ctx, failed, async (r) => { const p = postsOf(await load(r.url, ctx), ctx.shareMode).find((q) => q.id === r.id); return p && { ...p, depth: r.depth }; }));
      posts = posts.filter((p) => p.body);
      return { ...x, name: posts[0]?.subject || x.name || '', posts };
    });
    const kept = threads.filter((x) => x.posts.length), about = intro(view);
    if (!kept.length && !failed.length) return [...only(item), print(item, view)];

    const root = el(view, 'div'), text = [];
    if (about && !own.length) root.append(about);
    if (list.length) root.append(el(view, 'p', 'mh-meta', act('act.forum.count', { n: list.length })));
    if (list.length > DISCUSSIONS) root.append(el(view, 'p', 'mh-meta', act('act.limit', { n: DISCUSSIONS })));
    if (kept.length > 1) root.append(el(view, 'ol', '', ...kept.map((x) => { const a = el(view, 'a', '', x.name); a.setAttribute('href', `#d${x.d}`); const n = x.posts.length - 1; return el(view, 'li', '', a, n ? el(view, 'span', 'mh-meta', ` (${act('act.forum.replies', { n })})`) : ''); })));
    for (const x of kept) {
      const box = el(view, 'section', 'mh-item', el(view, 'h2', '', x.name));
      box.id = `d${x.d}`;
      for (const [i, p] of x.posts.entries()) {
        const post = el(view, 'div', i ? 'mh-reply' : '');
        if (i) post.style.setProperty('--d', p.depth);
        post.append(el(view, 'p', 'mh-meta', [p.author, p.date].filter(Boolean).join(' · ')));
        if (p.body) post.append(...snapshot(p.body, '.attachedimages, .attachments, .post-actions, .commands, [data-region="post-actions-container"]').childNodes);
        for (const f of p.files) post.append(el(view, 'p', '', f.localName === 'img' ? (() => { const i = snapshot(f); i.alt = MH.filenameFromUrl(f.src) || f.alt; return i; })() : (() => { const a = el(view, 'a', '', cleanText(f) || MH.filenameFromUrl(f.href)); a.href = f.href; return a; })()));
        box.append(post);
      }
      root.append(box);
      text.push({ n: text.length + 1, text: plainText(box) });
    }
    if (failed.length) root.append(el(view, 'p', 'mh-meta', act('act.failed', { names: failed.map((f) => f.name).join(', ') })));
    return [...await offlinePage(item, root, ctx, { text }), ...problems(failed), print(item, view)];
  }

  // ----- Glossaries -----
  async function glossary(item, ctx) {
    let doc = named(item, await load(pageUrl(item), ctx));
    const first = doc;
    const entries = () => [...doc.querySelectorAll('.glossarypost')].map((p) => ({
      term: cleanText(p.querySelector('.concept')), body: p.querySelector('.entry .no-overflow') || p.querySelector('.entry'), files: [...p.querySelectorAll('a[href*="/mod_glossary/attachment/"]')],
      author: ctx.shareMode ? '' : cleanText(p.querySelector('.author a')), also: [...p.querySelectorAll('select option')].map((o) => squash(o.textContent)).filter(Boolean),
    })).filter((e) => e.term);
    let list = entries();
    // The "entry list" format shows terms only; the print view has the rest.
    if (list.length && !list.some((e) => e.body && squash(e.body.textContent).replace(e.term, ''))) {
      try { doc = await load(`${MH.site.baseOf(item.url)}/mod/glossary/print.php?id=${item.id}&mode=letter&hook=ALL&offset=0&pagelimit=0`, ctx); if (entries().length) list = entries(); } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; }
    }
    if (!list.length) return [...only(item), print(item, first)];
    const root = el(doc, 'div'), text = [], about = intro(first);
    if (about) root.append(about);
    root.append(el(doc, 'p', 'mh-meta', act('act.glossary.count', { n: list.length })));
    for (const e of list) {
      const box = el(doc, 'section', 'mh-item', el(doc, 'h2', '', e.term));
      const body = e.body && snapshot(e.body, '.concept, .attachments, .entrylowersection, .commands, h3:first-child:has(+ .no-overflow)');
      if (body) box.append(...body.childNodes);
      if (e.also.length) box.append(el(doc, 'p', 'mh-meta', act('act.glossary.also', { names: e.also.join(', ') })));
      const names = new Map();
      for (const f of e.files) names.set(f.href, cleanText(f) || names.get(f.href) || MH.filenameFromUrl(f.href));
      for (const [href, name] of names) { const a = el(doc, 'a', '', name); a.href = href; box.append(el(doc, 'p', '', a)); }
      text.push({ n: text.length + 1, text: plainText(box) });
      if (e.author) box.append(el(doc, 'p', 'mh-meta', e.author));
      root.append(box);
    }
    return [...await offlinePage(item, root, ctx, { text }), print(item, first)];
  }

  // ----- Wikis -----
  const WIKI_PAGES = 300;
  async function wiki(item, ctx) {
    const first = named(item, await load(item.url, ctx)), failed = [], origin = MH.site.baseOf(item.url);
    // A wiki nobody started leads to the form for its first page.
    const start = /\/create\.php/.test(first.at) ? '' : first.documentElement.innerHTML.match(/(?:prettyview|map|history|comments|view)\.php\?pageid=(\d+)/)?.[1] || idIn(first.at, 'pageid');
    if (!start) return only(item);
    // Personal wikis look like shared ones. When passing on, a wiki the student
    // wrote in stays a link.
    if (ctx.shareMode && mainOf(await load(`${origin}/mod/wiki/map.php?pageid=${start}&option=1`, ctx)).querySelector('table a[href*="/mod/wiki/view.php?pageid="]')) return only(item);
    const pages = new Map(), queue = [{ id: start, doc: first }], known = new Set([start]);
    const note = (doc) => { for (const a of mainOf(doc).querySelectorAll('a[href*="/mod/wiki/view.php"]')) { const id = idIn(a.href, 'pageid'); if (id && !known.has(id) && known.size < WIKI_PAGES) { known.add(id); queue.push({ id, name: cleanText(a), url: `${origin}/mod/wiki/view.php?pageid=${id}` }); } } };
    // The list of all pages; pages nobody links to are only there.
    try { note(await load(`${origin}/mod/wiki/map.php?pageid=${start}&option=5`, ctx)); } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; }
    while (queue.length) {
      const now = queue.splice(0);
      for (const { id, doc } of await loadAll(now, ctx, failed, async (x) => ({ id: x.id, doc: x.doc || await load(x.url, ctx) }))) { pages.set(id, doc); note(doc); }
    }
    const root = el(first, 'div'), text = [], toc = el(first, 'ol', '');
    for (const [id, doc] of pages) {
      const main = mainOf(doc), head = main.querySelector('.wiki_headingtitle, #wiki_printable_title');
      const body = main.querySelector('.wiki_contentbox, #wiki_printable_content') || (head && [...main.querySelectorAll('.generalbox')].find((b) => head.compareDocumentPosition(b) & 4)) || main.querySelector('.generalbox');
      if (!body) continue;
      const name = cleanText(head) || nameOf(doc), box = el(first, 'section', 'mh-item', el(first, 'h2', '', name)), copy = snapshot(body, '.wiki_edit_section, .wiki-toc');
      // Links between the pages stay inside the file; a page that was never
      // written is only its name.
      for (const a of copy.querySelectorAll('a[href*="/mod/wiki/"]')) { const to = param(a.getAttribute('href'), 'pageid'); if (pages.has(to)) a.setAttribute('href', `#p${to}`); else if (a.matches('.wiki_newentry')) a.replaceWith(...a.childNodes); }
      box.id = `p${id}`;
      box.append(...copy.childNodes);
      root.append(box);
      text.push({ n: text.length + 1, text: plainText(box) });
      const link = el(first, 'a', '', name); link.setAttribute('href', `#p${id}`); toc.append(el(first, 'li', '', link));
    }
    if (!text.length) return only(item);
    if (text.length > 1) root.prepend(toc);
    return [...await offlinePage(item, root, ctx, { text }), ...problems(failed)];
  }

  // ----- Lessons -----
  // Opening a lesson starts it. The list of its pages opens only for whoever
  // may edit it, and for them looking starts nothing.
  async function lesson(item, ctx) {
    const origin = MH.site.baseOf(item.url);
    let list = [], doc;
    try {
      doc = await load(`${origin}/mod/lesson/edit.php?id=${item.id}`, ctx);
      list = [...new Set(hrefs(mainOf(doc), 'a[href*="/mod/lesson/view.php"][href*="pageid="]').map((h) => idIn(h, 'pageid')).filter((id) => +id > 0))];
    } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; }
    if (!list.length) {
      const d = parseHtml('', item.url);
      return [...only(item), ...await offlinePage(item, el(d, 'div', '', el(d, 'p', '', act('act.lesson.closed'))), ctx, { text: [] })];
    }
    const failed = [], root = el(doc, 'div'), text = [];
    for (const d of await loadAll(list.map((id) => ({ url: `${origin}/mod/lesson/view.php?id=${item.id}&pageid=${id}` })), ctx, failed, (x) => load(x.url, ctx))) {
      const main = mainOf(d), body = main.querySelector('.contents') || main.querySelector('.generalbox');
      if (!body) continue;
      const box = el(doc, 'section', 'mh-item', el(doc, 'h2', '', cleanText(main.querySelector('h3, legend')))), copy = snapshot(body);
      box.append(...copy.childNodes);
      const answers = [...main.querySelectorAll('.answeroption, .answeroptiongroup label')].map((a) => snapshot(a, '', answersAsText)).filter((a) => !isBlank(a));
      if (answers.length) box.append(el(doc, 'ul', '', ...answers.map((a) => el(doc, 'li', '', ...a.childNodes))));
      root.append(box);
      text.push({ n: text.length + 1, text: plainText(box) });
    }
    return text.length ? [...await offlinePage(item, root, ctx, { text }), ...problems(failed)] : only(item);
  }

  // ----- Small ones: choice, survey, workshop -----
  // `parts` are elements of one page, in order; empty ones are left out.
  // `mine` are the reader's own, and stay out of `text`.
  async function onePage(item, doc, parts, ctx, mine = []) {
    const full = (list) => list.filter((p) => p && !isBlank(p)), root = el(doc, 'div', '', ...full(parts)), text = plainText(root);
    root.append(...full(mine));
    return isBlank(root) ? only(item) : offlinePage(item, root, ctx, { text: text ? [{ n: 1, text }] : [] });
  }
  async function choice(item, ctx) {
    const doc = named(item, await load(item.url, ctx)), main = mainOf(doc), options = [...main.querySelectorAll('.choices .option, ul.choices li')].map((o) => snapshot(o, 'input')).filter((o) => !isBlank(o));
    const results = main.querySelector('.results') && snapshot(main.querySelector('.results'), 'caption', (r) => {
      // Who chose what is not for passing on.
      if (ctx.shareMode) r.querySelectorAll('tr').forEach((tr) => { if (tr.querySelector('a[href*="/user/"]')) tr.remove(); });
    });
    const own = !ctx.shareMode && main.querySelector('#yourselection');
    return onePage(item, doc, [intro(doc), results || chartTable(doc),
      options.length && !results ? el(doc, 'div', '', el(doc, 'h2', '', act('act.choice.options')), el(doc, 'ul', '', ...options.map((o) => el(doc, 'li', '', cleanText(o))))) : null], ctx, [own && snapshot(own)]);
  }
  // Moodle draws charts with a script, whose numbers are written in the page.
  function chartTable(doc) {
    const tables = [];
    for (const s of doc.querySelectorAll('script')) {
      for (const m of s.textContent.matchAll(/\{"type":"[a-z]+","series":/g)) {
        try {
          const data = JSON.parse(balanced(s.textContent, m.index));
          const rows = data.labels.map((label, i) => el(doc, 'tr', '', el(doc, 'th', '', squash(parseHtml(String(label)).body.textContent)), ...data.series.map((x) => el(doc, 'td', '', String(x.values[i] ?? '')))));
          tables.push(el(doc, 'table', '', ...rows));
        } catch {}
      }
    }
    return tables.length ? el(doc, 'div', '', ...tables) : null;
  }
  // The JSON object that starts at `from`.
  function balanced(s, from) {
    for (let i = from, depth = 0, quoted = false; i < s.length; i++) {
      const c = s[i];
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
      else if (c === '{') depth++; else if (c === '}' && !--depth) return s.slice(from, i + 1);
    }
    return '';
  }
  async function feedback(item, ctx) {
    const doc = named(item, await load(item.url, ctx)), main = mainOf(doc), about = main.querySelector('.feedback_description');
    // Results only when Moodle itself offers them here.
    const link = main.querySelector('a[href*="/mod/feedback/analysis.php"]')?.href;
    let results = null;
    if (link) { try { const d = await load(link, ctx); results = [...mainOf(d).querySelectorAll('table')].map((x) => snapshot(x)); const chart = chartTable(d); if (chart) results.push(chart); } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; } }
    return onePage(item, doc, [intro(doc) || (about && snapshot(about)), ...(results || [])], ctx);
  }
  async function workshop(item, ctx) {
    const doc = named(item, await load(item.url, ctx)), main = mainOf(doc), part = (name) => {
      const box = main.querySelector(`#workshop-viewlet-${name}`);
      if (!box) return null;
      const body = snapshot(box.querySelector('.collapsibleregioninner') || box, '.author, .userdate');
      return isBlank(body) ? null : el(doc, 'section', 'mh-item', el(doc, 'h2', '', cleanText(box.querySelector('.collapsibleregioncaption'))), ...body.childNodes);
    };
    const parts = [intro(doc) || part('intro'), part('instructauthors'), part('instructreviewers'), part('conclusion')], mine = [];
    if (!ctx.shareMode) {
      const own = main.querySelector('#workshop-viewlet-ownsubmission a.title[href*="submission.php"]');
      const box = part('ownsubmission');
      if (own && box) { try { const d = await load(own.href, ctx), full = mainOf(d).querySelector('.submission-full'); if (full) box.append(...snapshot(full, '.header, .author, .title').childNodes); } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; } }
      mine.push(box, part('yourgrades'), part('assignedassessments'));
    }
    return onePage(item, doc, parts, ctx, mine);
  }

  // ----- Databases -----
  // The list view, page after page, the way the lecturer laid it out.
  async function data(item, ctx) {
    // The layout can hold names anywhere.
    if (ctx.shareMode) return only(item);
    const first = named(item, await load(item.url, ctx)), failed = [];
    const last = Math.min(100, Math.max(0, ...[...mainOf(first).querySelectorAll('a[href*="/mod/data/view.php"][href*="page="]')].map((a) => +param(a.href, 'page'))));
    const rest = await loadAll(Array.from({ length: last }, (_, i) => ({ url: `${item.url}&page=${i + 1}` })), ctx, failed, (x) => load(x.url, ctx));
    const entries = [first, ...rest].flatMap((d) => { const list = d.querySelector('#data-listview-content'), each = [...(list || d).querySelectorAll('.defaulttemplate-listentry')]; return each.length ? each : list ? [list] : []; })
      .map((e) => el(first, 'section', 'mh-item', ...snapshot(e, '.action-menu, .menubar, .dropdown, input, select').childNodes)).filter((e) => !isBlank(e));
    if (!entries.length) return only(item);
    const root = el(first, 'div'), about = intro(first);
    if (about) root.append(about);
    root.append(...entries);
    return [...await offlinePage(item, root, ctx, { text: entries.map((e, i) => ({ n: i + 1, text: plainText(e) })) }), ...problems(failed)];
  }

  // ----- H5P -----
  // The words on its buttons and messages are left out: known by their names,
  // or by a place to fill in ("You got @score points").
  const H5P_UI = new RegExp('^(?:' + ['behaviou?r', 'l10n', 'i10n', 'ui', 'copyright', 'license', 'override\\w*', 'library', 'subContentId', 'mime', 'path', 'metadata', 'type', 'hTag', 'check', 'score\\w*', 'found', 'empty', 'contains', 'a11y\\w*', 'aria\\w*',
    '(?:confirm|cancel|show|try|submit|reset|grab|should|read|remaining|message|fill|input|tip|time|feedback|incorrect|wrong|not|no|answered|answerIs|drop)[A-Z]\\w*', 'grabbed', 'checkAnswer', 'correctText', 'correctAnswer', 'solution(?:Label|Title)', '\\w+(?:Label|Button|Message|Header)', 'overallFeedback'].join('|') + ')$');
  // What a person would read in the activity.
  function h5pText(node, out = []) {
    if (typeof node === 'string') {
      const s = plainText(parseHtml(node).body);
      if (/[\p{L}\d]/u.test(s) && !/[@:][a-z]+\b(?!\/)/i.test(s) && !/^(?:https?:\/\/|#[\da-f]{3,8}$|[\w-]+\/[\w.-]+$|rgba?\()/i.test(s)) out.push(s);
    } else if (Array.isArray(node)) node.forEach((x) => h5pText(x, out));
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (!H5P_UI.test(k)) h5pText(v, out);
    return out;
  }
  async function h5pactivity(item, ctx) {
    const doc = named(item, await load(item.url, ctx)), frame = mainOf(doc).querySelector(`iframe[src^="${MH.site.baseOf(item.url)}/"][src*="/h5p/embed.php?"]`)?.src;
    if (!frame) return onePage(item, doc, [intro(doc)], ctx);
    const about = intro(doc);
    // Moodle's own "Reuse" button is there: the package may be taken.
    if (param(frame, 'export') === '1' && isFileAddress(param(frame, 'url'))) {
      try { const f = await MH.fetchFile(param(frame, 'url'), ctx, item.name); return [{ path: f.path, blob: f.blob }]; } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; }
    }
    const inner = await load(frame, ctx), src = [...inner.querySelectorAll('script')].map((s) => s.textContent).find((s) => /H5PIntegration\s*=/.test(s)) || '';
    let words = [];
    try { words = Object.values(JSON.parse(balanced(src, src.indexOf('{', src.indexOf('H5PIntegration')))).contents || {}).flatMap((c) => h5pText(JSON.parse(c.jsonContent || '{}'))); } catch {}
    const box = words.length ? el(doc, 'div', '', el(doc, 'p', 'mh-meta', act('act.h5p.text')), ...[...new Set(words)].map((w) => { const p = el(doc, 'p', '', w); p.style.whiteSpace = 'pre-line'; return p; })) : null;
    return onePage(item, doc, [about, box], ctx);
  }

  MH.activities = { quiz, forum, glossary, wiki, lesson, choice, feedback, workshop, data, h5pactivity };
})(self.MH = self.MH || {});
