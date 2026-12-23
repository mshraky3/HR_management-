/**
 * Referral cards: every employee of a daycare centre (healthcare_center branch) has a card with a QR. A family
 * scans it and leaves the child's details; head office follows them up and can see which employee brought whom.
 * School staff get no card.
 *
 * Two rules from the client:
 *  1. Only a child who is NOT already in our data counts (beneficiaries of any branch and term, archived too,
 *     or an earlier submission). The child's ID / residency number decides.
 *  2. Every counted child belongs to exactly one employee: the first one whose card was used.
 */
import crypto from 'node:crypto';
import sql from '../config/database.js';
import { toAsciiDigits } from '../utils/employeeFieldValidators.js';
import { parseMedical } from './referralMedical.js';

export const ACTIVE_STATUSES = ['active', 'pending'];
export const LEAD_STATUSES = ['new', 'contacted', 'in_progress', 'not_interested', 'invalid'];
/** Submissions one card can receive in 24 hours, so a script cannot fill the list. */
export const DAILY_LIMIT_PER_CARD = 40;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const CODE_LENGTH = 8;
// eslint-disable-next-line no-control-regex
const UNWANTED_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

export const newCode = () => Array.from(crypto.randomBytes(CODE_LENGTH), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

export const normalizeCode = (value) => {
  const code = String(value ?? '').trim().toUpperCase();
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : null;
};

export const cleanText = (value, max) => (typeof value === 'string' || typeof value === 'number'
  ? String(value).replace(UNWANTED_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max)
  : '');

export const digitsOnly = (value) => String(toAsciiDigits(cleanText(value, 40)) ?? '').replace(/\D/g, '');

/** The last digit of a Saudi ID or residency number checks the other nine, so one mistyped digit shows. */
const hasValidCheckDigit = (id) => [...id].reduce((sum, digit, i) => {
  const value = Number(digit) * (i % 2 === 0 ? 2 : 1);
  return sum + (value > 9 ? value - 9 : value);
}, 0) % 10 === 0;

/**
 * Saudi national ID (starts with 1) or residency number (starts with 2): 10 digits with a valid check digit.
 * A typo here would make a registered child look new.
 */
export const normalizeChildId = (value) => {
  const id = digitsOnly(value);
  return /^[12]\d{9}$/.test(id) && hasValidCheckDigit(id) ? id : null;
};

/** Saudi mobile in any usual form -> 05XXXXXXXX. */
export const normalizeMobile = (value) => {
  const local = digitsOnly(value).replace(/^00966/, '').replace(/^966/, '').replace(/^0/, '');
  return /^5\d{8}$/.test(local) ? `0${local}` : null;
};

const SERVICES = ['speech_therapy', 'physical_therapy', 'occupational_therapy', 'autism_therapy', 'transport_service'];

/** The family form, checked. Returns { data } or { error }. */
export function parseLead(body) {
  const input = body && typeof body === 'object' ? body : {};
  const childName = cleanText(input.child_name, 150);
  const guardianName = cleanText(input.guardian_name, 150);
  if (childName.length < 3) return { error: 'اكتب اسم الطفل' };
  const childId = normalizeChildId(input.child_id_number);
  if (!childId) return { error: 'رقم هوية الطفل أو إقامته غير صحيح. تأكدوا من الأرقام العشرة (تبدأ بـ 1 أو 2).' };
  // whole years only: keeping the digits of "5.5" would store 55
  const ageText = String(toAsciiDigits(cleanText(input.age, 10)));
  const age = /^\d{1,2}$/.test(ageText) ? Number(ageText) : 0;
  if (age < 1 || age > 60) return { error: 'اكتب عمر الطفل بالسنوات' };
  if (!['ذكر', 'أنثى'].includes(input.gender)) return { error: 'اختر جنس الطفل' };
  if (guardianName.length < 3) return { error: 'اكتب اسم ولي الأمر' };
  const phone = normalizeMobile(input.guardian_phone);
  if (!phone) return { error: 'رقم الجوال غير صحيح (مثال: 05XXXXXXXX)' };
  const { medical, error } = parseMedical(input.medical, cleanText);
  if (error) return { error };
  if (input.consent !== true) return { error: 'يلزم الموافقة على حفظ البيانات الصحية وتواصل المركز معكم' };
  const branchId = /^\d{1,9}$/.test(String(input.preferred_branch_id ?? '')) ? Number(input.preferred_branch_id) : null;
  return {
    data: {
      child_name: childName,
      child_id_number: childId,
      age,
      gender: input.gender,
      guardian_name: guardianName,
      guardian_phone: phone,
      preferred_branch_id: branchId,
      family_note: cleanText(input.family_note, 500) || null,
      medical,
      ...Object.fromEntries(SERVICES.map((key) => [key, input[key] === true])),
    },
  };
}

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
const LATIN_DIGITS = '01234567890123456789';
/** SQL: only the digits of a column, Arabic digits included. `column` is always a constant from this file. */
const digitsSql = (column) => `regexp_replace(translate(COALESCE(${column}, ''), '${ARABIC_DIGITS}', '${LATIN_DIGITS}'), '[^0-9]', '', 'g')`;

/** SQL: a name without the spelling differences that do not change it (hamza, taa marbuta, spaces, marks). */
const nameSql = (column) => `regexp_replace(translate(COALESCE(${column}, ''), 'أإآىةـًٌٍَُِّْ', 'ااايه'), '[[:space:]]+', '', 'g')`;

const fullNameSql = "TRIM(CONCAT_WS(' ', e.first_name, e.second_name, e.third_name, e.fourth_name))";

/**
 * The daycare centre an employee belongs to: their own branch if it is one, otherwise a centre they are also
 * linked to. No row means the employee works only in schools.
 */
const CENTRE_OF_EMPLOYEE = `LATERAL (
    SELECT br.id, br.branch_name FROM branches br
    WHERE br.branch_type = 'healthcare_center' AND br.is_active = true
      AND (br.id = e.branch_id OR br.id IN (SELECT eb.branch_id FROM employee_branches eb WHERE eb.employee_id = e.id))
    ORDER BY (br.id = e.branch_id) DESC NULLS LAST, br.id
    LIMIT 1
  ) b`;

const EMPLOYEE_CARD_SELECT = `
  SELECT e.id, COALESCE(b.id, e.branch_id) AS branch_id, b.id AS centre_id, e.status, ${fullNameSql} AS name,
         COALESCE(NULLIF(TRIM(e.job_title), ''), e.occupation) AS job_title,
         e.phone_number, b.branch_name, c.code
  FROM referral_cards c
  JOIN employees e ON e.id = c.employee_id
  LEFT JOIN ${CENTRE_OF_EMPLOYEE} ON true`;

export async function findCard(code) {
  const [row] = await sql.unsafe(`${EMPLOYEE_CARD_SELECT} WHERE c.code = $1`, [code]);
  return row ? { ...row, active: ACTIVE_STATUSES.includes(row.status) && row.centre_id !== null } : null;
}

/** The employee's code, created the first time it is needed. */
export async function ensureCode(employeeId, db = sql) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const [existing] = await db`SELECT code FROM referral_cards WHERE employee_id = ${employeeId}`;
    if (existing) return existing.code;
    // ON CONFLICT covers both a parallel request and the (unlikely) repeated code
    await db`INSERT INTO referral_cards (employee_id, code) VALUES (${employeeId}, ${newCode()}) ON CONFLICT DO NOTHING`;
  }
  throw new Error('Could not create a referral code');
}

/** Gives every active centre employee who has no card yet one, in a single insert. */
export async function ensureAllCodes(db = sql) {
  const missing = await db.unsafe(
    `SELECT e.id FROM employees e
     JOIN ${CENTRE_OF_EMPLOYEE} ON true
     LEFT JOIN referral_cards c ON c.employee_id = e.id
     WHERE c.employee_id IS NULL AND e.status = ANY($1)`,
    [ACTIVE_STATUSES],
  );
  if (!missing.length) return 0;
  const rows = missing.map((e) => ({ employee_id: e.id, code: newCode() }));
  await db`INSERT INTO referral_cards ${db(rows, 'employee_id', 'code')} ON CONFLICT DO NOTHING`;
  return rows.length;
}

/**
 * Self-service: the employee proves who they are with their ID / residency number plus the mobile number
 * or e-mail saved on their record. Returns the card code, or null. Remembers that they collected it.
 */
export async function findOwnCardCode(idNumber, contact) {
  const id = digitsOnly(idNumber);
  const text = cleanText(contact, 255).toLowerCase();
  if (id.length < 8 || !text) return null;
  const isEmail = text.includes('@');
  const phone = isEmail ? '' : digitsOnly(text).slice(-9);
  if (!isEmail && phone.length < 9) return null;

  const rows = await sql.unsafe(
    `SELECT e.id, e.email, ${digitsSql('e.phone_number')} AS phone
     FROM employees e
     JOIN ${CENTRE_OF_EMPLOYEE} ON true
     WHERE ${digitsSql('e.id_or_residency_number')} = $1 AND e.status = ANY($2)`,
    [id, ACTIVE_STATUSES],
  );
  const match = rows.find((e) => (isEmail
    ? String(e.email || '').trim().toLowerCase() === text
    : e.phone.length >= 9 && e.phone.slice(-9) === phone));
  if (!match) return null;
  const code = await ensureCode(match.id);
  await sql`UPDATE referral_cards SET opened_at = COALESCE(opened_at, NOW()) WHERE employee_id = ${match.id}`;
  return code;
}

/**
 * Stores a family's submission for a card. Always resolves quietly: the family is never told whether the
 * child is already in our records (that would let anyone test ID numbers against a care centre's list).
 * Returns { stored, checkResult } for the server's own use, or { limited: true }.
 */
export async function submitLead(card, data) {
  return sql.begin(async (tx) => {
    // one submission per child at a time, so two quick clicks cannot both count
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`referral:${data.child_id_number}`}))`;

    const [same] = await tx`
      SELECT id, check_result FROM referral_leads
      WHERE child_id_number = ${data.child_id_number} AND employee_id = ${card.id} AND status <> 'invalid'`;
    if (same) return { stored: false, checkResult: same.check_result };

    const [{ recent }] = await tx`
      SELECT COUNT(*)::int AS recent FROM referral_leads
      WHERE employee_id = ${card.id} AND created_at > NOW() - INTERVAL '24 hours'`;
    if (recent >= DAILY_LIMIT_PER_CARD) return { limited: true };

    const registered = await tx.unsafe(
      `SELECT 1 FROM beneficiaries WHERE ${digitsSql('civil_id')} = $1 LIMIT 1`,
      [data.child_id_number],
    );
    let checkResult = 'new';
    if (registered.length) {
      checkResult = 'already_registered';
    } else {
      const [earlier] = await tx`
        SELECT 1 AS ok FROM referral_leads
        WHERE child_id_number = ${data.child_id_number} AND check_result = 'new' AND status <> 'invalid'`;
      if (earlier) checkResult = 'already_submitted';
    }

    let preferred = null;
    if (data.preferred_branch_id) {
      const [branch] = await tx`
        SELECT id FROM branches
        WHERE id = ${data.preferred_branch_id} AND branch_type = 'healthcare_center' AND is_active = true`;
      preferred = branch?.id ?? null;
    }

    await tx`INSERT INTO referral_leads ${tx({
      ...data,
      medical: tx.json(data.medical),
      preferred_branch_id: preferred,
      employee_id: card.id,
      referrer_name: card.name,
      referrer_branch_id: card.branch_id,
      check_result: checkResult,
    })}`;
    return { stored: true, checkResult };
  });
}

/**
 * Every submission, newest first. `enrolled` is worked out from the beneficiaries table, so it turns on by
 * itself when a branch registers the child; `known_phone` flags a parent who already has a child with us.
 * `name_match` flags a registered child with the same name: the ID on file (or the family's) may be wrong.
 */
export async function listLeads() {
  return sql.unsafe(`
    WITH children AS (SELECT DISTINCT ${digitsSql('civil_id')} AS id FROM beneficiaries),
         phones AS (SELECT DISTINCT RIGHT(${digitsSql('contact_number')}, 9) AS tail FROM beneficiaries),
         names AS (SELECT DISTINCT ${nameSql('beneficiary_name')} AS name FROM beneficiaries)
    SELECT l.*, ch.id IS NOT NULL AS enrolled, ph.tail IS NOT NULL AS known_phone,
           ch.id IS NULL AND nm.name IS NOT NULL AS name_match,
           rb.branch_name AS referrer_branch_name, pb.branch_name AS preferred_branch_name,
           COALESCE(e.status = ANY($1), false) AS referrer_active
    FROM referral_leads l
    LEFT JOIN children ch ON ch.id = l.child_id_number
    LEFT JOIN phones ph ON ph.tail = RIGHT(l.guardian_phone, 9)
    LEFT JOIN names nm ON nm.name = ${nameSql('l.child_name')}
    LEFT JOIN employees e ON e.id = l.employee_id
    LEFT JOIN branches rb ON rb.id = l.referrer_branch_id
    LEFT JOIN branches pb ON pb.id = l.preferred_branch_id
    ORDER BY l.created_at DESC, l.id DESC`, [ACTIVE_STATUSES]);
}

/** Who brought the most children; ranked by children actually registered, then by new requests. */
export function rankReferrers(leads) {
  const byEmployee = new Map();
  for (const lead of leads) {
    if (lead.check_result !== 'new' || lead.status === 'invalid') continue;
    const key = lead.employee_id ?? `name:${lead.referrer_name}`;
    const row = byEmployee.get(key) || {
      employee_id: lead.employee_id, name: lead.referrer_name, branch_name: lead.referrer_branch_name,
      new_count: 0, enrolled_count: 0,
    };
    row.new_count += 1;
    if (lead.enrolled) row.enrolled_count += 1;
    byEmployee.set(key, row);
  }
  return [...byEmployee.values()].sort((a, b) => b.enrolled_count - a.enrolled_count
    || b.new_count - a.new_count || a.name.localeCompare(b.name, 'ar'));
}

/** Active centre employees with their card codes and how many counted requests each has. */
export async function listCards(employeeId = null) {
  if (!employeeId) await ensureAllCodes();
  return sql.unsafe(`
    SELECT e.id, ${fullNameSql} AS name, COALESCE(NULLIF(TRIM(e.job_title), ''), e.occupation) AS job_title,
           e.id_or_residency_number, e.employee_id_number, e.phone_number, e.email, b.id AS branch_id, b.branch_name,
           c.code, c.sent_at, c.opened_at,
           (SELECT COUNT(*)::int FROM referral_leads l
             WHERE l.employee_id = e.id AND l.check_result = 'new' AND l.status <> 'invalid') AS lead_count
    FROM employees e
    JOIN referral_cards c ON c.employee_id = e.id
    JOIN ${CENTRE_OF_EMPLOYEE} ON true
    WHERE e.status = ANY($1) ${employeeId ? 'AND e.id = $2' : ''}
    ORDER BY b.branch_name, name`, employeeId ? [ACTIVE_STATUSES, employeeId] : [ACTIVE_STATUSES]);
}
