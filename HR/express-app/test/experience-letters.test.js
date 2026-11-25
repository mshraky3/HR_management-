import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { api, sql, lastOtpCode, closeAll, baseUrl } from './helpers.js';
import { ensureCriticalSchema } from '../database/criticalSchema.js';

// ids 950000-950099 belong to this file
const MAIN = { id: 950001, username: 'x_main', password: 'MainPw-123' };
const B1 = { id: 950011, username: 'x_branch1', password: 'BranchPw-1', email: 'x_b1@example.test' };
const B2 = { id: 950012, username: 'x_branch2', password: 'BranchPw-2', email: 'x_b2@example.test' };
const EMPLOYEE = 950031;

let main; let b1; let b2;

const LETTER = {
  gender: 'female', full_name: 'موظفة تجريبية', id_number: '1000000000', id_source: 'بريدة', job_title: 'مدرب مهني', actual_job: 'مدرب مهني',
  employer: 'شركة الرعاية المتناهية', work_start_date: '2026-09-01', hire_date: '2026-09-01', end_date: '',
  recipient: 'وحدة التخصصات الاجتماعية', intro_text: 'تشهد الإدارة بأنها تعمل لدينا.', closing_text: 'وقد أعطي لها هذا الخطاب.',
  tasks: ['إعداد الخطط (الفردية) كل 6 أشهر.', 'تنظيم السجلات.'],
};
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWwAAAABJRU5ErkJggg==', 'base64');

const call = (path, token, method = 'GET', body) => api(`/api/experience-letters${path}`, { method, token, body });
const pdf = async (id, token) => {
  const res = await fetch(`${baseUrl}/api/experience-letters/${id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, bytes };
};
const upload = async (kind, token, bytes = PNG) => {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: 'image/png' }), 'a.png');
  const res = await fetch(`${baseUrl}/api/experience-letters/assets/${kind}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd });
  return { status: res.status };
};

async function otpLogin(account) {
  await sql`DELETE FROM branch_otp_tokens WHERE branch_id = ${account.id}`;
  const login = await api('/api/auth/login', { method: 'POST', body: { username: account.username, password: account.password } });
  const ok = await api('/api/auth/verify-otp', { method: 'POST', body: { otp_session: login.body.otp_session, otp: lastOtpCode() } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  return ok.body.token;
}

async function cleanup() {
  await sql`DELETE FROM experience_letters WHERE branch_id IN (${B1.id}, ${B2.id})`;
  await sql`DELETE FROM experience_letter_assets`;
  await sql`DELETE FROM notifications WHERE created_by = ${MAIN.id}`;
  await sql`DELETE FROM audit_log WHERE entity_type = 'experience_letter'`;
  await sql`DELETE FROM employees WHERE id = ${EMPLOYEE}`;
  await sql`DELETE FROM login_events WHERE account_id IN (${MAIN.id}, ${B1.id}, ${B2.id})`;
  await sql`DELETE FROM users WHERE id = ${MAIN.id}`;
  await sql`DELETE FROM branches WHERE id IN (${B1.id}, ${B2.id})`;
}

before(async () => {
  await api('/api/health');
  await ensureCriticalSchema();
  await cleanup();
  await sql`INSERT INTO users (id, username, password, role, full_name, email, is_active)
    VALUES (${MAIN.id}, ${MAIN.username}, ${MAIN.password}, 'main_manager', 'Test Main', 'x_main@example.test', true)`;
  for (const b of [B1, B2]) {
    await sql`INSERT INTO branches (id, branch_name, branch_location, branch_type, username, password, email, is_active)
      VALUES (${b.id}, ${'مركز ' + b.username}, 'test', 'healthcare_center', ${b.username}, ${b.password}, ${b.email}, true)`;
  }
  await sql`INSERT INTO employees (id, first_name, second_name, third_name, fourth_name, id_or_residency_number, branch_id, nationality)
    VALUES (${EMPLOYEE}, 'موظفة', 'تجريبية', 'للاختبار', 'فقط', '9500000031', ${B1.id}, 'سعودي')`;
  main = (await api('/api/auth/login', { method: 'POST', body: { username: MAIN.username, password: MAIN.password } })).body.token;
  b1 = await otpLogin(B1);
  b2 = await otpLogin(B2);
});

after(async () => {
  await cleanup();
  await closeAll();
  process.exit(0);
});

let id;

test('a branch writes a pending letter for its own employee only', async () => {
  assert.equal((await call('', b2, 'POST', { employee_id: EMPLOYEE, data: LETTER })).status, 404);
  assert.equal((await call('', b1, 'POST', { employee_id: EMPLOYEE, data: { ...LETTER, tasks: [] } })).status, 400);
  const made = await call('', b1, 'POST', { employee_id: EMPLOYEE, data: LETTER });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.data.status, 'pending');
  assert.equal(made.body.data.data.id_source, 'بريدة');
  id = made.body.data.id;
  assert.equal((await call('', b1, 'POST', { employee_id: EMPLOYEE, data: LETTER })).status, 409);
  assert.equal((await call('/pending-count', main)).body.data.count, 1);
});

test('before approval the branch gets no PDF and cannot approve or upload', async () => {
  assert.equal((await pdf(id, b1)).status, 403);
  assert.equal((await pdf(id, b2)).status, 404);
  assert.equal((await call(`/${id}/approve`, b1, 'POST', {})).status, 403);
  assert.equal((await upload('signature', b1)).status, 403);
  assert.equal((await call('', b2)).body.data.length, 0);
  const unsigned = await pdf(id, main);
  assert.equal(unsigned.status, 200);
  assert.equal(unsigned.bytes.subarray(0, 4).toString(), '%PDF');
});

test('approval needs the images, and a letter edited after it was read is not stamped', async () => {
  const read = (await call('', main)).body.data.find((l) => l.id === id);
  assert.equal((await call(`/${id}/approve`, main, 'POST', { version: read.updated_at })).status, 400);
  assert.equal((await upload('signature', main, Buffer.from('not an image'))).status, 400);
  assert.equal((await upload('signature', main)).status, 200);
  assert.equal((await upload('stamp', main)).status, 200);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await call(`/${id}`, b1, 'PUT', { data: { ...LETTER, job_title: 'مساعد معلم' } })).status, 200);
  assert.equal((await call(`/${id}/approve`, main, 'POST', { version: read.updated_at })).status, 409);
});

test('return for changes, resubmit, approve, then download and lock', async () => {
  assert.equal((await call(`/${id}/reject`, main, 'POST', { note: '' })).status, 400);
  assert.equal((await call(`/${id}/reject`, main, 'POST', { note: 'صحح التاريخ' })).status, 200);
  const again = await call(`/${id}`, b1, 'PUT', { data: LETTER });
  assert.equal(again.body.data.status, 'pending');
  const ok = await call(`/${id}/approve`, main, 'POST', { version: again.body.data.updated_at });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await pdf(id, b1)).status, 200);
  assert.equal((await call(`/${id}`, b1, 'PUT', { data: LETTER })).status, 409);
  assert.equal((await call(`/${id}`, b1, 'DELETE')).status, 403);
  assert.equal((await call('/pending-count', main)).body.data.count, 0);
  const [sent] = await sql`SELECT COUNT(*)::int AS n FROM notification_branches nb
    JOIN notifications n ON n.id = nb.notification_id WHERE n.created_by = ${MAIN.id} AND nb.branch_id = ${B1.id}`;
  assert.equal(sent.n, 2); // returned + approved
});

test('a letter the main manager writes is approved at once', async () => {
  const made = await call('', main, 'POST', { employee_id: EMPLOYEE, data: LETTER });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.data.status, 'approved');
  assert.equal((await call('/jobs?title=' + encodeURIComponent('مدرب مهني'), b1)).body.match, 'مدرب مهني');
});
