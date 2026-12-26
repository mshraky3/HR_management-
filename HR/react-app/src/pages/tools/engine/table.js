/**
 * From a raw sheet (rows of cells) to a clean table: finds the header row, joins merged columns, drops empty
 * rows and repeated headers, and works out what each column holds.
 *
 * table: { columns: [{ key, label, type, role }], rows: [{ id, line, v: { [key]: text } }], info }
 *   type  how values are compared: id, name, phone, email, iban, date, number, gender, nationality, code, text
 *   role  what the column means (base_salary, birth_date...), used to pair columns of two files; null = unknown
 */
import {
  clean, latinDigits, dateKey, emailKey, genderKey, ibanKey, idKey, isBlank, isNationality, isSaudiIban, isSaudiId, isSaudiMobile, numberKey, phoneKey, plain,
} from './text.js';

const RULES = [
  ['id', 'id', /هويه|اقامه|سجل المدني|^الهوي|national id|iqama|employee id|identity|residen|\bid (no|number)|رقم الموظف$/],
  ['phone', 'phone', /جوال|هاتف|موبايل|تلفون|واتس|phone|mobile|whats/],
  ['email', 'email', /بريد|ايميل|mail/],
  ['iban', 'iban', /ايبان|iban|حساب (ال)?بنك/],
  ['nationality', 'nationality', /جنسي|nationality/],
  ['gender', 'gender', /^(ال)?جنس$|^(ال)?نوع$|gender|^sex$/],
  ['date', 'birth_date', /ميلاد|birth|dob/],
  ['date', 'id_expiry', /(انتهاء|نهايه|صلاحيه).*(هويه|اقامه)|(id|iqama).*expir/],
  ['date', 'contract_start', /(بدايه|تاريخ) (ال)?عقد|contract start/],
  ['date', 'contract_end', /(انتهاء|نهايه) (ال)?عقد|contract end|تاريخ (ال)?(انتهاء|نهايه)$/],
  ['date', 'work_start', /التحاق|مباشره|تعيين|انضمام|join|hire|start date/],
  ['date', null, /تاريخ|date|created at|updated|\bat$/],
  ['number', 'total_salary', /(اجمالي|مجموع).*(راتب|اجر|رواتب)|total (salary|wage)|gross/],
  ['number', 'insured_salary', /خاضع|insured|subject/],
  ['number', 'base_salary', /(راتب|اجر).*اساسي|اساسي.*(راتب|اجر)|basic|base salary|^(ال)?راتب$|^salary$/],
  ['number', 'housing', /سكن|housing/],
  ['number', 'transport', /مواصلات|بدل نقل|بدل (ال)?نقل|transport/],
  ['number', 'commission', /عمول|commission/],
  ['number', 'other_allowance', /بدلات|بدل |other allow/],
  ['text', 'branch', /فرع|branch|موقع العمل/],
  ['text', 'job', /مهنه|مسمي|وظيف|job|occupation|position|profession|title/],
  ['text', 'status', /حاله|status/],
  ['text', 'company', /منشاه|شركه|جهه|موسسه|company|establishment/],
  ['name', 'name', /اسم|^name$|name|مشترك|^(ال)?موظف(ين)?$|^(ال)?طالب$|^(ال)?مستفيد$/],
];
const NOT_A_PERSON = /بنك|bank|مستخدم|user|ملف|file|اب$|ام$|ولي|father|mother|created by/;

function ruleFor(label) {
  const t = plain(label);
  if (!t) return null;
  for (const [type, role, pattern] of RULES) {
    if (!pattern.test(t)) continue;
    if ((role === 'name' && NOT_A_PERSON.test(t)) || (role === 'job' && /علاج|therapy/.test(t))) return { type: 'text', role: null };
    return { type, role };
  }
  return null;
}

const share = (values, test) => (values.length ? values.filter(test).length / values.length : 0);

/** Works out a column's type and role from its title and what is in it. */
export function describeColumn(label, allValues) {
  const values = allValues.filter((v) => !isBlank(v)).slice(0, 400);
  const rule = ruleFor(label);
  if (!values.length) return rule || { type: 'text', role: null };
  const shape = {
    iban: share(values, (v) => isSaudiIban(ibanKey(v))),
    email: share(values, (v) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(emailKey(v))),
    phone: share(values, (v) => isSaudiMobile(phoneKey(v))),
    id: share(values, (v) => isSaudiId(idKey(v))),
    date: share(values, (v) => dateKey(v) !== null),
    number: share(values, (v) => numberKey(v) !== null),
    gender: share(values, (v) => ['male', 'female'].includes(genderKey(v))),
    nationality: share(values, (v) => isNationality(v)),
  };
  // The content decides for things that have a fixed shape...
  if (shape.iban > 0.6) return { type: 'iban', role: 'iban' };
  if (shape.email > 0.6) return { type: 'email', role: 'email' };
  // nine digits starting with 5 are also establishment numbers: without a title it takes the leading 0 or 966
  const dialled = share(values, (v) => /^(\+|0|966)/.test(latinDigits(clean(v))));
  if (shape.phone > 0.6 && rule?.type !== 'id' && (rule?.type === 'phone' || dialled > 0.5)) return { type: 'phone', role: 'phone' };
  if (shape.id > 0.6 && rule?.role !== 'phone') return { type: 'id', role: !rule || rule.role === 'id' ? 'id' : null };
  if (shape.gender > 0.8) return { type: 'gender', role: 'gender' };
  if (shape.nationality > 0.7) return { type: 'nationality', role: 'nationality' };
  // ...the title for the rest, if the content agrees with it
  if (rule) {
    if (rule.type === 'date' && shape.date < 0.5) return { type: shape.number > 0.8 ? 'code' : 'text', role: null };
    if (rule.type === 'number' && shape.number < 0.5) return { type: 'text', role: null };
    if (['id', 'phone', 'iban', 'email'].includes(rule.type)) {
      const enough = { id: share(values, (v) => idKey(v) !== ''), phone: share(values, (v) => phoneKey(v) !== ''), iban: 0.3, email: 0.3 }[rule.type];
      if (enough < 0.4) return { type: shape.number > 0.6 ? 'code' : 'text', role: null };
      if (rule.type === 'id' && shape.id < 0.2) return { type: 'code', role: null }; // a staff number, not a national ID
    }
    if (rule.type === 'name' && share(values, (v) => /\p{L}{2,}/u.test(v)) < 0.6) return { type: 'text', role: null };
    return rule;
  }
  if (shape.date > 0.7) return { type: 'date', role: null };
  if (shape.number > 0.8) {
    const unique = new Set(values.map(plain)).size / values.length;
    return { type: unique > 0.9 && values.length > 5 && values.every((v) => /^\d+$/.test(plain(v))) ? 'code' : 'number', role: null };
  }
  const nameLike = share(values, (v) => { const words = plain(v).split(' '); return words.length >= 3 && words.length <= 7 && words.every((w) => /^\p{L}+$/u.test(w)); });
  const unique = new Set(values.map(plain)).size / values.length;
  if (!label && nameLike > 0.7 && unique > 0.8) return { type: 'name', role: 'name' };
  return { type: 'text', role: null };
}

/** Which row holds the titles; -1 when the sheet starts with data straight away. */
export function findHeader(matrix) {
  let best = { score: 0, row: -1 };
  const limit = Math.min(matrix.length, 40);
  for (let r = 0; r < limit; r++) {
    const cells = (matrix[r] || []).filter((c) => !isBlank(c));
    if (cells.length < 2) continue;
    let known = 0; let data = 0;
    for (const c of cells) {
      if (numberKey(c) !== null || dateKey(c) || phoneKey(c)) data += 1;
      else if (clean(c).length <= 45 && ruleFor(c)) known += 1;
    }
    // Rows under a real header are filled about as widely as the header itself
    const below = matrix.slice(r + 1, r + 9).map((row) => (row || []).filter((c) => !isBlank(c)).length);
    const filled = below.filter((n) => n >= cells.length * 0.5).length;
    const distinct = new Set(cells.map(plain)).size / cells.length;
    const score = known * 3 + cells.length - data * 4 + Math.min(filled, 4) * 1.5 + (distinct === 1 ? 1 : -2) - r * 0.05;
    if ((known >= 1 || (data === 0 && filled >= 1)) && score > best.score) best = { score, row: r };
  }
  if (best.row >= 0) return best.row;
  // A list of one column only (names, or ID numbers)
  const single = matrix.slice(0, limit).findIndex((row) => (row || []).some((c) => !isBlank(c)));
  if (single < 0 || matrix.some((row) => (row || []).filter((c) => !isBlank(c)).length > 1)) return -1;
  const only = matrix[single].find((c) => !isBlank(c));
  return numberKey(only) === null && ruleFor(only) ? single : -1;
}

/**
 * @param {string[][]} matrix rows of cell texts
 * @param {{ merges?: {r1,c1,r2,c2}[], headerRow?: number }} options headerRow: chosen by the user (-1 = no titles)
 */
export function buildTable(matrix, { merges = [], headerRow } = {}) {
  const header = headerRow === undefined ? findHeader(matrix) : headerRow;
  const width = matrix.reduce((n, r) => Math.max(n, r ? r.length : 0), 0);
  const titles = header >= 0 ? matrix[header] || [] : [];

  // A title merged over several sheet columns is one column; its value may sit under any of them
  const owner = Array.from({ length: width }, (_, c) => c);
  for (const m of merges) {
    if (m.r1 <= header && m.r2 >= header && m.c2 > m.c1 && !isBlank(titles[m.c1])) for (let c = m.c1; c <= m.c2; c++) owner[c] = m.c1;
  }
  const groups = new Map();
  owner.forEach((o, c) => { if (!groups.has(o)) groups.set(o, []); groups.get(o).push(c); });

  // Values of cells merged downwards (one branch name over many rows) belong to every row they cover
  const spread = new Map();
  for (const m of merges) {
    if (m.r2 <= m.r1 || m.r1 <= header || m.r2 - m.r1 > 5000) continue;
    const value = matrix[m.r1]?.[m.c1];
    if (!isBlank(value)) for (let r = m.r1 + 1; r <= m.r2; r++) spread.set(`${r}:${m.c1}`, value);
  }

  const info = { header, blank: 0, repeated: 0, extra: 0, totals: 0 };
  const wanted = [...groups.entries()].map(([first, cols]) => ({ first, cols, label: clean(titles[first]) }));
  const headerKey = wanted.map((g) => plain(g.label)).join('|');
  const raw = [];
  for (let r = header + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    let titled = 0; let untitled = 0;
    const own = wanted.map((g) => {
      const c = g.cols.find((col) => !isBlank(row[col]));
      if (c === undefined) return '';
      if (g.label || header < 0) titled += 1; else untitled += 1;
      return clean(row[c]);
    });
    if (!titled) { info[untitled ? 'extra' : 'blank'] += 1; continue; }
    if (header >= 0 && titled > 1 && wanted.map((g, i) => (g.label ? plain(own[i]) : '')).join('|') === headerKey) { info.repeated += 1; continue; }
    if (titled <= Math.max(2, wanted.length / 2) && own.some((v) => /^(ال)?(اجمالي|مجموع|total)$/.test(plain(v).replace(/\s.*$/, '')))) { info.totals += 1; continue; }
    raw.push({ line: r + 1, cells: own.map((v, i) => (v === '' && spread.has(`${r}:${wanted[i].first}`) ? clean(spread.get(`${r}:${wanted[i].first}`)) : v)) });
  }

  const columns = [];
  const used = new Map();
  wanted.forEach((g, i) => {
    const values = raw.map((r) => r.cells[i]);
    if (values.every((v) => v === '') && !g.label) return;
    let label = g.label || `عمود ${columns.length + 1}`;
    const n = (used.get(label) || 0) + 1;
    used.set(label, n);
    if (n > 1) label = `${label} (${n})`;
    columns.push({ key: `c${g.first}`, label, index: i, empty: values.every((v) => v === ''), ...describeColumn(g.label, values) });
  });
  // One column per role: the fuller one keeps it
  const taken = new Map();
  for (const c of columns) {
    if (!c.role) continue;
    const other = taken.get(c.role);
    if (!other) { taken.set(c.role, c); continue; }
    const fill = (col) => raw.filter((r) => r.cells[col.index] !== '').length;
    if (fill(c) > fill(other)) { other.role = null; taken.set(c.role, c); } else c.role = null;
  }
  const kept = columns.filter((c) => !c.empty);
  const rows = raw.map((r) => ({ id: `r${r.line}`, line: r.line, v: Object.fromEntries(kept.map((c) => [c.key, r.cells[c.index]])) }));
  return { columns: kept.map(({ key, label, type, role }) => ({ key, label, type, role })), rows, info };
}

/** Puts several tables under one another; columns with the same meaning or title become one. */
export function stackTables(parts) {
  if (parts.length === 1) return parts[0].table;
  const columns = [];
  const maps = parts.map(({ table }) => {
    const map = new Map();
    const free = new Set(columns.map((c) => c.key));
    for (const c of table.columns) {
      const match = columns.find((x) => free.has(x.key) && ((c.role && x.role === c.role) || plain(x.label) === plain(c.label)));
      if (match) { free.delete(match.key); map.set(c.key, match.key); continue; }
      const key = `m${columns.length}`;
      columns.push({ ...c, key, role: c.role && columns.some((x) => x.role === c.role) ? null : c.role });
      map.set(c.key, key);
    }
    return map;
  });
  const source = { key: 'source', label: 'الملف المصدر', type: 'text', role: null };
  const rows = parts.flatMap(({ table, name }, p) => table.rows.map((r) => {
    const v = { source: name };
    for (const [from, to] of maps[p]) v[to] = r.v[from];
    return { id: `f${p}${r.id}`, line: r.line, v };
  }));
  return { columns: [...columns, source], rows, info: { ...parts[0].table.info, hidden: parts.reduce((n, p) => n + (p.table.info?.hidden || 0), 0) } };
}

/** Rows kept by filters: [{ key, values: Set }] keeps rows whose value is in the set. */
export function filterRows(table, filters) {
  const active = filters.filter((f) => f.values.size);
  if (!active.length) return table.rows;
  return table.rows.filter((r) => active.every((f) => f.values.has(clean(r.v[f.key]))));
}
