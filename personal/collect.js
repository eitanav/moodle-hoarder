// Reads the tables of a page as plain text: cells, merged cells, headings.
// collectTables() is injected into the tab the user has chosen, once, after the
// click, so it can use nothing from outside itself. It also reads a pasted
// table (a parsed document that is not on screen: `visible` = false).
(function (MH) {
  'use strict';
  function collectTables(visible = true, doc = document) {
    const MAX = { tables: 80, rows: 3000, cells: 60000, text: 600 };
    const BLOCK = /^(?:BR|DIV|P|LI|TR|H[1-6]|SECTION|UL|OL)$/;
    let cells = 0;
    const out = [], away = [];
    const shown = (el) => { if (!visible) return !el.hidden && !/(?:^|;)\s*display\s*:\s*none/i.test(el.getAttribute?.('style') || ''); try { return el.checkVisibility({ visibilityProperty: true }); } catch { return true; } };
    // The text of one cell without the tables inside it. Lines stay lines.
    function text(node) {
      let s = '';
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { s += n.data.replace(/\s+/g, ' '); continue; }
        if (n.nodeType !== 1 || s.length > MAX.text) continue;
        const tag = n.tagName.toUpperCase();
        if (/^(?:SCRIPT|STYLE|TABLE|TEMPLATE|NOSCRIPT|SVG|IFRAME|OBJECT)$/.test(tag)) continue;
        if (tag === 'BR') { s += '\n'; continue; }
        if (!shown(n)) continue;
        if (tag === 'SELECT') s += ` ${n.selectedOptions[0]?.text || ''} `;
        else if (tag === 'INPUT') { if (/^(?:text|number|)$/i.test(n.type)) s += ` ${n.value} `; } else if (tag === 'IMG') s += ` ${n.alt || n.title || ''} `;
        else s += BLOCK.test(tag) ? `\n${text(n)}\n` : text(n);
      }
      return s.slice(0, MAX.text);
    }
    const tidy = (s) => s.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    // What is written above a table: its caption, or the nearest short text.
    function title(el) {
      const own = el.caption && tidy(text(el.caption));
      if (own) return own.slice(0, 200);
      for (let up = el, i = 0; up && i < 5; up = up.parentElement, i++) {
        for (let prev = up.previousElementSibling, k = 0; prev && k < 3; prev = prev.previousElementSibling, k++) {
          if (prev.querySelector?.('table, [role="grid"]') || prev.matches('table')) return '';
          const s = shown(prev) ? tidy(text(prev)).replace(/\n+/g, ' ') : '';
          if (s) return s.length <= 200 ? s : '';
        }
      }
      return '';
    }
    const cell = (el, head) => { cells++; const c = +el.getAttribute('colspan') || +el.getAttribute('aria-colspan') || 1, r = +el.getAttribute('rowspan') || +el.getAttribute('aria-rowspan') || 1; return { t: tidy(text(el)), ...(c > 1 ? { c } : {}), ...(r > 1 ? { r } : {}), ...(head ? { h: true } : {}) }; };
    function add(el, rows) {
      const list = [];
      for (const row of rows) { if (list.length >= MAX.rows || cells > MAX.cells) break; if (row.length) list.push(row); }
      if (list.length) out.push({ title: title(el), rows: list });
    }
    function scan(d) {
      for (const el of d.querySelectorAll('table')) {
        if (out.length >= MAX.tables || cells > MAX.cells) return;
        if (shown(el)) add(el, [...el.rows].filter(shown).map((tr) => [...tr.cells].filter(shown).map((c) => cell(c, c.tagName === 'TH'))));
      }
      // Tables drawn without <table>.
      for (const el of d.querySelectorAll('[role="table"], [role="grid"], [role="treegrid"]')) {
        if (out.length >= MAX.tables || cells > MAX.cells) return;
        if (el.tagName !== 'TABLE' && shown(el) && !el.querySelector('table')) add(el, [...el.querySelectorAll('[role="row"]')].filter(shown).map((r) => [...r.querySelectorAll('[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]')].filter(shown).map((c) => cell(c, c.getAttribute('role') === 'columnheader'))));
      }
      // Frames of the same address. The browser itself keeps the others closed.
      for (const f of d.querySelectorAll('iframe, frame')) {
        let inner = null;
        try { inner = f.contentDocument; } catch {}
        if (inner?.body) scan(inner); else if (inner === null && /^https?:/.test(f.src) && (f.tagName === 'FRAME' || f.offsetWidth > 200)) { try { away.push(new URL(f.src).origin); } catch {} }
      }
    }
    scan(doc);
    return { tables: out, origin: visible ? location.origin : '', away: [...new Set(away)], login: visible && !!doc.querySelector('input[type="password"]') };
  }

  // A table from the clipboard or an .html/.xls file. DOMParser runs nothing
  // and loads nothing.
  const fromHtml = (html) => collectTables(false, new DOMParser().parseFromString(html, 'text/html')).tables;
  MH.collect = { collectTables, fromHtml };
})(self.MH = self.MH || {});
