/**
 * /api/referrals — head office (main_manager) only. Branch accounts never see these requests.
 *
 *   GET   /leads                 every request from families
 *   GET   /new-count             requests nobody has started on (sidebar badge)
 *   PATCH /leads/:id             follow-up status and note
 *   GET   /leaderboard           who brought the most children
 *   GET   /cards                 every active daycare centre employee with their card code
 *   POST  /cards/:employeeId/sent
 *   GET   /export                the requests as an Excel sheet
 */
import express from 'express';
import sql from '../config/database.js';
import { authenticate } from '../middleware/auth.js';
import { requireMainManager } from '../middleware/authorization.js';
import { recordAudit, actorFromReq } from '../services/auditService.js';
import { healAndRetry } from '../database/criticalSchema.js';
import { handleRouteError } from '../utils/routeErrorHandler.js';
import {
  LEAD_STATUSES, cleanText, listCards, listLeads, rankReferrers,
} from '../services/referralService.js';
import { CHOICES, TEXTS } from '../services/referralMedical.js';

const router = express.Router();
router.use(authenticate);
router.use(requireMainManager);
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const toId = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null);

router.get('/leads', async (req, res) => {
  try {
    res.json({ success: true, data: await healAndRetry(listLeads) });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تحميل الطلبات');
  }
});

router.get('/new-count', async (req, res) => {
  try {
    const [row] = await healAndRetry(() => sql`
      SELECT COUNT(*)::int AS count FROM referral_leads WHERE check_result = 'new' AND status = 'new'`);
    res.json({ success: true, data: { count: row.count } });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تحميل العدد');
  }
});

router.patch('/leads/:id', async (req, res) => {
  try {
    const id = toId(req.params.id);
    if (!id) return fail(res, 404, 'الطلب غير موجود');
    const hasStatus = req.body?.status !== undefined;
    const hasNote = req.body?.follow_up_note !== undefined;
    if (!hasStatus && !hasNote) return fail(res, 400, 'لا يوجد ما يتم تعديله');
    if (hasStatus && !LEAD_STATUSES.includes(req.body.status)) return fail(res, 400, 'حالة غير صحيحة');

    const changes = {
      ...(hasStatus && { status: req.body.status }),
      ...(hasNote && { follow_up_note: cleanText(req.body.follow_up_note, 1000) || null }),
      updated_by_name: String(req.user.username || '').slice(0, 255),
      updated_at: new Date(),
    };
    let row;
    try {
      [row] = await sql`UPDATE referral_leads SET ${sql(changes)} WHERE id = ${id} RETURNING *`;
    } catch (error) {
      // taking back "invalid" while another employee has since been credited with the same child
      if (error.code === '23505') return fail(res, 409, 'هذا الطفل محسوب الآن لطلب آخر');
      throw error;
    }
    if (!row) return fail(res, 404, 'الطلب غير موجود');
    await recordAudit({
      entityType: 'referral_lead', entityId: id, action: 'follow_up', actor: actorFromReq(req),
      changes: hasStatus ? { status: req.body.status } : null,
    });
    res.json({ success: true, data: row });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر حفظ المتابعة');
  }
});

router.get('/leaderboard', async (req, res) => {
  try {
    res.json({ success: true, data: rankReferrers(await healAndRetry(listLeads)) });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تحميل الترتيب');
  }
});

router.get('/cards', async (req, res) => {
  try {
    res.json({ success: true, data: await healAndRetry(() => listCards()) });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تحميل البطاقات');
  }
});

router.post('/cards/:employeeId/sent', async (req, res) => {
  try {
    const id = toId(req.params.employeeId);
    const rows = id ? await sql`UPDATE referral_cards SET sent_at = NOW() WHERE employee_id = ${id} RETURNING sent_at` : [];
    if (!rows.length) return fail(res, 404, 'البطاقة غير موجودة');
    res.json({ success: true, data: rows[0] });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تسجيل الإرسال');
  }
});

const STATUS_LABELS = {
  new: 'جديد', contacted: 'تم التواصل', in_progress: 'جاري التسجيل', not_interested: 'غير مهتم', invalid: 'بيانات غير صحيحة',
};
const CHECK_LABELS = { new: 'طفل جديد', already_registered: 'مسجل لدينا مسبقاً', already_submitted: 'سبق تقديمه' };
const SERVICE_LABELS = [
  ['speech_therapy', 'نطق وتخاطب'], ['physical_therapy', 'علاج طبيعي'], ['occupational_therapy', 'علاج وظيفي'],
  ['autism_therapy', 'توحد'], ['transport_service', 'نقل'],
];
const MEDICAL_LABELS = {
  severity: 'درجة الحالة', mobility: 'الحركة', speech: 'الكلام', epilepsy: 'نوبات صرع', medical_report: 'تقرير طبي',
  chronic_diseases: 'أمراض مزمنة', medications: 'الأدوية', allergies: 'الحساسية', previous_therapy: 'جلسات سابقة',
};
const MEDICAL_KEYS = [...Object.keys(CHOICES), ...Object.keys(TEXTS).filter((k) => k !== 'other_diagnosis')];
const diagnosisText = (medical) => (medical?.diagnoses || [])
  .map((d) => (d === 'أخرى' && medical.other_diagnosis ? medical.other_diagnosis : d)).join('، ');
/** A family's text must stay text in Excel, never become a formula. */
const cell = (value) => (/^[=+\-@\t\r]/.test(String(value ?? '')) ? `'${value}` : value ?? '');

router.get('/export', async (req, res) => {
  try {
    const leads = await healAndRetry(listLeads);
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('طلبات الأسر', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    const columns = [
      ['تاريخ الطلب', 14], ['اسم الطفل', 28], ['رقم الهوية', 14], ['العمر', 7], ['الجنس', 8],
      ['ولي الأمر', 26], ['الجوال', 14], ['المركز المطلوب', 24], ['الخدمات', 28], ['ملاحظة الأسرة', 30],
      ['الموظف صاحب البطاقة', 28], ['فرع الموظف', 24], ['التحقق', 18], ['المتابعة', 16],
      ['مسجل في النظام', 14], ['ملاحظة المتابعة', 30],
      ['التشخيص', 30], ...MEDICAL_KEYS.map((key) => [MEDICAL_LABELS[key], 18]),
    ];
    ws.columns = columns.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true };
    const day = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(date);
    for (const l of leads) {
      ws.addRow([
        day(l.created_at), l.child_name, l.child_id_number, l.age, l.gender, l.guardian_name, l.guardian_phone,
        l.preferred_branch_name, SERVICE_LABELS.filter(([key]) => l[key]).map(([, label]) => label).join('، '),
        l.family_note, l.referrer_name, l.referrer_branch_name,
        `${CHECK_LABELS[l.check_result]}${l.check_result === 'new' && l.name_match ? ' (اسم مطابق لمسجل، تأكد)' : ''}`,
        STATUS_LABELS[l.status], l.enrolled ? 'نعم' : 'لا', l.follow_up_note,
        diagnosisText(l.medical), ...MEDICAL_KEYS.map((key) => l.medical?.[key]),
      ].map(cell));
    }
    const buffer = await wb.xlsx.writeBuffer();
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="referrals-${day(new Date())}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر إنشاء الملف');
  }
});

export default router;
