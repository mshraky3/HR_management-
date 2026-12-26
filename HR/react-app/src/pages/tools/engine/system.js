/** The system's own data as one side of a comparison, and the corrections a file suggests for it. */
import { clean, dateKey, daysApart, genderKey, hasValidCheckDigit, ibanKey, idKey, isBlank, isSaudiIban, isSaudiMobile, keyOf, numberKey, phoneKey } from './text.js';
import { isDifference } from './compare.js';
import { nearIds } from './match.js';
import { nameTokens } from './names.js';

const SEX = { male: 'ذكر', female: 'أنثى' };
const C = (key, label, type, role, extra = {}) => ({ key, label, type, role, ...extra });

const COLUMNS = {
  employees: [
    C('full_name', 'الاسم', 'name', 'name', { update: 'data' }), C('id_or_residency_number', 'رقم الهوية', 'id', 'id', { update: 'identity' }),
    C('phone_number', 'رقم الجوال', 'phone', 'phone', { update: 'contact' }), C('email', 'البريد الإلكتروني', 'email', 'email', { update: 'contact' }),
    C('nationality', 'الجنسية', 'nationality', 'nationality', { update: 'data' }), C('gender', 'الجنس', 'gender', 'gender', { update: 'data' }),
    C('job_title', 'المسمى الوظيفي', 'text', null, { update: 'data' }), C('occupation', 'المهنة', 'text', 'job', { update: 'data' }),
    C('branch_name', 'الفرع', 'text', 'branch'), C('contract_type', 'نوع العقد', 'text', null),
    C('date_of_birth_gregorian', 'تاريخ الميلاد', 'date', 'birth_date', { update: 'data' }), C('id_expiry_date_gregorian', 'انتهاء الهوية', 'date', 'id_expiry', { update: 'data' }),
    C('work_start_date_gregorian', 'تاريخ المباشرة', 'date', 'work_start', { update: 'data' }),
    C('contract_start_date_gregorian', 'بداية العقد', 'date', 'contract_start', { update: 'data' }), C('contract_end_date_gregorian', 'نهاية العقد', 'date', 'contract_end', { update: 'data' }),
    C('base_salary', 'الراتب الأساسي', 'number', 'base_salary', { update: 'money' }), C('housing_allowance', 'بدل السكن', 'number', 'housing', { update: 'money' }),
    C('transportation_allowance', 'بدل النقل', 'number', 'transport', { update: 'money' }), C('other_allowances', 'البدلات الأخرى', 'number', 'other_allowance', { update: 'money' }),
    C('total_salary', 'إجمالي الراتب', 'number', 'total_salary'), C('bank_iban', 'الآيبان', 'iban', 'iban', { update: 'contact' }), C('bank_name', 'البنك', 'text', null),
    C('status', 'حالة الموظف', 'text', 'status'),
  ],
  beneficiaries: [
    C('beneficiary_name', 'اسم المستفيد', 'name', 'name'), C('beneficiary_number', 'رقم المستفيد', 'id', 'id'), C('civil_id', 'السجل المدني', 'id', null),
    C('contact_number', 'رقم الجوال', 'phone', 'phone'), C('gender', 'الجنس', 'gender', 'gender'), C('age', 'العمر', 'number', null),
    C('enrollment_period', 'فترة الالتحاق', 'text', null), C('branch_name', 'الفرع', 'text', 'branch'), C('free_student', 'مجاني', 'text', null),
  ],
};

/** @param statusLabel turns the stored status into Arabic. Columns hidden from the account (•••••) are left out. */
export function systemTable(source, records, statusLabel = (s) => s) {
  const text = (c, r) => {
    const v = r[c.key];
    if (v === null || v === undefined) return '';
    if (c.key === 'status') return statusLabel(v || 'active');
    if (c.key === 'free_student') return v ? 'نعم' : 'لا';
    if (c.type === 'gender') return SEX[genderKey(v)] || String(v);
    return String(v);
  };
  const rows = records.map((r, i) => ({ id: `s${r.id}`, line: i + 1, record: r.id, v: Object.fromEntries(COLUMNS[source].map((c) => [c.key, text(c, r)])) }));
  const columns = COLUMNS[source].map((c) => ({ ...c })).filter((c) => rows.some((r) => r.v[c.key]) && !rows.some((r) => r.v[c.key].includes('•')));
  // The daycare centres' own number is often the national ID; whichever column holds real ID numbers is the key
  if (source === 'beneficiaries') {
    const ids = (key) => rows.filter((r) => /^[12]\d{9}$/.test(idKey(r.v[key]))).length;
    const better = ids('civil_id') > ids('beneficiary_number');
    for (const c of columns) { if (c.key === 'civil_id') c.role = better ? 'id' : null; if (c.key === 'beneficiary_number') { c.role = better ? null : 'id'; c.type = better ? 'code' : 'id'; } }
  }
  return { columns, rows, info: null };
}

const valid = {
  phone: (v) => isSaudiMobile(phoneKey(v)), iban: (v) => isSaudiIban(ibanKey(v)), email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(v)),
  date: (v) => dateKey(v) !== null, number: (v) => numberKey(v) >= 0 && numberKey(v) !== null, gender: (v) => ['male', 'female'].includes(genderKey(v)), id: () => false,
};
const isValid = (type, v) => !isBlank(v) && (valid[type] ? valid[type](v) : true);
const stored = (type, v) => {
  if (type === 'phone') return phoneKey(v);
  if (type === 'iban') return ibanKey(v);
  if (type === 'date') return dateKey(v).iso;
  if (type === 'number') return String(numberKey(v));
  if (type === 'gender') return genderKey(v);
  return clean(v);
};

/** The first word joined to the next in "عبد الله", "أبو بكر", "آل سعد": the system keeps a name in four parts. */
export function nameParts(value) {
  const words = clean(value).split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    while (/^(عبد|أبو|ابو|أم|ام|آل|ال|بن|بنت|ابن)$/.test(w.split(' ').pop()) && i + 1 < words.length) { i += 1; w += ` ${words[i]}`; }
    if (/^(الله|الدين|الرحمن)$/.test(w) && out.length) out[out.length - 1] += ` ${w}`; else out.push(w);
  }
  return out.length > 4 ? [...out.slice(0, 3), out.slice(3).join(' ')] : out;
}
/** A name from the file is offered only when it has all four parts and is in Arabic: a shorter one would lose something. */
const fullerName = (old, value) => nameParts(value).length === 4 && /^[\u0600-\u06ff\s]+$/.test(clean(value)) && clean(value).split(' ').length >= Math.min(4, clean(old).split(' ').length);

/**
 * Corrections for employees whose ID number is the same in the system and in the file.
 *   kind 'fill'   the system has nothing
 *        'repair' the system's value cannot be right (a phone with a missing digit) and the file's can
 *        'change' both are possible and different: never ticked in advance
 *        'shift'  a date one or two days off: the Hijri date was converted differently, nobody made a mistake
 *        'number' the system's ID number has a typing mistake: it fails the official check digit, the file's passes,
 *                 they are one digit apart and the name agrees. Only offered with `identity` (head office)
 */
export function suggestUpdates(items, { a, b, pairs, systemSide, identity = false }) {
  const [sys, file] = systemSide === 'a' ? ['a', 'b'] : ['b', 'a'];
  const sysTable = systemSide === 'a' ? a : b;
  const fileTable = systemSide === 'a' ? b : a;
  const idColumn = { sys: sysTable.columns.find((c) => c.role === 'id')?.key, file: fileTable.columns.find((c) => c.role === 'id')?.key };
  if (!idColumn.sys || !idColumn.file) return [];
  const out = [];
  const nameColumn = { sys: sysTable.columns.find((c) => c.role === 'name')?.key, file: fileTable.columns.find((c) => c.role === 'name')?.key };
  for (const item of items) {
    if (!item.a || !item.b || !item[sys].record) continue;
    const id = idKey(item[sys].v[idColumn.sys]);
    const official = idKey(item[file].v[idColumn.file]);
    if (identity && id !== official && nearIds(id, official) && hasValidCheckDigit(official) && !hasValidCheckDigit(id) && nameColumn.sys && nameColumn.file
      && nameTokens(item[sys].v[nameColumn.sys]).join('') === nameTokens(item[file].v[nameColumn.file]).join('')) {
      const column = sysTable.columns.find((c) => c.key === idColumn.sys);
      out.push({ id: `${item.id}|${column.key}`, employeeId: item[sys].record, idNumber: official, name: item[sys].v.full_name, field: column.key, label: column.label, old: id, value: official, shown: official, kind: 'number', chosen: false });
      continue;
    }
    if (item.status !== 'matched' || !id || id !== official) continue;
    pairs.forEach((p, i) => {
      const column = sysTable.columns.find((c) => c.key === p[sys]);
      if (!column?.update || column.type === 'id') return;
      const nearName = column.type === 'name' && item.states[i] === 'near';
      if (!isDifference(item.states[i]) && !nearName && item.values[i]?.text === undefined) return;
      const old = item[sys].v[p[sys]];
      const value = item.values[i]?.text ?? item[file].v[p[file]];
      if (column.type === 'number' && !numberKey(value)) return; // a file's empty or zero amount never replaces a stored one
      if (item.values[i]?.side === sys || !isValid(column.type, value) || keyOf(column.type, old) === keyOf(column.type, value)) return;
      // a salary of 0 is a missing one; an allowance of 0 may be the truth
      const empty = isBlank(old) || (column.key === 'base_salary' && !numberKey(old));
      if (column.type === 'name' && !fullerName(old, value)) return;
      const shift = column.type === 'date' && !empty && isValid('date', old) && daysApart(dateKey(old).iso, dateKey(value).iso) <= 2;
      const kind = empty ? 'fill' : !isValid(column.type, old) ? 'repair' : shift ? 'shift' : 'change';
      out.push({
        id: `${item.id}|${column.key}`, employeeId: item[sys].record, idNumber: id, name: item[sys].v.full_name, field: column.key, label: column.label,
        old, value: stored(column.type, value), shown: clean(value), kind, chosen: item.values[i]?.side === file || item.values[i]?.text !== undefined,
      });
    });
  }
  return out;
}

/** Ticked suggestions -> the body of POST /api/tools/updates, in parts the server accepts. */
export function toRequests(suggestions, records, size = 100) {
  const byEmployee = new Map();
  for (const s of suggestions) {
    if (!byEmployee.has(s.employeeId)) byEmployee.set(s.employeeId, { employee_id: s.employeeId, id_number: s.idNumber, changes: {} });
    byEmployee.get(s.employeeId).changes[s.field] = { old: records.get(s.employeeId)?.[s.field] ?? null, new: s.value };
  }
  const list = [...byEmployee.values()];
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

const SHOWN = { male: 'ذكر', female: 'أنثى' };
export const shownValue = (s) => SHOWN[s.value] || s.value;

/**
 * Who is on one side only, for the lists beside the corrections.
 * @param archived Map of ID number -> Arabic status of employees in the archive
 * @returns {{ missing: object[], absent: object[], check: object[] }}
 *   missing: in the file, not among the current employees   absent: employees the file does not have   check: needs a person to look
 */
export function peopleGaps(items, { a, b, systemSide, archived = new Map(), solved = new Set() }) {
  const [sys, file] = systemSide === 'a' ? ['a', 'b'] : ['b', 'a'];
  const table = { a, b };
  const key = (side, role) => table[side].columns.find((c) => c.role === role)?.key;
  const read = (side, row, role) => (row && key(side, role) ? row.v[key(side, role)] : '');
  const who = (side, row) => ({ name: read(side, row, 'name'), id: read(side, row, 'id'), branch: read(side, row, 'branch') });
  const out = { missing: [], absent: [], check: [] };
  for (const item of items) {
    if (item.status === 'review') {
      if (solved.has(item[sys].record)) continue;
      out.check.push({ key: item.id, ...who(sys, item[sys]), other: who(file, item[file]), reasons: item.reasons });
    } else if (item[file] && !item[sys]) {
      const p = who(file, item[file]);
      out.missing.push({ key: item.id, ...p, state: archived.get(idKey(p.id)) || '' });
    } else if (item[sys] && !item[file]) out.absent.push({ key: item.id, ...who(sys, item[sys]) });
  }
  return out;
}
