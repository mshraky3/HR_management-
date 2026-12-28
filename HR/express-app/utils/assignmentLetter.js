/**
 * The assignment decision ("قرار تكليف") as a fourth kind of head-office certificate
 * (POST /api/employees/certificates/generate). Checks the fields, then sends the PDF.
 */
import { buildAssignmentLetterPdf } from './assignmentLetterPdf.js';
import { riyadhDate } from './experienceLetterPdf.js';
import { loadLetterAssets, NO_ASSETS } from './letterAssets.js';

// eslint-disable-next-line no-control-regex
const UNWANTED_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

const clean = (value, max) => (typeof value === 'string' || typeof value === 'number'
  ? String(value).replace(UNWANTED_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max)
  : '');

/** Digits typed on an Arabic keyboard -> 0-9, so they can be checked. */
const westernDigits = (value) => value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const validDate = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(text);
};

const REQUIRED = {
  full_name: 'الاسم', id_number: 'رقم الهوية/الإقامة', profession: 'المهنة', nationality: 'الجنسية',
  city: 'مدينة التكليف', academic_year: 'العام التأهيلي',
};

/** { data, number, date } from the request body, or { error }. */
export function parseAssignment(body) {
  const input = body && typeof body === 'object' ? body : {};
  const data = {
    gender: input.gender === 'female' ? 'female' : 'male',
    full_name: clean(input.full_name, 100),
    id_number: clean(input.id_number, 30),
    profession: clean(input.profession, 60),
    nationality: clean(input.nationality, 30),
    city: clean(input.city, 40),
    academic_year: westernDigits(clean(input.academic_year, 20)).replace(/[\s–/]+/g, '-').replace(/-+/g, '-'),
  };
  const missing = Object.keys(REQUIRED).filter((k) => !data[k]).map((k) => REQUIRED[k]);
  if (missing.length) return { error: `بيانات ناقصة: ${missing.join('، ')}` };

  const years = /^(\d{4})-(\d{4})$/.exec(data.academic_year);
  if (!years || Number(years[2]) !== Number(years[1]) + 1) {
    return { error: 'العام التأهيلي يكتب بهذا الشكل: 2026-2027' };
  }
  const date = clean(input.decision_date, 10);
  if (date && !validDate(date)) return { error: 'تاريخ القرار غير صحيح' };
  return { data, number: westernDigits(clean(input.decision_number, 12)), date };
}

export async function sendAssignmentLetter(res, body) {
  const { data, number, date, error } = parseAssignment(body);
  if (error) return res.status(400).json({ success: false, message: error });
  const assets = await loadLetterAssets();
  if (!assets) return res.status(400).json({ success: false, message: NO_ASSETS });

  const pdf = await buildAssignmentLetterPdf(data, {
    // left empty, it is numbered like the other certificates
    number: number || String(Math.floor(100000 + Math.random() * 900000)),
    date: date || riyadhDate(),
    assets,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="assignment-decision.pdf"');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(pdf);
}
