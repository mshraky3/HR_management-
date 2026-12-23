import { test, before, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { api, sql, lastOtpCode, closeAll, baseUrl, outbox } from './helpers.js';
import { ensureCriticalSchema } from '../database/criticalSchema.js';

// ids 960000-960099 belong to this file
const MAIN = { id: 960001, username: 'r_main', password: 'MainPw-123' };
const CENTRE = { id: 960011, username: 'r_centre', password: 'BranchPw-1', email: 'r_c@example.test' };
const SCHOOL = { id: 960012, username: 'r_school', password: 'BranchPw-2', email: 'r_s@example.test' };
const CENTRE2 = { id: 960013, username: 'r_centre2', password: 'BranchPw-3', email: 'r_c2@example.test' };
const SARA = 960031;
const NOURA = 960032;
const GONE = 960033;
const TEACHER = 960034; // school only: no card
const BOTH = 960035;    // school first, also linked to a centre
const TERM = 960041;
const KNOWN_CHILD = '1960000014'; // already a beneficiary

let main; let branch; let sara; let noura;

const family = (overrides = {}) => ({
  child_name: 'طفل تجريبي', child_id_number: '1960000022', age: '6', gender: 'ذكر', guardian_name: 'ولي أمر تجريبي',
  guardian_phone: '0551234567', consent: true, speech_therapy: true, preferred_branch_id: CENTRE.id, ...overrides,
});
const submit = (code, body) => api(`/api/public/referrals/form/${code}`, { method: 'POST', body });
const rows = () => sql`SELECT * FROM referral_leads WHERE referrer_branch_id IN (${CENTRE.id}, ${CENTRE2.id}) ORDER BY id`;
const admin = (path, token = main, method = 'GET', body) => api(`/api/referrals${path}`, { token, method, body });

async function cleanup() {
  await sql`DELETE FROM referral_leads WHERE referrer_branch_id IN (${CENTRE.id}, ${CENTRE2.id}) OR employee_id IN (${SARA}, ${NOURA}, ${GONE}, ${TEACHER}, ${BOTH})`;
  await sql`DELETE FROM referral_cards WHERE employee_id IN (${SARA}, ${NOURA}, ${GONE}, ${TEACHER}, ${BOTH})`;
  await sql`DELETE FROM audit_log WHERE entity_type = 'referral_lead'`;
  await sql`DELETE FROM beneficiaries WHERE branch_id = ${CENTRE.id}`;
  await sql`DELETE FROM terms WHERE id = ${TERM}`;
  await sql`DELETE FROM employees WHERE id IN (${SARA}, ${NOURA}, ${GONE}, ${TEACHER}, ${BOTH})`;
  await sql`DELETE FROM branch_otp_tokens WHERE branch_id IN (${CENTRE.id}, ${SCHOOL.id}, ${CENTRE2.id})`;
  await sql`DELETE FROM login_events WHERE account_id IN (${MAIN.id}, ${CENTRE.id}, ${SCHOOL.id}, ${CENTRE2.id})`;
  await sql`DELETE FROM users WHERE id = ${MAIN.id}`;
  await sql`DELETE FROM branches WHERE id IN (${CENTRE.id}, ${SCHOOL.id}, ${CENTRE2.id})`;
}

const addBeneficiary = (civilId, phone, seq) => sql`
  INSERT INTO beneficiaries (branch_id, term_id, sequence_number, beneficiary_number, enrollment_period,
    beneficiary_name, civil_id, contact_number, gender, age)
  VALUES (${CENTRE.id}, ${TERM}, ${seq}, '000001', 'صباحية', 'مستفيد تجريبي', ${civilId}, ${phone}, 'ذكر', 7)`;

before(async () => {
  await api('/api/health');
  await ensureCriticalSchema();
  await cleanup();
  await sql`INSERT INTO users (id, username, password, role, full_name, email, is_active)
    VALUES (${MAIN.id}, ${MAIN.username}, ${MAIN.password}, 'main_manager', 'Test Main', 'r_main@example.test', true)`;
  for (const [b, type] of [[CENTRE, 'healthcare_center'], [SCHOOL, 'school'], [CENTRE2, 'healthcare_center']]) {
    await sql`INSERT INTO branches (id, branch_name, branch_location, branch_type, username, password, email, is_active)
      VALUES (${b.id}, ${'فرع ' + b.username}, 'test', ${type}, ${b.username}, ${b.password}, ${b.email}, true)`;
  }
  for (const [id, name, idNumber, status, branchId] of [
    [SARA, 'سارة', '1960031000', 'active', CENTRE.id],
    [NOURA, 'نورة', '1960032000', 'pending', CENTRE2.id],
    [TEACHER, 'معلمة', '1960034000', 'active', SCHOOL.id],
    [BOTH, 'هدى', '1960035000', 'active', SCHOOL.id],
    [GONE, 'مغادرة', '1960033000', 'resigned', CENTRE.id],
  ]) {
    await sql`INSERT INTO employees (id, first_name, second_name, third_name, fourth_name, id_or_residency_number,
        branch_id, nationality, status, phone_number, email, occupation)
      VALUES (${id}, ${name}, 'تجريبية', 'للاختبار', 'فقط', ${idNumber}, ${branchId}, 'سعودي', ${status},
        ${'05000' + String(id).slice(-5)}, ${`e${id}@example.test`}, 'أخصائية')`;
  }
  await sql`INSERT INTO employee_branches (employee_id, branch_id, is_primary)
    VALUES (${BOTH}, ${SCHOOL.id}, true), (${BOTH}, ${CENTRE2.id}, false)`;
  await sql`INSERT INTO terms (id, term_name, term_number, academic_year_label, academic_year_start, academic_year_end, branch_type, start_date, end_date, is_active)
    VALUES (${TERM}, 'فصل تجريبي', 1, '2099-2100', '2099-01-01', '2100-01-01', 'healthcare_center', '2099-01-01', '2099-05-01', false)`;
  await addBeneficiary(KNOWN_CHILD, '0559999999', 1);

  main = (await api('/api/auth/login', { method: 'POST', body: { username: MAIN.username, password: MAIN.password } })).body.token;
  const login = await api('/api/auth/login', { method: 'POST', body: { username: CENTRE.username, password: CENTRE.password } });
  const ok = await api('/api/auth/verify-otp', { method: 'POST', body: { otp_session: login.body.otp_session, otp: lastOtpCode() } });
  branch = ok.body.token;
});

after(async () => {
  await cleanup();
  await closeAll();
});

test('head office gets a card code for every active centre employee; others do not get the list', async () => {
  const r = await admin('/cards');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const mine = r.body.data.filter((c) => [SARA, NOURA, GONE].includes(c.id));
  assert.deepEqual(mine.map((c) => c.id).sort(), [SARA, NOURA]);
  sara = mine.find((c) => c.id === SARA).code;
  noura = mine.find((c) => c.id === NOURA).code;
  assert.match(sara, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal((await admin('/cards')).body.data.find((c) => c.id === SARA).code, sara, 'codes are stable');
  assert.equal((await admin('/cards', branch)).status, 403);
  assert.equal((await admin('/leads', branch)).status, 403);
  assert.equal((await admin('/export', branch)).status, 403);
  assert.equal((await api('/api/referrals/leads')).status, 401);
});

test('an employee fetches their own card with ID number plus saved mobile or e-mail', async () => {
  const find = (id_number, contact) => api('/api/public/referrals/my-card', { method: 'POST', body: { id_number, contact } });
  const phone = '05000' + String(SARA).slice(-5);
  assert.equal((await find('1960031000', phone)).body.data.code, sara);
  assert.equal((await find('١٩٦٠٠٣١٠٠٠', `+966${phone.slice(1)}`)).body.data.code, sara);
  assert.equal((await find('1960031000', `E${SARA}@Example.test`)).body.data.code, sara);
  assert.equal((await find('1960031000', '0500000000')).status, 404);
  assert.equal((await find('1960033000', `e${GONE}@example.test`)).status, 404, 'left the organisation');
  assert.equal((await find('', '')).status, 404);

  const card = await api(`/api/public/referrals/card/${sara.toLowerCase()}`);
  assert.equal(card.status, 200);
  assert.match(card.body.data.name, /^سارة/);
  assert.equal(card.body.data.job_title, 'أخصائية');
  assert.equal(card.body.data.id_or_residency_number, undefined);
  assert.equal((await api('/api/public/referrals/card/AAAAAAAA')).status, 404);
  assert.equal((await api('/api/public/referrals/card/x')).status, 404);
});

test('the card is mailed as a picture from the backup account only, once, within the daily cap', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(200_000); // over the default 100 kB body limit
  const mail = (id, image = png, token = main) => api(`/api/referrals/cards/${id}/email`, {
    method: 'POST', token, body: { image }, headers: { Origin: 'http://app.example.test' },
  });
  const marked = async (id) => (await sql`SELECT emailed_at FROM referral_cards WHERE employee_id = ${id}`)[0].emailed_at;
  assert.equal((await mail(SARA, png, branch)).status, 403);
  assert.equal((await mail(SARA, 'data:image/png;base64,hello')).status, 400);
  assert.equal((await mail(TEACHER)).status, 404, 'school staff have no card to mail');

  const smtpBefore = outbox.length;
  assert.equal((await mail(SARA)).status, 424, 'no gateway configured');
  assert.equal(await marked(SARA), null);

  const calls = [];
  let reply = [200, { ok: true, status: 'sent', transport: 'resend2' }];
  const gateway = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      calls.push({ path: req.url, ...JSON.parse(body) });
      res.writeHead(reply[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(reply[1]));
    });
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  process.env.EMAIL_GATEWAY_URL = `http://127.0.0.1:${gateway.address().port}`;
  process.env.EMAIL_GATEWAY_KEY = 'test-key';
  try {
    const ok = await mail(SARA);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const [sent] = calls;
    assert.equal(sent.path, '/api/v1/send/backup');
    assert.equal(sent.to, `e${SARA}@example.test`);
    assert.equal(sent.attachments[0].content_type, 'image/png');
    assert.ok(sent.attachments[0].content.length > 200_000);
    const [{ code }] = await sql`SELECT code FROM referral_cards WHERE employee_id = ${SARA}`;
    assert.ok(sent.text.includes(`http://app.example.test/r/${code}`));
    assert.equal((await mail(SARA)).status, 409, 'double click');
    assert.equal(calls.length, 1);

    reply = [200, { ok: true, status: 'sent', transport: 'resend3' }];
    assert.equal((await mail(BOTH)).status, 200, 'the third account counts as a backup account');

    reply = [502, { ok: false, status: 'failed', error: 'quota: daily limit' }];
    assert.equal((await mail(NOURA)).status, 429);
    reply = [200, { ok: true, status: 'sent', transport: 'noop' }];
    assert.equal((await mail(NOURA)).status, 422, 'recorded but not sent');
    reply = [404, { error: 'not found' }]; // a gateway that does not have the backup path yet
    assert.equal((await mail(NOURA)).status, 422);
    assert.equal(await marked(NOURA), null, 'a failed send is not marked');

    process.env.CARD_MAIL_DAILY_CAP = '1';
    const before = calls.length;
    assert.equal((await mail(NOURA)).status, 429);
    assert.equal(calls.length, before);
    delete process.env.CARD_MAIL_DAILY_CAP;

    const list = await admin('/cards');
    assert.ok(list.body.mail.sent_today >= 1 && list.body.mail.cap === 200);
    assert.equal(outbox.length, smtpBefore, 'never through the main account');
  } finally {
    delete process.env.EMAIL_GATEWAY_URL;
    delete process.env.EMAIL_GATEWAY_KEY;
    gateway.closeAllConnections();
    gateway.close();
  }
});

test('school staff get no card; a school employee also linked to a centre does', async () => {
  const cards = (await admin('/cards')).body.data;
  assert.equal(cards.find((c) => c.id === TEACHER), undefined);
  assert.equal(cards.find((c) => c.id === BOTH).branch_id, CENTRE2.id);
  assert.equal((await sql`SELECT 1 FROM referral_cards WHERE employee_id = ${TEACHER}`).length, 0);

  const find = (id) => api('/api/public/referrals/my-card', { method: 'POST', body: { id_number: `19600${id}000`, contact: `e${TEACHER}@example.test` } });
  assert.equal((await find('34')).status, 404, 'school only');
  const both = await api('/api/public/referrals/my-card', { method: 'POST', body: { id_number: '1960035000', contact: `e${BOTH}@example.test` } });
  assert.equal(both.status, 200, JSON.stringify(both.body));
  const card = await api(`/api/public/referrals/card/${both.body.data.code}`);
  assert.equal(card.body.data.branch_name, `فرع ${CENTRE2.username}`);

  // moved out of the centre: the card is no longer shown
  await sql`DELETE FROM employee_branches WHERE employee_id = ${BOTH} AND branch_id = ${CENTRE2.id}`;
  assert.equal((await api(`/api/public/referrals/card/${both.body.data.code}`)).status, 410);
});

test('the form is checked and only care centres are offered', async () => {
  const form = await api(`/api/public/referrals/form/${sara}`);
  assert.equal(form.status, 200);
  const ids = form.body.data.centres.map((c) => c.id);
  assert.ok(ids.includes(CENTRE.id) && !ids.includes(SCHOOL.id));
  for (const bad of [
    { child_id_number: '123' }, { child_id_number: '3960000002' }, { child_id_number: '1960000009' }, { age: '5.5' }, { guardian_phone: '011222' }, { age: '0' },
    { gender: 'x' }, { consent: false }, { child_name: '' },
  ]) {
    assert.equal((await submit(sara, family(bad))).status, 400, JSON.stringify(bad));
  }
  assert.equal((await submit('AAAAAAAA', family())).status, 404);
  assert.equal((await rows()).length, 0);
});

test('a new child is credited once, to the first employee; the family always gets the same answer', async () => {
  const first = await submit(sara, family({
    child_id_number: '١٩٦٠٠٠٠٠٢٢', guardian_phone: '+966 55 123 4567', child_name: 'طفل\u0000 جديد',
  }));
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const double = await submit(sara, family());
  const second = await submit(noura, family());
  const known = await submit(noura, family({ child_id_number: KNOWN_CHILD }));
  for (const r of [double, second, known]) assert.deepEqual([r.status, r.body], [201, first.body]);

  const saved = await rows();
  assert.deepEqual(saved.map((l) => [l.employee_id, l.child_id_number, l.check_result]), [
    [SARA, '1960000022', 'new'],
    [NOURA, '1960000022', 'already_submitted'],
    [NOURA, KNOWN_CHILD, 'already_registered'],
  ]);
  assert.equal(saved[0].guardian_phone, '0551234567');
  assert.equal(saved[0].child_name, 'طفل جديد');
  assert.equal(saved[0].preferred_branch_id, CENTRE.id);
  assert.equal(saved[0].speech_therapy, true);
});

test('two employees sending the same child at the same moment: only one is credited', async () => {
  const body = family({ child_id_number: '1960000030' });
  await Promise.all([submit(sara, body), submit(noura, body), submit(sara, body), submit(noura, body)]);
  const saved = (await rows()).filter((l) => l.child_id_number === '1960000030');
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.map((l) => l.check_result).sort(), ['already_submitted', 'new']);
});

test('the bot field stores nothing', async () => {
  const before2 = (await rows()).length;
  assert.equal((await submit(sara, family({ child_id_number: '1960000048', website: 'x' }))).status, 201);
  assert.equal((await rows()).length, before2);
});

test('registering the child turns "enrolled" on and counts in the ranking', async () => {
  let ranking = (await admin('/leaderboard')).body.data;
  const before2 = ranking.find((r) => r.employee_id === SARA);
  assert.equal(before2.enrolled_count, 0);
  await addBeneficiary('1960000022', '0551234567', 2);
  ranking = (await admin('/leaderboard')).body.data;
  const after2 = ranking.find((r) => r.employee_id === SARA);
  assert.equal(after2.enrolled_count, 1);
  assert.ok(after2.new_count >= 1);
  const lead = (await admin('/leads')).body.data.find((l) => l.child_id_number === '1960000022' && l.check_result === 'new');
  assert.equal(lead.enrolled, true);
  assert.equal(lead.referrer_active, true);
});

test('a registered child whose ID on file differs is flagged by name, spelling aside', async () => {
  await submit(sara, family({ child_name: 'مستفيد  تجريبى', child_id_number: '1960000071' }));
  const lead = (await admin('/leads')).body.data.find((l) => l.child_id_number === '1960000071');
  assert.equal(lead.check_result, 'new');
  assert.equal(lead.enrolled, false);
  assert.equal(lead.name_match, true);
});

test('follow-up: status and note are saved, "invalid" frees the child for a later request', async () => {
  const lead = (await rows()).find((l) => l.child_id_number === '1960000030' && l.check_result === 'new');
  const patched = await admin(`/leads/${lead.id}`, main, 'PATCH', { status: 'contacted', follow_up_note: 'تم الاتصال' });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.data.status, 'contacted');
  assert.equal((await admin(`/leads/${lead.id}`, main, 'PATCH', { status: 'paid' })).status, 400);
  assert.equal((await admin(`/leads/${lead.id}`, main, 'PATCH', {})).status, 400);
  assert.equal((await admin(`/leads/${lead.id}`, branch, 'PATCH', { status: 'new' })).status, 403);
  assert.equal((await admin('/leads/999999999', main, 'PATCH', { status: 'new' })).status, 404);

  await admin(`/leads/${lead.id}`, main, 'PATCH', { status: 'invalid' });
  const other = lead.employee_id === SARA ? noura : sara;
  // that employee's earlier "already submitted" row does not block a fresh, now creditable, request
  await sql`DELETE FROM referral_leads WHERE child_id_number = '1960000030' AND check_result = 'already_submitted'`;
  await submit(other, family({ child_id_number: '1960000030' }));
  assert.equal((await rows()).filter((l) => l.child_id_number === '1960000030' && l.check_result === 'new').length, 2);
  const undo = await admin(`/leads/${lead.id}`, main, 'PATCH', { status: 'new' });
  assert.equal(undo.status, 409, JSON.stringify(undo.body));
});

test('a card of an employee who left still takes the family, but is not shown as a card', async () => {
  await sql`UPDATE employees SET status = 'resigned' WHERE id = ${NOURA}`;
  assert.equal((await api(`/api/public/referrals/card/${noura}`)).status, 410);
  assert.equal((await submit(noura, family({ child_id_number: '1960000055' }))).status, 201);
  const lead = (await admin('/leads')).body.data.find((l) => l.child_id_number === '1960000055');
  assert.equal(lead.referrer_active, false);
  assert.equal(lead.check_result, 'new');
});

test('mark sent, new-count and the Excel sheet', async () => {
  assert.equal((await admin(`/cards/${SARA}/sent`, main, 'POST')).status, 200);
  assert.equal((await admin('/cards/999999999/sent', main, 'POST')).status, 404);
  assert.ok((await admin('/new-count')).body.data.count >= 1);
  await submit(sara, family({ child_id_number: '1960000063', family_note: '=HYPERLINK("http://x")' }));
  const res = await fetch(`${baseUrl}/api/referrals/export`, { headers: { Authorization: `Bearer ${main}` } });
  assert.equal(res.status, 200);
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const notes = wb.worksheets[0].getColumn(10).values.filter(Boolean);
  assert.ok(notes.includes('\'=HYPERLINK("http://x")'), 'formula stays text');
});
