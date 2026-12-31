// The personal area: grades, timetable and exams. An optional page of its own
// with its own database (personal/store.js); no other page of the extension
// reads it. This file is the frame: consent, tabs, and redrawing when another
// open tab has changed something. The tabs live in personal/*.js:
//   MH.personalTabs.push({ id, icon, draw(view) })
'use strict';
(function () {
  const { h, icon, vault } = MH;
  const $ = (id) => document.getElementById(id), main = $('main');
  const ORDER = ['grades', 'week', 'exams', 'data'];
  let data = null, turn = 0, last = '';

  function where() {
    const [id, query] = location.hash.slice(1).split('?');
    return { id: ORDER.includes(id) ? id : 'grades', params: Object.fromEntries(new URLSearchParams(query || '')) };
  }

  async function draw() {
    const mine = ++turn, fresh = await vault.load();
    if (mine !== turn) return;
    data = fresh;
    paint();
  }
  // Draws what is in memory, at once: typing must not wait for the database.
  let pressed = false, waiting = false;
  function paint() {
    // Leaving a field saves it and draws again. Not between pressing a button
    // and letting go, or the click would land on nothing.
    if (pressed) { waiting = true; return; }
    const { id, params } = where(), tab = MH.personalTabs.find((x) => x.id === id);
    document.title = `${t(`me.tab.${id}`)} - ${t('me.title')}`;
    $('tabs').replaceChildren(...ORDER.map((x) => h('a', { href: `#${x}`, 'aria-current': x === id ? 'page' : null }, icon(MH.personalTabs.find((y) => y.id === x).icon), h('span', {}, t(`me.tab.${x}`)))));
    const moved = last !== id;
    last = id;
    // The cursor stays where it was: in the element with the same data-k.
    const old = document.activeElement, at = old?.dataset?.k, sel = at && old.selectionStart, y = moved ? 0 : scrollY;
    tab.draw({ main, data, params, redraw: draw, paint, go: (to) => { if (location.hash === `#${to}`) draw(); else location.hash = to; } });
    const next = at && !moved && main.querySelector(`[data-k="${CSS.escape(at)}"]`);
    if (next && next !== document.activeElement) { next.focus({ preventScroll: true }); try { if (sel != null) next.setSelectionRange(sel, sel); } catch {} }
    scrollTo(0, y);
  }

  // Once, before anything is kept.
  function consent() {
    data = null; last = '';
    $('tabs').replaceChildren(); $('local').hidden = true;
    document.title = t('me.title');
    const go = h('button', { class: 'btn primary', id: 'open', onclick: async () => { go.disabled = true; try { await vault.create(); $('local').hidden = false; await draw(); } catch (e) { go.disabled = false; MH.toast(t('me.error', { msg: e?.message || '' }), { bad: true }); } } }, t('me.consent.yes'));
    main.replaceChildren(h('section', { class: 'me-hello' }, h('h1', {}, t('me.consent.title')), h('p', {}, t('me.consent.what')),
      h('ul', {}, ['me.consent.where', 'me.consent.not', 'me.consent.portal', 'me.consent.delete'].map((k) => h('li', {}, icon('check'), h('span', {}, t(k))))),
      h('p', {}, go)));
  }

  const start = async () => ((await vault.exists()) ? draw() : consent());
  const wrong = (e) => main.replaceChildren(h('section', { class: 'me-hello' }, h('h1', {}, t('me.error', { msg: e?.message || '' })), h('p', {}, h('button', { class: 'btn', onclick: () => location.reload() }, t('me.again')))));
  MH.personal = { draw, consent, start };

  (async () => {
    await MH.boot();
    $('toStudy').prepend(icon('book'));
    // Another tab changed something. An open form here is left alone: it is
    // written into the newest data when it is saved.
    vault.listen((what) => { if (what === 'wiped') consent(); else if (data && !main.querySelector('.me-form')) draw().catch(wrong); });
    addEventListener('pointerdown', () => { pressed = true; }, true);
    for (const type of ['pointerup', 'pointercancel', 'dragend', 'blur']) addEventListener(type, (e) => { if (type === 'blur' && e.target !== window) return; pressed = false; if (waiting) { waiting = false; setTimeout(() => { if (data) paint(); }); } }, true);
    // Somebody who chose the dark theme would print pale letters on white paper.
    const look = document.documentElement.dataset; let mode = '';
    addEventListener('beforeprint', () => { mode = look.mode; look.mode = 'light'; });
    addEventListener('afterprint', () => { if (mode) look.mode = mode; mode = ''; });
    addEventListener('hashchange', () => { if (data) draw().catch(wrong); });
    await start();
  })().catch(wrong);
})();
