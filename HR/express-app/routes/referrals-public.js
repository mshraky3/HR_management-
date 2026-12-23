/**
 * /api/public/referrals — NO login. Used by the family who scanned a QR and by an employee fetching
 * their own card. Keep it narrow: nothing here may reveal who is registered at a centre.
 *
 *   GET  /card/:code     what is printed on that card
 *   GET  /form/:code     what the family form needs (who invited them, the care centres)
 *   POST /form/:code     the family's request
 *   POST /my-card        employee: ID number + saved mobile or e-mail -> their card code
 */
import express from 'express';
import sql from '../config/database.js';
import { rateLimit, clientIp } from '../middleware/rateLimit.js';
import { handleRouteError } from '../utils/routeErrorHandler.js';
import { healAndRetry } from '../database/criticalSchema.js';
import {
  findCard, findOwnCardCode, normalizeCode, parseLead, submitLead, digitsOnly,
} from '../services/referralService.js';

const router = express.Router();

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const INVALID_CARD = 'هذه البطاقة غير صحيحة';
const RECEIVED = 'تم استلام طلبكم، وسيتواصل معكم المركز قريباً.';

const reading = rateLimit({ name: 'referral-read', windowMs: 10 * 60 * 1000, max: 120 });
const submitting = rateLimit({ name: 'referral-submit', windowMs: 15 * 60 * 1000, max: 30 });
// A whole branch can share one address, so the tighter limit is per ID number.
const lookingByIp = rateLimit({ name: 'referral-mycard-ip', windowMs: 15 * 60 * 1000, max: 40 });
const lookingById = rateLimit({
  name: 'referral-mycard-id', windowMs: 15 * 60 * 1000, max: 8,
  key: (req) => digitsOnly(req.body?.id_number) || clientIp(req),
});

const loadCard = async (req) => {
  const code = normalizeCode(req.params.code);
  return code ? healAndRetry(() => findCard(code)) : null;
};

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/card/:code', reading, async (req, res) => {
  try {
    const card = await loadCard(req);
    if (!card) return fail(res, 404, INVALID_CARD);
    if (!card.active) return fail(res, 410, 'هذه البطاقة لم تعد فعالة');
    const { name, job_title, branch_name, phone_number, code } = card;
    res.json({ success: true, data: { name, job_title, branch_name, phone_number, code } });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تحميل البطاقة');
  }
});

// The form keeps working after the employee leaves: the family is still a family we want to reach.
router.get('/form/:code', reading, async (req, res) => {
  try {
    const card = await loadCard(req);
    if (!card) return fail(res, 404, INVALID_CARD);
    const centres = await sql`
      SELECT id, branch_name, branch_location FROM branches
      WHERE branch_type = 'healthcare_center' AND is_active = true
      ORDER BY branch_name`;
    res.json({ success: true, data: { referrer_name: card.name, centres } });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر تحميل النموذج');
  }
});

router.post('/form/:code', submitting, async (req, res) => {
  try {
    // hidden field real visitors never see: answer as usual, store nothing
    if (req.body?.website) return res.status(201).json({ success: true, message: RECEIVED });
    const { data, error } = parseLead(req.body);
    if (error) return fail(res, 400, error);
    const card = await loadCard(req);
    if (!card) return fail(res, 404, INVALID_CARD);
    const result = await healAndRetry(() => submitLead(card, data));
    if (result.limited) return fail(res, 429, 'تم استلام عدد كبير من الطلبات عبر هذه البطاقة اليوم. حاولوا غداً.');
    res.status(201).json({ success: true, message: RECEIVED });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر إرسال الطلب');
  }
});

router.post('/my-card', lookingByIp, lookingById, async (req, res) => {
  try {
    const code = await healAndRetry(() => findOwnCardCode(req.body?.id_number, req.body?.contact));
    if (!code) {
      return fail(res, 404, 'لم نجد بطاقة بهذه البيانات. البطاقات لموظفي مراكز الرعاية النهارية فقط. تأكد من رقم الهوية ورقم الجوال أو البريد المسجل لدى الإدارة.');
    }
    res.json({ success: true, data: { code } });
  } catch (error) {
    await handleRouteError(error, req, res, 'تعذر البحث عن البطاقة');
  }
});

export default router;
