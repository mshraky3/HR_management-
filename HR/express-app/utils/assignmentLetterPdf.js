/**
 * PDF of the assignment decision ("قرار تكليف"): an employee is assigned to the company's branch in another
 * city for a qualification year. Wording and layout follow the company's Word sample.
 *
 * Drawn with pdfkit word by word, right to left: the sample needs bold words inside a paragraph, which the
 * RTL layout library used by the other PDFs cannot keep in order. fontkit shapes each Arabic word itself.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LETTERHEAD = path.join(root, 'files', 'letterhead.png');
const FONTS = {
  regular: path.join(root, 'fonts', 'Amiri', 'Amiri-Regular.ttf'),
  bold: path.join(root, 'fonts', 'Amiri', 'Amiri-Bold.ttf'),
};

const PAGE = { width: 595.28, height: 841.89 };
/** Text column: the right edge lines up with the letterhead's address block. */
const LEFT = 30;
const RIGHT = 567;
/** Nothing may go below this: the address block is printed there. */
const BOTTOM = 735;

export const ASSIGNMENT_DURATION = [
  { text: 'اعتباراً من تاريخ التكليف وحتى ' },
  { text: 'نهاية العام التأهيلي،', bold: true },
  { text: ' أو إلى حين صدور إشعار آخر من الشركة.' },
];

export const arabicDigits = (value) => String(value ?? '').replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);

/** The letter as data: every sentence, in reading order. Bold parts are marked. */
export function assignmentText(data) {
  const female = data.gender === 'female';
  const employee = female ? 'الموظفة' : 'الموظف';
  const city = data.city;
  // the two years are drawn as one left-to-right run, so the first year must be typed last to be read first
  const [from, to] = data.academic_year.split('-');
  const years = arabicDigits(`${to}-${from}`);
  return {
    title: `قرار تكليف بالعمل في فرع الشركة بمدينة ${city}`,
    greeting: 'السلام عليكم ورحمة الله وبركاته،،،',
    intro: [
      { text: `إشارة إلى عقد العمل المبرم معكم، وما تضمنته البنود الإضافية من جواز تكليف ${employee} بالعمل في أي فرع من فروع الشركة وفقاً لمقتضيات العمل، وحيث تقتضي مصلحة العمل دعم أعمال الشركة في ` },
      { text: `مدينة ${city}`, bold: true },
      { text: ` خلال العام التأهيلي ${years} م ، فقد تقرر تكليفكم بالعمل في فرع الشركة بمدينة ${city} وفق البيانات التالية:` },
    ],
    // right to left, with the sample's column widths
    table: [
      { header: 'الاسم', value: data.full_name, width: 152 },
      { header: 'رقم الهوية -الاقامه', value: data.id_number, width: 92 },
      { header: 'المهنة', value: data.profession, width: 92 },
      { header: 'الجنسية', value: data.nationality, width: 52 },
    ],
    durationHeading: 'مدة التكليف:',
    duration: ASSIGNMENT_DURATION,
    placeHeading: 'مقر التكليف:',
    place: [{ text: 'فرع الشركة بمدينة ' }, { text: city, bold: true }, { text: ' .' }],
    basis: [{ text: `ويأتي هذا التكليف استناداً إلى أحكام عقد العمل والبنود الإضافية الموقعة من ${employee}، والتي تجيز للشركة ${female ? 'تكليفها' : 'تكليفه'} بالعمل في أي من فروعها أو مواقعها التشغيلية وفقاً لمتطلبات العمل.` }],
    wish: [{ text: 'راجين من الجميع التقيد بما ورد أعلاه، مع تمنياتنا لكم بالتوفيق والنجاح.' }],
    closing: [{ text: 'وتقبلوا خالص التحية والتقدير،،،' }],
  };
}

// --- right-to-left layout --------------------------------------------------------------------------------

const ARABIC_DIGIT_RUN = /^[٠-٩۰-۹]/;
/** Splits a word into Latin / number runs and the rest (Arabic letters and punctuation). */
const PIECES = /[A-Za-z0-9]+(?:[-/.@_:'][A-Za-z0-9]+)*|[٠-٩۰-۹]+(?:[-/.][٠-٩۰-۹]+)*|[^A-Za-z0-9٠-٩۰-۹]+/g;
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[' };
const HAS_ARABIC = /[؀-ۿ]/;
const HAS_LATIN = /[A-Za-zÀ-ɏ]/;

/** One run as fontkit must receive it to print it correctly. */
function printable(piece) {
  // fontkit lays Arabic-Indic digits out right to left, so they are handed over reversed
  if (ARABIC_DIGIT_RUN.test(piece)) return [...piece].reverse().join('');
  if (/^[A-Za-z0-9]/.test(piece)) return piece;
  return piece.replace(/[()[\]]/g, (c) => MIRROR[c]);
}

/**
 * Segments ({ text, bold }) -> words; a word is a list of pieces with no space between them.
 * A piece is drawn as typed when `ltr` (an English word), otherwise through printable().
 */
function toWords(segments) {
  const words = [];
  let glue = false;
  for (const { text, bold = false } of segments) {
    const parts = String(text).split(/\s+/);
    parts.forEach((part, i) => {
      if (!part) { glue = false; return; }
      const arabic = HAS_ARABIC.test(part);
      const latin = !arabic && HAS_LATIN.test(part);
      const pieces = latin ? [{ text: part, bold, ltr: true }] : part.match(PIECES).map((p) => ({ text: p, bold }));
      if (glue && i === 0) words[words.length - 1].pieces.push(...pieces);
      else words.push({ pieces, latin, neutral: !arabic && !latin });
      glue = i === parts.length - 1;
    });
  }
  markEnglishRuns(words);
  return words;
}

/** Numbers each stretch of English (with the numbers and dashes inside it), which reads left to right. */
function markEnglishRuns(words) {
  let run = 0;
  for (let i = 0; i < words.length; i++) {
    if (!words[i].latin) continue;
    let last = i;
    for (let j = i + 1; j < words.length && (words[j].latin || words[j].neutral); j++) {
      if (words[j].latin) last = j;
    }
    run += 1;
    for (let k = i; k <= last; k++) words[k].run = run;
    i = last;
  }
}

/** The order to place a line's words in from the right edge: English stretches are turned around. */
function placingOrder(words) {
  const out = [];
  for (let i = 0; i < words.length;) {
    let j = i + 1;
    while (words[i].run && j < words.length && words[j].run === words[i].run) j++;
    out.push(...words.slice(i, j).reverse());
    i = j;
  }
  return out;
}

const drawn = (piece) => (piece.ltr ? piece.text : printable(piece.text));

function createWriter(doc) {
  const font = (bold, size) => doc.font(bold ? 'bold' : 'regular').fontSize(size);
  const pieceWidth = (piece, size) => font(piece.bold, size).widthOfString(drawn(piece));
  const widthOf = (word, size) => word.pieces.reduce((sum, p) => sum + pieceWidth(p, size), 0);

  /** A word wider than the line (a long value typed without spaces) is cut into parts that fit. */
  const cut = (word, size, maxWidth) => {
    if (widthOf(word, size) <= maxWidth) return [word];
    const parts = [{ ...word, pieces: [] }];
    let used = 0;
    for (const piece of word.pieces) {
      let text = '';
      const keep = () => { if (text) parts[parts.length - 1].pieces.push({ ...piece, text }); text = ''; };
      for (const char of piece.text) {
        if (used + pieceWidth({ ...piece, text: text + char }, size) > maxWidth && (used || text)) {
          keep();
          parts.push({ ...word, pieces: [] });
          used = 0;
        }
        text += char;
      }
      used += pieceWidth({ ...piece, text }, size);
      keep();
    }
    return parts;
  };

  /** Width of the widest word, the least room the text needs without cutting a word. */
  const longestWord = (text, size) => Math.max(0, ...toWords([{ text }]).map((w) => widthOf(w, size)));

  const wrap = (segments, size, maxWidth) => {
    const space = font(false, size).widthOfString(' ');
    const lines = [];
    let line = { words: [], width: 0 };
    for (const word of toWords(segments).flatMap((w) => cut(w, size, maxWidth))) {
      const width = widthOf(word, size);
      const next = line.words.length ? line.width + space + width : width;
      if (line.words.length && next > maxWidth) {
        lines.push(line);
        line = { words: [word], width };
      } else {
        line.words.push(word);
        line.width = next;
      }
    }
    if (line.words.length) lines.push(line);
    return lines;
  };

  /** Draws the lines from `y` down; returns the y under the last one. */
  const write = (segments, { y, size, left = LEFT, right = RIGHT, align = 'right', lineHeight = size * 1.2 }) => {
    const space = font(false, size).widthOfString(' ');
    let top = y;
    for (const line of wrap(segments, size, right - left)) {
      let x = align === 'center' ? (left + right + line.width) / 2 : right;
      for (const word of placingOrder(line.words)) {
        // the pieces of one word go right to left, like the words themselves
        for (const piece of word.pieces) {
          x -= pieceWidth(piece, size);
          // Amiri's line box is tall; it is lifted so the letters sit in the middle of the line
          doc.text(drawn(piece), x, top - size * 0.22, { lineBreak: false });
        }
        x -= space;
      }
      top += lineHeight;
    }
    return top;
  };

  return { write, wrap, longestWord };
}

// --- the page --------------------------------------------------------------------------------------------

const CELL_PADDING = 4;
const SMALLEST_CELL_FONT = 8;

/** The sample's column widths; a column with a longer word takes from the spare room beside the table. */
function columnWidths(writer, columns, size) {
  const extra = columns.map((c) => Math.max(0,
    Math.max(writer.longestWord(c.header, size), writer.longestWord(c.value, size)) + CELL_PADDING * 2 - c.width));
  const wanted = extra.reduce((sum, e) => sum + e, 0);
  const spare = PAGE.width - LEFT * 2 - columns.reduce((sum, c) => sum + c.width, 0); // the table is centred on the page
  const share = wanted > spare ? spare / wanted : 1;
  return columns.map((c, i) => c.width + extra[i] * share);
}

/** Every value stays inside its own cell: the column widens, then the font shrinks, and words wrap. */
function drawTable(doc, writer, columns, y, size) {
  const widths = columnWidths(writer, columns, size);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const left = (PAGE.width - total) / 2;
  const rows = [columns.map((c) => c.header), columns.map((c) => c.value)];
  let top = y;
  for (const row of rows) {
    const cells = row.map((text, i) => {
      const inner = widths[i] - CELL_PADDING * 2;
      let cellSize = size;
      while (cellSize > SMALLEST_CELL_FONT && writer.longestWord(text, cellSize) > inner) cellSize -= 0.5;
      return { text, size: cellSize, height: writer.wrap([{ text }], cellSize, inner).length * cellSize * 1.25 };
    });
    const height = Math.max(...cells.map((c) => c.height)) + 4;
    let right = left + total;
    cells.forEach((cell, i) => {
      const x = right - widths[i];
      doc.lineWidth(0.6).rect(x, top, widths[i], height).stroke('#000000');
      writer.write([{ text: cell.text }], {
        y: top + 2, size: cell.size, left: x + CELL_PADDING, right: right - CELL_PADDING, align: 'center', lineHeight: cell.size * 1.25,
      });
      right = x;
    });
    top += height;
  }
  return top;
}

/** Draws the whole letter at one font size. Returns { buffer, bottom }. */
function draw(data, { number, date, assets }, size) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'قرار تكليف' } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', FONTS.regular);
  doc.registerFont('bold', FONTS.bold);

  if (fs.existsSync(LETTERHEAD)) {
    doc.image(LETTERHEAD, 0, 0, { width: PAGE.width, height: PAGE.height });
    // the sample has no heart watermark in the lower left corner
    doc.rect(0, 585, 250, PAGE.height - 585).fill('#ffffff');
  }
  doc.fillColor('#000000');

  const writer = createWriter(doc);
  const text = assignmentText(data);

  // number and date sit left of the logo, as in the sample
  writer.write([{ text: `الرقم : ${arabicDigits(number)}` }], { y: 82, size, right: 176 });
  const [year, month, day] = date.split('-');
  writer.write([{ text: `التاريخ : ${arabicDigits(`${year}-${month}-${day}`)} م` }], { y: 108, size, right: 172 });

  const titleBottom = writer.write([{ text: text.title, bold: true }], { y: 133, size: size + 0.5, align: 'center' });
  let y = writer.write([{ text: text.greeting }], { y: Math.max(176, titleBottom + 10), size, align: 'center' });
  y = writer.write(text.intro, { y: Math.max(y, 190) + 12, size });
  y = drawTable(doc, writer, text.table, y + 13, size - 0.5);

  y = writer.write([{ text: text.durationHeading, bold: true }], { y: y + 17, size });
  y = writer.write(text.duration, { y, size });
  y = writer.write([{ text: text.placeHeading, bold: true }], { y: y + 14, size });
  y = writer.write(text.place, { y, size });
  y = writer.write(text.basis, { y: y + 14, size });
  y = writer.write(text.wish, { y: y + 14, size });
  y = writer.write(text.closing, { y: y + 14, size });

  // HR signature in the middle-left, company stamp on the right
  y += 14;
  const signature = doc.openImage(assets.signature);
  const stamp = doc.openImage(assets.stamp);
  const signatureHeight = Math.min(112, (182 * signature.height) / signature.width);
  const stampHeight = Math.min(80, (166 * stamp.height) / stamp.width);
  doc.image(assets.signature, 141, y, { fit: [182, signatureHeight], align: 'center' });
  doc.image(assets.stamp, RIGHT - 166, y + Math.max(0, signatureHeight - stampHeight), { fit: [166, stampHeight], align: 'right' });

  doc.end();
  return done.then((buffer) => ({ buffer, bottom: y + Math.max(signatureHeight, stampHeight) }));
}

/**
 * Always one page: the font steps down when long values push the signature towards the address block.
 * @param {object} data  { gender, full_name, id_number, profession, nationality, city, academic_year: 'YYYY-YYYY' }
 * @param {object} opts  { number, date: 'YYYY-MM-DD', assets: { signature, stamp } as data URLs }
 */
export async function buildAssignmentLetterPdf(data, opts) {
  let result = null;
  for (const size of [11.9, 11.2, 10.5, 9.8]) {
    result = await draw(data, opts, size);
    if (result.bottom <= BOTTOM) break;
  }
  return result.buffer;
}
