// A tiny PDF writer for tests: every piece of text exactly where, and in the
// order, a test wants it. A character is its own glyph, half an em wide.
const hex = (s) => [...s].map((c) => c.codePointAt(0).toString(16).padStart(4, '0')).join('');
// pages: [[{ s, x, y, size?, m?: [a,b,c,d], font?: 0|1 }]], origin at the bottom left of an A4 page
export function makePdf(pages, { title, map = [], rotate = 0, encrypt = false } = {}) {
  const objs = [];
  const add = (body) => objs.push(body);
  const cmap = (extra) => `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange 1 beginbfrange <0020> <fffd> <0020> endbfrange ${extra.length ? `${extra.length} beginbfchar ${extra.map(([from, to]) => `<${hex(from)}> <${hex(to)}>`).join(' ')} endbfchar` : ''} endcmap end end`;
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${11 + i * 2} 0 R`).join(' ')}] >>`);
  for (const extra of [[], map]) {
    const n = objs.length + 1;
    add(`<< /Type /Font /Subtype /Type0 /BaseFont /F${n} /Encoding /Identity-H /DescendantFonts [${n + 1} 0 R] /ToUnicode ${n + 3} 0 R >>`);
    add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /F${n} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /FontDescriptor ${n + 2} 0 R >>`);
    add(`<< /Type /FontDescriptor /FontName /F${n} /Flags 4 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>`);
    const c = cmap(extra);
    add(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
  }
  for (const [i, page] of pages.entries()) {
    const ops = page.map((p) => { const [a, b, c, d] = p.m || [1, 0, 0, 1]; return `BT /F${p.font || 0} ${p.size || 12} Tf ${a} ${b} ${c} ${d} ${p.x} ${p.y} Tm <${hex(p.s)}> Tj ET`; }).join('\n');
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate ${rotate} /Resources << /Font << /F0 3 0 R /F1 7 0 R >> >> /Contents ${12 + i * 2} 0 R >>`);
    add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
  }
  if (title) add(`<< /Title <feff${hex(title)}> >>`);
  const info = title ? ` /Info ${objs.length} 0 R` : '';
  if (encrypt) add(`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -4 >>`);
  let out = '%PDF-1.7\n';
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${info}${encrypt ? ` /Encrypt ${objs.length} 0 R /ID [<00> <00>]` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}
// How a line of Hebrew looks from left to right.
export const look = (s) => [...s].reverse().join('');
// The line from its right end, a glyph at a time, as some programs write it.
export const glyphByGlyph = (s, right, y, size = 12) => [...s].map((c, i) => ({ s: c, x: right - (i + 1) * size / 2, y, size })).filter((p) => p.s !== ' ');
