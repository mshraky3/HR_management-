/** Opens and saves files in the browser. The heavy readers load only when a file is picked; nothing is uploaded. */
import { readWorkbook } from './engine/read';
import { readPdf } from './engine/readPdf';

const MAX_MB = 40;
export const ACCEPT = '.xlsx,.xls,.xlsm,.xlsb,.csv,.pdf';

/** An error whose message is meant for the user. */
export class FileProblem extends Error {}

async function openPdf(data) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.min.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const { sheets, scanned } = await readPdf(data, pdfjs);
  if (sheets.length) return sheets;
  throw new FileProblem(scanned
    ? 'هذا الملف صورة ممسوحة ضوئياً ولا يحتوي على نص يمكن قراءته. اطلب نسخة Excel، أو ملف PDF محفوظاً من الموقع مباشرة وليس مصوّراً.'
    : 'لم نجد جدولاً في ملف PDF هذا.');
}

/** @returns {Promise<{ name: string, sheets: object[] }>} */
export async function openFile(file) {
  if (file.size > MAX_MB * 1024 * 1024) throw new FileProblem(`حجم الملف أكبر من ${MAX_MB} ميجابايت.`);
  if (!file.size) throw new FileProblem('الملف فارغ.');
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  if (!isPdf && !/\.(xlsx|xls|xlsm|xlsb|csv)$/i.test(file.name)) throw new FileProblem('نوع الملف غير مدعوم. اختر ملف Excel أو CSV أو PDF.');
  const data = await file.arrayBuffer();
  const name = file.name.replace(/\.[a-z]+$/i, '').trim();
  try {
    const sheets = isPdf ? await openPdf(data) : readWorkbook(data, await import('xlsx'), file.name);
    if (!sheets.length) throw new FileProblem('الملف لا يحتوي على أي بيانات.');
    return { name, sheets };
  } catch (error) {
    if (error instanceof FileProblem) throw error;
    if (/password/i.test(`${error?.name} ${error?.message}`)) throw new FileProblem('الملف محمي بكلمة مرور. احفظ نسخة منه بدون كلمة مرور ثم أعد المحاولة.');
    if (/import|chunk|fetch/i.test(String(error?.message))) throw new FileProblem('تعذر تحميل قارئ الملفات. تحقق من الاتصال بالإنترنت ثم أعد المحاولة.');
    console.error('Could not read the file:', error);
    throw new FileProblem('تعذرت قراءة الملف. قد يكون تالفاً، جرّب فتحه في Excel وحفظه من جديد.');
  }
}

export async function saveSheets(sheets, fileName) {
  const [{ writeWorkbook }, ExcelJS] = await Promise.all([import('./engine/exportFile'), import('exceljs')]);
  const buffer = await writeWorkbook(sheets, ExcelJS.default || ExcelJS);
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileName.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'ملف'}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
