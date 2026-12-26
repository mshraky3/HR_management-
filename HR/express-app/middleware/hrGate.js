/**
 * The gate for HR manager accounts (role `hr_manager`). Called by `authenticate`, so no protected route can
 * forget it. See services/hrPermissions.js for the rules.
 *
 * An account that passes is treated by the handlers as head office (`req.user.role = 'main_manager'`), with
 *   req.user.account_role = 'hr_manager'
 *   req.user.hr = { permissions, branchIds }   branchIds = null means every branch
 * Its scope (req.scope) stays limited to its branches, and every JSON answer passes through filterForAccount.
 */
import sql from '../config/database.js';
import { recordAudit, actorFromReq } from '../services/auditService.js';
import {
  dropHiddenFromBody, filterForAccount, findRule, hasSection, hiddenKindLabels, hiddenReportFields, normalizePermissions,
} from '../services/hrPermissions.js';

const DENIED = 'هذه الصفحة أو العملية غير متاحة لحسابك. يمكن للمقر الرئيسي تعديل صلاحياتك.';
const OUTSIDE = 'هذا السجل خارج الفروع المسموحة لحسابك.';

const BRANCH_KEYS = ['branch_id', 'branchId', 'branch_ids', 'branchIds', 'target_branch_id', 'targetBranchId', 'preferred_branch_id'];
const EMPLOYEE_KEYS = ['employee_id', 'employeeId', 'employee_ids', 'employeeIds'];

/** Branch ids of an account that is limited to some branches, or null (head office, all-branches HR, other roles). */
export const limitedBranchIds = (user) => (user?.account_role === 'hr_manager' ? user.hr?.branchIds ?? null : null);

/** Ids given under any of `keys` in the query and the JSON body. NaN stands for a value that is not an id. */
function idsFrom(req, keys) {
  const out = [];
  for (const source of [req.query, req.body]) {
    for (const key of keys) {
      const value = source?.[key];
      if (value === undefined || value === null || value === '') continue;
      for (const item of (Array.isArray(value) ? value : String(value).split(','))) {
        out.push(/^\d{1,9}$/.test(String(item).trim()) ? Number(item) : NaN);
      }
    }
  }
  return [...new Set(out)];
}

const employeeInBranches = (ids, branches, primaryOnly) => sql`
  SELECT e.id FROM employees e WHERE e.id = ANY(${ids}::int[]) AND (e.branch_id = ANY(${branches}::int[])
    ${primaryOnly ? sql`` : sql`OR EXISTS (SELECT 1 FROM employee_branches eb WHERE eb.employee_id = e.id AND eb.branch_id = ANY(${branches}::int[]))`})`;

const REFS = {
  branch: (id, branches) => (branches.includes(id) ? [1] : []),
  employee: (id, branches) => employeeInBranches([id], branches, false),
  employeeHome: (id, branches) => employeeInBranches([id], branches, true),
  document: async (id, branches) => {
    const [doc] = await sql`SELECT employee_id FROM employee_documents WHERE id = ${id}`;
    return doc ? employeeInBranches([doc.employee_id], branches, false) : [];
  },
  branchDocument: (id, branches) => sql`SELECT 1 FROM branch_documents WHERE id = ${id} AND branch_id = ANY(${branches}::int[])`,
  bus: (id, branches) => sql`SELECT 1 FROM bus_transportation WHERE id = ${id} AND branch_id = ANY(${branches}::int[])`,
  beneficiary: (id, branches) => sql`SELECT 1 FROM beneficiaries WHERE id = ${id} AND branch_id = ANY(${branches}::int[])`,
  letter: (id, branches) => sql`SELECT 1 FROM experience_letters WHERE id = ${id} AND branch_id = ANY(${branches}::int[])`,
  request: (id, branches) => sql`SELECT 1 FROM requests WHERE id = ${id} AND branch_id = ANY(${branches}::int[])`,
  suggestion: (id, branches) => sql`SELECT 1 FROM suggestions WHERE id = ${id} AND branch_id = ANY(${branches}::int[])`,
  lead: (id, branches) => sql`
    SELECT 1 FROM referral_leads WHERE id = ${id}
      AND (preferred_branch_id = ANY(${branches}::int[]) OR referrer_branch_id = ANY(${branches}::int[]))`,
};

/** Permissions and branches of one account, read fresh on every request so a change applies at once. */
export async function loadHrAccess(userId, storedPermissions) {
  const permissions = normalizePermissions(storedPermissions);
  if (permissions.all_branches) return { permissions, branchIds: null };
  const rows = await sql`
    SELECT uba.branch_id FROM user_branch_assignments uba JOIN branches b ON b.id = uba.branch_id AND b.is_active = true
    WHERE uba.user_id = ${userId}`;
  return { permissions, branchIds: rows.map((r) => r.branch_id) };
}

/** Returns null when a branch-limited request stays inside its branches, else the refusal message. */
async function branchProblem(req, rule, branches) {
  if (!rule.limit) return 'هذه العملية متاحة فقط للحسابات التي تشمل جميع الفروع.';
  if (!branches.length) return 'لم يتم تحديد فروع لحسابك بعد. تواصل مع المقر الرئيسي.';

  const branchIds = idsFrom(req, BRANCH_KEYS);
  if (branchIds.some((id) => !branches.includes(id))) return OUTSIDE;
  const employeeIds = idsFrom(req, EMPLOYEE_KEYS);
  if (employeeIds.some(Number.isNaN)) return OUTSIDE;
  if (employeeIds.length && (await employeeInBranches(employeeIds, branches, false)).length !== employeeIds.length) return OUTSIDE;

  if (rule.limit === 'body' && !branchIds.length && !employeeIds.length) return 'حدد الفرع أولاً.';
  if (rule.limit.ref) {
    const id = Number(rule.params[rule.limit.param]);
    if (!(await REFS[rule.limit.ref](id, branches)).length) return OUTSIDE;
  }
  return null;
}

/**
 * Checks the request and prepares req/res. Sends the 403 itself and returns false when it is not allowed.
 * @param {object} req with req.user already set from the users table (role 'hr_manager')
 */
export async function enforceHrAccess(req, res, storedPermissions) {
  const deny = (message, code = 'HR_FORBIDDEN') => { res.status(403).json({ success: false, code, message }); return false; };
  const path = req.originalUrl.split('?')[0].replace(/^\/api(?=\/|$)/i, '');
  const rule = findRule(req.method, path);
  if (!rule) return deny(DENIED);

  const { permissions, branchIds } = await loadHrAccess(req.user.id, storedPermissions);
  req.user.account_role = 'hr_manager';
  req.user.hr = { permissions, branchIds };
  if (rule.raw) return true; // the account's own profile and password

  if (rule.section && !hasSection(permissions, rule.section, rule.level)) return deny(DENIED);
  // ?view=1: the page shows a stored document on screen; saving files still needs the download right
  const onScreen = rule.onScreen && req.query?.view === '1';
  if (rule.file && !onScreen && !permissions.can_export) return deny('تنزيل الملفات غير مسموح لحسابك.');

  const hidden = rule.reveals ? hiddenKindLabels(rule.reveals, permissions) : [];
  if (rule.reportFields) {
    hidden.push(...hiddenReportFields(req.body?.selectedFields, permissions));
    if (req.body?.selectedDocuments?.length && !hasSection(permissions, 'employee_documents')) return deny(DENIED);
  }
  if (hidden.length) return deny(`هذا الملف يحتوي على بيانات مخفية عن حسابك: ${hidden.join('، ')}.`);

  if (branchIds) {
    const problem = await branchProblem(req, rule, branchIds);
    if (problem) return deny(problem);
  }

  if (!rule.keepBody && req.body && typeof req.body === 'object') dropHiddenFromBody(req.body, permissions);
  if (!rule.unmasked && !res.locals.hrFiltered) {
    res.locals.hrFiltered = true;
    const send = res.json.bind(res);
    res.json = (payload) => {
      // plain JSON first: dates become text and database rows become plain objects
      const plain = payload === undefined ? payload : JSON.parse(JSON.stringify(payload));
      return send(filterForAccount(plain, permissions, rule.limit === 'rows' ? { branchIds, rowKeys: rule.rowKeys } : {}));
    };
  }

  // the handlers' "head office" branch applies from here on
  req.user.role = 'main_manager';
  if (branchIds) req.user.assigned_branches = branchIds;

  if (rule.file) {
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      recordAudit({ entityType: 'account', entityId: req.user.id, action: 'download', actor: actorFromReq(req), changes: onScreen ? { path, view: true } : { path } });
    });
  }
  return true;
}
