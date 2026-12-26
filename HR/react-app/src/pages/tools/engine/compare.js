/** Pairs the columns of two tables and says, value by value, whether they agree. */
import { clean, dateKey, daysApart, isBlank, keyOf, plain } from './text.js';
import { nameFeatures, nameTokens } from './names.js';

/** [{ a, b }] column keys that hold the same thing. `source` columns are never compared. */
export function suggestPairs(a, b) {
  const scored = [];
  for (const x of a.columns) {
    for (const y of b.columns) {
      if (x.key === 'source' || y.key === 'source') continue;
      const [lx, ly] = [plain(x.label), plain(y.label)];
      let score = 0;
      if (x.role && x.role === y.role) score = 3;
      else if (lx === ly && !/^عمود \d+$/.test(lx)) score = x.type === y.type ? 3.2 : 2;
      else if (x.type === y.type && !x.role && !y.role) {
        const [wx, wy] = [new Set(lx.split(' ')), new Set(ly.split(' '))];
        const shared = [...wx].filter((w) => w.length > 2 && wy.has(w)).length;
        const all = new Set([...wx, ...wy]).size;
        if (shared && shared / all >= 0.6) score = 1 + shared / all;
      }
      if (score >= 3 && lx === ly) score += 0.5;
      if (score) scored.push({ a: x.key, b: y.key, score });
    }
  }
  scored.sort((m, n) => n.score - m.score);
  const used = new Set();
  const pairs = [];
  for (const p of scored) {
    if (used.has(`a${p.a}`) || used.has(`b${p.b}`)) continue;
    used.add(`a${p.a}`).add(`b${p.b}`);
    pairs.push({ a: p.a, b: p.b });
  }
  const order = new Map(a.columns.map((c, i) => [c.key, i]));
  return pairs.sort((m, n) => order.get(m.a) - order.get(n.a));
}

/**
 * 'same'  equal, whatever the spelling of the digits, dates or letters   'near'  a spelling difference in a name
 * 'diff'  really different     'emptyA' / 'emptyB'  one file has no value     'none'  both empty
 */
export function compareValues(type, a, b) {
  const [ea, eb] = [isBlank(a), isBlank(b)];
  if (ea && eb) return 'none';
  if (ea) return 'emptyA';
  if (eb) return 'emptyB';
  if (clean(a) === clean(b)) return 'same';
  if (type === 'date') {
    const [da, db] = [dateKey(a), dateKey(b)];
    if (da && db) return daysApart(da.iso, db.iso) <= (da.hijri !== db.hijri ? 2 : 0) ? 'same' : 'diff';
  }
  if (keyOf(type, a) === keyOf(type, b)) return 'same';
  if (type === 'name') {
    const [ta, tb] = [nameTokens(a), nameTokens(b)];
    if (ta.join('') === tb.join('')) return 'same';
    if (!ta.length || !tb.length) return 'diff';
    const f = nameFeatures(ta, tb);
    return f.cross || f.covered > 0.75 ? 'near' : 'diff';
  }
  if (type === 'text') {
    const [pa, pb] = [plain(a).replace(/(^| )ال/g, '$1').replace(/ /g, ''), plain(b).replace(/(^| )ال/g, '$1').replace(/ /g, '')];
    if (pa === pb) return 'same';
  }
  return 'diff';
}

export const typeOfPair = (a, b, pair) => {
  const [x, y] = [a.columns.find((c) => c.key === pair.a), b.columns.find((c) => c.key === pair.b)];
  if (x?.type === y?.type) return x.type;
  const order = ['id', 'phone', 'iban', 'email', 'date', 'name', 'gender', 'nationality', 'number'];
  return order.find((t) => x?.type === t || y?.type === t) || 'text';
};

/** States of every compared column for one matched pair of rows. */
export function diffRow(a, b, pairs, types) {
  return pairs.map((p, i) => compareValues(types[i], a.v[p.a], b.v[p.b]));
}
export const isDifference = (state) => state === 'diff' || state === 'emptyA' || state === 'emptyB';
