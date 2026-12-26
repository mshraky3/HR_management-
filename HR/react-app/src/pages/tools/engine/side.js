/**
 * One side of a comparison and everything the user did to it before comparing. Edits are kept as a list of
 * instructions over the untouched file, so each of them can be taken back and nothing is lost when a setting changes.
 *
 * side: { sources: [{ id, name, sheets, sheet, headerRow?, allRows? }] | [{ id, name, table }], columns: { [key]: { label?, type?, hidden? } },
 *         edits: { [rowId]: { [key]: text } }, removed: { [rowId]: true }, filters: { [key]: string[] }, dedupe: null | { keyColumn, keep, dateColumn } }
 */
import { buildTable, stackTables } from './table.js';
import { findDuplicates } from './match.js';
import { clean, dateKey, isBlank, keyOf, plain } from './text.js';

export const emptySide = () => ({ sources: [], columns: {}, edits: {}, removed: {}, filters: {}, dedupe: null });

/** The sheet a file opens on: the first visible one that has a real table with people in it, else the longest. */
export function bestSheet(sheets) {
  const rated = sheets.map((s, i) => {
    const t = buildTable(s.matrix.slice(0, 200), { merges: s.merges });
    const roles = t.columns.filter((c) => c.role === 'id' || c.role === 'name').length;
    return { i, score: (s.hidden ? -100 : 0) + roles * 10 + Math.min(t.rows.length, 5) - i * 0.1 };
  });
  return rated.reduce((best, r) => (r.score > best.score ? r : best), rated[0]).i;
}

/**
 * People who appear on several rows (every old contract of a person): keep the latest by the contract date.
 * null when nobody repeats. The page says that it did this and lets the user change it.
 */
export function defaultDedupe(table) {
  const id = table.columns.find((c) => c.role === 'id');
  if (!id || !findDuplicates(table, { keyColumn: id.key }).groups.length) return null;
  const dates = table.columns.filter((c) => c.type === 'date' && !['birth_date', 'id_expiry'].includes(c.role));
  const date = ['contract_start', 'work_start', 'contract_end'].map((r) => dates.find((c) => c.role === r)).find(Boolean) || dates[0];
  return date ? { keyColumn: id.key, keep: 'latest', dateColumn: date.key } : { keyColumn: id.key, keep: 'first' };
}

/** The rows a filter saved in Excel hides stay out, as they do on the user's screen, unless the user asks for them (`allRows`). */
function visibleTable(source) {
  const sheet = source.sheets[source.sheet];
  const table = buildTable(sheet.matrix, { merges: sheet.merges, headerRow: source.headerRow });
  if (!sheet.hiddenRows?.length) return table;
  const hidden = new Set(sheet.hiddenRows.map((r) => r + 1));
  const rows = table.rows.filter((r) => !hidden.has(r.line));
  const left = table.rows.length - rows.length;
  if (!left || !rows.length) return table;
  return { ...table, rows: source.allRows ? table.rows : rows, info: { ...table.info, hidden: left } };
}

/** The files as they were read, stacked, before any edit. */
export function rawTable(side) {
  const parts = side.sources.map((s) => ({
    name: s.name,
    table: s.table || visibleTable(s),
  })).filter((p) => p.table.columns.length);
  return parts.length ? stackTables(parts) : { columns: [], rows: [], info: null };
}

const ROLE_OF_TYPE = { id: 'id', name: 'name', phone: 'phone', email: 'email', iban: 'iban', gender: 'gender', nationality: 'nationality' };

/** The table after renames, edits and removed rows, but before filters and duplicates. */
export function editedTable(side, raw) {
  const claimed = new Set(Object.values(side.columns).map((c) => ROLE_OF_TYPE[c.type]).filter(Boolean));
  const columns = raw.columns.map((c) => {
    const change = side.columns[c.key] || {};
    const next = { ...c, label: change.label ?? c.label, hidden: Boolean(change.hidden) };
    if (change.type && change.type !== c.type) { next.type = change.type; next.role = ROLE_OF_TYPE[change.type] || null; } else if (!change.type && claimed.has(c.role)) next.role = null;
    return next;
  });
  const rows = raw.rows.filter((r) => !side.removed[r.id])
    .map((r) => (side.edits[r.id] ? { ...r, v: { ...r.v, ...side.edits[r.id] }, edited: true } : r));
  return { columns: columns.filter((c) => !c.hidden), all: columns, rows };
}

/** What takes part in the comparison. */
export function finalTable(side, edited) {
  const filters = Object.entries(side.filters).filter(([key, values]) => values.length && edited.columns.some((c) => c.key === key));
  const rows = filters.length
    ? edited.rows.filter((r) => filters.every(([key, values]) => values.includes(clean(r.v[key]))))
    : edited.rows;
  const table = { columns: edited.columns, rows };
  if (!side.dedupe) return { ...table, duplicates: [] };
  const { kept, groups } = findDuplicates(table, side.dedupe);
  return { columns: table.columns, rows: kept, duplicates: groups };
}

/** The distinct values of a column with how often each appears, most common first. */
export function valueCounts(rows, key) {
  const counts = new Map();
  for (const r of rows) { const v = clean(r.v[key]); counts.set(v, (counts.get(v) || 0) + 1); }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
}

/** Columns worth filtering by: few different values, repeated (contract status, branch, nationality). */
export const filterable = (table) => table.columns.filter((c) => {
  if (['id', 'name', 'phone', 'email', 'iban', 'code'].includes(c.type)) return false;
  const n = valueCounts(table.rows, c.key).length;
  return n > 1 && n < table.rows.length && (n <= 12 || (n <= 40 && n < table.rows.length * 0.6));
});

/** Rows changed by a find-and-replace: { rowId: { key: text } }. `look`: also أ/ا, ة/ه, ى/ي and digits in any form. */
export function replaceIn(rows, keys, find, replacement, { whole = false, look = true } = {}) {
  const wanted = look ? plain(find) : clean(find);
  const edits = {};
  if (!wanted) return edits;
  for (const r of rows) {
    for (const key of keys) {
      const value = clean(r.v[key]);
      if (!value || value === clean(replacement)) continue; // already what the user wants
      let next = value;
      if (whole) { if ((look ? plain(value) : value) === wanted) next = clean(replacement); } else if (value.includes(find)) next = clean(value.split(find).join(replacement));
      else if (look && plain(value).includes(wanted)) {
        next = clean(value.split(' ').map((w) => (plain(w) === wanted ? replacement : w)).join(' '));
        if (next === value && plain(value) === wanted) next = clean(replacement);
      }
      if (next !== value) edits[r.id] = { ...edits[r.id], [key]: next };
    }
  }
  return edits;
}

/** One writing style for a whole column: { rowId: { key: text } }. */
export function unifyColumn(rows, column) {
  const edits = {};
  for (const r of rows) {
    const value = r.v[column.key];
    if (isBlank(value)) { if (value) edits[r.id] = { [column.key]: '' }; continue; }
    let next = clean(value);
    const key = keyOf(column.type, value);
    if (['id', 'phone', 'iban', 'email', 'number'].includes(column.type) && key) next = key;
    else if (column.type === 'date') next = dateKey(value)?.iso || next;
    else if (column.type === 'gender') next = { male: 'ذكر', female: 'أنثى' }[key] || next;
    if (next !== value) edits[r.id] = { [column.key]: next };
  }
  return edits;
}
