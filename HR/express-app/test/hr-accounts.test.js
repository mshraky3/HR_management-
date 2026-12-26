import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { api, sql, closeAll, baseUrl } from './helpers.js';
import { ensureCriticalSchema } from '../database/criticalSchema.js';
import { up as migrate033 } from '../database/migrations/033-hr-accounts.js';
import { __routes, SECTIONS, SENSITIVE, normalizePermissions, filterForAccount, findRule } from '../services/hrPermissions.js';

// ids 970000-970099 belong to this file
const HQ = { id: 970001, username: 'h_hq', password: 'MainPw-123' };
const A = { id: 970011, username: 'h_branch_a', password: 'BranchPw-1' };
const B = { id: 970012, username: 'h_branch_b', password: 'BranchPw-2' };
const EMP_A = 970031; const EMP_B = 970032;
const PHONE = '0551239876'; const ID_A = '1970000317'; const ID_B = '1970000325'; const IBAN = 'SA0380000000608010167519';

const allSections = (level) => Object.fromEntries(SECTIONS.map((s) => [s.key, level]));
const showAll = Object.fromEntries(SENSITIVE.map((s) => [s.key, true]));
let hq;
const tokens = {};

async function cleanup() {
  await sql`DELETE FROM data_update_batches WHERE created_by IN (SELECT id FROM users WHERE username LIKE 'h\\_%') OR items @> ${sql.json([{ employee_id: EMP_A }])}`;
  await sql`DELETE FROM audit_log WHERE entity_id IN (${EMP_A}, ${EMP_B}) OR (entity_type = 'account' AND actor_name LIKE 'h\\_%')`;
  await sql`DELETE FROM employee_branches WHERE employee_id IN (${EMP_A}, ${EMP_B})`;
  await sql`DELETE FROM employees WHERE id IN (${EMP_A}, ${EMP_B}) OR branch_id IN (${A.id}, ${B.id})`;
  await sql`DELETE FROM user_branch_assignments WHERE branch_id IN (${A.id}, ${B.id}) OR user_id IN (SELECT id FROM users WHERE username LIKE 'h\\_%')`;
  await sql`DELETE FROM login_events WHERE username LIKE 'h\\_%'`;
  await sql`DELETE FROM requests WHERE branch_id IN (${A.id}, ${B.id})`;
  await sql`DELETE FROM users WHERE username LIKE 'h\\_%' AND id <> ${HQ.id}`;
  await sql`DELETE FROM users WHERE id = ${HQ.id}`;
  await sql`DELETE FROM branches WHERE id IN (${A.id}, ${B.id})`;
}

const login = async (username, password) => {
  const res = await api('/api/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

async function makeHr(username, permissions, branchIds = []) {
  const res = await api('/api/users/hr-managers', {
    method: 'POST', token: hq,
    body: { username, password: 'HrPw-1234', full_name: `HR ${username}`, permissions, branch_ids: branchIds },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const session = await login(username, 'HrPw-1234');
  tokens[username] = session.token;
  return { id: res.body.data.id, token: session.token, user: session.user };
}

before(async () => {
  await ensureCriticalSchema();
  await migrate033();
  await cleanup();
  await sql`INSERT INTO users (id, username, password, role, full_name, is_active) VALUES (${HQ.id}, ${HQ.username}, ${HQ.password}, 'main_manager', 'HQ test', true)`;
  for (const b of [A, B]) {
    await sql`INSERT INTO branches (id, branch_name, branch_location, branch_type, username, password, is_active)
              VALUES (${b.id}, ${`Test ${b.username}`}, 'test', 'healthcare_center', ${b.username}, ${b.password}, true)`;
  }
  for (const [id, branch, number] of [[EMP_A, A.id, ID_A], [EMP_B, B.id, ID_B]]) {
    await sql`INSERT INTO employees (id, branch_id, first_name, second_name, third_name, fourth_name, id_or_residency_number, employee_id_number, id_type,
                nationality, gender, phone_number, email, bank_iban, base_salary, status, is_active, job_title, occupation)
              VALUES (${id}, ${branch}, 'سارة', 'أحمد', 'علي', 'التجريبي', ${number}, ${`T${id}`}, 'citizen', 'السعودية', 'female', ${PHONE},
                'someone@example.test', ${IBAN}, 4321, 'active', true, 'معلمة', 'معلمة')`;
  }
  hq = (await login(HQ.username, HQ.password)).token;
});

after(async () => { await cleanup(); await closeAll(); process.exit(0); });

// ---- pure rules ------------------------------------------------------------------------------------------------

test('permissions are fail-closed: garbage, unknown sections and wrong levels give nothing', () => {
  for (const junk of [null, undefined, 'x', '[]', [], 5, { sections: 'all' }, { sections: { users: 'edit', employees: 'admin' }, show: { contact: 'yes' }, can_export: 'true', all_branches: 1 }]) {
    const p = normalizePermissions(junk);
    assert.deepEqual(p.sections, {});
    assert.equal(p.can_export, false);
    assert.equal(p.all_branches, false);
    assert.ok(Object.values(p.show).every((v) => v === false));
  }
  const limited = normalizePermissions({ sections: { notifications: 'edit', years: 'edit', statistics: 'edit' } });
  assert.deepEqual(limited.sections, { statistics: 'view' }, 'all-branches sections are dropped, view-only sections stay view');
});

test('account management, branch editing and permanent deletion are never in the table', () => {
  for (const [method, path] of [
    ['GET', '/users'], ['POST', '/users'], ['GET', '/users/hr-managers'], ['PUT', '/users/1'], ['POST', '/users/1/reset-password'],
    ['POST', '/branches'], ['PUT', '/branches/1'], ['DELETE', '/branches/1'], ['DELETE', '/archive/1'], ['DELETE', '/archive/employee-documents/1'],
    ['GET', '/admin/anything'], ['GET', '/dashboard/summary'], ['POST', '/year-cycle/end-year'], ['GET', '/employees/duplicates'], ['GET', '/employees/12abc'],
  ]) assert.equal(findRule(method, path), null, `${method} ${path}`);
  assert.equal(findRule('GET', '/employees/left').section, 'employees');
  assert.ok(findRule('GET', '/Employees/LEFT/'));
});

test('hidden data is removed at any depth, in audit rows and inside free text', () => {
  const p = normalizePermissions({ all_branches: true, sections: { employees: 'view' } });
  const out = JSON.stringify(filterForAccount({
    data: [{ name: 'سارة', phone_number: PHONE, bank_iban: IBAN, base_salary: 4321, nested: { guardian_phone: PHONE, civil_id: ID_A } }],
    history: [{ field: 'phone_number', old: PHONE, new: '0550000000' }, { changes: { phone_number: [PHONE, '1'], base_salary: [4321, 5000] } }],
    note: `اتصل على ${PHONE} أو +966 55 123 9876 أو ٠٥٥١٢٣٩٨٧٦، الهوية ${ID_A}، الحساب ${IBAN}`,
    password: 'secret', medical: { diagnoses: ['x'] },
  }, p));
  for (const leak of [PHONE, '123 9876', '٥٥١٢٣٩٨٧٦', ID_A, IBAN, '4321', '5000', 'secret', 'diagnoses']) assert.ok(!out.includes(leak), `${leak} in ${out}`);
  assert.ok(out.includes('سارة'));
  const open = filterForAccount({ phone_number: PHONE, note: PHONE }, normalizePermissions({ show: showAll }));
  assert.deepEqual(open, { phone_number: PHONE, note: PHONE });
});

// ---- accounts --------------------------------------------------------------------------------------------------

test('headquarters creates, lists, edits and disables an HR manager; nobody else can', async () => {
  const bad = await api('/api/users/hr-managers', { method: 'POST', token: hq, body: { username: 'h_bad', password: 'HrPw-1234', full_name: 'x', permissions: {} } });
  assert.equal(bad.status, 400);
  const noBranch = await api('/api/users/hr-managers', { method: 'POST', token: hq, body: { username: 'h_bad', password: 'HrPw-1234', full_name: 'x', permissions: { sections: { employees: 'view' } } } });
  assert.equal(noBranch.status, 400);
  const wrongRole = await api('/api/users', { method: 'POST', token: hq, body: { username: 'h_bad', password: 'HrPw-1234', full_name: 'x', role: 'hr_manager' } });
  assert.equal(wrongRole.status, 400, 'the old endpoint must never turn an unknown role into a head-office account');

  const hr = await makeHr('h_life', { sections: { employees: 'view' } }, [A.id]);
  assert.equal(hr.user.role, 'hr_manager');
  assert.deepEqual(hr.user.assigned_branches, [A.id]);
  const list = await api('/api/users/hr-managers', { token: hq });
  const row = list.body.data.accounts.find((a) => a.id === hr.id);
  assert.equal(row.assigned_branches[0].branch_id, A.id);
  assert.ok(!('password' in row));

  assert.equal((await api('/api/users/hr-managers', { token: hr.token })).status, 403);
  assert.equal((await api('/api/users/hr-managers', { method: 'POST', token: hr.token, body: {} })).status, 403);
  assert.equal((await api(`/api/users/hr-managers/${hr.id}`, { method: 'PUT', token: hr.token, body: { permissions: { all_branches: true, sections: allSections('edit') } } })).status, 403);

  // a permission change applies on the next request, without signing in again
  assert.equal((await api('/api/requests', { token: hr.token })).status, 403);
  const edit = await api(`/api/users/hr-managers/${hr.id}`, { method: 'PUT', token: hq, body: { permissions: { sections: { requests: 'view' } }, branch_ids: [B.id] } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal((await api('/api/requests', { token: hr.token })).status, 200);
  assert.equal((await api('/api/employees', { token: hr.token })).status, 403);
  const me = await api('/api/auth/me', { token: hr.token });
  assert.deepEqual(me.body.user.assigned_branches, [B.id]);
  assert.deepEqual(me.body.user.permissions.sections, { requests: 'view' });

  const pw = await api('/api/auth/change-password', { method: 'PUT', token: hr.token, body: { current_password: 'HrPw-1234', new_password: 'HrPw-5678' } });
  assert.equal(pw.status, 200, JSON.stringify(pw.body));
  assert.equal((await api('/api/auth/me', { token: pw.body.token })).status, 200);
  assert.equal((await api(`/api/users/${hr.id}`, { method: 'DELETE', token: hq })).status, 200);
  assert.equal((await api('/api/auth/me', { token: pw.body.token })).status, 401);
  assert.equal((await api(`/api/users/${hr.id}/reactivate`, { method: 'PUT', token: hq })).status, 200);
});

test('the branch request form no longer receives the head-office passwords', async () => {
  const res = await api('/api/requests/main-managers', { token: hq });
  assert.equal(res.status, 200);
  for (const m of res.body.data) assert.deepEqual(Object.keys(m).sort(), ['full_name', 'id']);
});

// ---- branch limits ---------------------------------------------------------------------------------------------

test('a limited account sees and changes only its branches', async () => {
  const { token } = await makeHr('h_lim', { sections: allSections('edit'), show: showAll, can_export: true }, [A.id]);
  const list = await api('/api/employees', { token });
  assert.deepEqual(list.body.data.map((e) => e.id), [EMP_A]);
  assert.equal(list.body.data[0].phone_number, PHONE);
  assert.deepEqual((await api('/api/branches', { token })).body.data.map((b) => b.id), [A.id]);

  assert.equal((await api(`/api/employees/${EMP_A}`, { token })).status, 200);
  for (const [path, method, body] of [
    [`/api/employees/${EMP_B}`], [`/api/employees/${EMP_B}/history`], [`/api/employees/${EMP_B}`, 'PUT', { phone_number: '0550000000' }],
    [`/api/employees/${EMP_B}/status`, 'PUT', { status: 'resigned', reason: 'x' }], [`/api/employees/${EMP_A}/transfer`, 'PUT', { target_branch_id: B.id }],
    ['/api/employees/bulk/archive', 'POST', { employee_ids: [EMP_A, EMP_B], status: 'resigned', reason: 'x' }],
    ['/api/employees/bulk/transfer', 'POST', { employee_ids: [EMP_A], target_branch_id: B.id }],
    ['/api/employees/link-to-branch', 'POST', { employee_id: EMP_B, branch_id: A.id }],
    ['/api/employees/link-to-branch', 'POST', { employee_id: { a: 1 }, branch_id: A.id }],
    [`/api/employees?branch_id=${B.id}`], [`/api/employees?branch_id=${A.id},${B.id}`], [`/api/employees?branch_id=${A.id}&branch_id=${B.id}`],
    [`/api/branches/${B.id}`], [`/api/documents?employee_id=${EMP_B}`], [`/api/beneficiaries?branch_id=${B.id}`],
    ['/api/payroll-absences/admin/reset', 'POST', { cycle_id: 1 }], ['/api/payroll-absences/admin/export', 'POST', { cycle_id: 1 }],
    ['/api/notifications'], ['/api/archive/statistics'], ['/api/referrals/export'],
    [`/api/employee-expiry/update-date`, 'PUT', { employee_id: EMP_B, expiry_type: 'contract_end', new_date: '2027-01-01' }],
    ['/api/reports/generate', 'POST', { title: 'x', selectedFields: ['full_name'], branch_ids: [B.id] }],
  ]) {
    const res = await api(path, { token, method: method || 'GET', body });
    assert.equal(res.status, 403, `${method || 'GET'} ${path} -> ${res.status}`);
  }
  // editing without naming a branch must not move the employee
  const edit = await api(`/api/employees/${EMP_A}`, { token, method: 'PUT', body: { job_title: 'مشرفة' } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const [row] = await sql`SELECT branch_id, job_title FROM employees WHERE id = ${EMP_A}`;
  assert.deepEqual({ ...row }, { branch_id: A.id, job_title: 'مشرفة' });
});

test('two branches: lists cover both, and an edit keeps each employee in their own branch', async () => {
  const { token } = await makeHr('h_two', { sections: allSections('edit'), show: showAll }, [A.id, B.id]);
  for (const path of ['/api/employees', '/api/tools/system-rows?source=employees', '/api/employees/missing-required-data']) {
    const ids = (await api(path, { token })).body.data.map((e) => e.id).sort();
    assert.deepEqual(ids, [EMP_A, EMP_B], path);
  }
  assert.equal((await api(`/api/employees/${EMP_B}`, { token, method: 'PUT', body: { job_title: 'كاتبة' } })).status, 200);
  const [row] = await sql`SELECT branch_id FROM employees WHERE id = ${EMP_B}`;
  assert.equal(row.branch_id, B.id);
});

test('an account without branches, or without a section, gets nothing', async () => {
  const { token, id } = await makeHr('h_none', { sections: { employees: 'view' } }, [A.id]);
  await sql`DELETE FROM user_branch_assignments WHERE user_id = ${id}`;
  assert.equal((await api('/api/employees', { token })).status, 403);
  await sql`UPDATE users SET permissions = NULL WHERE id = ${id}`;
  assert.equal((await api('/api/employees', { token })).status, 403);
  assert.equal((await api('/api/auth/me', { token })).status, 200);
});

// ---- the leak sweep: real data, every readable page ------------------------------------------------------------

/** Every GET line of the table, with real ids filled in. */
async function readablePaths() {
  const pick = async (table) => (await sql.unsafe(`SELECT id FROM ${table} ORDER BY id DESC LIMIT 1`))[0]?.id ?? 1;
  const ids = {
    employees: await pick('employees'), documents: await pick('employee_documents'), 'branch-documents': await pick('branch_documents'),
    beneficiaries: await pick('beneficiaries'), 'bus-transportation': await pick('bus_transportation'), archive: (await sql`SELECT id FROM employees WHERE status = 'resigned' LIMIT 1`)[0]?.id ?? 1,
    branches: await pick('branches'), requests: await pick('requests'), suggestions: await pick('suggestions'), terms: await pick('terms'),
  };
  const [term] = await sql`SELECT term_id FROM beneficiaries GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`;
  const paths = [];
  for (const rule of __routes) {
    if (rule.method !== 'GET' || /download|preview|\\?\/pdf|export/.test(rule.regex.source)) continue;
    const base = rule.regex.source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/').split('/')[1];
    const path = rule.regex.source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/')
      .replace(/\(\\d\{1,10\}\)/g, String(ids[base] ?? 1)).replace(/\(\[\^\/\]\+\)/g, 'healthcare_center');
    const query = path.startsWith('/beneficiaries') ? `?term_id=${term.term_id}` : path === '/tools/system-rows' ? '?source=beneficiaries' : path === '/documents' ? `?employee_id=${ids.employees}` : '';
    paths.push({ url: `/api${path}${query}`, rule });
  }
  paths.push({ url: '/api/tools/system-rows?source=employees&status=all', rule: findRule('GET', '/tools/system-rows') });
  return paths;
}

test('with everything hidden, no page of the whole system returns a phone, ID, IBAN, salary or password', async () => {
  const { token } = await makeHr('h_blind', { all_branches: true, sections: allSections('edit') });
  const patterns = [/(?<!\d)05\d{8}(?!\d)/, /(?<!\d)[12]\d{9}(?!\d)/, /SA\d{22}/, /"password"/, /@[a-z0-9-]+\.[a-z]{2,}/i];
  const moneyKey = /"(?:base_salary|total_salary|housing_allowance|avg_salary)":"?[1-9]/;
  let answered = 0;
  for (const { url } of await readablePaths()) {
    const res = await fetch(baseUrl + url, { headers: { Authorization: `Bearer ${token}` } });
    const body = (await res.text()).replace(/"https?:[^"]*"/g, '""'); // stored file links carry timestamps
    assert.notEqual(res.status, 403, `${url} is in the table but refused`);
    assert.ok(res.status < 500, `${url} -> ${res.status}`);
    if (res.status === 200) answered += 1;
    for (const p of [...patterns, moneyKey]) assert.ok(!p.test(body), `${url} leaks ${p}: ${(body.match(p) || [""])[0] && body.slice(Math.max(0, body.search(p) - 60), body.search(p) + 12).replace(/\d/g, "9")}`);
  }
  assert.ok(answered > 45, `only ${answered} pages answered`);
});

test('a limited account never receives a row of another branch, on any page', async () => {
  const [real] = await sql`
    SELECT branch_id FROM beneficiaries b JOIN branches br ON br.id = b.branch_id AND br.is_active = true
    GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`;
  const { token } = await makeHr('h_one', { sections: allSections('edit'), show: showAll }, [real.branch_id]);
  let answered = 0;
  for (const { url } of await readablePaths()) {
    const res = await api(url, { token });
    assert.ok(res.status < 500, `${url} -> ${res.status}`);
    if (res.status !== 200 || /\/terms|academic-years|auth\/me/.test(url)) continue;
    answered += 1;
    const visit = (v) => {
      if (Array.isArray(v)) return v.forEach(visit);
      if (!v || typeof v !== 'object') return undefined;
      if (Number.isInteger(v.branch_id) && !('preferred_branch_id' in v)) assert.equal(v.branch_id, real.branch_id, `${url} returned branch ${v.branch_id}`);
      return Object.values(v).forEach(visit);
    };
    // an employee linked to this branch may have a different main branch
    if (!/^\/api\/employees(\/paginated)?$/.test(url)) visit(res.body);
  }
  assert.ok(answered > 15, `only ${answered} pages answered`);
});

test('view does not allow changes, and files need both the download right and visible data', async () => {
  const view = await makeHr('h_view', { all_branches: true, sections: allSections('view') });
  for (const rule of __routes) {
    if (rule.method === 'GET' || rule.level !== 'edit') continue;
    const path = rule.regex.source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/').replace(/\(\\d\{1,10\}\)/g, '1').replace(/\(\[\^\/\]\+\)/g, 'x');
    const res = await api(`/api${path}`, { token: view.token, method: rule.method, body: {} });
    assert.equal(res.status, 403, `${rule.method} ${path} -> ${res.status}`);
  }
  assert.equal((await api('/api/employee-expiry/export', { token: view.token })).status, 403);
  // a stored document may be shown on screen without the download right (404: past the gate, no such file)
  assert.equal((await api('/api/documents/999999/download', { token: view.token })).status, 403);
  assert.equal((await api('/api/documents/999999/download?view=1', { token: view.token })).status, 404);
  assert.equal((await api('/api/employee-expiry/export?view=1', { token: view.token })).status, 403);
  const exporter = await makeHr('h_export', { all_branches: true, sections: allSections('view'), can_export: true });
  const refused = await api('/api/employee-expiry/export', { token: exporter.token });
  assert.equal(refused.status, 403);
  assert.match(refused.body.message, /الهوية/);
  const report = await api('/api/reports/generate', { token: exporter.token, method: 'POST', body: { title: 't', branch_ids: [A.id], selectedFields: ['full_name', 'phone_number'] } });
  assert.equal(report.status, 403);
  const ok = await fetch(`${baseUrl}/api/reports/generate`, { method: 'POST', headers: { Authorization: `Bearer ${exporter.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 't', branch_ids: [A.id], selectedFields: ['full_name', 'job_title'], fileType: 'excel' }) });
  assert.equal(ok.status, 200, await ok.text().then((t) => t.slice(0, 200)));
  await new Promise((r) => setTimeout(r, 200));
  const [log] = await sql`SELECT changes FROM audit_log WHERE entity_type = 'account' AND action = 'download' AND actor_name = 'h_export'`;
  assert.equal(log.changes.path, '/reports/generate');
});

test('saving a form with masked fields keeps the real values', async () => {
  const { token } = await makeHr('h_mask', { sections: { employees: 'edit' } }, [A.id]);
  const loaded = (await api(`/api/employees/${EMP_A}`, { token })).body.data;
  assert.equal(loaded.phone_number, '•••••');
  assert.equal(loaded.base_salary, null);
  const res = await api(`/api/employees/${EMP_A}`, { token, method: 'PUT', body: { ...loaded, base_salary: '', job_title: 'أخصائية' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [row] = await sql`SELECT phone_number, bank_iban, base_salary::float8 AS base_salary, id_or_residency_number, job_title FROM employees WHERE id = ${EMP_A}`;
  assert.deepEqual({ ...row }, { phone_number: PHONE, bank_iban: IBAN, base_salary: 4321, id_or_residency_number: ID_A, job_title: 'أخصائية' });
});

// ---- updating the system from a file ---------------------------------------------------------------------------

const update = (changes, extra = {}) => ({ employee_id: EMP_A, id_number: ID_A, changes, ...extra });
const send = (updates, token = hq) => api('/api/tools/updates', { method: 'POST', token, body: { source_name: 'ملف.xlsx', updates } });

test('a correction is saved, audited and can be undone', async () => {
  const res = await send([update({ phone_number: { old: PHONE, new: '966 55 777 6655' }, contract_end_date_gregorian: { old: null, new: '2027-03-01' } })]);
  assert.equal(res.body.data.updated, 1, JSON.stringify(res.body));
  let [row] = await sql`SELECT phone_number, contract_end_date_gregorian::text AS g, contract_end_date_hijri AS h FROM employees WHERE id = ${EMP_A}`;
  assert.equal(row.phone_number, '0557776655');
  assert.equal(row.g, '2027-03-01');
  assert.ok(row.h, 'the Hijri date follows');
  const [audit] = await sql`SELECT changes FROM audit_log WHERE entity_id = ${EMP_A} AND action = 'update_from_file'`;
  assert.deepEqual(audit.changes.phone_number, [PHONE, '0557776655']);

  const listed = (await api('/api/tools/updates', { token: hq })).body.data.find((b) => b.id === res.body.data.batch_id);
  assert.equal(listed.count, 1);
  const undo = await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: hq });
  assert.deepEqual(undo.body.data, { restored: 1, kept: 0 });
  [row] = await sql`SELECT phone_number, contract_end_date_gregorian::text AS g, contract_end_date_hijri AS h FROM employees WHERE id = ${EMP_A}`;
  assert.deepEqual({ ...row }, { phone_number: PHONE, g: null, h: null });
  assert.equal((await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: hq })).status, 409);
});

test('undo leaves a value alone when somebody changed it afterwards', async () => {
  const res = await send([update({ phone_number: { old: PHONE, new: '0557776655' } })]);
  await sql`UPDATE employees SET phone_number = '0501112223' WHERE id = ${EMP_A}`;
  const undo = await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: hq });
  assert.deepEqual(undo.body.data, { restored: 0, kept: 1 });
  const [row] = await sql`SELECT phone_number FROM employees WHERE id = ${EMP_A}`;
  assert.equal(row.phone_number, '0501112223');
  await sql`UPDATE employees SET phone_number = ${PHONE} WHERE id = ${EMP_A}`;
});

test('wrong person, stale value, bad value and forbidden fields are refused', async () => {
  const cases = [
    update({ phone_number: { old: PHONE, new: '0557776655' } }, { id_number: ID_B }),
    update({ phone_number: { old: PHONE, new: '0557776655' } }, { id_number: '' }),
    update({ phone_number: { old: '0500000000', new: '0557776655' } }),
    update({ phone_number: { old: PHONE, new: '12345' } }),
    update({ bank_iban: { old: IBAN, new: 'SA0380000000608010167518' } }),
    update({ nationality: { old: 'السعودية', new: 'المريخ' } }),
    update({ contract_end_date_gregorian: { old: null, new: '2027-02-30' } }),
    update({ id_or_residency_number: { old: ID_A, new: '1000000008' } }),
    update({ status: { old: 'active', new: 'resigned' } }),
    update({ __proto__: { old: 1, new: 2 } }),
    update({}), { employee_id: 1e9, id_number: ID_A, changes: {} }, null,
  ];
  for (const c of cases) {
    const res = await send([c]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.updated, 0, JSON.stringify(c));
  }
  assert.equal((await send([])).status, 400);
  const [row] = await sql`SELECT phone_number, bank_iban, status FROM employees WHERE id = ${EMP_A}`;
  assert.deepEqual({ ...row }, { phone_number: PHONE, bank_iban: IBAN, status: 'active' });
});

test('a mistyped ID number is corrected from the file, by head office only, and can be undone', async () => {
  const right = '1970000301'; // passes the official check digit
  const typo = '1970004301'; // one digit away, and fails it
  await sql`UPDATE employees SET id_or_residency_number = ${typo}, employee_id_number = ${typo} WHERE id = ${EMP_A}`;
  const fix = (next, old = typo, extra = {}) => ({ employee_id: EMP_A, id_number: next, changes: { id_or_residency_number: { old, new: next }, ...extra } });
  try {
    const far = '1000000008';
    for (const bad of [fix(far), fix(right, ID_B), { ...fix(right), id_number: typo }, fix(`${right.slice(0, 9)}${(Number(right[9]) + 1) % 10}`)]) {
      assert.equal((await send([bad])).body.data.updated, 0, JSON.stringify(bad));
    }
    const hr = await makeHr('h_t5', { sections: { tools: 'edit', employees: 'edit' }, show: showAll }, [A.id]);
    assert.match((await send([fix(right)], hr.token)).body.data.results[0].message, /للمقر الرئيسي/);

    await sql`UPDATE employees SET id_or_residency_number = ${right} WHERE id = ${EMP_B}`;
    assert.match((await send([fix(right)])).body.data.results[0].message, /موظف آخر/);
    await sql`UPDATE employees SET id_or_residency_number = ${ID_B} WHERE id = ${EMP_B}`;

    const res = await send([fix(right, typo, { phone_number: { old: PHONE, new: '0557776655' } })]);
    assert.equal(res.body.data.updated, 1, JSON.stringify(res.body));
    const read = async () => ({ ...(await sql`SELECT id_or_residency_number AS i, employee_id_number AS e, phone_number AS p FROM employees WHERE id = ${EMP_A}`)[0] });
    assert.deepEqual(await read(), { i: right, e: right, p: '0557776655' });
    assert.deepEqual((await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: hq })).body.data, { restored: 1, kept: 0 });
    assert.deepEqual(await read(), { i: typo, e: typo, p: PHONE });
  } finally {
    await sql`UPDATE employees SET id_or_residency_number = ${ID_B} WHERE id = ${EMP_B}`;
    await sql`UPDATE employees SET id_or_residency_number = ${ID_A}, employee_id_number = ${ID_A}, phone_number = ${PHONE} WHERE id = ${EMP_A}`;
  }
});

test('a full name from the file is stored in its four parts and can be undone', async () => {
  const read = async () => ({ ...(await sql`SELECT first_name, second_name, third_name, fourth_name FROM employees WHERE id = ${EMP_A}`)[0] });
  const start = await read();
  const old = Object.values(start).filter(Boolean).join(' ');
  assert.equal((await send([update({ full_name: { old: 'اسم آخر', new: 'عبد الله محمد سالم الغامدي' } })])).body.data.updated, 0, 'stale');
  assert.equal((await send([update({ full_name: { old, new: 'سالم الغامدي' } })])).body.data.updated, 0, 'too short');
  assert.equal((await send([update({ full_name: { old, new: 'علي <b>محمد</b> سالم الغامدي' } })])).body.data.updated, 0);
  const res = await send([update({ full_name: { old, new: 'عبد الله محمد سالم آل سعد الغامدي' } })]);
  assert.equal(res.body.data.updated, 1, JSON.stringify(res.body));
  assert.deepEqual(await read(), { first_name: 'عبد الله', second_name: 'محمد', third_name: 'سالم', fourth_name: 'آل سعد الغامدي' });
  await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: hq });
  assert.deepEqual(await read(), start);
});

test('the archive list needs the archive section', async () => {
  const no = await makeHr('h_t6', { sections: { tools: 'view', employees: 'view' }, show: showAll }, [A.id]);
  assert.equal((await api('/api/tools/system-rows?source=employees&status=all', { token: no.token })).status, 403);
  assert.equal((await api('/api/tools/system-rows?source=employees', { token: no.token })).status, 200);
});

test('HR managers: updates need the employees section, visible IDs and their own branch', async () => {
  const change = { phone_number: { old: PHONE, new: '0557776655' } };
  const viewOnly = await makeHr('h_t1', { sections: { tools: 'edit', employees: 'view' }, show: showAll }, [A.id]);
  assert.equal((await send([update(change)], viewOnly.token)).status, 403);
  const noIds = await makeHr('h_t2', { sections: { tools: 'edit', employees: 'edit' }, show: { contact: true } }, [A.id]);
  assert.equal((await send([update(change)], noIds.token)).status, 403);
  const noPhones = await makeHr('h_t3', { sections: { tools: 'edit', employees: 'edit' }, show: { identity: true } }, [A.id]);
  assert.equal((await send([update(change)], noPhones.token)).body.data.updated, 0);
  const good = await makeHr('h_t4', { sections: { tools: 'edit', employees: 'edit' }, show: { identity: true, contact: true } }, [A.id]);
  const res = await send([update(change), update(change, { employee_id: EMP_B, id_number: ID_B })], good.token);
  assert.equal(res.body.data.updated, 1);
  assert.match(res.body.data.results.find((r) => r.employee_id === EMP_B).message, /خارج الفروع/);
  assert.equal((await api('/api/tools/system-rows?source=beneficiaries', { token: good.token })).status, 403);
  assert.equal((await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: noPhones.token })).status, 404, 'another account cannot undo it');
  assert.equal((await api(`/api/tools/updates/${res.body.data.batch_id}/undo`, { method: 'POST', token: good.token })).status, 200);
});
