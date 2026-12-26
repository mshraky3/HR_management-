/** The third file: turns the working list into sheets, then into a styled right-to-left Excel file. */
import { differences, finalValue } from './session.js';
import { clean, numberKey } from './text.js';
import { isDifference } from './compare.js';

export const STATUS_TEXT = { matched: 'موجود في الملفين', review: 'يحتاج تأكيد', onlyA: 'في الأول فقط', onlyB: 'في الثاني فقط' };

export const MODES = [
  { id: 'merged', label: 'الملفان في ملف واحد', hint: 'كل شخص مرة واحدة، مع عمودين: موجود في الملف الأول، وموجود في الملف الثاني' },
  { id: 'plusB', label: 'الأول كاملاً مع إضافات من الثاني', hint: 'كل صفوف وأعمدة الملف الأول كما هي، ومعها ما تختاره من أعمدة الملف الثاني' },
  { id: 'plusA', label: 'الثاني كاملاً مع إضافات من الأول', hint: 'كل صفوف وأعمدة الملف الثاني كما هي، ومعها ما تختاره من أعمدة الملف الأول' },
  { id: 'onlyA', label: 'الموجودون في الأول وغير موجودين في الثاني', hint: 'بأعمدة الملف الأول كما هي' },
  { id: 'onlyB', label: 'الموجودون في الثاني وغير موجودين في الأول', hint: 'بأعمدة الملف الثاني كما هي' },
  { id: 'matched', label: 'الموجودون في الملفين فقط', hint: 'بيانات الملفين جنباً إلى جنب' },
  { id: 'different', label: 'من لديهم اختلاف في البيانات فقط', hint: 'الموجودون في الملفين وفي بياناتهم فرق' },
  { id: 'full', label: 'الكل جنباً إلى جنب', hint: 'كل الأشخاص، وكل معلومة في عمودين: قيمة الملف الأول وقيمة الملف الثاني' },
];

/** The engine speaks of "the first file"; people know it by its name. */
export const reasonText = (reasons, names) => reasons.join('، ').replace(/الملف الأول/g, `«${names.a}»`).replace(/الملف الثاني/g, `«${names.b}»`);

/** What decided this row. `sure: false` = the engine only suggests it and a person has to confirm. */
export const METHODS = {
  id: { label: 'رقم الهوية', sure: true },
  key: { label: 'العمود المختار', sure: true },
  name: { label: 'الاسم الكامل مطابق (بدون رقم)', sure: true, says: 'بالاسم فقط' },
  manual: { label: 'أكده المستخدم', sure: true },
  'ask-id': { label: 'رقم الهوية مطابق والاسم مختلف', sure: false },
  'ask-key': { label: 'العمود المختار مطابق والاسم مختلف', sure: false },
  'ask-near': { label: 'الاسم مع رقم هوية يختلف بخانة', sure: false },
  'ask-name': { label: 'الاسم مطابق لكن غير مؤكد', sure: false },
  'ask-like': { label: 'اسم مشابه', sure: false },
  none: { label: 'لم يُطابق', sure: true },
};
export function methodOf(item) {
  if (!item.a || !item.b) return 'none';
  if (item.status === 'matched') return item.manual ? 'manual' : METHODS[item.how] ? item.how : 'name';
  if (item.how === 'id') return 'ask-id';
  if (item.how === 'key') return 'ask-key';
  if (item.how === 'near-id') return 'ask-near';
  return item.reasons.includes('الاسم مطابق') ? 'ask-name' : 'ask-like';
}
/** How many rows each method decided, in the order of METHODS. */
export function methodCounts(items) {
  const n = {};
  for (const i of items) { const m = methodOf(i); n[m] = (n[m] || 0) + 1; }
  return Object.keys(METHODS).filter((m) => n[m]).map((m) => ({ id: m, ...METHODS[m], count: n[m] }));
}

const YES = 'موجود'; const NO = 'غير موجود'; const ASK = 'يحتاج تأكيد';
/** `half`: one row of an unconfirmed pair, written on its own line. */
const existsCells = (item, half) => {
  if (item.status === 'review') return half === 'a' ? [YES, ASK] : half === 'b' ? [ASK, YES] : [ASK, ASK];
  return [item.a ? YES : NO, item.b ? YES : NO];
};
const EXISTS_MARK = { [YES]: 'matched', [NO]: 'onlyB', [ASK]: 'review' };
const methodCells = (item, names) => [METHODS[methodOf(item)].label, reasonText(item.reasons, names)];

const LONG_NUMBERS = new Set(['id', 'phone', 'iban', 'code']);
/** Numbers become real numbers in Excel; IDs and phones stay text so no digit is lost. */
const cell = (type, value) => {
  const text = clean(value);
  if (type !== 'number' || LONG_NUMBERS.has(type)) return text;
  const n = numberKey(text);
  return n === null ? text : n;
};

/** The same sheet with only these columns (positions), in this order. */
function takeColumns(sheet, keep) {
  const place = new Map(keep.map((c, n) => [c, n]));
  const marks = new Map();
  for (const [at, mark] of sheet.marks) { const [r, c] = at.split(':').map(Number); if (place.has(c)) marks.set(`${r}:${place.get(c)}`, mark); }
  return { ...sheet, cols: keep.map((c) => sheet.cols[c]), rows: sheet.rows.map((r) => keep.map((c) => r[c])), marks };
}
const isEmpty = (v) => v === '' || v === undefined || v === null;
/** Helper columns that are empty in every row are left out. */
const dropEmpty = (sheet) => takeColumns(sheet, sheet.cols.map((_, c) => c).filter((c) => !sheet.cols[c].optional || sheet.rows.some((r) => !isEmpty(r[c]))));

// A column of the new file. `id` stays the same between sheets, `from` is where it comes from, `off` = not in the file unless asked for
const col = (id, label, from, extra) => ({ id, label, from, ...extra });
const COUNTER = col('n', 'م', 'info');
const NOTE = col('note', 'ملاحظات', 'info', { optional: true });
const existsCols = (names, extra) => [col('inA', `موجود في ${names.a}`, 'info', extra), col('inB', `موجود في ${names.b}`, 'info', extra)];
const methodCols = (extra) => [col('how', 'طريقة المطابقة', 'info', extra), col('why', 'تفاصيل المطابقة', 'info', extra)];

const column = (table, key) => table.columns.find((c) => c.key === key);
// The file's own row numbers mean nothing among other rows: the new file is numbered again
const isCounter = (c) => /^(#|م|ت|no\.?|مسلسل|تسلسل|التسلسل)$/i.test(c.label.trim());
const unpaired = ({ a, b, pairs }) => [a.columns.filter((c) => !isCounter(c) && !pairs.some((p) => p.a === c.key)), b.columns.filter((c) => !isCounter(c) && !pairs.some((p) => p.b === c.key))];

/** Every difference of a pair with both values, so nothing is lost whichever of them went into the column. */
const differencesText = (item, { a, pairs, names }) => (item.a && item.b ? differences(item) : [])
  .map((n) => `${column(a, pairs[n].a).label}: ${clean(item.a.v[pairs[n].a]) || 'فارغ'} (${names.a}) / ${clean(item.b.v[pairs[n].b]) || 'فارغ'} (${names.b})`).join('، ');

/**
 * @returns {{ name, cols: { id, label, from }[], rows: any[][], marks: Map<string, string>, top?: [string, number][] }} one sheet;
 *   marks: "row:column" of cells to colour   top: lines written above the headings
 */
function comparisonSheet(name, items, ctx) {
  const { a, b, pairs, types, names } = ctx;
  const [extraA, extraB] = unpaired(ctx);
  const lead = [COUNTER, ...existsCols(names), ...methodCols(), col('diffIn', 'الاختلاف في', 'info', { optional: true })];
  const at = lead.length;
  const cols = [...lead,
    ...pairs.flatMap((p) => [col(`a:${p.a}`, `${column(a, p.a).label} (${names.a})`, 'a'), col(`b:${p.b}`, `${column(b, p.b).label} (${names.b})`, 'b')]),
    ...extraA.map((c) => col(`a:${c.key}`, `${c.label} (${names.a})`, 'a')), ...extraB.map((c) => col(`b:${c.key}`, `${c.label} (${names.b})`, 'b')),
    col('chosen', 'القيمة المختارة', 'info', { optional: true }), NOTE];
  const marks = new Map();
  const rows = items.map((item, r) => {
    const diff = item.a && item.b ? differences(item) : [];
    pairs.forEach((_, i) => { if (isDifference(item.states[i])) { marks.set(`${r}:${at + i * 2}`, 'diff'); marks.set(`${r}:${at + 1 + i * 2}`, 'diff'); } });
    const exists = existsCells(item);
    exists.forEach((v, i) => marks.set(`${r}:${1 + i}`, EXISTS_MARK[v]));
    const chosen = Object.keys(item.values).map((i) => `${column(a, pairs[i].a).label}: ${clean(finalValue(item, pairs[i], i))}`).join('، ');
    return [
      r + 1, ...exists, ...methodCells(item, names), diff.map((i) => column(a, pairs[i].a).label).join('، '),
      ...pairs.flatMap((p, i) => [cell(types[i], item.a?.v[p.a]), cell(types[i], item.b?.v[p.b])]),
      ...extraA.map((c) => cell(c.type, item.a?.v[c.key])), ...extraB.map((c) => cell(c.type, item.b?.v[c.key])), chosen, item.note,
    ];
  });
  return dropEmpty({ name, cols, rows, marks });
}

function oneSide(name, items, side, ctx) {
  const columns = ctx[side].columns.filter((c) => !isCounter(c));
  const cols = [COUNTER, ...columns.map((c) => col(`${side}:${c.key}`, c.label, side)), NOTE, col('why', `نتيجة البحث في ${ctx.names[side === 'a' ? 'b' : 'a']}`, 'info')];
  const rows = items.map((item, r) => [r + 1, ...columns.map((c) => cell(c.type, item[side].v[c.key])), item.note, reasonText(item.reasons, ctx.names)]);
  return dropEmpty({ name, cols, rows, marks: new Map() });
}

/** Two columns never share a title. */
const titles = () => {
  const used = new Set();
  return (label) => { let t = label; let n = 2; while (used.has(t)) { t = `${label} (${n})`; n += 1; } used.add(t); return t; };
};

function mergedSheet(items, ctx, { prefer, include = { matched: true, onlyA: true, onlyB: true } }) {
  const { a, pairs, types, names } = ctx;
  const [extraA, extraB] = unpaired(ctx);
  const title = titles();
  const kept = items.filter((i) => (i.status === 'review' ? include.matched : include[i.status]));
  // A pair nobody confirmed is not merged: both rows go in as they are
  const lines = kept.flatMap((i) => (i.status === 'review' ? [{ i, half: 'a', row: { ...i, b: null, values: {} } }, { i, half: 'b', row: { ...i, a: null, values: {} } }] : [{ i, row: i }]));
  const marks = new Map();
  const cols = [COUNTER, ...existsCols(names), ...pairs.map((p) => col(`m:${p.a}`, title(column(a, p.a).label), 'both')),
    ...extraA.map((c) => col(`a:${c.key}`, title(c.label), 'a')), ...extraB.map((c) => col(`b:${c.key}`, title(c.label), 'b')),
    col('differs', 'الاختلافات', 'info', { optional: true }), NOTE, ...methodCols()];
  const rows = lines.map(({ i: item, half, row }, r) => {
    const exists = existsCells(item, half);
    exists.forEach((v, n) => marks.set(`${r}:${1 + n}`, EXISTS_MARK[v]));
    return [
      r + 1, ...exists, ...pairs.map((p, n) => cell(types[n], finalValue(row, p, n, prefer))),
      ...extraA.map((c) => cell(c.type, row.a?.v[c.key])), ...extraB.map((c) => cell(c.type, row.b?.v[c.key])),
      half ? '' : differencesText(item, ctx), item.note, ...methodCells(item, names),
    ];
  });
  return dropEmpty({ name: 'الملفان معاً', cols, rows, marks });
}

/** Where a row stood in its file: "f2r15" and "r15" both end in the line number. */
const place = (row) => { const m = String(row.id).match(/^(?:f(\d+))?r(\d+)$/); return m ? Number(m[1] || 0) * 1e7 + Number(m[2]) : row.line || 0; };

/**
 * One file exactly as it is (its rows, columns and order, repeated people included), plus what the user takes from the other file.
 * The other file's columns start switched off: the user picks them. `addRows`: people who are only in the other file go underneath.
 */
function extendedSheet(items, ctx, side, { addRows = false } = {}) {
  const other = side === 'a' ? 'b' : 'a';
  const { pairs, names } = ctx;
  const base = ctx[side].columns;
  const more = ctx[other].columns.filter((c) => !isCounter(c));
  const title = titles();
  const own = base.map((c) => col(`${side}:${c.key}`, title(c.label), side));
  const labels = new Set(base.map((c) => c.label));
  const exists = col(other === 'a' ? 'inA' : 'inB', title(`موجود في ${names[other]}`), 'info');
  const cols = [...own, exists,
    ...more.map((c) => col(`${other}:${c.key}`, title(labels.has(c.label) ? `${c.label} (${names[other]})` : c.label), other, { off: true })),
    col('differs', 'الاختلافات', 'info', { optional: true, off: true }), { ...NOTE, off: true }, ...methodCols({ off: true })];

  const of = new Map(items.filter((i) => i[side]).map((i) => [i[side], i]));
  const lines = [...of].map(([row, item]) => ({ row, item }));
  for (const g of ctx[side].duplicates || []) { const item = of.get(g.main); if (item) for (const row of g.others) lines.push({ row, item }); }
  lines.sort((x, y) => place(x.row) - place(y.row));
  const marks = new Map();
  const write = (line, r) => {
    const { row, item, extra } = line;
    const found = item.status === 'review' ? null : item[other]; // nothing is copied from somebody nobody confirmed
    const from = extra ? item[other] : found;
    const state = item.status === 'review' && !extra ? ASK : item[other] ? YES : NO;
    marks.set(`${r}:${base.length}`, EXISTS_MARK[state]);
    return [
      ...base.map((c) => cell(c.type, row ? row.v[c.key] : from.v[pairs.find((p) => p[side] === c.key)?.[other]])),
      state, ...more.map((c) => cell(c.type, from?.v[c.key])),
      item.status === 'review' ? '' : differencesText(item, ctx), item.note, ...methodCells(item, names),
    ];
  };
  if (addRows) for (const item of items) if (item[other] && (!item[side] || item.status === 'review')) lines.push({ item, extra: true });
  if (addRows) { cols.splice(base.length, 0, col(side === 'a' ? 'inA' : 'inB', title(`موجود في ${names[side]}`), 'info')); }
  const rows = lines.map((line, r) => {
    const cells = write(line, r);
    if (!addRows) return cells;
    const state = !line.extra ? YES : line.item.status === 'review' ? ASK : NO;
    marks.set(`${r}:${base.length + 1}`, marks.get(`${r}:${base.length}`));
    marks.set(`${r}:${base.length}`, EXISTS_MARK[state]);
    cells.splice(base.length, 0, state);
    return cells;
  });
  return dropEmpty({ name: names[side], cols, rows, marks });
}

/** The counts, for whoever asks for them on top of the file. */
function statLines(items, names) {
  const n = (status) => items.filter((i) => i.status === status).length;
  return [
    ['موجود في الملفين', n('matched')], [`في ${names.a} فقط`, n('onlyA')], [`في ${names.b} فقط`, n('onlyB')],
    ...(n('review') ? [['يحتاج تأكيد', n('review')]] : []),
    ...methodCounts(items).filter((m) => m.id !== 'none').map((m) => [`طريقة المطابقة: ${m.label}`, m.count]),
  ];
}

const isOn = (c, layout) => layout?.find((l) => l.id === c.id)?.on ?? !c.off;

/** The columns the user kept, in the user's order and under the user's titles. Columns the layout does not know keep their place at the end. */
function shape(sheet, layout) {
  const known = (layout || []).map((l) => sheet.cols.findIndex((c) => c.id === l.id)).filter((c) => c >= 0);
  const rest = sheet.cols.map((_, c) => c).filter((c) => !known.includes(c));
  const out = takeColumns(sheet, [...known, ...rest].filter((c) => isOn(sheet.cols[c], layout)));
  return { ...out, header: out.cols.map((c) => layout?.find((l) => l.id === c.id)?.label?.trim() || c.label) };
}

/** One sheet per value of a column (each branch on its own sheet). */
function splitBy(sheet, id) {
  const at = sheet.cols.findIndex((c) => c.id === id);
  if (at < 0) return [sheet];
  const groups = new Map();
  sheet.rows.forEach((row, r) => { const k = clean(row[at]) || 'فارغ'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  const counter = sheet.cols.findIndex((c) => c.id === 'n');
  return [...groups].map(([name, lines]) => {
    const marks = new Map();
    const rows = lines.map((r, n) => {
      sheet.cols.forEach((_, c) => { const m = sheet.marks.get(`${r}:${c}`); if (m) marks.set(`${n}:${c}`, m); });
      return sheet.rows[r].map((v, c) => (c === counter ? n + 1 : v));
    });
    return { ...sheet, name, rows, marks };
  });
}
export const MAX_SPLIT = 40;
/** Columns a file can be split by: a few values that repeat. */
export const splitChoices = (sheet) => sheet.cols.map((c, i) => ({ ...c, n: new Set(sheet.rows.map((r) => clean(r[i]))).size }))
  .filter((c) => !['n', 'why', 'differs', 'note', 'chosen', 'diffIn'].includes(c.id) && c.n > 1 && c.n <= MAX_SPLIT && c.n < sheet.rows.length * 0.7);

/** The first sheet with every column it could have, for the screen where the user picks them. */
export const draftSheet = (items, ctx, options) => sheetsFor(items, ctx, { ...options, separate: false })[0];

/**
 * @param options { mode, prefer: 'a'|'b', include: { matched, onlyA, onlyB }, separate: also one sheet per group,
 *   addRows: with plusA / plusB, also the people who are only in the other file,
 *   layout: [{ id, on, label? }] the columns in the user's order (default: each mode's own), split: a column id,
 *   stats: the counts above the headings (default no) }
 */
export function buildSheets(items, ctx, options) {
  const made = sheetsFor(items, ctx, options);
  const parts = options.split ? [...splitBy(made[0], options.split), ...made.slice(1)] : made;
  const sheets = parts.map((s) => shape(s, options.layout));
  if (options.stats) sheets[0] = { ...sheets[0], top: statLines(items, ctx.names) };
  return sheets;
}

function sheetsFor(items, ctx, options) {
  const of = (...status) => items.filter((i) => status.includes(i.status));
  const { mode } = options;
  if (mode === 'plusB') return [extendedSheet(items, ctx, 'a', options)];
  if (mode === 'plusA') return [extendedSheet(items, ctx, 'b', options)];
  if (mode === 'onlyA') return [oneSide('في الأول فقط', of('onlyA'), 'a', ctx)];
  if (mode === 'onlyB') return [oneSide('في الثاني فقط', of('onlyB'), 'b', ctx)];
  if (mode === 'matched') return [comparisonSheet('في الملفين', of('matched'), ctx)];
  if (mode === 'different') return [comparisonSheet('الاختلافات', of('matched').filter((i) => differences(i).length), ctx)];
  if (mode === 'merged') return [mergedSheet(items, ctx, options)];
  const order = { matched: 0, review: 1, onlyA: 2, onlyB: 3 };
  const sorted = [...items].sort((x, y) => order[x.status] - order[y.status]);
  const sheets = [comparisonSheet('القائمة الكاملة', sorted, ctx)];
  if (options.separate) {
    const different = of('matched').filter((i) => differences(i).length);
    if (different.length) sheets.push(comparisonSheet('الاختلافات', different, ctx));
    if (of('review').length) sheets.push(comparisonSheet('يحتاج تأكيد', of('review'), ctx));
    if (of('onlyA').length) sheets.push(oneSide('في الأول فقط', of('onlyA'), 'a', ctx));
    if (of('onlyB').length) sheets.push(oneSide('في الثاني فقط', of('onlyB'), 'b', ctx));
  }
  return sheets;
}

/** A single cleaned table, for saving a prepared file without comparing. */
export const tableSheet = (table, name = 'البيانات') => ({
  name, header: table.columns.map((c) => c.label), rows: table.rows.map((r) => table.columns.map((c) => cell(c.type, r.v[c.key]))), marks: new Map(),
});

const INK = { head: 'FF1A4F82', headText: 'FFFFFFFF', line: 'FFD5DDE6', diff: 'FFFDE9C8', matched: 'FFE7F6EC', review: 'FFFDF3E1', onlyA: 'FFEAF2FB', onlyB: 'FFFDECEC' };
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

/** @param ExcelJS the exceljs module @returns {Promise<ArrayBuffer>} */
export async function writeWorkbook(sheets, ExcelJS) {
  const wb = new ExcelJS.Workbook();
  const names = new Set();
  for (const sheet of sheets) {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
    while (names.has(name)) name = `${name.slice(0, 28)} ${names.size + 1}`;
    names.add(name);
    const above = sheet.top?.length ? sheet.top.length + 1 : 0;
    const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: above + 1 }] });
    ws.columns = sheet.header.map((label, c) => {
      let longest = Math.min(String(label).length, 26);
      for (const row of sheet.rows.slice(0, 300)) longest = Math.max(longest, String(row[c] ?? '').length);
      return { width: Math.min(48, Math.max(8, longest * 1.15 + 3)) };
    });
    for (const [label, value] of sheet.top || []) {
      const line = ws.addRow([null, label, value]);
      line.getCell(2).font = { bold: true };
      for (const c of [2, 3]) line.getCell(c).alignment = { horizontal: 'right', readingOrder: 'rtl' };
    }
    if (above) ws.addRow([]);
    const head = ws.addRow(sheet.header);
    head.height = 34;
    head.eachCell((c) => {
      c.font = { bold: true, color: { argb: INK.headText } };
      c.fill = fill(INK.head);
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    sheet.rows.forEach((values, r) => {
      const row = ws.addRow(values.map((v) => (v === undefined || v === '' ? null : v)));
      for (let c = 0; c < values.length; c++) {
        const target = row.getCell(c + 1);
        target.alignment = { vertical: 'middle', horizontal: 'right', readingOrder: 'rtl' };
        target.border = { bottom: { style: 'hair', color: { argb: INK.line } } };
        if (typeof values[c] === 'string' && /^\d{6,}$/.test(values[c])) target.numFmt = '@';
        const mark = sheet.marks.get(`${r}:${c}`);
        if (mark) target.fill = fill(INK[mark]);
      }
    });
    if (sheet.rows.length) ws.autoFilter = { from: { row: above + 1, column: 1 }, to: { row: above + sheet.rows.length + 1, column: sheet.header.length } };
  }
  return wb.xlsx.writeBuffer();
}

