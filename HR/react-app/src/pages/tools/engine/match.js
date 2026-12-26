/**
 * Finds which row of file A is the same person (or item) as which row of file B, and says how sure it is.
 *
 *   matched  the same ID number (or the key the user chose), or the same full name when there is no number
 *   review   probably the same: a person has to say yes or no. Every one carries its reasons.
 *   onlyA / onlyB  nobody found on the other side; `why` says what was looked for
 *
 * Nothing is ever accepted silently on look-alike names alone: that is what `review` is for.
 */
import {
  dateKey, daysApart, emailKey, genderKey, hasValidCheckDigit, ibanKey, idKey, isSaudiIban, isSaudiId, keyOf, nationalityKey, phoneKey,
} from './text.js';
import { nameFeatures, nameLogit, nameTokens, sigmoid, twoFirstNames, wordLikeness, wordWeights } from './names.js';

export const REVIEW_FROM = 0.5; // below this probability a pair is not even suggested
const MAX_PER_WORD = 60; // a word shared by more rows than this ("محمد") does not start a comparison by itself

const byRole = (table, role) => table.columns.find((c) => c.role === role)?.key;

/** Which columns decide that two rows are the same: ID, else name, else the pair with the most shared values. */
export function suggestKey(a, b, pairs) {
  const id = [byRole(a, 'id'), byRole(b, 'id')];
  if (id[0] && id[1]) return { kind: 'id', a: id[0], b: id[1] };
  const candidates = pairs.map((p) => ({ p, ca: a.columns.find((c) => c.key === p.a), cb: b.columns.find((c) => c.key === p.b) }))
    .filter(({ ca, cb }) => ca && cb && !['number', 'date', 'gender', 'nationality'].includes(ca.type));
  let best = null;
  for (const { p, ca } of candidates) {
    const [va, vb] = [a.rows.map((r) => keyOf(ca.type, r.v[p.a])).filter(Boolean), b.rows.map((r) => keyOf(ca.type, r.v[p.b])).filter(Boolean)];
    if (!va.length || !vb.length) continue;
    const [sa, sb] = [new Set(va), new Set(vb)];
    const unique = Math.min(sa.size / va.length, sb.size / vb.length);
    let shared = 0;
    for (const x of sa) if (sb.has(x)) shared += 1;
    const score = (shared / Math.min(sa.size, sb.size)) * unique;
    if (unique > 0.6 && (!best || score > best.score)) best = { score, p, type: ca.type };
  }
  const names = [byRole(a, 'name'), byRole(b, 'name')];
  if (best && best.score > 0.3 && best.type !== 'name') return { kind: 'column', a: best.p.a, b: best.p.b };
  if (names[0] && names[1]) return { kind: 'name', a: names[0], b: names[1] };
  return best ? { kind: 'column', a: best.p.a, b: best.p.b } : null;
}

function prepare(table, key, side) {
  const col = Object.fromEntries(['id', 'name', 'phone', 'email', 'iban', 'birth_date', 'gender', 'nationality'].map((r) => [r, byRole(table, r)]));
  const keyColumn = key && key.kind === 'column' ? table.columns.find((c) => c.key === key[side]) : null;
  return table.rows.map((row) => {
    const read = (role) => (col[role] ? row.v[col[role]] : '');
    const id = idKey(read('id'));
    const tokens = nameTokens(read('name'));
    const phone = phoneKey(read('phone'));
    const iban = ibanKey(read('iban'));
    const joined = tokens.join('');
    const main = keyColumn ? keyOf(keyColumn.type, row.v[keyColumn.key]) : key?.kind === 'id' ? id : '';
    return {
      row, id, tokens, joined, phone, iban: isSaudiIban(iban) ? iban : '', email: emailKey(read('email')),
      birth: dateKey(read('birth_date')), gender: genderKey(read('gender')), nation: nationalityKey(read('nationality')),
      main: main || (key?.kind === 'name' && tokens.length > 1 ? joined : ''),
    };
  });
}

/** Rows of one file that repeat the same key. The kept row is the latest by `dateColumn`, else the first or last. */
export function findDuplicates(table, { keyColumn, keep = 'first', dateColumn } = {}) {
  const column = table.columns.find((c) => c.key === keyColumn);
  if (!column) return { kept: table.rows, groups: [] };
  const byKey = new Map();
  for (const row of table.rows) {
    const k = column.type === 'name' ? nameTokens(row.v[column.key]).join('') : keyOf(column.type, row.v[column.key]);
    if (!k) continue;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(row);
  }
  const drop = new Set();
  const groups = [];
  for (const rows of byKey.values()) {
    if (rows.length < 2) continue;
    let main = keep === 'last' ? rows[rows.length - 1] : rows[0];
    if (keep === 'latest' && dateColumn) {
      const when = (r) => dateKey(r.v[dateColumn])?.iso || '';
      main = rows.reduce((best, r) => (when(r) > when(best) ? r : best), rows[0]);
    }
    for (const r of rows) if (r !== main) drop.add(r.id);
    groups.push({ main, others: rows.filter((r) => r !== main) });
  }
  return { kept: table.rows.filter((r) => !drop.has(r.id)), groups };
}

/** ID numbers one typing mistake apart: a wrong digit, two swapped, one missing or one too many. */
export function nearIds(a, b) {
  if (!a || !b || a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length !== b.length) {
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    let i = 0;
    while (i < s.length && s[i] === l[i]) i += 1;
    return s.slice(i) === l.slice(i + 1);
  }
  const diff = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  if (diff.length === 1) return true;
  return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
}
function idMasks(id) {
  if (id.length < 8) return [];
  const out = [];
  for (let i = 0; i < id.length; i++) out.push(`${id.slice(0, i)}*${id.slice(i + 1)}`, `${id.slice(0, i)}${id.slice(i + 1)}`);
  for (let i = 0; i + 1 < id.length; i++) out.push(id.slice(0, i) + id[i + 1] + id[i] + id.slice(i + 2));
  return out;
}

/** The first name of one is nowhere in the other: a brother or sister with a mistyped number shares all the rest. */
function otherFirstName(x, y, features) {
  const [a, b] = [x.tokens[0], y.tokens[0]];
  if (features.cross || a === b) return false;
  if (twoFirstNames(a, b)) return true;
  if (features.first >= 0.6) return false;
  const inside = (word, other) => other.tokens.some((w) => wordLikeness(word, w) >= 0.7) || wordLikeness(word, other.joined.slice(0, word.length)) >= 0.7;
  return !inside(a, y) && !inside(b, x);
}

/** Probability that two rows are the same person, with the reasons in words. */
export function judge(x, y, weight) {
  const reasons = [];
  const both = x.tokens.length > 0 && y.tokens.length > 0;
  const features = both ? nameFeatures(x.tokens, y.tokens, weight) : null;
  let z = both ? nameLogit(features) : -3;
  if (features?.cross) z = Math.min(z, 1); // Arabic against Latin letters is only a hint
  const exact = both && x.joined === y.joined;
  if (exact) reasons.push('الاسم مطابق');
  else if (both && sigmoid(z) > 0.5) reasons.push(features.cross ? 'الاسم متقارب بالعربي والإنجليزي' : 'الاسم متشابه');
  else if (both) reasons.push('الاسم مختلف');

  const near = nearIds(x.id, y.id);
  if (near) {
    z += 5;
    const wrong = isSaudiId(x.id) && isSaudiId(y.id) && hasValidCheckDigit(x.id) !== hasValidCheckDigit(y.id)
      ? (hasValidCheckDigit(x.id) ? 'الثاني' : 'الأول') : '';
    reasons.push(`رقم الهوية يختلف بخانة واحدة${wrong ? ` (الأرجح أن الخطأ في الملف ${wrong})` : ''}`);
  } else if (x.id && y.id && x.id !== y.id) { z -= 6; reasons.push('رقم الهوية مختلف'); } else if (x.id && !y.id) reasons.push('لا يوجد رقم هوية في الملف الثاني');
  else if (!x.id && y.id) reasons.push('لا يوجد رقم هوية في الملف الأول');

  const agree = (a, b, plus, minus, yes, no) => {
    if (!a || !b) return;
    if (a === b) { z += plus; reasons.push(yes); } else if (minus) { z -= minus; if (no) reasons.push(no); }
  };
  agree(x.phone, y.phone, 4, 0, 'رقم الجوال مطابق');
  agree(x.iban, y.iban, 5, 0, 'الآيبان مطابق');
  agree(x.email, y.email, 4, 0, 'البريد مطابق');
  if (x.birth && y.birth) {
    const close = daysApart(x.birth.iso, y.birth.iso) <= (x.birth.hijri || y.birth.hijri ? 2 : 0);
    if (close) { z += 3; reasons.push('تاريخ الميلاد مطابق'); } else { z -= 2.5; reasons.push('تاريخ الميلاد مختلف'); }
  }
  agree(x.gender, y.gender, 0.2, 3, '', 'الجنس مختلف');
  agree(x.nation, y.nation, 0.2, 1.5, '', 'الجنسية مختلفة');
  return { p: sigmoid(z), reasons: reasons.filter(Boolean), exact, near, features };
}

/**
 * @param key  { kind: 'id' | 'name' | 'column', a, b } column keys of each side
 * @param options { fuzzy: look for look-alikes among the rest (default true) }
 */
export function matchTables(a, b, key, { fuzzy = true } = {}) {
  const left = prepare(a, key, 'a');
  const right = prepare(b, key, 'b');
  const weight = wordWeights([...left, ...right].map((r) => r.tokens));
  const people = left.some((r) => r.tokens.length) && right.some((r) => r.tokens.length);
  const results = [];
  const freeA = new Set(left);
  const freeB = new Set(right);
  const add = (kind, how, x, y, p, reasons) => { freeA.delete(x); freeB.delete(y); results.push({ kind, how, p, reasons, a: x.row, b: y.row }); };

  // 1. the same key
  const index = new Map();
  for (const y of right) if (y.main) { if (!index.has(y.main)) index.set(y.main, []); index.get(y.main).push(y); }
  const countA = new Map();
  for (const x of left) if (x.main) countA.set(x.main, (countA.get(x.main) || 0) + 1);
  // A number repeated in a file goes to the row with the same name first
  const sameKey = [];
  const taken = new Set();
  for (const byName of [true, false]) {
    for (const x of left) {
      if (!x.main || taken.has(x)) continue;
      const found = index.get(x.main)?.find((y) => !taken.has(y) && (!byName || (x.joined && x.joined === y.joined)));
      if (found) { taken.add(x).add(found); sameKey.push([x, found]); }
    }
  }
  for (const [x, found] of sameKey) {
    if (key.kind === 'name') {
      const verdict = judge(x, found, weight);
      const alone = countA.get(x.main) === 1 && index.get(x.main).length === 1;
      if (alone && x.tokens.length >= 3 && verdict.p > 0.9) add('matched', 'name', x, found, verdict.p, verdict.reasons);
      else if (verdict.p >= REVIEW_FROM) add('review', 'name', x, found, verdict.p, alone ? [...verdict.reasons, x.tokens.length < 3 ? 'الاسم قصير' : ''].filter(Boolean) : [...verdict.reasons, 'الاسم مكرر لأكثر من شخص']);
      continue;
    }
    const how = key.kind === 'id' ? 'id' : 'key';
    const said = key.kind === 'id' ? 'رقم الهوية مطابق' : 'مطابق حسب العمود المختار';
    if (people && x.tokens.length && found.tokens.length) {
      const features = nameFeatures(x.tokens, found.tokens, weight);
      // The same number with a clearly different name: one of the two files has the wrong number
      const strange = !features.cross && features.covered < 0.55 && features.joined < 0.5 && x.joined !== found.joined;
      if (strange) { add('review', how, x, found, 0.5, [said, 'لكن الاسم مختلف تماماً']); continue; }
      if (otherFirstName(x, found, features)) { add('review', how, x, found, 0.5, [said, 'لكن الاسم الأول مختلف (قد يكون أخاً أو قريباً)']); continue; }
      add('matched', how, x, found, 1, x.joined === found.joined ? [said, 'الاسم مطابق'] : [said, features.cross ? 'الاسم بلغة مختلفة' : 'الاسم مكتوب بشكل مختلف']);
      continue;
    }
    add('matched', how, x, found, 1, [said]);
  }

  // 2. look-alikes among the rest
  const similar = new Set(); // rows that had a look-alike, even when it went to a closer row
  if (fuzzy && freeA.size && freeB.size) {
    const buckets = new Map();
    const put = (k, y) => { if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(y); };
    const marks = (r) => [
      ...r.tokens.map((t) => `w${t}`), ...(r.joined.length > 6 ? [`j${r.joined}`] : []),
      ...(r.phone ? [`p${r.phone}`] : []), ...(r.iban ? [`b${r.iban}`] : []), ...(r.email ? [`e${r.email}`] : []),
      ...idMasks(r.id).map((m) => `i${m}`), ...(r.id ? [`i${r.id}`] : []),
    ];
    const keyColumns = key?.kind === 'column';
    if (keyColumns) for (const r of [...freeA, ...freeB]) if (!r.tokens.length && r.main) { r.tokens = r.main.split(' '); r.joined = r.tokens.join(''); }
    for (const y of freeB) for (const m of marks(y)) put(m, y);
    const pairs = [];
    for (const x of freeA) {
      const seen = new Map();
      for (const m of marks(x)) {
        const list = buckets.get(m);
        if (!list) continue;
        const word = m[0] === 'w';
        if (word && list.length > MAX_PER_WORD) { for (const y of list) if (seen.has(y)) seen.set(y, seen.get(y) + 1); continue; }
        for (const y of list) seen.set(y, (seen.get(y) || 0) + (word ? 1 : 3));
      }
      for (const [y, hits] of seen) {
        if (hits < 2 && Math.min(x.tokens.length, y.tokens.length) > 2) continue;
        const verdict = judge(x, y, weight);
        if (verdict.p >= REVIEW_FROM) pairs.push({ x, y, verdict });
      }
    }
    pairs.sort((m, n) => n.verdict.p - m.verdict.p);
    const rivals = new Map();
    for (const { x, y } of pairs) { rivals.set(x, (rivals.get(x) || 0) + 1); rivals.set(y, (rivals.get(y) || 0) + 1); similar.add(x).add(y); }
    for (const { x, y, verdict } of pairs) {
      if (!freeA.has(x) || !freeB.has(y)) continue;
      const crowded = rivals.get(x) > 1 || rivals.get(y) > 1;
      const how = verdict.near ? 'near-id' : 'name';
      add('review', how, x, y, verdict.p, crowded ? [...verdict.reasons, 'يوجد أكثر من مرشح مشابه'] : verdict.reasons);
    }
  }

  // 3. why nobody was found for the rest
  const why = new Map();
  const what = key?.kind === 'id' ? 'رقم الهوية' : key?.kind === 'column' ? 'قيمة عمود المطابقة' : 'الاسم';
  const explain = (free, others) => {
    const mains = new Set(others.map((r) => r.main).filter(Boolean));
    const names = new Map(others.filter((r) => r.tokens.length > 1).map((r) => [r.joined, r]));
    for (const r of free) {
      const twin = r.tokens.length > 1 ? names.get(r.joined) : null;
      if (r.main && mains.has(r.main)) why.set(r.row, `${what} مكرر، والصف المقابل له طُوبق مع صف آخر`);
      else if (twin && twin.id && r.id && twin.id !== r.id) why.set(r.row, `الاسم نفسه موجود في الطرف الآخر لكن برقم هوية مختلف (${twin.id})، فاعتبرناهما شخصين`);
      else if (similar.has(r)) why.set(r.row, 'يوجد اسم مشابه في الطرف الآخر لكنه أقرب إلى شخص غيره');
      else {
        const first = r.main ? `${what} غير موجود في الطرف الآخر` : `لا يوجد ${what} في هذا الصف`;
        why.set(r.row, !people ? first : fuzzy ? `${first}، ولا يوجد اسم مشابه` : `${first}، ولم نبحث عن الأسماء المشابهة`);
      }
    }
  };
  explain(freeA, right);
  explain(freeB, left);

  const order = new Map(a.rows.map((r, i) => [r, i]));
  results.sort((m, n) => order.get(m.a) - order.get(n.a));
  return {
    pairs: results,
    onlyA: left.filter((r) => freeA.has(r)).map((r) => r.row),
    onlyB: right.filter((r) => freeB.has(r)).map((r) => r.row),
    why,
  };
}

/** The best remaining candidates for one row, for linking by hand. */
export function candidatesFor(row, fromTable, rows, inTable, limit = 8) {
  const [x] = prepare({ ...fromTable, rows: [row] }, null, 'a');
  const others = prepare({ ...inTable, rows }, null, 'b');
  const weight = wordWeights([x, ...others].map((r) => r.tokens));
  return others.map((y) => ({ row: y.row, ...judge(x, y, weight) })).sort((m, n) => n.p - m.p).slice(0, limit);
}
