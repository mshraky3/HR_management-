/**
 * /api/referrals — head office (main_manager) only. Branch accounts never see these requests.
 *
 *   GET   /leads                 every request from families
 *   GET   /new-count             requests nobody has started on (sidebar badge)
 *   PATCH /leads/:id             follow-up status and note
 *   GET   /leaderboard           who brought the most children
 *   GET   /cards                 every active daycare centre employee with their card code
 *   POST  /cards/:employeeId/sent
 *   POST  /cards/:employeeId/email    mail the card picture (body: { image: PNG data URL }) from the backup accounts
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
import { sendCardEmail } from '../utils/emailService.js';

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

// Card mails have the two backup provider accounts to themselves: 100 a day each, counted from 00:00 UTC (03:00 Riyadh).
const mailCap = () => Number(process.env.CARD_MAIL_DAILY_CAP) || 200;
const mailedToday = async () => (await sql`
  SELECT COUNT(*)::int AS n FROM referral_cards WHERE emailed_at >= date_trunc('day', NOW(), 'UTC')`)[0].n;

router.get('/cards', async (req, res) => {
  try {
    const data = await healAndRetry(() => listCards());
    res.json({ success: true, data, mail: { cap: mailCap(), sent_today: await mailedToday() } });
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

const PNG_PREFIX = 'data:image/png;base64,';

router.post('/cards/:employeeId/email', async (req, res) => {
  try {
    const id = toId(req.params.employeeId);
    const image = typeof req.body?.image === 'string' && req.body.image.startsWith(PNG_PREFIX)
      ? req.body.image.slice(PNG_PREFIX.length) : '';
    if (!/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(image) || image.length > 900_000) return fail(res, 400, 'صورة البطاقة غير صحيحة');
    const [card] = id ? await healAndRetry(() => listCards(id)) : [];
    if (!card) return fail(res, 404, 'البطاقة غير موجودة');
    const to = String(card.email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return fail(res, 400, 'لا يوجد بريد صحيح لهذا الموظف');
    if (await mailedToday() >= mailCap()) return fail(res, 429, `وصلت إلى حد اليوم (${mailCap()} رسالة). أكمل غداً.`);

    // claim first, so a double click cannot mail the same card twice
    const [claim] = await sql`
      UPDATE referral_cards SET emailed_at = NOW()
      WHERE employee_id = ${id} AND (emailed_at IS NULL OR emailed_at < NOW() - INTERVAL '10 minutes')
      RETURNING emailed_at`;
    if (!claim) return fail(res, 409, 'أُرسلت هذه البطاقة قبل قليل');

    const origin = req.get('origin') || '';
    const sent = await sendCardEmail({
      to,
      name: card.name,
      imageBase64: image,
      familyLink: /^https?:\/\/[^/\s]+$/.test(origin) ? `${origin}/r/${card.code}` : null,
      sourceOrigin: origin || undefined,
    });
    if (!sent.success) {
      await sql`UPDATE referral_cards SET emailed_at = ${card.emailed_at} WHERE employee_id = ${id}`;
      // not 5xx: the app treats those as a system crash (generic message and an alert e-mail per card)
      if (sent.error === 'not_configured') return fail(res, 424, 'إرسال البطاقات بالبريد غير مفعّل بعد');
      if (String(sent.error).startsWith('quota')) return fail(res, 429, 'انتهت حصة بريد البطاقات لليوم. أكمل غداً.');
      return fail(res, 422, 'تعذر إرسال الرسالة. حاول لاحقاً.');
    }
    await recordAudit({ entityType: 'referral_card', entityId: id, action: 'email_card', actor: actorFromReq(req) });
    res.json({ success: true, data: claim });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر إرسال البطاقة');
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
