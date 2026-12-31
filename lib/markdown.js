// A web page as Markdown (for Obsidian, Notion and the like) or as plain text
// (for the study page): the same walk, with and without the marks.
(function (MH) {
  'use strict';
  const SKIP = /^(?:script|style|noscript|template|head|title|meta|link|button|input|select|textarea|svg|canvas|iframe|object|audio|video)$/;
  const BLOCK = /^(?:address|article|aside|blockquote|body|center|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|ul)$/;
  const tag = (n) => n.localName || '';
  const squash = (s) => s.replace(/[ \t\r\n\f]+/g, ' ');

  // Marks that sit in ordinary text would turn into formatting.
  const escape = (s) => s.replace(/[\\`*<]|\[(?=[^\]]*\]\()|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\$&');
  const lineStart = (s) => s.replace(/^(\s*)(#{1,6}\s|[-+>]\s|\d+[.)]\s)/gm, (m, space, mark) => space + (/^\d/.test(mark) ? mark.replace(/[.)]/, '\\$&') : `\\${mark}`));

  function wrap(text, mark) {
    const [, before, inner, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return inner ? `${before}${mark}${inner}${mark}${after}` : text;
  }
  function inline(node, md) {
    if (node.nodeType === 3) return md ? escape(squash(node.data)) : squash(node.data);
    if (node.nodeType !== 1 || SKIP.test(tag(node)) || node.hidden || /(?:^|\s)(?:sr-only|visually-hidden|accesshide)(?:\s|$)/.test(node.getAttribute('class') || '')) return '';
    const text = () => [...node.childNodes].map((c) => inline(c, md)).join('');
    switch (tag(node)) {
      case 'br': return '\n';
      case 'img': {
        const alt = squash(node.getAttribute('alt') || '').trim(), src = node.getAttribute('src') || '';
        return !md ? alt : usable(src) ? `![${escape(alt)}](${address(src)})` : alt && `*${escape(alt)}*`;
      }
      case 'a': {
        const label = text(), href = node.getAttribute('href') || '';
        if (!md || !usable(href) || !label.trim()) return label;
        return `[${label.trim()}](${address(href)})`;
      }
      case 'b': case 'strong': return md ? wrap(text(), '**') : text();
      case 'i': case 'em': return md ? wrap(text(), '*') : text();
      case 's': case 'del': case 'strike': return md ? wrap(text(), '~~') : text();
      case 'code': case 'kbd': case 'samp': return md ? wrap(node.textContent.replace(/`/g, "'"), '`') : node.textContent;
      // 10² must not become 102.
      case 'sup': return !text().trim() ? '' : md ? `<sup>${text().trim()}</sup>` : /^\s*[\d+\-−n]+\s*$/.test(node.textContent) ? `^${text().trim()}` : text();
      case 'sub': return md && text().trim() ? `<sub>${text().trim()}</sub>` : text();
      case 'q': return `"${text()}"`;
      default: return BLOCK.test(tag(node)) ? `\n${text()}\n` : text();
    }
  }
  // Hebrew addresses stay readable; only what would end the link is encoded.
  const address = (u) => u.trim().replace(/[\s()<>\\]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  const usable = (u) => u && !/^#/.test(u) && (/^(?:https?|mailto):/i.test(u) || !/^[a-z][\w+.-]*:/i.test(u)); // files next to the page, too
  const paragraph = (s, md) => { const t = s.split('\n').map((l) => l.trim()).filter(Boolean).join(md ? '  \n' : '\n'); return md ? lineStart(t) : t; };
  const indent = (s, by) => s.split('\n').map((l, i) => (i && l ? by + l : l)).join('\n');

  function table(node, md) {
    const rows = [...node.querySelectorAll('tr')].filter((r) => r.closest('table') === node);
    const cells = rows.map((r) => [...r.children].filter((c) => /^t[dh]$/.test(tag(c))).flatMap((c) => [c, ...Array(Math.min(20, Math.max(1, c.colSpan || 1)) - 1).fill(null)]));
    const width = Math.max(0, ...cells.map((r) => r.length));
    if (!width) return '';
    // Tables that only arrange a page read as ordinary text.
    if (width === 1 || node.querySelector('table')) return cells.flat().filter(Boolean).map((c) => blocks(c, md)).filter(Boolean).join('\n\n');
    const text = (c) => (c ? inline(c, md).trim().replace(/\s*\n\s*/g, md ? '<br>' : ' ').replace(/\|/g, md ? '\\|' : '/') : '');
    const lines = cells.map((r) => Array.from({ length: width }, (_, i) => text(r[i]))).filter((r) => r.some(Boolean));
    if (!md) return lines.map((r) => r.join(' | ')).join('\n');
    const caption = node.querySelector('caption');
    // Rows that start with a label have no heading row of their own.
    if (rows[0]?.cells?.length && [...rows[0].cells].some((c) => tag(c) === 'td') && !node.tHead) lines.unshift(Array(width).fill(' '));
    const [head, ...body] = lines.map((r) => `| ${r.join(' | ')} |`);
    return [...(caption ? [inline(caption, md).trim(), ''] : []), head, `|${' --- |'.repeat(width)}`, ...body].join('\n');
  }
  function list(node, md) {
    let n = Number(node.getAttribute('start')) || 1;
    return [...node.children].map((li) => {
      if (/^[uo]l$/.test(tag(li))) return `  ${indent(list(li, md), '  ')}`;
      const mark = tag(node) === 'ol' ? `${n++}. ` : '- ';
      return mark + indent(blocks(li, md).replace(/\n\n(?=\s*(?:- |\d+\. ))/g, '\n'), ' '.repeat(mark.length));
    }).filter((s) => s.trim() && s.trim() !== '-').join('\n');
  }
  // The content of an element, as blocks with an empty line between them.
  function blocks(root, md) {
    const out = [];
    let run = '';
    const flush = () => { const p = paragraph(run, md); if (p) out.push(p); run = ''; };
    for (const n of root.childNodes) {
      const name = tag(n);
      if (n.nodeType !== 1 || SKIP.test(name) || !BLOCK.test(name) && !n.querySelector('p, div, ul, ol, table, pre, h1, h2, h3, h4, h5, h6, blockquote')) { run += inline(n, md); continue; }
      flush();
      if (n.hidden) continue;
      let s;
      if (/^h[1-6]$/.test(name)) { s = inline(n, md).replace(/\s+/g, ' ').trim(); if (s && md) s = `${'#'.repeat(+name[1])} ${s}`; }
      else if (name === 'ul' || name === 'ol') s = list(n, md);
      else if (name === 'table') s = table(n, md);
      else if (name === 'hr') s = md ? '---' : '';
      else if (name === 'pre') { const code = n.textContent.replace(/^\n|\s+$/g, ''); s = !md || !code ? code : `${code.includes('```') ? '~~~~' : '```'}\n${code}\n${code.includes('```') ? '~~~~' : '```'}`; }
      else if (name === 'blockquote') { s = blocks(n, md); if (md) s = s.replace(/^/gm, '> ').replace(/^> $/gm, '>'); }
      else if (name === 'dt') s = md ? wrap(inline(n, md).trim(), '**') : inline(n, md).trim();
      else s = blocks(n, md);
      if (s) out.push(s);
    }
    flush();
    return out.join('\n\n');
  }

  Object.assign(MH, {
    htmlToMarkdown: (root) => `${blocks(root, true)}\n`,
    htmlToText: (root) => blocks(root, false).replace(/\n{2,}/g, '\n'),
  });
})(self.MH = self.MH || {});
