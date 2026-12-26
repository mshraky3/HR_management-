/**
 * HR manager accounts (role `hr_manager`): what each one may open, change and see.
 *
 * The headquarters account (role `main_manager`) creates them and stores a permission set in users.permissions:
 *   { all_branches, can_export, sections: { employees: 'view' | 'edit', ... }, show: { contact: true, ... } }
 * Branches (when all_branches is false) are rows of user_branch_assignments.
 *
 * Everything here is DENY BY DEFAULT:
 *   - a missing or unknown section, level or flag means "no";
 *   - a request that matches no line of ROUTES is refused, so a new route is closed to these accounts until
 *     somebody adds it here on purpose;
 *   - an account limited to some branches may only use lines that say how the branch limit is applied (`limit`).
 *
 * The gate itself is middleware/hrGate.js. The same section keys drive the menu in react-app/src/ui/nav.config.js.
 */

/** Pages the headquarters can open for an HR manager. `limited: false` = only for accounts that see every branch. */
export const SECTIONS = [
  { key: 'employees', label: 'الموظفون', hint: 'القائمة وملف الموظف والنقل وإنهاء الخدمة', edit: true },
  { key: 'employee_documents', label: 'مستندات الموظفين', hint: 'صور الهوية والعقود وخطابات الآيبان', edit: true },
  { key: 'expiry', label: 'التواريخ المنتهية', hint: 'انتهاء الهويات والعقود والمستندات', edit: true },
  { key: 'statistics', label: 'إحصائيات الموظفين', hint: 'أعداد ونسب', edit: false },
  { key: 'archive', label: 'الأرشيف', hint: 'من انتهت خدمتهم', edit: true },
  { key: 'branch_documents', label: 'مستندات الفروع', hint: 'التراخيص والإنجازات والشراكات', edit: true },
  { key: 'branch_statistics', label: 'إحصائيات الفروع', hint: 'مقارنة الفروع', edit: false },
  { key: 'buses', label: 'الباصات', hint: 'الباصات والسائقون والطلاب المنقولون', edit: true },
  { key: 'beneficiaries', label: 'المستفيدون', hint: 'بيانات الطلاب وأولياء الأمور', edit: true, sensitive: true },
  { key: 'referrals', label: 'استقطاب المستفيدين', hint: 'طلبات الأسر وبطاقات الموظفين', edit: true, sensitive: true },
  { key: 'payroll', label: 'مسيرات الرواتب', hint: 'الغياب الشهري', edit: true },
  { key: 'certificates', label: 'ملف موظف والشهادات', hint: 'إصدار ملفات وشهادات وتعاريف', edit: false },
  { key: 'letters', label: 'خطابات الخبرة', hint: 'التعديل يشمل اعتماد الخطاب بالختم والتوقيع', edit: true },
  { key: 'reports', label: 'التقارير', hint: 'تقارير PDF و Excel', edit: false },
  { key: 'requests', label: 'طلبات الفروع', hint: 'الاطلاع والرد', edit: true },
  { key: 'suggestions', label: 'الاقتراحات', hint: '', edit: true },
  { key: 'notifications', label: 'إشعار الفروع', hint: 'إرسال الإشعارات للفروع', edit: true, limited: false },
  { key: 'years', label: 'السنة الدراسية والمتابعة', hint: 'السنوات والفصول ومتابعة السنة الجديدة', edit: true, limited: false },
  { key: 'tools', label: 'الأدوات ومقارنة الملفات', hint: 'التعديل يسمح بتحديث بيانات النظام من الملف', edit: true },
];

/** Kinds of data that stay hidden everywhere unless the headquarters shows them. */
export const SENSITIVE = [
  { key: 'contact', label: 'أرقام الجوال والبريد والعنوان' },
  { key: 'identity', label: 'أرقام الهوية والإقامة والجواز' },
  { key: 'financial', label: 'الرواتب والآيبان' },
  { key: 'medical', label: 'البيانات الصحية للمستفيدين' },
];

const SECTION_BY_KEY = new Map(SECTIONS.map((s) => [s.key, s]));
export const MASK = '•••••';

/** Any input (request body, database JSON, garbage) -> a complete, valid permission set. */
export function normalizePermissions(input) {
  let raw = input;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
  raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const allBranches = raw.all_branches === true;
  const sections = {};
  for (const s of SECTIONS) {
    const level = raw.sections?.[s.key];
    if (level !== 'view' && level !== 'edit') continue;
    if (s.limited === false && !allBranches) continue;
    sections[s.key] = level === 'edit' && s.edit ? 'edit' : 'view';
  }
  const show = {};
  for (const s of SENSITIVE) show[s.key] = raw.show?.[s.key] === true;
  return { all_branches: allBranches, can_export: raw.can_export === true, sections, show };
}

export function hasSection(permissions, section, level = 'view') {
  const have = permissions?.sections?.[section];
  return level === 'edit' ? have === 'edit' : have === 'view' || have === 'edit';
}

// --- which requests are allowed ----------------------------------------------------------------------------
//
// [methods, path, section, level, options]
//   path      `:id` style parts match digits only, `:any` matches one path segment
//   section   null = any HR manager account
//   limit     how a branch-limited account is kept inside its branches; missing = the line is closed to it:
//             'scoped'       the handler filters by req.scope (checked line by line, see test/hr-permissions.test.js)
//             'rows'         the answer's rows carry a branch and are filtered on the way out (rowKeys)
//             'body'         the request must name branches or employees (those ids are checked on every line)
//             { ref, param } the record in the URL belongs to a branch; looked up before the handler runs
//   file      a download: needs can_export
//   unmasked  the answer only repeats what the account itself uploaded
//   keepBody  the handler reads masked values itself
//   reveals   kinds of hidden data the file contains; refused while any of them is hidden from the account
const ref = (kind, param = 'id') => ({ ref: kind, param });

const ROUTES = [
  // every HR manager
  ['GET', '/auth/me', null, 'view', { limit: 'scoped', raw: true }],
  ['PUT', '/auth/change-password', null, 'view', { limit: 'scoped', raw: true }],
  ['GET', '/branches', null, 'view', { limit: 'rows', rowKeys: ['id'] }],
  ['GET', '/branches/:id', null, 'view', { limit: ref('branch') }],
  ['GET', '/terms', null, 'view', { limit: 'scoped' }],
  ['GET', '/terms/current/:any', null, 'view', { limit: 'scoped' }],
  ['GET', '/terms/:id', null, 'view', { limit: 'scoped' }],
  ['GET', '/academic-years', null, 'view', { limit: 'scoped' }],
  ['GET', '/academic-years/:id', null, 'view', { limit: 'scoped' }],
  ['GET', '/academic-years/current/:any', null, 'view', { limit: 'scoped' }],
  ['POST', '/utils/convert-date', null, 'view', { limit: 'scoped' }],

  // employees
  ['GET', '/employees', 'employees', 'view', { limit: 'scoped' }],
  ['GET', '/employees/paginated', 'employees', 'view', { limit: 'scoped' }],
  ['GET', '/employees/left', 'employees', 'view', { limit: 'scoped' }],
  ['GET', '/employees/missing-required-data', 'employees', 'view', { limit: 'scoped' }],
  ['POST', '/employees/missing-required-data', 'employees', 'edit', {}],
  ['GET', '/employees/year-review/status', 'employees', 'view', { limit: 'scoped' }],
  ['GET', '/employees/year-review/candidates', 'employees', 'view', { limit: 'scoped' }],
  ['GET', '/employees/year-review/overview', 'employees', 'view', { limit: 'rows' }],
  ['POST', '/employees/year-review/decide', 'employees', 'edit', { limit: 'scoped' }],
  ['POST', '/employees/year-review/mark-reviewed', 'employees', 'edit', { limit: 'scoped' }],
  ['POST DELETE', '/employees/year-review/confirm', 'employees', 'edit', { limit: 'scoped' }],
  ['POST', '/employees/check-duplicate', 'employees', 'edit', { limit: 'scoped' }],
  ['POST', '/employees/link-to-branch', 'employees', 'edit', { limit: 'body' }],
  ['POST', '/employees', 'employees', 'edit', { limit: 'scoped' }],
  ['POST', '/employees/bulk/archive', 'employees', 'edit', { limit: 'body' }],
  ['POST', '/employees/bulk/transfer', 'employees', 'edit', { limit: 'body' }],
  ['GET', '/employees/:id', 'employees', 'view', { limit: ref('employee') }],
  ['GET', '/employees/:id/missing-data', 'employees', 'view', { limit: ref('employee') }],
  ['GET', '/employees/:id/history', 'employees', 'view', { limit: ref('employee') }],
  ['GET', '/employees/:id/notes', 'employees', 'view', { limit: ref('employee') }],
  ['GET', '/employees/:id/branches', 'employees', 'view', { limit: ref('employee') }],
  ['GET', '/employees/:id/documents', 'employee_documents', 'view', { limit: ref('employee') }],
  ['PUT DELETE', '/employees/:id', 'employees', 'edit', { limit: ref('employeeHome') }],
  ['PUT', '/employees/:id/status', 'employees', 'edit', { limit: ref('employeeHome') }],
  ['PUT', '/employees/:id/transfer', 'employees', 'edit', { limit: ref('employeeHome') }],
  ['POST', '/employees/:id/offboard', 'employees', 'edit', { limit: ref('employeeHome') }],
  ['POST', '/employees/:id/notes', 'employees', 'edit', { limit: ref('employee') }],
  ['POST', '/employees/:id/update-completion-status', 'employees', 'view', { limit: ref('employee') }],
  ['DELETE', '/employees/:id/branches/:branchId', 'employees', 'edit', { limit: ref('employeeHome') }],
  ['GET', '/employee-import/template', 'employees', 'edit', { limit: 'scoped' }],
  ['POST', '/employee-import/preview', 'employees', 'edit', { limit: 'scoped', unmasked: true }],
  ['POST', '/employee-import/commit', 'employees', 'edit', { limit: 'body', unmasked: true, keepBody: true }],

  // employee documents (the files themselves; `documents.js` checks the employee's branch in every handler)
  ['GET', '/documents', 'employee_documents', 'view', { limit: 'scoped' }],
  ['GET', '/documents/:id', 'employee_documents', 'view', { limit: ref('document') }],
  ['GET', '/documents/:id/preview', 'employee_documents', 'view', { limit: ref('document') }],
  ['GET', '/documents/:id/download', 'employee_documents', 'view', { limit: ref('document'), file: true, onScreen: true }],
  ['POST', '/documents', 'employee_documents', 'edit', { limit: 'scoped' }],
  ['POST', '/documents/upload-url', 'employee_documents', 'edit', { limit: 'scoped' }],
  ['PUT DELETE', '/documents/:id', 'employee_documents', 'edit', { limit: ref('document') }],
  ['POST', '/documents/:id/verify', 'employee_documents', 'edit', { limit: ref('document') }],

  // expiry dates
  ['GET', '/employee-expiry/summary', 'expiry', 'view', { limit: 'scoped' }],
  ['GET', '/employee-expiry/list', 'expiry', 'view', { limit: 'scoped' }],
  ['GET', '/employee-expiry/export', 'expiry', 'view', { limit: 'scoped', file: true, reveals: ['identity'] }],
  ['PUT', '/employee-expiry/update-date', 'expiry', 'edit', { limit: 'body' }],
  ['POST', '/employee-expiry/request-update-task', 'expiry', 'edit', {}],
  ['POST', '/employee-expiry/notify-branches', 'expiry', 'edit', {}],

  // statistics
  ['GET', '/employees/statistics', 'statistics', 'view', { limit: 'scoped' }],
  ['POST', '/employees/statistics/generate-pdf', 'statistics', 'view', { file: true, reveals: ['financial'] }],
  ['GET', '/branch-statistics', 'branch_statistics', 'view', { limit: 'scoped' }],
  ['POST', '/branch-statistics/performance-report', 'branch_statistics', 'view', { file: true }],

  // archive (permanent deletion stays with the headquarters)
  ['GET', '/archive', 'archive', 'view', { limit: 'scoped' }],
  ['GET', '/archive/statistics', 'archive', 'view', {}],
  ['GET', '/archive/export', 'archive', 'view', { limit: 'scoped', file: true, reveals: ['identity', 'contact', 'financial'] }],
  ['GET', '/archive/branch-documents/all', 'branch_documents', 'view', { limit: 'scoped' }],
  ['GET', '/archive/employee-documents/all', 'employee_documents', 'view', { limit: 'scoped' }],
  ['GET', '/archive/:id', 'archive', 'view', { limit: ref('employee') }],
  ['PUT', '/archive/:id/status', 'archive', 'edit', { limit: ref('employeeHome') }],
  ['POST', '/archive/:id/restore', 'archive', 'edit', { limit: ref('employeeHome') }],

  // branch documents, achievements, partnerships
  ['GET', '/branch-documents', 'branch_documents', 'view', { limit: 'scoped' }],
  ['GET', '/branch-documents/:id', 'branch_documents', 'view', { limit: ref('branchDocument') }],
  ['GET', '/branch-documents/:id/preview', 'branch_documents', 'view', { limit: ref('branchDocument') }],
  ['GET', '/branch-documents/:id/download', 'branch_documents', 'view', { limit: ref('branchDocument'), file: true, onScreen: true }],
  ['POST', '/branch-documents', 'branch_documents', 'edit', { limit: 'scoped' }],
  ['POST', '/branch-documents/upload-url', 'branch_documents', 'edit', { limit: 'scoped' }],
  ['PUT DELETE', '/branch-documents/:id', 'branch_documents', 'edit', { limit: ref('branchDocument') }],
  ['POST', '/branch-documents/:id/verify', 'branch_documents', 'edit', { limit: ref('branchDocument') }],
  ['POST', '/branch-documents/generate-pdf-by-type', 'branch_documents', 'view', { file: true }],
  ['POST', '/branch-documents/generate-pdf-by-branch', 'branch_documents', 'view', { file: true }],
  ['POST', '/branch-documents/generate-pdf-stats', 'branch_documents', 'view', { file: true }],
  ['POST', '/branch-documents/generate-pdf-documents', 'branch_documents', 'view', { file: true }],
  ...['/branch-achievements', '/branch-partnerships'].flatMap((base) => [
    ['GET', base, 'branch_documents', 'view', { limit: 'scoped' }],
    ['GET', `${base}/:id`, 'branch_documents', 'view', { limit: 'scoped' }],
    ['GET', `${base}/:id/download`, 'branch_documents', 'view', { limit: 'scoped', file: true, onScreen: true }],
    ['POST', base, 'branch_documents', 'edit', { limit: 'scoped' }],
    ['POST', `${base}/upload-url`, 'branch_documents', 'edit', { limit: 'scoped' }],
    ['PUT DELETE', `${base}/:id`, 'branch_documents', 'edit', { limit: 'scoped' }],
  ]),

  // buses
  ['GET', '/bus-transportation', 'buses', 'view', { limit: 'scoped' }],
  ['GET', '/bus-transportation/:id', 'buses', 'view', { limit: ref('bus') }],
  ['GET', '/bus-transportation/:id/students', 'buses', 'view', { limit: ref('bus') }],
  ['POST', '/bus-transportation', 'buses', 'edit', { limit: 'body' }],
  ['POST', '/bus-transportation/carry-over', 'buses', 'edit', { limit: 'body' }],
  ['PUT DELETE', '/bus-transportation/:id', 'buses', 'edit', { limit: ref('bus') }],
  ...['registration', 'registration/upload', 'driver-license', 'driver-license/upload', 'lease-contract/upload',
    'license-plates', 'details', 'students'].map((p) => (
    ['POST', `/bus-transportation/:id/${p}`, 'buses', 'edit', { limit: ref('bus') }])),
  ['PUT DELETE', '/bus-transportation/:id/license-plates/:plateId', 'buses', 'edit', { limit: ref('bus') }],
  ['PUT DELETE', '/bus-transportation/:id/students/:studentId', 'buses', 'edit', { limit: ref('bus') }],
  ['POST', '/bus-transportation/generate-pdf', 'buses', 'view', { limit: 'scoped', file: true, reveals: ['contact', 'identity'] }],
  ['POST', '/bus-transportation-report/generate-pdf', 'buses', 'view', { limit: 'scoped', file: true, reveals: ['contact', 'identity'] }],
  ['POST', '/bus-transportation-report/driver-licenses', 'buses', 'view', { limit: 'scoped', file: true, reveals: ['contact', 'identity'] }],
  ['POST', '/students-report/generate-pdf', 'buses', 'view', { limit: 'scoped', file: true, reveals: ['contact', 'identity'] }],

  // beneficiaries
  ['GET', '/beneficiaries', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/archive', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/stats', 'beneficiaries', 'view', {}],
  ['GET', '/beneficiaries/stats/branch', 'beneficiaries', 'view', { limit: 'body' }],
  ['GET', '/beneficiaries/submission-status', 'beneficiaries', 'view', { limit: 'rows' }],
  ['GET', '/beneficiaries/terms', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/active-term', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/branch-count', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/export', 'beneficiaries', 'view', { file: true, reveals: ['contact', 'identity', 'medical'] }],
  ['GET', '/beneficiaries/staffing-requirements', 'beneficiaries', 'view', {}],
  ['GET', '/beneficiaries/rollover/overview', 'beneficiaries', 'view', { limit: 'rows' }],
  ...['status', 'candidates', 'unreviewed'].map((p) => (
    ['GET', `/beneficiaries/rollover/${p}`, 'beneficiaries', 'view', { limit: 'scoped' }])),
  ...['start', 'decide', 'mark-reviewed', 'assign-bus', 'confirm'].map((p) => (
    ['POST', `/beneficiaries/rollover/${p}`, 'beneficiaries', 'edit', { limit: 'scoped' }])),
  ['DELETE', '/beneficiaries/rollover/confirm', 'beneficiaries', 'edit', { limit: 'scoped' }],
  ['GET', '/beneficiaries/bus-students', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/available-buses', 'beneficiaries', 'view', { limit: 'scoped' }],
  ['GET', '/beneficiaries/:id', 'beneficiaries', 'view', { limit: ref('beneficiary') }],
  ['POST', '/beneficiaries', 'beneficiaries', 'edit', { limit: 'scoped' }],
  ['PUT DELETE', '/beneficiaries/:id', 'beneficiaries', 'edit', { limit: ref('beneficiary') }],
  ['POST', '/beneficiaries/:id/assign-bus', 'beneficiaries', 'edit', { limit: ref('beneficiary') }],
  ['POST', '/beneficiaries/copy-from-term', 'beneficiaries', 'edit', { limit: 'body' }],
  ['POST', '/beneficiaries/archive/:id', 'beneficiaries', 'edit', {}],

  // families' requests and employee cards: a request belongs to the wanted centre and to the employee's centre
  ['GET', '/referrals/leads', 'referrals', 'view', { limit: 'rows', rowKeys: ['preferred_branch_id', 'referrer_branch_id'] }],
  ['GET', '/referrals/new-count', 'referrals', 'view', {}],
  ['GET', '/referrals/leaderboard', 'referrals', 'view', {}],
  ['GET', '/referrals/cards', 'referrals', 'view', { limit: 'rows' }],
  ['PATCH', '/referrals/leads/:id', 'referrals', 'edit', { limit: ref('lead') }],
  ['POST', '/referrals/cards/:employeeId/sent', 'referrals', 'edit', { limit: ref('employee', 'employeeId') }],
  ['GET', '/referrals/export', 'referrals', 'view', { file: true, reveals: ['contact', 'identity', 'medical'] }],

  // payroll absences
  ['GET', '/payroll-absences/admin/cycles', 'payroll', 'view', { limit: 'scoped' }],
  ['GET', '/payroll-absences/admin/cycles/:id/branches', 'payroll', 'view', { limit: 'rows' }],
  ['GET', '/payroll-absences/admin/cycles/:id/branches/:branchId/entries', 'payroll', 'view', { limit: ref('branch', 'branchId') }],
  ['POST', '/payroll-absences/admin/reopen', 'payroll', 'edit', { limit: 'body' }],
  ['POST', '/payroll-absences/admin/reset', 'payroll', 'edit', {}],
  ['POST', '/payroll-absences/admin/close', 'payroll', 'edit', { limit: 'body' }],
  ['POST', '/payroll-absences/admin/export', 'payroll', 'view', { limit: 'body', file: true, reveals: ['identity'] }],
  ['POST', '/branch-documents/generate-payroll-report', 'payroll', 'view', { file: true, reveals: ['identity', 'financial'] }],

  // files about one employee: they print the whole record, so nothing in it may be hidden from the account
  ['POST', '/employee-file/generate', 'certificates', 'view', { limit: 'body', file: true, reveals: ['contact', 'identity', 'financial'] }],
  ['POST', '/employee-file/generate-single/:employeeId', 'certificates', 'view', { limit: ref('employee', 'employeeId'), file: true, reveals: ['contact', 'identity', 'financial'] }],
  ['POST', '/employees/certificates/generate', 'certificates', 'view', { limit: 'body', file: true, reveals: ['identity', 'financial'] }],

  // experience letters
  ['GET', '/experience-letters', 'letters', 'view', { limit: 'rows' }],
  ['GET', '/experience-letters/jobs', 'letters', 'view', { limit: 'scoped' }],
  ['GET', '/experience-letters/pending-count', 'letters', 'view', {}],
  ['POST', '/experience-letters', 'letters', 'edit', { limit: 'body', reveals: ['identity'] }],
  ['PUT DELETE', '/experience-letters/:id', 'letters', 'edit', { limit: ref('letter'), reveals: ['identity'] }],
  ['POST', '/experience-letters/:id/approve', 'letters', 'edit', { limit: ref('letter'), reveals: ['identity'] }],
  ['POST', '/experience-letters/:id/reject', 'letters', 'edit', { limit: ref('letter') }],
  ['GET', '/experience-letters/:id/pdf', 'letters', 'view', { limit: ref('letter'), file: true, reveals: ['identity'] }],

  // reports: the chosen columns are checked against the hidden kinds (hiddenReportFields)
  ['POST', '/reports/generate', 'reports', 'view', { limit: 'scoped', file: true, reportFields: true }],

  // communication
  ['GET', '/requests', 'requests', 'view', { limit: 'rows' }],
  ['GET', '/requests/:id', 'requests', 'view', { limit: ref('request') }],
  ['PUT', '/requests/:id/respond', 'requests', 'edit', { limit: ref('request') }],
  ['DELETE', '/requests/:id', 'requests', 'edit', { limit: ref('request') }],
  ['GET', '/suggestions', 'suggestions', 'view', { limit: 'rows' }],
  ['GET', '/suggestions/options', 'suggestions', 'view', { limit: 'scoped' }],
  ['GET', '/suggestions/stats', 'suggestions', 'view', {}],
  ['GET', '/suggestions/:id', 'suggestions', 'view', { limit: ref('suggestion') }],
  ['PUT DELETE', '/suggestions/:id', 'suggestions', 'edit', { limit: ref('suggestion') }],
  ['GET', '/notifications', 'notifications', 'view', {}],
  ['GET', '/notifications/:id', 'notifications', 'view', {}],
  ['POST', '/notifications', 'notifications', 'edit', {}],
  ['PUT DELETE', '/notifications/:id', 'notifications', 'edit', {}],
  ['PATCH', '/notifications/:id/toggle-active', 'notifications', 'edit', {}],

  // academic years, terms and the new-year follow-up (never "end year": that stays with the headquarters)
  ['POST', '/terms', 'years', 'edit', {}],
  ['PUT DELETE', '/terms/:id', 'years', 'edit', {}],
  ['POST', '/academic-years', 'years', 'edit', {}],
  ['PUT', '/academic-years/:id', 'years', 'edit', {}],
  ['GET', '/year-cycle/compliance', 'years', 'view', {}],
  ['GET', '/year-cycle/end-year-preview', 'years', 'view', {}],
  ['PUT', '/year-cycle/deadline', 'years', 'edit', {}],
  ['POST', '/year-cycle/remind', 'years', 'edit', {}],
  ['GET', '/tasks/manual', 'years', 'view', {}],
  ['POST', '/tasks/manual', 'years', 'edit', {}],
  ['PUT', '/tasks/manual/:id/done', 'years', 'edit', {}],
  ['DELETE', '/tasks/manual/:id', 'years', 'edit', {}],

  // tools: comparing with system data needs that data's own section, checked inside routes/tools.js
  ['GET', '/tools/system-rows', 'tools', 'view', { limit: 'scoped' }],
  ['GET', '/tools/updates', 'tools', 'view', { limit: 'scoped' }],
  ['POST', '/tools/updates', 'tools', 'edit', { limit: 'scoped', keepBody: true }],
  ['POST', '/tools/updates/:id/undo', 'tools', 'edit', { limit: 'scoped' }],
];

const COMPILED = ROUTES.flatMap(([methods, path, section, level, options]) => {
  if (section !== null && !SECTION_BY_KEY.has(section)) throw new Error(`Unknown HR section: ${section}`);
  const names = [];
  const source = path.split('/').map((part) => {
    if (!part.startsWith(':')) return part;
    names.push(part.slice(1));
    return part === ':any' ? '([^/]+)' : '(\\d{1,10})';
  }).join('/');
  const regex = new RegExp(`^${source}$`, 'i');
  return methods.split(' ').map((method) => ({ method, regex, names, literal: !names.length, section, level, ...options }));
});

/** The rule for a request ("/employees/12"), or null when these accounts may not use it. */
export function findRule(method, path) {
  const verb = method === 'HEAD' ? 'GET' : method;
  const clean = path.replace(/\/+$/, '') || '/';
  let found = null;
  for (const rule of COMPILED) {
    if (rule.method !== verb) continue;
    const m = clean.match(rule.regex);
    if (!m) continue;
    if (!found || (rule.literal && !found.literal)) {
      found = { ...rule, params: Object.fromEntries(rule.names.map((n, i) => [n, m[i + 1]])) };
    }
  }
  return found;
}

// --- which values are hidden -------------------------------------------------------------------------------

const KIND_PATTERNS = [
  ['contact', /phone|mobile|whatsapp|(^|_)e?mail($|_)|contact_number|national_address|^address$/i],
  ['identity', /residency_number|civil_id|national_id|passport_number|(^|_)id_number$|identity_number|license_number|^driver_id/i],
  ['financial', /salar|allowance|iban|(^|_)bank(_|$)|(^|_)wages?($|_)|toppaid/i],
  ['medical', /^medical$|diagnos|disabilit|chronic|medication|allerg/i],
];
const SECRET_KEYS = new Set(['password', 'username', 'token_version', 'failed_attempts', 'locked_until', 'must_change_password']);
const FILE_KEYS = /^(r2_)?(file_path|file_url)$|^r2_url$|^blob_url$/i;

/** 'contact' | 'identity' | 'financial' | 'medical' | null for a field name. */
export function sensitiveKind(key) {
  for (const [kind, pattern] of KIND_PATTERNS) if (pattern.test(key)) return kind;
  return null;
}

const isHidden = (permissions, key) => {
  const kind = sensitiveKind(key);
  return Boolean(kind) && permissions.show[kind] !== true;
};

const emptied = (value, kind) => {
  if (value === null || value === undefined || value === '') return value;
  if (Array.isArray(value)) return [];
  if (typeof value === 'object') return {};
  return typeof value === 'string' && kind !== 'financial' ? MASK : null;
};

// Numbers written inside notes and messages ("جوال الأب 05...") are hidden as well.
const DIGIT = '[0-9\u0660-\u0669]';
const TEXT_PATTERNS = {
  contact: new RegExp(`(?<!${DIGIT})(?:(?:\\+|00)?(?:966|٩٦٦)[\\s-]?|[0٠])[5٥](?:[\\s-]?${DIGIT}){8}(?!${DIGIT})|[^\\s@<>]+@[^\\s@<>]+\\.[a-z]{2,}`, 'gi'),
  identity: new RegExp(`(?<!${DIGIT})[12١٢]${DIGIT}{9}(?!${DIGIT})`, 'g'),
  financial: /SA\d{2}(?:\s?[0-9A-Z]{4}){5}/gi,
};
function scrubText(text, permissions) {
  if (text.length < 8 || /^(https?:|data:)/i.test(text)) return text;
  let out = text;
  for (const [kind, pattern] of Object.entries(TEXT_PATTERNS)) if (!permissions.show[kind]) out = out.replace(pattern, MASK);
  return out;
}

/**
 * A copy of `value` without what the account may not see. Every object at every depth is checked by field
 * name, so a new endpoint cannot leak a phone number just because nobody remembered to filter it.
 * @param {number[]|null} branchIds keep only rows of these branches (null = no branch limit)
 */
export function filterForAccount(value, permissions, { branchIds = null, rowKeys = ['branch_id'] } = {}) {
  const allowed = branchIds ? new Set(branchIds.map(Number)) : null;
  const canSeeFiles = hasSection(permissions, 'employee_documents');

  const outsideBranches = (row) => {
    if (!allowed || !row || typeof row !== 'object' || Array.isArray(row)) return false;
    const present = rowKeys.filter((k) => row[k] !== undefined && row[k] !== null);
    if (!present.length) return rowKeys.some((k) => k in row); // a row that names no branch belongs to nobody here
    return !present.some((k) => allowed.has(Number(row[k])));
  };

  const walk = (v) => {
    if (typeof v === 'string') return scrubText(v, permissions);
    if (Array.isArray(v)) return v.filter((row) => !outsideBranches(row)).map(walk);
    if (!v || typeof v !== 'object' || v instanceof Date || Buffer.isBuffer(v)) return v;
    const out = {};
    // audit rows describe a change as { field: 'phone_number', old: .., new: .. }
    const named = typeof v.field === 'string' ? v.field : typeof v.field_name === 'string' ? v.field_name : null;
    const hiddenRow = named && isHidden(permissions, named);
    for (const [key, item] of Object.entries(v)) {
      if (SECRET_KEYS.has(key)) continue;
      if (hiddenRow && /old|new|value|from|to|before|after/i.test(key)) { out[key] = emptied(item, 'x'); continue; }
      if (!canSeeFiles && key === 'documents' && Array.isArray(item)) { out[key] = []; continue; }
      if (!canSeeFiles && 'employee_id' in v && FILE_KEYS.test(key)) { out[key] = null; continue; }
      out[key] = isHidden(permissions, key) ? emptied(item, sensitiveKind(key)) : walk(item);
    }
    return out;
  };
  return walk(value);
}

/**
 * An edit form shows hidden fields as masked or empty. Sending the form back must not overwrite the real
 * value, so those are dropped; a real new value typed by the account is kept.
 */
export function dropHiddenFromBody(body, permissions) {
  if (!body || typeof body !== 'object') return body;
  for (const key of Object.keys(body)) {
    const value = body[key];
    if (typeof value === 'string' && value.includes('•')) { delete body[key]; continue; }
    if (isHidden(permissions, key) && (value === null || value === undefined || value === '' || value === 0 || value === '0')) delete body[key];
    else if (value && typeof value === 'object') dropHiddenFromBody(value, permissions);
  }
  return body;
}

/** Labels of the hidden kinds a report's chosen columns would print. */
export function hiddenReportFields(fields, permissions) {
  const kinds = new Set((Array.isArray(fields) ? fields : []).filter((f) => isHidden(permissions, String(f))).map((f) => sensitiveKind(String(f))));
  return SENSITIVE.filter((s) => kinds.has(s.key)).map((s) => s.label);
}

export function hiddenKindLabels(kinds, permissions) {
  return SENSITIVE.filter((s) => kinds.includes(s.key) && !permissions.show[s.key]).map((s) => s.label);
}

export const __routes = COMPILED; // for the tests
