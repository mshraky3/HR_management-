import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import PDFKit from 'pdfkit';
import { api, sql, lastOtpCode, closeAll, baseUrl } from './helpers.js';
import { ensureCriticalSchema } from '../database/criticalSchema.js';
import { up as migrate033 } from '../database/migrations/033-hr-accounts.js';
import { SECTIONS, SENSITIVE } from '../services/hrPermissions.js';
import { parseAssignment } from '../utils/assignmentLetter.js';
import { assignmentText, buildAssignmentLetterPdf } from '../utils/assignmentLetterPdf.js';

// ids 960000-960099 belong to this file
const HQ = { id: 960001, username: 's_hq', password: 'MainPw-123' };
const A = { id: 960011, username: 's_branch_a', password: 'BranchPw-1', email: 's_a@example.test' };
const B = { id: 960012, username: 's_branch_b', password: 'BranchPw-2', email: 's_b@example.test' };
const EMPLOYEE = 960031;

const FORM = {
  gender: 'female', full_name: 'موظفة تجريبية للاختبار', id_number: '1000000000', profession: 'علاج طبيعي', nationality: 'سعودي',
  city: 'سكاكا', academic_year: '2026-2027', decision_number: '77', decision_date: '2026-12-15',
};
// 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWwAAAABJRU5ErkJggg==';
const ASSETS = { signature: `data:image/png;base64,${PNG}`, stamp: `data:image/png;base64,${PNG}` };

let hq; let branchToken; let hrAll; let hrOtherBranch; let hrNoCertificates;

const generate = async (token, certificateData = FORM) => {
  const res = await fetch(`${baseUrl}/api/employees/certificates/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ employee_id: EMPLOYEE, certificate_type: 'assignment', certificate_data: certificateData }),
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, bytes, type: res.headers.get('content-type') };
};
const message = (res) => JSON.parse(res.bytes.toString()).message;

const saveAssets = async () => {
  await sql`DELETE FROM experience_letter_assets`;
  for (const kind of ['signature', 'stamp']) {
    await sql`INSERT INTO experience_letter_assets (kind, mime_type, content_base64) VALUES (${kind}, 'image/png', ${PNG})`;
  }
};

async function cleanup() {
  await sql`DELETE FROM experience_letter_assets`;
  await sql`DELETE FROM audit_log WHERE entity_id = ${EMPLOYEE} OR actor_name LIKE 's\\_%'`;
  await sql`DELETE FROM employees WHERE id = ${EMPLOYEE}`;
  await sql`DELETE FROM user_branch_assignments WHERE branch_id IN (${A.id}, ${B.id})`;
  await sql`DELETE FROM login_events WHERE username LIKE 's\\_%'`;
  await sql`DELETE FROM users WHERE username LIKE 's\\_%'`;
  await sql`DELETE FROM branches WHERE id IN (${A.id}, ${B.id})`;
}

async function makeHr(username, sections, branchIds) {
  const permissions = {
    all_branches: !branchIds, can_export: true, sections,
    show: Object.fromEntries(SENSITIVE.map((s) => [s.key, true])),
  };
  const res = await api('/api/users/hr-managers', {
    method: 'POST', token: hq, body: { username, password: 'HrPw-1234', full_name: username, permissions, branch_ids: branchIds || [] },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return (await api('/api/auth/login', { method: 'POST', body: { username, password: 'HrPw-1234' } })).body.token;
}

before(async () => {
  await api('/api/health');
  await ensureCriticalSchema();
  await migrate033();
  await cleanup();
  await sql`INSERT INTO users (id, username, password, role, full_name, is_active)
    VALUES (${HQ.id}, ${HQ.username}, ${HQ.password}, 'main_manager', 'HQ test', true)`;
  for (const b of [A, B]) {
    await sql`INSERT INTO branches (id, branch_name, branch_location, branch_type, username, password, email, is_active)
      VALUES (${b.id}, ${'مركز ' + b.username}, 'test', 'healthcare_center', ${b.username}, ${b.password}, ${b.email}, true)`;
  }
  await sql`INSERT INTO employees (id, first_name, second_name, third_name, fourth_name, id_or_residency_number, branch_id, nationality, occupation)
    VALUES (${EMPLOYEE}, 'موظفة', 'تجريبية', 'للاختبار', 'فقط', '9600000031', ${A.id}, 'سعودي', 'علاج طبيعي')`;
  await saveAssets();

  hq = (await api('/api/auth/login', { method: 'POST', body: { username: HQ.username, password: HQ.password } })).body.token;
  await sql`DELETE FROM branch_otp_tokens WHERE branch_id = ${A.id}`;
  const login = await api('/api/auth/login', { method: 'POST', body: { username: A.username, password: A.password } });
  branchToken = (await api('/api/auth/verify-otp', { method: 'POST', body: { otp_session: login.body.otp_session, otp: lastOtpCode() } })).body.token;

  const everySection = Object.fromEntries(SECTIONS.map((s) => [s.key, 'edit']));
  hrAll = await makeHr('s_hr_all', { certificates: 'view' });
  hrOtherBranch = await makeHr('s_hr_b', { certificates: 'view' }, [B.id]);
  const { certificates, ...rest } = everySection;
  hrNoCertificates = await makeHr('s_hr_none', rest);
});

after(async () => { await cleanup(); await closeAll(); process.exit(0); });

test('headquarters gets a one-page PDF', async () => {
  const res = await generate(hq);
  assert.equal(res.status, 200, res.bytes.toString().slice(0, 300));
  assert.equal(res.type, 'application/pdf');
  assert.equal((await PDFDocument.load(res.bytes)).getPageCount(), 1);
});

test('only those who may issue the other headquarters certificates can issue it', async () => {
  assert.ok(branchToken && hrAll && hrOtherBranch && hrNoCertificates);
  assert.equal((await generate(hrAll)).status, 200);
  assert.equal((await generate(null)).status, 401);
  assert.equal((await generate(branchToken)).status, 403);
  assert.equal((await generate(hrNoCertificates)).status, 403);
  assert.equal((await generate(hrOtherBranch)).status, 403);
});

test('missing or wrong fields are refused in Arabic', async () => {
  const noCity = await generate(hq, { ...FORM, city: '  ' });
  assert.equal(noCity.status, 400);
  assert.match(message(noCity), /مدينة التكليف/);
  for (const bad of [{ academic_year: '2026' }, { academic_year: '2026-2029' }, { decision_date: '2026-02-30' }]) {
    assert.equal((await generate(hq, { ...FORM, ...bad })).status, 400, JSON.stringify(bad));
  }
});

test('nothing is issued without the saved signature and stamp', async () => {
  await sql`DELETE FROM experience_letter_assets WHERE kind = 'stamp'`;
  const res = await generate(hq);
  assert.equal(res.status, 400);
  assert.match(message(res), /التوقيع والختم/);
  await saveAssets();
});

test('Arabic digits and spaces in the year are accepted; number and date may be empty', () => {
  const parsed = parseAssignment({ ...FORM, academic_year: '٢٠٢٦ - ٢٠٢٧', decision_number: '', decision_date: '' });
  assert.equal(parsed.data.academic_year, '2026-2027');
  assert.equal(parsed.number, '');
  assert.equal(parsed.date, '');
});

test('the wording carries the city and follows the gender', () => {
  const join = (parts) => parts.map((p) => p.text).join('');
  const male = assignmentText({ ...FORM, gender: 'male' });
  assert.equal(male.title, 'قرار تكليف بالعمل في فرع الشركة بمدينة سكاكا');
  assert.ok(join(male.intro).includes('تكليف الموظف بالعمل'));
  assert.ok(join(male.intro).includes('٢٠٢٧-٢٠٢٦'), 'typed last year first, so it reads 2026 first on the page');
  assert.ok(join(male.basis).includes('للشركة تكليفه'));
  const female = assignmentText(FORM);
  assert.ok(join(female.intro).includes('تكليف الموظفة'));
  assert.ok(join(female.basis).includes('من الموظفة') && join(female.basis).includes('تكليفها'));
});

/**
 * Builds the letter and records what pdfkit is really asked to draw: every text with its box, and the table's
 * cells (row 0 = headers, row 1 = values; column 0 is the rightmost, the name).
 */
async function drawnLetter(form, number = '77') {
  const parsed = parseAssignment({ ...FORM, ...form });
  assert.ok(!parsed.error, parsed.error);
  const { text, rect } = PDFKit.prototype;
  const docs = new Map();
  const of = (doc) => docs.get(doc) || docs.set(doc, { texts: [], rects: [] }).get(doc);
  PDFKit.prototype.text = function record(string, x, y, ...rest) {
    const size = this._fontSize;
    of(this).texts.push({ string, x, right: x + this.widthOfString(string), top: y + size * 0.22, size });
    return text.call(this, string, x, y, ...rest);
  };
  PDFKit.prototype.rect = function record(x, y, width, height) {
    if (x > 0) of(this).rects.push({ x, y, width, height }); // x = 0 is the white patch over the letterhead
    return rect.call(this, x, y, width, height);
  };
  let pdf;
  try {
    pdf = await buildAssignmentLetterPdf(parsed.data, { number, date: '2026-12-15', assets: ASSETS });
  } finally {
    Object.assign(PDFKit.prototype, { text, rect });
  }
  const { texts, rects } = [...docs.values()].pop(); // the font size that was kept
  const rowTops = [...new Set(rects.map((r) => r.y))];
  const cells = rowTops.map((top) => rects.filter((r) => r.y === top).sort((a, b) => b.x - a.x));
  return { pdf, texts, rects, cells };
}

const inside = (t, cell) => t.top >= cell.y - 0.1 && t.top < cell.y + cell.height;
/** What a cell shows, line by line, each line read from the left (right for English). */
const shown = (letter, cell) => letter.texts
  .filter((t) => inside(t, cell) && t.x >= cell.x && t.right <= cell.x + cell.width)
  .sort((a, b) => a.top - b.top || a.x - b.x)
  .map((t) => t.string);

async function assertNothingOverflows(letter) {
  assert.equal((await PDFDocument.load(letter.pdf)).getPageCount(), 1);
  assert.equal(letter.rects.length, 8, 'two rows of four cells');
  const tableTop = letter.rects[0].y;
  const tableBottom = Math.max(...letter.rects.map((r) => r.y + r.height));
  for (const r of letter.rects) assert.ok(r.x >= 29.9 && r.x + r.width <= 567.1, `cell off the text column: ${JSON.stringify(r)}`);
  for (const t of letter.texts) {
    assert.ok(t.x >= 29.9 && t.right <= 567.1, `"${t.string}" runs out of the text column (${t.x} - ${t.right})`);
    if (t.top < tableTop || t.top >= tableBottom) continue;
    const cell = letter.rects.find((r) => inside(t, r) && t.x >= r.x && t.right <= r.x + r.width);
    assert.ok(cell, `"${t.string}" crosses a table line (${t.x} - ${t.right})`);
    assert.ok(t.top + t.size * 1.2 <= cell.y + cell.height, `"${t.string}" hangs under its cell`);
  }
  for (const [i, a] of letter.texts.entries()) {
    for (const b of letter.texts.slice(i + 1)) {
      if (Math.abs(a.top - b.top) < 2) assert.ok(a.right <= b.x + 0.5 || b.right <= a.x + 0.5, `"${a.string}" is printed over "${b.string}"`);
    }
  }
}

test('the sample\'s values keep the sample\'s column widths', async () => {
  const letter = await drawnLetter({});
  await assertNothingOverflows(letter);
  assert.deepEqual(letter.cells[1].map((c) => Math.round(c.width)), [152, 92, 92, 52]);
});

test('English values stay in their own cells and read left to right', async () => {
  const letter = await drawnLetter({
    full_name: 'John Michael Alexander Smith', profession: 'Occupational Therapy Specialist', nationality: 'Bangladeshi', city: 'Dammam Industrial City',
  });
  await assertNothingOverflows(letter);
  const [name, , profession, nationality] = letter.cells[1];
  assert.equal(shown(letter, name).join(' '), 'John Michael Alexander Smith');
  assert.equal(shown(letter, profession).join(' '), 'Occupational Therapy Specialist');
  assert.deepEqual(shown(letter, nationality), ['Bangladeshi']);
  const cityWords = letter.texts.filter((t) => ['Dammam', 'Industrial', 'City'].includes(t.string) && t.top < 160);
  assert.deepEqual(cityWords.sort((a, b) => a.x - b.x).map((t) => t.string), ['Dammam', 'Industrial', 'City'], 'city in the title');
});

test('mixed Arabic and English stays in its cell, English still left to right', async () => {
  const letter = await drawnLetter({
    full_name: 'سارة Jane محمد Al Harbi', profession: 'أخصائي Speech and Language Therapy (أول)', nationality: 'سعودي / British', city: 'الجبيل Industrial City',
  });
  await assertNothingOverflows(letter);
  const [, , profession] = letter.cells[1];
  const english = shown(letter, profession).filter((w) => /^[A-Za-z]/.test(w));
  assert.equal(english.join(' '), 'Speech and Language Therapy');
});

test('long values, also typed without spaces, wrap inside their cells and nothing is lost', async () => {
  const values = {
    full_name: 'Abdulrahman'.repeat(9), id_number: 'AB1234567890123456789012345678', profession: 'Physiotherapist'.repeat(4),
    nationality: 'Liechtensteiner'.repeat(2), city: 'Kingabdullaheconomiccity',
  };
  const letter = await drawnLetter(values, '123456789012');
  await assertNothingOverflows(letter);
  ['full_name', 'id_number', 'profession', 'nationality'].forEach((key, i) => {
    assert.equal(shown(letter, letter.cells[1][i]).join(''), values[key], key);
  });
});

test('very long Arabic values still fit on one page', async () => {
  const letter = await drawnLetter({
    full_name: 'عبدالرحمن '.repeat(9), profession: 'أخصائي علاج وظيفي (أول) '.repeat(3), city: 'المدينة المنورة - المحافظة الشمالية',
  }, '123456');
  await assertNothingOverflows(letter);
});
