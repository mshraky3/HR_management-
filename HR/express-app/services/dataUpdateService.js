/**
 * "Update the system from a file" (Tools page).
 *
 * The browser compares the files and sends the corrections the user ticked. Nothing it says is trusted:
 *  - the employee is found by id AND the ID/residency number from the file must equal the stored one;
 *  - the value the user saw must still be the stored value (somebody may have changed it meanwhile);
 *  - every new value is validated and put in the system's own format.
 * The values before the change are kept in data_update_batches, so a whole run can be undone.
 */
import sql from '../config/database.js';
import { Employee } from '../models/Employee.js';
import { healAndRetry } from '../database/criticalSchema.js';
import { recordAudit } from './auditService.js';
import { clearByPrefix } from '../utils/simpleCache.js';
import { updateEmployeeCompletionStatus } from '../utils/employeeDataCompletion.js';

export const MAX_UPDATES = 200;

export const toLatinDigits = (v) => String(v ?? '')
  .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
  .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
const digits = (v) => toLatinDigits(v).replace(/\D/g, '');
const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** IBAN check digits (ISO 7064 mod 97): a mistyped IBAN never replaces a stored one. */
function ibanIsValid(iban) {
  if (!/^SA\d{22}$/.test(iban)) return false;
  let rest = 0;
  for (const ch of `${iban.slice(4)}2810${iban.slice(2, 4)}`) rest = (rest * 10 + Number(ch)) % 97; // S=28 A=10
  return rest === 1;
}

function toPhone(value) {
  let d = digits(value).replace(/^00/, '');
  if (d.startsWith('966')) d = d.slice(3);
  if (d.length === 9 && d.startsWith('5')) d = `0${d}`;
  return /^05\d{8}$/.test(d) ? d : null;
}

function toIsoDate(value) {
  const m = toLatinDigits(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const date = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  const year = Number(m[1]);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === m[0] && year >= 1930 && year <= 2080 ? m[0] : null;
}

function toMoney(value) {
  const n = Number(toLatinDigits(value).replace(/[,\s٬]/g, '').replace('٫', '.'));
  return text(value) !== '' && Number.isFinite(n) && n >= 0 && n <= 200000 ? Math.round(n * 100) / 100 : null;
}

const cleanText = (max) => (v) => { const t = text(v); return t && t.length <= max && !/[<>•]/.test(t) ? t : null; };
const genders = { ذكر: 'male', male: 'male', انثى: 'female', أنثى: 'female', female: 'female' };

/** The official check digit of a national ID or iqama (Luhn). */
function idIsValid(id) {
  if (!/^[12]\d{9}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) { const d = Number(id[i]) * (i % 2 === 0 ? 2 : 1); sum += d > 9 ? d - 9 : d; }
  return sum % 10 === 0;
}
/** One typing mistake apart: a wrong digit, two neighbours swapped, one missing or one too many. */
function oneMistakeApart(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length !== b.length) {
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    let i = 0;
    while (i < s.length && s[i] === l[i]) i += 1;
    return s.slice(i) === l.slice(i + 1);
  }
  const diff = [...a].map((d, i) => (d === b[i] ? -1 : i)).filter((i) => i >= 0);
  return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]);
}
const ID_FIELD = 'id_or_residency_number';
/** A stored ID number is replaced only when it cannot be right, the new one can, and they are one mistake apart. */
const repairsId = (stored, next) => idIsValid(next) && !idIsValid(stored) && oneMistakeApart(stored, next);

/** Four parts, the way the employees table keeps a name; null when the file's name is not a full Arabic one. */
export function splitName(value) {
  const t = text(value);
  if (!/^[\u0600-\u06ff\s]{5,200}$/.test(t)) return null;
  const words = t.split(' ');
  const out = [];
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    while (/^(عبد|أبو|ابو|أم|ام|آل|ال|بن|بنت|ابن)$/.test(w.split(' ').pop()) && i + 1 < words.length) { i += 1; w += ` ${words[i]}`; }
    if (/^(الله|الدين|الرحمن)$/.test(w) && out.length) out[out.length - 1] += ` ${w}`; else out.push(w);
  }
  return out.length < 4 ? null : [...out.slice(0, 3), out.slice(3).join(' ')];
}
const NAME_COLUMNS = ['first_name', 'second_name', 'third_name', 'fourth_name'];

/** Fields a file may correct: label, `parse` (null = not valid) and how two stored values are compared. */
export const UPDATABLE_FIELDS = {
  phone_number: { label: 'رقم الجوال', kind: 'contact', parse: toPhone, same: (v) => toPhone(v) || text(v) },
  email: { label: 'البريد الإلكتروني', kind: 'contact', parse: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(v)) ? text(v).toLowerCase() : null), same: (v) => text(v).toLowerCase() },
  bank_iban: { label: 'الآيبان', kind: 'financial', parse: (v) => { const i = toLatinDigits(v).replace(/\s/g, '').toUpperCase(); return ibanIsValid(i) ? i : null; }, same: (v) => text(v).replace(/\s/g, '').toUpperCase() },
  nationality: { label: 'الجنسية', parse: cleanText(60), known: true },
  gender: { label: 'الجنس', parse: (v) => genders[text(v).toLowerCase()] || null },
  job_title: { label: 'المسمى الوظيفي', parse: cleanText(150) },
  occupation: { label: 'المهنة', parse: cleanText(150) },
  date_of_birth_gregorian: { label: 'تاريخ الميلاد', parse: toIsoDate, twin: 'date_of_birth_hijri' },
  id_expiry_date_gregorian: { label: 'انتهاء الهوية', parse: toIsoDate, twin: 'id_expiry_date_hijri' },
  contract_start_date_gregorian: { label: 'بداية العقد', parse: toIsoDate, twin: 'contract_start_date_hijri' },
  contract_end_date_gregorian: { label: 'نهاية العقد', parse: toIsoDate, twin: 'contract_end_date_hijri' },
  work_start_date_gregorian: { label: 'تاريخ المباشرة', parse: toIsoDate, twin: 'work_start_date_hijri' },
  base_salary: { label: 'الراتب الأساسي', kind: 'financial', parse: toMoney, same: (v) => String(Number(v || 0)) },
  housing_allowance: { label: 'بدل السكن', kind: 'financial', parse: toMoney, same: (v) => String(Number(v || 0)) },
  transportation_allowance: { label: 'بدل النقل', kind: 'financial', parse: toMoney, same: (v) => String(Number(v || 0)) },
  other_allowances: { label: 'البدلات الأخرى', kind: 'financial', parse: toMoney, same: (v) => String(Number(v || 0)) },
};

const same = (field, a, b) => {
  const norm = UPDATABLE_FIELDS[field]?.same || text; // the ID number and the parts of a name compare as text
  return norm(a) === norm(b);
};

const STORED = [...NAME_COLUMNS, 'employee_id_number', ...Object.keys(UPDATABLE_FIELDS), ...Object.values(UPDATABLE_FIELDS).map((f) => f.twin).filter(Boolean)];

/** Current values as text (dates YYYY-MM-DD), keyed by employee id. */
async function loadCurrent(ids) {
  // column names come from the constant list above, never from input
  const rows = await sql.unsafe(
    `SELECT id, branch_id, status, id_or_residency_number,
            concat_ws(' ', first_name, second_name, third_name, fourth_name) AS name,
            ${STORED.map((c) => `${c}::text AS ${c}`).join(', ')}
     FROM employees WHERE id = ANY($1::int[])`, [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

async function writeEmployee(id, values, userId) {
  await Employee.update(id, { ...values }, userId, { allowIdentityEdit: ID_FIELD in values });
  await updateEmployeeCompletionStatus(id).catch(() => {}); // a badge on the list; never fails a correction
}

/** Runs `fn` over items a few at a time (the database pool is small). */
async function eachOf(items, fn, size = 4) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * @param {Array<{employee_id:number, id_number:string, changes:Object<string,{old:any,new:any}>}>} updates
 * @param {{ actor: object, userId: number|null, sourceName: string, hiddenKinds?: string[], mayEditIdentity?: boolean }} context
 * @returns {Promise<{batch_id:number|null, results:Array<{employee_id:number, ok:boolean, message?:string, skipped?:object[]}>}>}
 */
export async function applyUpdates(updates, { actor, userId, sourceName, hiddenKinds = [], mayEditIdentity = false }) {
  const current = await loadCurrent([...new Set(updates.map((u) => Number(u?.employee_id)).filter(Number.isInteger))]);
  const nationalities = new Set((await sql`SELECT DISTINCT nationality FROM employees WHERE nationality IS NOT NULL`).map((r) => text(r.nationality)));
  const newIds = updates.map((u) => digits(u?.changes?.[ID_FIELD]?.new)).filter(Boolean);
  const takenIds = new Set(newIds.length ? (await sql`SELECT id_or_residency_number AS n FROM employees WHERE id_or_residency_number = ANY(${newIds}) OR employee_id_number = ANY(${newIds})`).map((r) => r.n) : []);
  const results = [];
  const items = [];
  const seen = new Set();

  for (const update of updates) {
    const id = Number(update?.employee_id);
    const row = current.get(id);
    const refuse = (message) => results.push({ employee_id: id || null, ok: false, message });
    if (!row) { refuse('الموظف غير موجود'); continue; }
    if (seen.has(id)) { refuse('الموظف مكرر في الطلب'); continue; }
    seen.add(id);
    if (!['active', 'pending', null].includes(row.status)) { refuse('الموظف في الأرشيف'); continue; }
    const fileId = digits(update.id_number);
    const storedId = digits(row[ID_FIELD]);
    const idChange = update.changes && Object.hasOwn(update.changes, ID_FIELD) ? update.changes[ID_FIELD] : null;
    if (idChange) {
      const next = digits(idChange.new);
      if (!mayEditIdentity) { refuse('تصحيح رقم الهوية متاح للمقر الرئيسي فقط'); continue; }
      if (next !== fileId || digits(idChange.old) !== storedId || !repairsId(storedId, next)) { refuse('لا يمكن تصحيح رقم الهوية بهذه القيمة'); continue; }
      if (takenIds.has(next)) { refuse('رقم الهوية الصحيح مسجل لموظف آخر في النظام'); continue; }
      takenIds.add(next);
    } else if (fileId.length !== 10 || fileId !== storedId) { refuse('رقم الهوية في الملف لا يطابق رقم الموظف في النظام'); continue; }

    const before = {};
    const after = {};
    const skipped = [];
    if (idChange) {
      before[ID_FIELD] = row[ID_FIELD];
      after[ID_FIELD] = fileId;
      // the staff number is usually a copy of the ID number
      if (digits(row.employee_id_number) === storedId) { before.employee_id_number = row.employee_id_number; after.employee_id_number = fileId; }
    }
    for (const [field, change] of Object.entries(update.changes && typeof update.changes === 'object' ? update.changes : {})) {
      if (field === ID_FIELD) continue;
      if (field === 'full_name') {
        const parts = splitName(change?.new);
        if (!parts || parts.some((p) => p.length > 50)) { skipped.push({ field, message: 'الاسم: القيمة في الملف غير صحيحة' }); continue; }
        if (text(change?.old) !== text(row.name)) { skipped.push({ field, message: 'الاسم: تغيرت القيمة في النظام بعد فتح المقارنة' }); continue; }
        NAME_COLUMNS.forEach((c, i) => { if (text(row[c]) !== parts[i]) { before[c] = row[c]; after[c] = parts[i]; } });
        continue;
      }
      const spec = Object.hasOwn(UPDATABLE_FIELDS, field) ? UPDATABLE_FIELDS[field] : null;
      if (!spec || hiddenKinds.includes(spec.kind)) { skipped.push({ field, message: 'لا يمكن تعديل هذا الحقل من الملف' }); continue; }
      const value = spec.parse(change?.new);
      if (value === null || (spec.known && !nationalities.has(value))) { skipped.push({ field, message: `${spec.label}: القيمة في الملف غير صحيحة` }); continue; }
      if (!same(field, change?.old, row[field])) { skipped.push({ field, message: `${spec.label}: تغيرت القيمة في النظام بعد فتح المقارنة` }); continue; }
      if (same(field, value, row[field]) && String(value) === text(row[field])) { skipped.push({ field, message: `${spec.label}: القيمة نفسها موجودة في النظام` }); continue; }
      before[field] = row[field];
      if (spec.twin) before[spec.twin] = row[spec.twin];
      after[field] = value;
    }
    if (!Object.keys(after).length) { results.push({ employee_id: id, ok: false, message: skipped[0]?.message || 'لا يوجد ما يتم تحديثه', skipped }); continue; }
    const item = { employee_id: id, name: row.name, branch_id: row.branch_id, before, after };
    items.push(item);
    results.push({ employee_id: id, ok: true, skipped });
  }
  if (!items.length) return { batch_id: null, results };

  // Written first: if the function stops half way, what it did change can still be undone.
  const [batch] = await healAndRetry(() => sql`
    INSERT INTO data_update_batches (created_by, created_by_name, source_name, items)
    VALUES (${userId}, ${actor.name}, ${text(sourceName).slice(0, 255) || null}, ${sql.json(items)}) RETURNING id`);

  const done = [];
  await eachOf(items, async (item) => {
    const result = results.find((r) => r.employee_id === item.employee_id && r.ok);
    try {
      await writeEmployee(item.employee_id, item.after, userId);
      done.push(item);
      await recordAudit({
        entityType: 'employee', entityId: item.employee_id, action: 'update_from_file', actor, branchId: item.branch_id,
        changes: { ...Object.fromEntries(Object.keys(item.after).map((f) => [f, [item.before[f], item.after[f]]])), batch_id: batch.id },
      });
    } catch {
      Object.assign(result, { ok: false, message: 'تعذر حفظ التعديل' });
    }
  });
  if (done.length) await sql`UPDATE data_update_batches SET items = ${sql.json(done)} WHERE id = ${batch.id}`;
  else await sql`DELETE FROM data_update_batches WHERE id = ${batch.id}`;
  clearByPrefix('dashboard:summary');
  clearByPrefix('branch-statistics');
  return { batch_id: done.length ? batch.id : null, results };
}

/** Puts the old values back, except where somebody has changed the field again since. */
export async function undoBatch(batch, { actor, userId }) {
  const [claimed] = await sql`
    UPDATE data_update_batches SET undone_at = NOW(), undone_by_name = ${actor.name}
    WHERE id = ${batch.id} AND undone_at IS NULL RETURNING id`;
  if (!claimed) return null;
  const current = await loadCurrent(batch.items.map((i) => i.employee_id));
  const outcome = { restored: 0, kept: 0 };
  await eachOf(batch.items, async (item) => {
    const row = current.get(item.employee_id);
    const back = {};
    for (const field of Object.keys(item.after)) {
      if (!row || !same(field, row[field], item.after[field])) { outcome.kept += 1; continue; }
      back[field] = item.before[field];
      const twin = UPDATABLE_FIELDS[field]?.twin;
      if (twin) back[twin] = item.before[twin];
    }
    if (!Object.keys(back).length) return;
    await writeEmployee(item.employee_id, back, userId);
    outcome.restored += 1;
    await recordAudit({
      entityType: 'employee', entityId: item.employee_id, action: 'undo_update_from_file', actor, branchId: item.branch_id,
      changes: { ...Object.fromEntries(Object.keys(back).map((f) => [f, [row[f], back[f]]])), batch_id: batch.id },
    });
  });
  clearByPrefix('dashboard:summary');
  clearByPrefix('branch-statistics');
  return outcome;
}
