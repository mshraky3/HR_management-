/**
 * PDF of the experience letter, laid out like the company's Word sample.
 * The signature and stamp follow the closing text after a small gap, and are drawn ONLY when
 * `assets` is passed (approved letters). The letterhead (files/letterhead.png) contains neither.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PDFDocument } from 'pdf-lib';
import { printer } from './pdfFonts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LETTERHEAD = path.join(__dirname, '..', 'files', 'letterhead.png');
const A4 = { width: 595.28, height: 841.89 };
/** Space kept at the bottom of every page for the address block printed on the letterhead. */
const BOTTOM_MARGIN = 105;
/** Height of the signature / stamp block; an unsigned letter keeps it empty, so both versions lay out alike. */
const SIGN_HEIGHT = 80;

export const LETTER_TITLE = 'خطاب تعريف بالخبرة الوظيفية';
export const TASKS_HEADING = 'الوصف الوظيفي والمهام الحالية:';

/** '2026-09-01' -> '1-9-2026 م' (no Date object: no time-zone shift). */
export const shortDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[3])}-${Number(m[2])}-${m[1]} م` : '';
};

/** `date` (default now) in Riyadh as YYYY-MM-DD. */
export const riyadhDate = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(date);

/**
 * Two quirks of the RTL layout library, worked around for printing only:
 *  - a word with no Arabic letter (a number, a dash) is pushed to the left end of its line; a zero-width
 *    non-joiner makes the library treat it as right-to-left, so it stays where it was typed;
 *  - brackets scramble word order, so they are printed as dashes.
 */
const forPrint = (text) => String(text || '')
  .replace(/\s*\(\s*/g, ' - ').replace(/\s*\)/g, ' - ').replace(/ - (?=[.،,:؛]|$)/g, '')
  .split(/\s+/).filter(Boolean)
  .map((word) => (/[؀-ۿ]/.test(word) ? word : `${word}‌`))
  .join(' ');

function buildDocDefinition(raw, { number, date, assets }, fontSize) {
  const data = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.map(forPrint) : forPrint(v)]));
  const label = (text) => ({ text, bold: true, alignment: 'center' });
  const value = (text) => ({ text: text || ' ', alignment: 'center' });

  const infoRows = [
    [label('الاسم'), value(data.full_name), label('المسمى الوظيفي'), value(data.job_title)],
    [label('جهة العمل'), value(data.employer), label('تاريخ بداية العمل'), value(forPrint(shortDate(raw.work_start_date)))],
    [label('العمل الفعلي'), value(data.actual_job), label('تاريخ التعيين'), value(forPrint(shortDate(raw.hire_date)))],
    [label('رقم الهوية'), value(data.id_number), label('مصدرها'), value(data.id_source)],
  ];
  if (raw.end_date) {
    infoRows.push([label('تاريخ نهاية العمل'), value(forPrint(shortDate(raw.end_date))), label(' '), value('')]);
  }

  const paragraph = (text, extra = {}) => ({ text, alignment: 'right', lineHeight: 0.9, margin: [0, 0, 0, 4], ...extra });

  const content = [
    { text: LETTER_TITLE, bold: true, fontSize: fontSize + 4, alignment: 'center', margin: [0, 0, 0, 10] },
    {
      table: { widths: [65, '*', 90, 105], body: infoRows },
      fontSize: fontSize - 0.5,
      margin: [0, 0, 0, 10],
    },
    paragraph(`إلى: ${data.recipient}`, { bold: true }),
    paragraph(data.intro_text),
    paragraph(TASKS_HEADING, { bold: true }),
    ...data.tasks.map((task, i) => ({
      columns: [
        { width: '*', text: task, alignment: 'right', lineHeight: 0.82 },
        { width: 20, text: `.${i + 1}`, alignment: 'right' },
      ],
      columnGap: 4,
      margin: [0, 0, 0, 1],
    })),
    paragraph(data.closing_text, { margin: [0, 6, 0, 4] }),
    paragraph('وتقبلوا تحياتنا،،،'),
    assets
      ? {
          unbreakable: true,
          margin: [0, 8, 0, 0],
          columns: [
            { width: '*', stack: [{ image: assets.signature, fit: [155, SIGN_HEIGHT], alignment: 'center' }] },
            { width: '*', stack: [{ image: assets.stamp, fit: [155, 70], alignment: 'center' }] },
          ],
        }
      : { text: ' ', fontSize: 1, margin: [0, 8, 0, SIGN_HEIGHT - 2] },
  ];

  const background = fs.existsSync(LETTERHEAD)
    ? `data:image/png;base64,${fs.readFileSync(LETTERHEAD).toString('base64')}`
    : null;

  return {
    pageSize: 'A4',
    pageMargins: [36, 106, 36, BOTTOM_MARGIN],
    background: background ? () => ({ image: background, width: A4.width, height: A4.height }) : undefined,
    header: () => ({
      stack: [
        { text: forPrint(`الرقم: ${number}`), alignment: 'right' },
        { text: forPrint(`التاريخ: ${shortDate(date)}`), alignment: 'right' },
      ],
      fontSize: 10,
      margin: [36, 52, 420, 0],
    }),
    defaultStyle: { font: 'Amiri', fontSize, color: '#000000' },
    content,
  };
}

const render = (definition) => new Promise((resolve, reject) => {
  try {
    const doc = printer.createPdfKitDocument(definition);
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  } catch (error) {
    reject(error);
  }
});

const pageCountOf = async (buffer) => (await PDFDocument.load(buffer)).getPageCount();

/**
 * One page when the text allows it: the font steps down to 9.5 pt before a second page is accepted.
 * @param {object} data  letter fields (see routes/experience-letters.js)
 * @param {object} opts  { number, date: 'YYYY-MM-DD', assets?: { signature, stamp } as data URLs }
 */
export async function buildExperienceLetterPdf(data, opts) {
  let first = null;
  for (const size of [12.5, 11.5, 10.5, 9.8, 9.2]) {
    const buffer = await render(buildDocDefinition(data, opts, size));
    if ((await pageCountOf(buffer)) === 1) return buffer;
    if (size === 11.5) first = buffer;
  }
  return first;
}
