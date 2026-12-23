/**
 * Calls made by people who are not signed in (the referral card pages). Deliberately separate from
 * utils/api.js: no token, no cache, and no redirect to the login page.
 */
import axios from 'axios';
import { getCurrentApiUrl } from '../config/api.js';

const http = axios.create({ baseURL: `${getCurrentApiUrl()}/api/public/referrals`, timeout: 30000 });

export const publicReferrals = {
  card: (code) => http.get(`/card/${encodeURIComponent(code)}`),
  form: (code) => http.get(`/form/${encodeURIComponent(code)}`),
  submit: (code, data) => http.post(`/form/${encodeURIComponent(code)}`, data),
  myCard: (idNumber, contact) => http.post('/my-card', { id_number: idNumber, contact }),
};

/** The server's Arabic message, or a plain Arabic fallback (never a raw "Network Error"). */
export const publicError = (error) => error?.response?.data?.message
  || 'تعذر الاتصال. تأكد من الإنترنت ثم حاول مرة أخرى.';
