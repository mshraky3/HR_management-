/**
 * The result of a comparison as one list the user works through. Every action returns a new list, so undo is
 * simply going back to the list before it.
 *
 * item: { id, status: 'matched' | 'review' | 'onlyA' | 'onlyB', how, p, reasons, a, b, states, values, note, manual }
 *   values  { [pair index]: { side: 'a' | 'b' } | { text } }  what the user chose for a compared column
 */
import { matchTables } from './match.js';
import { diffRow, isDifference, typeOfPair } from './compare.js';
import { isBlank } from './text.js';

const single = (side, row, why = '') => ({
  id: `${side}:${row.id}`, status: side === 'a' ? 'onlyA' : 'onlyB', how: null, p: 0, reasons: why ? [why] : [], a: side === 'a' ? row : null, b: side === 'b' ? row : null, states: [], values: {}, note: '', manual: false,
});

/** Every row of both files is in the result exactly once. A result that lost or doubled a row is never shown. */
export function checkComplete(items, rowsA, rowsB) {
  for (const [side, rows] of [['a', rowsA], ['b', rowsB]]) {
    const seen = items.map((i) => i[side]).filter(Boolean);
    if (seen.length !== rows.length || new Set(seen).size !== rows.length) throw new Error(`Comparison lost rows of side ${side}: ${seen.length} of ${rows.length}`);
  }
}

export function runComparison(tableA, tableB, pairs, key, options) {
  const types = pairs.map((p) => typeOfPair(tableA, tableB, p));
  const found = matchTables(tableA, tableB, key, options);
  const items = found.pairs.map((m) => ({
    id: `${m.a.id}~${m.b.id}`, status: m.kind, how: m.how, p: m.p, reasons: m.reasons, a: m.a, b: m.b, states: diffRow(m.a, m.b, pairs, types), values: {}, note: '', manual: false,
  }));
  const all = [...items, ...found.onlyA.map((r) => single('a', r, found.why.get(r))), ...found.onlyB.map((r) => single('b', r, found.why.get(r)))];
  checkComplete(all, tableA.rows, tableB.rows);
  return { types, items: all };
}

/** Puts the user's earlier decisions on a new run of the same files (after changing a filter, for example). */
export function carryOver(items, before, pairs, types) {
  const old = new Map(before.filter((i) => i.manual || i.note || Object.keys(i.values).length).map((i) => [i.id, i]));
  if (!old.size) return items;
  let list = items.map((i) => {
    const mine = old.get(i.id);
    if (!mine) return i;
    return { ...i, note: mine.note, values: mine.values, ...(mine.manual && mine.a && mine.b ? { status: 'matched', manual: true } : {}) };
  });
  for (const mine of old.values()) {
    if (!mine.manual || !mine.a || !mine.b || list.some((i) => i.id === mine.id)) continue;
    const [a, b] = [list.find((i) => i.status === 'onlyA' && i.a.id === mine.a.id), list.find((i) => i.status === 'onlyB' && i.b.id === mine.b.id)];
    if (a && b) list = link(list, a.id, b.id, pairs, types).map((i) => (i.id === mine.id ? { ...i, note: mine.note, values: mine.values } : i));
  }
  return list;
}

const change = (items, ids, fn) => { const set = new Set(ids); return items.map((i) => (set.has(i.id) ? fn(i) : i)); };

export const accept = (items, ids) => change(items, ids, (i) => (i.status === 'review' ? { ...i, status: 'matched', manual: true } : i));

const SPLIT = 'فصله المستخدم: ليسا الشخص نفسه';
/** Not the same person: the two rows go back to "only here" and "only there". */
export function separate(items, ids) {
  const set = new Set(ids);
  const out = [];
  for (const i of items) {
    if (!set.has(i.id) || !i.a || !i.b) { out.push(i); continue; }
    out.push({ ...single('a', i.a, SPLIT), manual: true, note: i.note }, { ...single('b', i.b, SPLIT), manual: true });
  }
  return out;
}

/** The user says these two are the same. */
export function link(items, idA, idB, pairs, types) {
  const [x, y] = [items.find((i) => i.id === idA), items.find((i) => i.id === idB)];
  if (!x?.a || !y?.b || x.b || y.a) return items;
  const joined = { id: `${x.a.id}~${y.b.id}`, status: 'matched', how: 'manual', p: 1, reasons: ['ربط يدوي'], a: x.a, b: y.b, states: diffRow(x.a, y.b, pairs, types), values: {}, note: x.note || y.note, manual: true };
  return items.filter((i) => i !== y).map((i) => (i === x ? joined : i));
}

export const choose = (items, ids, index, value) => change(items, ids, (i) => {
  const values = { ...i.values };
  if (value) values[index] = value; else delete values[index];
  return { ...i, values };
});
export const setNote = (items, id, note) => change(items, [id], (i) => ({ ...i, note }));

export const differences = (item) => item.states.map((s, i) => (isDifference(s) ? i : -1)).filter((i) => i >= 0);
/** Differences nobody decided on yet. */
export const openDifferences = (item) => differences(item).filter((i) => !item.values[i]);

/** The value that goes into the merged file. `prefer`: which file wins when both have a value and nobody chose. */
export function finalValue(item, pair, index, prefer = 'a') {
  const picked = item.values[index];
  if (picked?.text !== undefined) return picked.text;
  const [a, b] = [item.a ? item.a.v[pair.a] ?? '' : '', item.b ? item.b.v[pair.b] ?? '' : ''];
  if (picked) return picked.side === 'a' ? a : b;
  if (isBlank(a)) return b;
  if (isBlank(b)) return a;
  return prefer === 'b' ? b : a;
}

export function tally(items) {
  const n = { matched: 0, different: 0, open: 0, review: 0, onlyA: 0, onlyB: 0 };
  for (const i of items) {
    n[i.status] += 1;
    if (i.status === 'matched' && differences(i).length) { n.different += 1; if (openDifferences(i).length) n.open += 1; }
  }
  return n;
}
