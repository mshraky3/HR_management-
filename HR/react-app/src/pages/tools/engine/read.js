/** Files -> sheets of cell texts. Runs in the browser (and in the tests); the file is never uploaded. */

const pad = (n) => String(n).padStart(2, '0');

/**
 * Text files (CSV, and the web pages some government sites save as .xls) as a string; null for a real Excel file.
 * Old Arabic exports are windows-1256, newer ones UTF-8.
 */
export function asText(data, name = '') {
  const bytes = new Uint8Array(data);
  const binary = (bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf);
  if (binary) return null;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 300)).trimStart();
  if (!/\.(csv|tsv|txt)$/i.test(name) && !start.includes('<')) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1256').decode(bytes); }
}

/** @param {ArrayBuffer} data  @param XLSX the SheetJS module (loaded only when needed)  @param {string} name file name */
export function readWorkbook(data, XLSX, name = '') {
  const text = asText(data, name);
  // raw: text files keep "0501234567" and "05/03/2026" exactly as written
  const wb = XLSX.read(text ?? data, { type: text === null ? 'array' : 'string', raw: text !== null, dense: true, cellNF: true, cellHTML: false, cellFormula: false, cellText: true, cellStyles: true });
  const hidden = new Map((wb.Workbook?.Sheets || []).map((s) => [s.name, Boolean(s.Hidden)]));
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const matrix = [];
    (ws['!data'] || []).forEach((row, r) => {
      if (!row) return;
      const cells = [];
      let any = false;
      row.forEach((cell, c) => {
        const text = cellText(cell, XLSX);
        if (text !== '') { cells[c] = text; any = true; }
      });
      if (any) matrix[r] = Array.from(cells, (x) => x ?? '');
    });
    return {
      name,
      hidden: hidden.get(name) || false,
      matrix: Array.from(matrix, (r) => r || []),
      // rows a filter saved in Excel hides, by position
      hiddenRows: (ws['!rows'] || []).map((row, r) => (row?.hidden && matrix[r] ? r : -1)).filter((r) => r >= 0),
      merges: (ws['!merges'] || []).map((m) => ({ r1: m.s.r, c1: m.s.c, r2: m.e.r, c2: m.e.c })),
    };
  }).filter((s) => s.matrix.length);
}

function cellText(cell, XLSX) {
  if (!cell || cell.v === undefined || cell.v === null || cell.t === 'e' || cell.t === 'z') return '';
  if (cell.t === 'n') {
    if (cell.z && XLSX.SSF.is_date(cell.z)) {
      const d = XLSX.SSF.parse_date_code(cell.v);
      if (d && d.y >= 1900) return `${d.y}-${pad(d.m)}-${pad(d.d)}`;
      if (cell.w) return cell.w;
    }
    // Zeros shown by the cell's format are part of the value ("0501234567" typed as a number)
    if (cell.w && /^0\d+$/.test(cell.w)) return cell.w;
    return Number.isInteger(cell.v) ? cell.v.toFixed(0) : String(Number(cell.v.toFixed(8)));
  }
  if (cell.t === 'b') return cell.v ? 'نعم' : 'لا';
  if (cell.t === 'd') return new Date(cell.v).toISOString().slice(0, 10);
  return String(cell.v).trim();
}
