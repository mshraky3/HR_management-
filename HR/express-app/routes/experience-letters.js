/**
 * /api/experience-letters  ("خطاب تعريف بالخبرة الوظيفية")
 *
 *  branch_manager: writes a letter for an employee of the branch -> pending. No PDF until approved.
 *  main_manager:   sees all, reads the unsigned PDF, approves or returns it; a letter they write is approved at once.
 * The stamp and signature are only ever put on the PDF of an APPROVED letter, and only the main manager
 * can upload them. An approved letter can no longer be edited.
 */
import express from 'express';
import sql from '../config/database.js';
import { authenticate } from '../middleware/auth.js';
import { requireManager, requireMainManager } from '../middleware/authorization.js';
import { uploadSingle } from '../middleware/upload.js';
import { Employee } from '../models/Employee.js';
import { Notification } from '../models/Notification.js';
import { employeeHasBranchAccess } from '../utils/employeeHelpers.js';
import { buildExperienceLetterPdf, riyadhDate } from '../utils/experienceLetterPdf.js';
import { JOB_DESCRIPTIONS, findJobDescription } from '../utils/jobDescriptions.js';
import { recordAudit, actorFromReq } from '../services/auditService.js';
import { healAndRetry } from '../database/criticalSchema.js';
import { handleRouteError } from '../utils/routeErrorHandler.js';
import { log } from '../utils/logger.js';

const router = express.Router();
router.use(authenticate);
router.use(requireManager);

const ASSET_KINDS = ['signature', 'stamp'];
const MAX_ASSET_BYTES = 1024 * 1024;
const MAX_TASKS = 30;
// eslint-disable-next-line no-control-regex
const UNWANTED_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;
const NO_ASSETS = 'ارفع صورة التوقيع وصورة الختم أولاً من صفحة خطابات الخبرة';

const isMain = (req) => req.user.role === 'main_manager';
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const toId = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null);
const actorName = (req) => String(req.user.full_name || req.user.username || '').slice(0, 255);

const clean = (value, max) => (typeof value === 'string' || typeof value === 'number'
  ? String(value).replace(UNWANTED_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max)
  : '');

const cleanDate = (value) => {
  const text = clean(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(text) ? text : '';
};

const REQUIRED = {
  full_name: 'الاسم', id_number: 'رقم الهوية', job_title: 'المسمى الوظيفي', employer: 'جهة العمل',
  actual_job: 'العمل الفعلي', work_start_date: 'تاريخ بداية العمل', hire_date: 'تاريخ التعيين',
  recipient: 'الجهة الموجه إليها', intro_text: 'نص الإفادة', closing_text: 'نص الختام',
};

/** The letter fields from the request body, or { error }. */
export function parseLetterData(body) {
  const input = body && typeof body === 'object' ? body : {};
  const data = {
    gender: input.gender === 'female' ? 'female' : 'male',
    full_name: clean(input.full_name, 150),
    id_number: clean(input.id_number, 30),
    id_source: clean(input.id_source, 60),
    job_title: clean(input.job_title, 100),
    employer: clean(input.employer, 150),
    actual_job: clean(input.actual_job, 100),
    work_start_date: cleanDate(input.work_start_date),
    hire_date: cleanDate(input.hire_date),
    end_date: cleanDate(input.end_date),
    recipient: clean(input.recipient, 150),
    intro_text: clean(input.intro_text, 700),
    closing_text: clean(input.closing_text, 700),
    tasks: (Array.isArray(input.tasks) ? input.tasks : []).map((t) => clean(t, 400)).filter(Boolean),
  };
  const missing = Object.keys(REQUIRED).filter((k) => !data[k]).map((k) => REQUIRED[k]);
  if (missing.length) return { error: `بيانات ناقصة: ${missing.join('، ')}` };
  if (!data.tasks.length) return { error: 'أضف مهمة وظيفية واحدة على الأقل' };
  if (data.tasks.length > MAX_TASKS) return { error: `الحد الأقصى ${MAX_TASKS} مهمة` };
  if (data.end_date && data.end_date < data.work_start_date) return { error: 'تاريخ نهاية العمل قبل تاريخ البداية' };
  return { data };
}

const toClient = (row) => ({ ...row, data: JSON.parse(row.data) });

const findLetter = (id) => healAndRetry(async () => {
  const [row] = await sql`
    SELECT l.*, b.branch_name FROM experience_letters l
    JOIN branches b ON b.id = l.branch_id
    WHERE l.id = ${id} AND l.is_active = true`;
  return row || null;
});

/** The letter, if this user may see it; another branch's letter looks like a missing one. */
async function loadLetter(req, res) {
  const id = toId(req.params.id);
  const row = id ? await findLetter(id) : null;
  if (!row || (!isMain(req) && Number(row.branch_id) !== Number(req.user.branch_id))) {
    fail(res, 404, 'الخطاب غير موجود');
    return null;
  }
  return row;
}

async function loadAssets() {
  const rows = await healAndRetry(() => sql`SELECT kind, mime_type, content_base64 FROM experience_letter_assets`);
  const assets = Object.fromEntries(rows.map((r) => [r.kind, `data:${r.mime_type};base64,${r.content_base64}`]));
  return ASSET_KINDS.every((k) => assets[k]) ? assets : null;
}

/** In-app notice to the branch. A failure here never undoes the decision. */
async function notifyBranch(req, branchId, message) {
  try {
    await Notification.create({
      message,
      importance_level: 2,
      created_by: req.user.id,
      branch_ids: [Number(branchId)],
      expires_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    log.error('Experience letter: could not notify the branch', { error: error.message, branchId });
  }
}

const audit = (req, action, entityId, branchId = null) =>
  recordAudit({ entityType: 'experience_letter', entityId, action, actor: actorFromReq(req), branchId });

router.get('/jobs', (req, res) => res.json({
  success: true,
  data: JOB_DESCRIPTIONS,
  match: findJobDescription(String(req.query.title || ''))?.title || null,
}));

router.get('/', async (req, res) => {
  try {
    const branchId = isMain(req) ? null : Number(req.user.branch_id) || -1;
    const rows = await healAndRetry(() => sql`
      SELECT l.*, b.branch_name FROM experience_letters l
      JOIN branches b ON b.id = l.branch_id
      WHERE l.is_active = true ${branchId === null ? sql`` : sql`AND l.branch_id = ${branchId}`}
      ORDER BY (l.status = 'pending') DESC, l.updated_at DESC
      LIMIT 500`);
    res.json({ success: true, data: rows.map(toClient), has_assets: Boolean(await loadAssets()) });
  } catch (error) {
    handleRouteError(error, req, res, 'تعذر تحميل خطابات الخبرة');
  }
});

router.get('/pending-count', requireMainManager, async (req, res) => {
  try {
    const [row] = await healAndRetry(() => sql`
      SELECT COUNT(*)::int AS count FROM experience_letters WHERE status = 'pending' AND is_active = true`);
    res.json({ success: true, data: { count: row.count } });
  } catch (error) {
    handleRouteError(error, req, res, 'تعذر تحميل عدد الخطابات');
  }
});

router.put('/assets/:kind', requireMainManager, uploadSingle, async (req, res) => {
  try {
    const { kind } = req.params;
    if (!ASSET_KINDS.includes(kind)) return fail(res, 400, 'نوع الصورة غير معروف');
    const file = req.file;
    if (!file?.buffer?.length) return fail(res, 400, 'اختر ملف الصورة');
    if (file.buffer.length > MAX_ASSET_BYTES) return fail(res, 400, 'حجم الصورة يجب ألا يتجاوز 1 ميجابايت');
    const isPng = file.buffer.subarray(0, 4).toString('hex') === '89504e47';
    const isJpeg = file.buffer.subarray(0, 3).toString('hex') === 'ffd8ff';
    if (!isPng && !isJpeg) return fail(res, 400, 'الصورة يجب أن تكون PNG أو JPG');
    const mime = isPng ? 'image/png' : 'image/jpeg';
    await healAndRetry(() => sql`
      INSERT INTO experience_letter_assets (kind, mime_type, content_base64, updated_by_name, updated_at)
      VALUES (${kind}, ${mime}, ${file.buffer.toString('base64')}, ${actorName(req)}, NOW())
      ON CONFLICT (kind) DO UPDATE SET mime_type = EXCLUDED.mime_type, content_base64 = EXCLUDED.content_base64,
        updated_by_name = EXCLUDED.updated_by_name, updated_at = NOW()`);
    await audit(req, `asset_${kind}`, 0);
    return res.json({ success: true, has_assets: Boolean(await loadAssets()) });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر حفظ الصورة');
  }
});

router.post('/', async (req, res) => {
  try {
    const employeeId = toId(req.body?.employee_id);
    const employee = employeeId ? await Employee.findById(employeeId) : null;
    if (!employee || (!isMain(req) && !employeeHasBranchAccess(employee, req.user.branch_id))) {
      return fail(res, 404, 'الموظف غير موجود');
    }
    const branchId = isMain(req) ? employee.branch_id : req.user.branch_id;
    if (!branchId) return fail(res, 400, 'الموظف غير مرتبط بفرع');
    const { data, error } = parseLetterData(req.body?.data);
    if (error) return fail(res, 400, error);

    const approved = isMain(req);
    if (approved && !(await loadAssets())) return fail(res, 400, NO_ASSETS);

    // one open request per employee: a second try must not queue duplicates
    if (!approved) {
      const [open] = await healAndRetry(() => sql`
        SELECT id FROM experience_letters
        WHERE employee_id = ${employeeId} AND branch_id = ${branchId} AND status = 'pending' AND is_active = true`);
      if (open) return fail(res, 409, 'يوجد خطاب لهذا الموظف بانتظار الاعتماد، يمكنك تعديله من القائمة');
    }

    const [row] = await healAndRetry(() => sql`
      INSERT INTO experience_letters (employee_id, branch_id, status, data, created_by_role, created_by_name, decided_by_name, decided_at)
      VALUES (${employeeId}, ${branchId}, ${approved ? 'approved' : 'pending'}, ${JSON.stringify(data)}, ${req.user.role},
              ${actorName(req)}, ${approved ? actorName(req) : null}, ${approved ? new Date() : null})
      RETURNING *`);
    await audit(req, 'create', row.id, branchId);
    if (approved) await notifyBranch(req, branchId, `أصدرت الإدارة خطاب تعريف بالخبرة للموظف ${data.full_name}، ويمكن تحميله من صفحة خطابات الخبرة.`);
    return res.status(201).json({ success: true, data: toClient(row) });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر حفظ الخطاب');
  }
});

/** Edit a letter that is not approved yet; a returned one goes back to pending. */
router.put('/:id', async (req, res) => {
  try {
    const letter = await loadLetter(req, res);
    if (!letter) return undefined;
    const { data, error } = parseLetterData(req.body?.data);
    if (error) return fail(res, 400, error);
    const [row] = await sql`
      UPDATE experience_letters
      SET data = ${JSON.stringify(data)}, status = 'pending', rejection_note = NULL, decided_by_name = NULL, decided_at = NULL, updated_at = NOW()
      WHERE id = ${letter.id} AND status <> 'approved' AND is_active = true
      RETURNING *`;
    if (!row) return fail(res, 409, 'الخطاب معتمد ولا يمكن تعديله');
    await audit(req, 'update', row.id, row.branch_id);
    return res.json({ success: true, data: toClient(row) });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر تعديل الخطاب');
  }
});

/**
 * `version` is the updated_at the main manager was looking at: if the branch edited the letter
 * afterwards, the approval is refused so nothing unread gets stamped.
 */
router.post('/:id/approve', requireMainManager, async (req, res) => {
  try {
    const letter = await loadLetter(req, res);
    if (!letter) return undefined;
    if (!(await loadAssets())) return fail(res, 400, NO_ASSETS);
    const version = new Date(req.body?.version || '');
    if (Number.isNaN(version.getTime())) return fail(res, 400, 'أعد تحميل الصفحة ثم حاول مرة أخرى');
    const [row] = await sql`
      UPDATE experience_letters
      SET status = 'approved', decided_by_name = ${actorName(req)}, decided_at = NOW(), updated_at = NOW()
      WHERE id = ${letter.id} AND status = 'pending' AND is_active = true
        AND date_trunc('milliseconds', updated_at) = ${version}
      RETURNING *`;
    if (!row) return fail(res, 409, 'تغيّر الخطاب منذ فتحه، أعد تحميل الصفحة وراجعه');
    await audit(req, 'approve', row.id, row.branch_id);
    await notifyBranch(req, row.branch_id, `خطاب التعريف بالخبرة للموظف ${JSON.parse(row.data).full_name} معتمد من الإدارة وجاهز للتحميل من صفحة خطابات الخبرة.`);
    return res.json({ success: true, data: toClient(row) });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر اعتماد الخطاب');
  }
});

router.post('/:id/reject', requireMainManager, async (req, res) => {
  try {
    const letter = await loadLetter(req, res);
    if (!letter) return undefined;
    const note = clean(req.body?.note, 500);
    if (!note) return fail(res, 400, 'اكتب سبب الإعادة');
    const [row] = await sql`
      UPDATE experience_letters
      SET status = 'rejected', rejection_note = ${note}, decided_by_name = ${actorName(req)}, decided_at = NOW(), updated_at = NOW()
      WHERE id = ${letter.id} AND status = 'pending' AND is_active = true
      RETURNING *`;
    if (!row) return fail(res, 409, 'الخطاب ليس بانتظار الاعتماد');
    await audit(req, 'reject', row.id, row.branch_id);
    await notifyBranch(req, row.branch_id, `أعادت الإدارة خطاب التعريف بالخبرة للموظف ${JSON.parse(row.data).full_name} للتعديل. السبب: ${note}`);
    return res.json({ success: true, data: toClient(row) });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر إعادة الخطاب');
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const letter = await loadLetter(req, res);
    if (!letter) return undefined;
    if (!isMain(req) && letter.status === 'approved') return fail(res, 403, 'لا يمكن حذف خطاب معتمد');
    await sql`UPDATE experience_letters SET is_active = false, updated_at = NOW() WHERE id = ${letter.id}`;
    await audit(req, 'delete', letter.id, letter.branch_id);
    return res.json({ success: true });
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر حذف الخطاب');
  }
});

router.get('/:id/pdf', async (req, res) => {
  try {
    const letter = await loadLetter(req, res);
    if (!letter) return undefined;
    const approved = letter.status === 'approved';
    if (!approved && !isMain(req)) return fail(res, 403, 'يتاح تحميل الخطاب بعد اعتماد المدير الرئيسي');
    const assets = approved ? await loadAssets() : null;
    if (approved && !assets) return fail(res, 400, NO_ASSETS);
    const pdf = await buildExperienceLetterPdf(JSON.parse(letter.data), {
      number: letter.id,
      date: riyadhDate(approved ? new Date(letter.decided_at) : new Date()),
      assets,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="experience-letter-${letter.id}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(pdf);
  } catch (error) {
    return handleRouteError(error, req, res, 'تعذر إنشاء ملف الخطاب');
  }
});

export default router;
