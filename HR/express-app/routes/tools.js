/**
 * /api/tools — the Tools page (file comparison). Head office, and HR managers who were given it.
 * The files themselves are compared in the browser and never reach the server.
 *   GET  /system-rows?source=employees|beneficiaries   the system's own list, as one side of a comparison
 *   POST /updates                                      apply the corrections the user ticked
 *   GET  /updates, POST /updates/:id/undo              what was applied, and putting it back
 */
import express from 'express';
import sql from '../config/database.js';
import { authenticate } from '../middleware/auth.js';
import { requireMainManager } from '../middleware/authorization.js';
import { limitedBranchIds } from '../middleware/hrGate.js';
import { getScopedBranchFilter } from '../utils/policyScope.js';
import { handleRouteError } from '../utils/routeErrorHandler.js';
import { healAndRetry } from '../database/criticalSchema.js';
import { actorFromReq } from '../services/auditService.js';
import { hasSection, SENSITIVE } from '../services/hrPermissions.js';
import { applyUpdates, undoBatch, MAX_UPDATES } from '../services/dataUpdateService.js';
import { getCurrentTermWithState } from '../services/termLifecycleService.js';

const router = express.Router();
router.use(authenticate);
router.use(requireMainManager);
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

const fail = (res, status, message) => res.status(status).json({ success: false, message });
/** HR managers need the section the data belongs to, not only the tools. */
const may = (req, section, level) => !req.user.hr || hasSection(req.user.hr.permissions, section, level);
const hiddenKinds = (req) => (req.user.hr ? SENSITIVE.filter((s) => !req.user.hr.permissions.show[s.key]).map((s) => s.key) : []);
const userIdOf = (req) => (req.user.existsInDb ? req.user.id : null);

router.get('/system-rows', async (req, res) => {
  try {
    const source = req.query.source;
    if (!['employees', 'beneficiaries'].includes(source)) return fail(res, 400, 'اختر نوع البيانات');
    if (!may(req, source, 'view')) return fail(res, 403, 'هذه البيانات غير متاحة لحسابك');
    const branchIds = getScopedBranchFilter(req, { allowMultiple: true });
    const inBranches = branchIds ? sql`AND t.branch_id = ANY(${branchIds}::int[])` : sql``;

    if (source === 'employees') {
      const everyone = req.query.status === 'all';
      if (everyone && !may(req, 'archive', 'view')) return fail(res, 403, 'الأرشيف غير متاح لحسابك');
      const rows = await sql`
        SELECT t.id, concat_ws(' ', t.first_name, t.second_name, t.third_name, t.fourth_name) AS full_name,
               t.id_or_residency_number, t.phone_number, t.email, t.nationality, t.gender, t.job_title, t.occupation,
               b.branch_name, t.contract_type,
               t.date_of_birth_gregorian::text, t.id_expiry_date_gregorian::text, t.work_start_date_gregorian::text,
               t.contract_start_date_gregorian::text, t.contract_end_date_gregorian::text,
               t.base_salary::float8, t.housing_allowance::float8, t.transportation_allowance::float8,
               t.other_allowances::float8, t.total_salary::float8, t.bank_iban, t.bank_name, t.status
        FROM employees t JOIN branches b ON b.id = t.branch_id
        WHERE ${everyone ? sql`TRUE` : sql`(t.status IN ('active', 'pending') OR t.status IS NULL) AND b.is_active = true`} ${inBranches}
        ORDER BY b.branch_name, t.id`;
      return res.json({ success: true, data: rows });
    }

    const { term } = await getCurrentTermWithState('healthcare_center');
    if (!term) return res.json({ success: true, data: [] });
    const rows = await sql`
      SELECT t.id, t.beneficiary_name, t.beneficiary_number, t.civil_id, t.contact_number, t.gender, t.age,
             t.enrollment_period, t.free_student, b.branch_name
      FROM beneficiaries t JOIN branches b ON b.id = t.branch_id AND b.is_active = true
      WHERE t.term_id = ${term.id} AND t.is_archived = false ${inBranches}
      ORDER BY b.branch_name, t.sequence_number`;
    return res.json({ success: true, data: rows });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر تحميل بيانات النظام');
  }
});

router.post('/updates', async (req, res) => {
  try {
    if (!may(req, 'employees', 'edit')) return fail(res, 403, 'حسابك لا يسمح بتعديل بيانات الموظفين');
    const hidden = hiddenKinds(req);
    if (hidden.includes('identity')) return fail(res, 403, 'لا يمكن تحديث البيانات من ملف لأن أرقام الهوية مخفية عن حسابك');
    const updates = req.body?.updates;
    if (!Array.isArray(updates) || !updates.length) return fail(res, 400, 'لم يتم اختيار أي تعديل');
    if (updates.length > MAX_UPDATES) return fail(res, 400, `الحد الأقصى ${MAX_UPDATES} موظف في المرة الواحدة`);

    const branches = limitedBranchIds(req.user);
    let accepted = updates;
    let refused = [];
    if (branches) {
      const ids = updates.map((u) => Number(u?.employee_id)).filter(Number.isInteger);
      const mine = new Set((await sql`SELECT id FROM employees WHERE id = ANY(${ids}::int[]) AND branch_id = ANY(${branches}::int[])`).map((r) => r.id));
      accepted = updates.filter((u) => mine.has(Number(u?.employee_id)));
      refused = updates.filter((u) => !mine.has(Number(u?.employee_id)))
        .map((u) => ({ employee_id: Number(u?.employee_id) || null, ok: false, message: 'الموظف خارج الفروع المسموحة لحسابك' }));
    }
    const { batch_id: batchId, results } = await applyUpdates(accepted, {
      actor: actorFromReq(req), userId: userIdOf(req), sourceName: req.body?.source_name, hiddenKinds: hidden, mayEditIdentity: !req.user.hr,
    });
    const all = [...results, ...refused];
    return res.json({ success: true, data: { batch_id: batchId, updated: all.filter((r) => r.ok).length, results: all } });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر تحديث البيانات');
  }
});

/** Head office sees every run; an HR manager sees and undoes only their own. */
const ownOnly = (req) => (req.user.hr ? sql`AND created_by = ${req.user.id}` : sql``);

router.get('/updates', async (req, res) => {
  try {
    const rows = await healAndRetry(() => sql`
      SELECT id, created_by_name, source_name, jsonb_array_length(items) AS count, created_at, undone_at, undone_by_name
      FROM data_update_batches WHERE TRUE ${ownOnly(req)} ORDER BY id DESC LIMIT 30`);
    res.json({ success: true, data: rows });
  } catch (error) {
    handleRouteError(error, req, res, 'تعذر تحميل التحديثات السابقة');
  }
});

router.post('/updates/:id/undo', async (req, res) => {
  try {
    if (!may(req, 'employees', 'edit')) return fail(res, 403, 'حسابك لا يسمح بتعديل بيانات الموظفين');
    const id = /^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0;
    const [batch] = await sql`SELECT id, items, undone_at FROM data_update_batches WHERE id = ${id} ${ownOnly(req)}`;
    if (!batch) return fail(res, 404, 'التحديث غير موجود');
    const outcome = batch.undone_at ? null : await undoBatch(batch, { actor: actorFromReq(req), userId: userIdOf(req) });
    if (!outcome) return fail(res, 409, 'تم التراجع عن هذا التحديث من قبل');
    return res.json({ success: true, data: outcome });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر التراجع عن التحديث');
  }
});

export default router;
