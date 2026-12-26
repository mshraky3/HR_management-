/**
 * A table inside a PDF -> rows of cell texts, like a sheet. Works from the text and the drawn lines of the file:
 *   - tables with drawn borders are cut along the borders (a cell may hold several lines of text)
 *   - tables without borders are cut along the empty gaps between the columns
 * A scanned page is a picture without text; `scanned` tells the page so it can say so.
 */
const CLOSE = 2.5;

/** Drawn segments that lie on one line, with how much of the line they cover together. */
function cluster(segments) {
  const out = [];
  for (const s of [...segments].sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1];
    if (last && s.at - last.max <= CLOSE) { last.parts.push(s); last.max = s.at; } else out.push({ parts: [s], max: s.at });
  }
  return out.map(({ parts }) => {
    let size = 0; let end = -Infinity;
    for (const p of parts.sort((a, b) => a.from - b.from)) { size += Math.max(0, p.to - Math.max(p.from, end)); end = Math.max(end, p.to); }
    return { at: parts.reduce((s, p) => s + p.at, 0) / parts.length, size };
  });
}

/**
 * Some Arabic fonts store "لا" as one drawn sign, and it comes out backwards: عبدالله -> عبداهلل, العلاج -> العالج.
 * The drawing commands still say which signs were one piece, so the words are rebuilt from them. When the two lists
 * do not line up, the text stays as it was read.
 */
function repairLigatures(texts, ops, pdfjs) {
  const units = [];
  let joined = false;
  ops.fnArray.forEach((fn, i) => {
    if (fn !== pdfjs.OPS.showText) return;
    for (const glyph of ops.argsArray[i][0] || []) {
      const u = typeof glyph?.unicode === 'string' ? glyph.unicode.replace(/\s/g, '') : '';
      if (!u) continue;
      units.push(u);
      if (u.length > 1 && /[\u0600-\u06ff]/.test(u)) joined = true;
    }
  });
  if (!joined) return texts;
  let k = 0;
  const fixed = [];
  for (const text of texts) {
    const letters = text.replace(/\s/g, '');
    const mine = [];
    let n = 0;
    while (n < letters.length && k < units.length) { mine.push(units[k]); n += units[k].length; k += 1; }
    const sorted = (s) => [...s].sort().join('');
    if (n !== letters.length || sorted(mine.join('')) !== sorted(letters)) return texts;
    if (!mine.some((u) => u.length > 1) || !/^[\u0600-\u06ff\s]+$/.test(text) || /[\u0660-\u0669]/.test(text)) { fixed.push(text); continue; }
    const right = [...mine.reverse().join('')];
    fixed.push([...text].map((c) => (/\s/.test(c) ? c : right.shift())).join(''));
  }
  return fixed;
}

/** Straight horizontal and vertical lines drawn on a page, in page coordinates (y down). */
function drawnLines({ fnArray, argsArray }, viewport, pdfjs) {
  const { OPS, Util } = pdfjs;
  const across = []; const down = [];
  let m = viewport.transform;
  const stack = [];
  const segment = (x1, y1, x2, y2) => {
    const a = [m[0] * x1 + m[2] * y1 + m[4], m[1] * x1 + m[3] * y1 + m[5]];
    const b = [m[0] * x2 + m[2] * y2 + m[4], m[1] * x2 + m[3] * y2 + m[5]];
    const [w, h] = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
    if (h < 1.5 && w > 6) across.push({ at: (a[1] + b[1]) / 2, from: Math.min(a[0], b[0]), to: Math.max(a[0], b[0]) });
    else if (w < 1.5 && h > 6) down.push({ at: (a[0] + b[0]) / 2, from: Math.min(a[1], b[1]), to: Math.max(a[1], b[1]) });
  };
  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i];
    if (fnArray[i] === OPS.save) stack.push(m);
    else if (fnArray[i] === OPS.restore) m = stack.pop() || m;
    else if (fnArray[i] === OPS.transform) m = Util.transform(m, args);
    else if (fnArray[i] === OPS.constructPath) {
      if (args[0] === OPS.endPath) continue; // only a clipping area, nothing drawn
      const path = args[1]?.[0];
      if (!path || typeof path.length !== 'number') continue;
      let start = null; let at = null;
      for (let k = 0; k < path.length;) {
        const op = path[k];
        if (op === 0) { at = [path[k + 1], path[k + 2]]; start = at; k += 3; } else if (op === 1) {
          const to = [path[k + 1], path[k + 2]];
          if (at) segment(at[0], at[1], to[0], to[1]);
          at = to; k += 3;
        } else if (op === 2) { at = [path[k + 5], path[k + 6]]; k += 7; } else if (op === 3 && path.length - k > 4 && path[k + 1] % 1) { at = [path[k + 3], path[k + 4]]; k += 5; } else {
          if (at && start) segment(at[0], at[1], start[0], start[1]);
          at = start; k += 1;
        }
      }
    }
  }
  return { across, down };
}

function borders({ across, down }) {
  if (across.length < 3 || down.length < 2) return null;
  const xs = cluster(down);
  const ys = cluster(across);
  const tall = Math.max(...xs.map((x) => x.size));
  const wide = Math.max(...ys.map((y) => y.size));
  const cols = xs.filter((x) => x.size > tall * 0.3).map((x) => x.at);
  const rows = ys.filter((y) => y.size > wide * 0.6).map((y) => y.at);
  return cols.length >= 3 && rows.length >= 3 ? { cols, rows } : null;
}

const slot = (edges, at) => { for (let i = 0; i + 1 < edges.length; i++) if (at >= edges[i] - 1 && at < edges[i + 1] + 1) return i; return -1; };

/** Words of one cell in reading order. */
// a date broken over two lines of its cell is still one date
function join(items) {
  if (!items.length) return '';
  const lines = [];
  for (const it of [...items].sort((a, b) => a.y - b.y)) {
    const line = lines.find((l) => Math.abs(l.y - it.y) < Math.max(3, it.h * 0.5));
    if (line) line.items.push(it); else lines.push({ y: it.y, items: [it] });
  }
  const rtl = items.some((i) => i.rtl);
  return lines.map((l) => {
    const words = l.items.sort((a, b) => (rtl ? b.x - a.x : a.x - b.x));
    let text = '';
    words.forEach((w, i) => {
      const before = words[i - 1];
      const gap = before ? (rtl ? before.x - (w.x + w.w) : w.x - (before.x + before.w)) : 0;
      text += (i && gap > w.h * 0.12 ? ' ' : '') + w.text;
    });
    return text;
  }).join(' ').replace(/(\d[-/]) (?=\d)/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Text lines, and the words that stand close together joined into pieces. */
function toLines(items) {
  const lines = [];
  for (const it of [...items].sort((a, b) => a.y - b.y)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - it.y) < Math.max(3, it.h * 0.45)) line.items.push(it); else lines.push({ y: it.y, items: [it] });
  }
  for (const line of lines) {
    line.pieces = [];
    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const last = line.pieces[line.pieces.length - 1];
      if (last && it.x - last.to < it.h * 0.55) { last.items.push(it); last.to = Math.max(last.to, it.x + it.w); } else line.pieces.push({ from: it.x, to: it.x + it.w, items: [it] });
    }
  }
  return lines;
}

/** Page headers and footers: short lines that come back at the same height on most pages (numbers may differ). */
function dropPageFurniture(pages) {
  if (pages.length < 3) return;
  const laid = pages.map((p) => toLines(p.items));
  const counts = laid.flat().map((l) => l.pieces.length).sort((a, b) => a - b);
  const usual = counts[Math.floor(counts.length * 0.6)] || 0;
  const sign = (l) => `${Math.round(l.y / 6)}|${l.items.map((i) => i.text.replace(/[\d\u0660-\u0669]+/g, '#')).join(' ')}`;
  const seen = new Map();
  for (const lines of laid) for (const s of new Set(lines.map(sign))) seen.set(s, (seen.get(s) || 0) + 1);
  laid.forEach((lines, n) => {
    const gone = new Set(lines.filter((l) => l.pieces.length < usual * 0.9 && seen.get(sign(l)) >= Math.max(3, pages.length * 0.5)).flatMap((l) => l.items));
    if (gone.size) pages[n].items = pages[n].items.filter((i) => !gone.has(i));
  });
}

/** Column areas: what is left between the vertical gaps that every wide line shares. */
function columnAreas(lines) {
  const counts = lines.map((l) => l.pieces.length).filter((n) => n > 2).sort((a, b) => a - b);
  if (!counts.length) return null;
  const usual = counts[Math.floor(counts.length / 2)];
  const areas = [];
  const wide = lines.filter((l) => l.pieces.length >= Math.max(3, usual * 0.7));
  for (const p of wide.flatMap((l) => l.pieces).sort((a, b) => a.from - b.from)) {
    const last = areas[areas.length - 1];
    if (last && p.from < last.to - 1) last.to = Math.max(last.to, p.to); else areas.push({ from: p.from, to: p.to });
  }
  return areas.length > 1 ? { areas, usual } : null;
}

/**
 * @param {ArrayBuffer} data  @param pdfjs the pdfjs-dist module
 * @returns {{ sheets, pages, scanned }} one "sheet" with every page's rows
 */
export async function readPdf(data, pdfjs, options = {}) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0, isEvalSupported: false, ...options }).promise;
  const pages = [];
  let withText = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const written = content.items.filter((i) => i.str && i.str.trim());
    const ops = written.length ? await page.getOperatorList() : null;
    const texts = ops ? repairLigatures(written.map((i) => i.str), ops, pdfjs) : [];
    const items = written.map((i, at) => {
      const t = pdfjs.Util.transform(viewport.transform, i.transform);
      const h = i.height || Math.hypot(t[2], t[3]) || 8;
      const text = texts[at].normalize('NFKC').replace(/ی/g, 'ي').replace(/ک/g, 'ك').replace(/ھ/g, 'ه').trim(); // fonts store the Persian forms
      return { text, x: t[4], y: t[5] - h * 0.35, w: i.width, h, rtl: /[\u0590-\u08ff]/.test(text) };
    });
    if (items.length) withText += 1;
    const lines = ops ? drawnLines(ops, viewport, pdfjs) : { across: [], down: [] };
    pages.push({ items, grid: borders(lines) });
    page.cleanup();
  }
  await doc.destroy();
  if (!withText) return { sheets: [], pages: pages.length, scanned: true };

  dropPageFurniture(pages);
  const rtl = pages.reduce((s, p) => s + p.items.filter((i) => i.rtl).length, 0) > pages.reduce((s, p) => s + p.items.length, 0) * 0.25;
  const bordered = pages.filter((p) => p.grid && p.items.filter((i) => slot(p.grid.rows, i.y) >= 0).length > p.items.length * 0.5).length;
  const matrix = bordered >= Math.max(1, withText * 0.6) ? fromBorders(pages, rtl) : fromGaps(pages, rtl);
  return { sheets: matrix.length ? [{ name: 'جدول PDF', hidden: false, matrix, merges: [] }] : [], pages: pages.length, scanned: withText < pages.length / 2 };
}

function fromBorders(pages, rtl) {
  const main = pages.filter((p) => p.grid).reduce((best, p) => (p.grid.cols.length > (best?.length || 0) ? p.grid.cols : best), null);
  const width = main.length - 1;
  const centre = (cols, i) => (cols[i] + cols[i + 1]) / 2;
  const matrix = [];
  for (const p of pages) {
    if (!p.grid || p.grid.cols.length < main.length * 0.6) continue; // a cover page or another small table
    const { cols, rows } = p.grid;
    const column = Array.from({ length: cols.length - 1 }, (_, i) => {
      let best = 0;
      for (let k = 1; k < width; k++) if (Math.abs(centre(main, k) - centre(cols, i)) < Math.abs(centre(main, best) - centre(cols, i))) best = k;
      return rtl ? width - 1 - best : best;
    });
    // Text above the first border (titles) and a last row whose lower border is missing still count
    const edges = [-Infinity, ...rows, Infinity];
    const grid = edges.slice(0, -1).map(() => Array.from({ length: width }, () => []));
    for (const it of p.items) {
      const r = slot(edges, it.y);
      const c = slot(cols, it.x + it.w / 2);
      if (r >= 0 && c >= 0) grid[r][column[c]].push(it);
    }
    for (const row of grid) { const texts = row.map(join); if (texts.some(Boolean)) matrix.push(texts); }
  }
  return matrix;
}

function fromGaps(pages, rtl) {
  const laid = pages.map((p) => toLines(p.items));
  const found = columnAreas(laid.flat());
  if (!found) return [];
  const { areas, usual } = found;
  const width = areas.length;
  const matrix = [];
  for (const lines of laid) {
    const full = lines.filter((l) => l.pieces.length >= Math.max(2, usual * 0.6));
    if (!full.length) continue;
    const gaps = full.slice(1).map((l, i) => l.y - full[i].y).sort((a, b) => a - b);
    const pitch = gaps[Math.floor(gaps.length / 2)] || 20;
    const rows = full.map((l) => ({ y: l.y, items: [...l.items] }));
    for (const l of lines) {
      if (full.includes(l)) continue;
      // A short line close to a row is the rest of a long cell; far from any row it is a title or a footer
      const near = rows.reduce((best, r) => (Math.abs(r.y - l.y) < Math.abs(best.y - l.y) ? r : best), rows[0]);
      if (Math.abs(near.y - l.y) < pitch * 0.55) near.items.push(...l.items);
    }
    for (const row of rows) {
      const cells = Array.from({ length: width }, () => []);
      for (const it of row.items) {
        const mid = it.x + it.w / 2;
        let best = 0;
        areas.forEach((a, i) => { const d = (x) => (mid < x.from ? x.from - mid : mid > x.to ? mid - x.to : 0); if (d(a) < d(areas[best])) best = i; });
        cells[rtl ? width - 1 - best : best].push(it);
      }
      matrix.push(cells.map(join));
    }
  }
  return matrix;
}
