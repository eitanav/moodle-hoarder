// What lies over a page: a question, a short message, a menu. All three work
// with the keyboard alone and give the focus back where it came from.
(function (MH) {
  'use strict';
  const { h, icon } = MH;

  // A question before something that cannot be undone, instead of confirm().
  // Resolves to true or false; Escape and a click outside mean no. The focus
  // starts on the harmless button. What follows the question mark is smaller.
  function ask(question, { yes, danger = false }) {
    return new Promise((resolve) => {
      const [, title, text] = question.match(/^([^?]*\?)\s*([\s\S]*)$/) || [0, question, ''];
      const back = document.activeElement;
      const no = h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, t('look.cancel'));
      const box = h('dialog', { class: 'ask', role: 'alertdialog', 'aria-labelledby': 'ask-title', 'aria-describedby': text ? 'ask-text' : null, onclick: (e) => { if (e.target === box && outside(e, box)) box.close(); } },
        h('h2', { id: 'ask-title' }, title), text ? h('p', { id: 'ask-text' }, text) : null,
        h('div', { class: 'row' }, no, h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'button', onclick: () => box.close('yes') }, yes)));
      box.addEventListener('close', () => { box.remove(); back?.isConnected && back.focus?.({ preventScroll: true }); resolve(box.returnValue === 'yes'); });
      document.body.append(box);
      box.showModal();
      no.focus();
    });
  }
  const outside = (e, el) => { const r = el.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };

  // A line that something worked, or did not. Errors stay until closed.
  function toast(text, { bad = false } = {}) {
    let root = document.querySelector('.toasts');
    // Two live regions that exist before the text arrives, or it is not read out.
    if (!root) document.body.append(root = h('div', { class: 'toasts' }, h('div', { role: 'status', style: 'display:contents' }), h('div', { role: 'alert', style: 'display:contents' })));
    const el = h('div', { class: `toast${bad ? ' bad' : ''}` }, icon(bad ? 'warn' : 'check'), h('span', {}, text), bad ? h('button', { class: 'btn icon small', type: 'button', 'aria-label': t('look.close'), onclick: () => gone() }, icon('x')) : null);
    const gone = () => { el.classList.add('out'); setTimeout(() => el.remove(), 160); };
    root.children[bad ? 1 : 0].replaceChildren(el); // one at a time: the newest is what counts
    if (!bad) setTimeout(gone, 3200);
    return gone;
  }

  // items: [{ label, icon?, run }]. Arrows, Home and End move, Escape and Tab close.
  function menu(anchor, items) {
    if (anchor.getAttribute('aria-expanded') === 'true') return; // the click that closes it
    const el = h('div', { class: 'menu', role: 'menu', popover: 'auto' }, items.filter(Boolean).map((it) => h('button', { type: 'button', role: 'menuitem', tabindex: '-1', onclick: () => { close(); it.run(); } }, it.icon && icon(it.icon), h('span', {}, it.label))));
    const all = [...el.children];
    const close = () => el.hidePopover();
    el.addEventListener('keydown', (e) => {
      const i = all.indexOf(document.activeElement);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to != null) { e.preventDefault(); all.at(to % all.length).focus(); } else if (e.key === 'Tab') { e.preventDefault(); close(); }
    });
    el.addEventListener('toggle', (e) => {
      if (e.newState !== 'closed') return;
      const inside = el.contains(document.activeElement);
      el.remove();
      // After the click that closed it, so the same click does not open it again.
      setTimeout(() => anchor.setAttribute('aria-expanded', 'false'));
      if (inside) anchor.focus();
    });
    anchor.after(el);
    el.showPopover();
    anchor.setAttribute('aria-expanded', 'true');
    const a = anchor.getBoundingClientRect(), m = el.getBoundingClientRect(), rtl = getComputedStyle(anchor).direction === 'rtl';
    const x = rtl ? a.right - m.width : a.left;
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - m.width - 8))}px`;
    el.style.top = `${a.bottom + 4 + m.height > innerHeight - 8 && a.top > m.height + 8 ? a.top - m.height - 4 : a.bottom + 4}px`;
    all[0].focus();
  }
  Object.assign(MH, { ask, toast, menu });
})(self.MH = self.MH || {});
