/**
 * Reading values the way a person does: the same phone number, date or Arabic name written differently in two
 * files becomes the same text here. Nothing in this folder talks to the server or to React.
 */
import { hijriToGregorian } from '../../../utils/dateConverters.js';

const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g;
const MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;

export const latinDigits = (s) => s
  .replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660)
  .replace(/[\u06f0-\u06f9]/g, (d) => d.charCodeAt(0) - 0x6f0);

/** Visible text of a cell: no hidden characters, single spaces. */
export function clean(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(INVISIBLE, '').replace(/[\s\u00a0]+/g, ' ').trim();
}

export const isBlank = (value) => {
  const t = clean(value);
  return t === '' || /^[-–—_./\\]+$/.test(t);
};

/** Text for comparing: one form for أ إ آ ا, ى ي, ة ه, ؤ و, ئ ي; no tashkeel, punctuation or case. */
export function plain(value) {
  return latinDigits(clean(value).normalize('NFKC'))
    .toLowerCase()
    .replace(MARKS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ىئی]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[ةہۀ]/g, 'ه')
    .replace(/[کگ]/g, 'ك')
    .replace(/ء/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function idKey(value) {
  const t = latinDigits(clean(value)).replace(/[\s-]/g, '').replace(/\.0+$/, '');
  return /^\d{5,15}$/.test(t) ? t : '';
}

/** Ten digits starting with 1 or 2. */
export const isSaudiId = (id) => /^[12]\d{9}$/.test(id);

/** The check digit of a national ID or iqama (Luhn): false means a digit was typed wrong. */
export function hasValidCheckDigit(id) {
  if (!isSaudiId(id)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const d = Number(id[i]) * (i % 2 === 0 ? 2 : 1);
    sum += d > 9 ? d - 9 : d;
  }
  return sum % 10 === 0;
}

/** Saudi mobiles in any form (+966, 00966, 05, 5) -> 05xxxxxxxx; other numbers -> their digits. */
export function phoneKey(value) {
  const digits = latinDigits(clean(value)).replace(/\D/g, '');
  const m = digits.match(/^(?:00966|966|0)?0?(5\d{8})$/);
  if (m) return `0${m[1]}`;
  return digits.length >= 7 ? digits : '';
}
export const isSaudiMobile = (key) => /^05\d{8}$/.test(key);

export const ibanKey = (value) => latinDigits(clean(value)).replace(/[\s-]/g, '').toUpperCase();
export const isSaudiIban = (key) => /^SA\d{22}$/.test(key);
export const emailKey = (value) => clean(value).toLowerCase().replace(/\s/g, '');

export function numberKey(value) {
  const t = latinDigits(clean(value)).replace(/٫/g, '.').replace(/[٬,\s]/g, '').replace(/(ريال|ر\.?س\.?|sar|sr|﷼|%)/gi, '');
  return /^[-+]?\d*\.?\d+$/.test(t) ? Number(t) : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');

/** { iso, hijri } or null. Day comes first in 05/03/2026 unless that is impossible. Hijri dates are converted. */
export function dateKey(value) {
  const t = latinDigits(clean(value)).toLowerCase().replace(/[مهـ]+$/, '').trim();
  if (!t) return null;
  let y; let m; let d;
  let hit = t.match(/^(\d{4})[-/.\s](\d{1,2})[-/.\s](\d{1,2})(?:[t\s].*)?$/);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  if (!hit) {
    hit = t.match(/^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{4}|\d{2})(?:\s.*)?$/);
    if (hit) [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
    if (hit && hit[3].length === 2) y += y > 50 ? 1900 : 2000;
  }
  if (!hit) {
    hit = t.match(/^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s,]+(\d{4})/) || null;
    if (hit && MONTHS.includes(hit[2])) [d, m, y] = [Number(hit[1]), MONTHS.indexOf(hit[2]) + 1, Number(hit[3])];
    else hit = null;
  }
  if (!hit) return null;
  if (m > 12 && d <= 12) [m, d] = [d, m];
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (y >= 1300 && y <= 1500) {
    const iso = hijriToGregorian(d, m, y);
    return iso ? { iso: String(iso).slice(0, 10), hijri: true } : null;
  }
  if (y < 1900 || y > 2200) return null;
  return { iso: `${y}-${pad(m)}-${pad(d)}`, hijri: false };
}
export const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

const MALE = new Set(['ذكر', 'ذكور', 'رجل', 'male', 'm', 'man']);
const FEMALE = new Set(['انثي', 'انثا', 'اناث', 'امراه', 'female', 'f', 'woman']);
export function genderKey(value) {
  const t = plain(value);
  if (MALE.has(t)) return 'male';
  return FEMALE.has(t) ? 'female' : t;
}

// Each line is one nationality: country, masculine, feminine, English
const NATIONS = [
  'السعوديه المملكه العربيه السعوديه|سعودي|سعوديه|saudi|saudi arabia|ksa', 'مصر|مصري|مصريه|جمهوريه مصر العربيه|egypt|egyptian',
  'الاردن|اردني|اردنيه|jordan|jordanian', 'سوريا|سوري|سوريه|syria|syrian', 'اليمن|يمني|يمنيه|yemen|yemeni', 'السودان|سوداني|سودانيه|sudan|sudanese',
  'فلسطين|فلسطيني|فلسطينيه|palestine|palestinian', 'لبنان|لبناني|لبنانيه|lebanon|lebanese', 'العراق|عراقي|عراقيه|iraq|iraqi',
  'تونس|تونسي|تونسيه|tunisia|tunisian', 'المغرب|مغربي|مغربيه|morocco|moroccan', 'الجزائر|جزائري|جزائريه|algeria|algerian',
  'الهند|هندي|هنديه|india|indian', 'باكستان|باكستاني|باكستانيه|pakistan|pakistani', 'بنغلاديش|بنجلاديش|بنغلاديشي|بنجلاديشي|بنغالي|bangladesh|bangladeshi',
  'الفلبين|الفليبين|فلبيني|فلبينيه|philippines|filipino|filipina', 'اندونيسيا|اندونيسي|اندونيسيه|indonesia|indonesian', 'نيبال|نيبالي|نيباليه|nepal|nepali|nepalese',
  'سريلانكا|سريلانكي|سريلانكيه|سيريلانكا|sri lanka|sri lankan', 'اثيوبيا|اثيوبي|اثيوبيه|ethiopia|ethiopian', 'كينيا|كيني|كينيه|kenya|kenyan',
  'اوغندا|اوغندي|اوغنديه|uganda|ugandan', 'اريتريا|اريتري|اريتريه|eritrea|eritrean', 'تشاد|تشادي|تشاديه|chad|chadian', 'نيجيريا|نيجيري|نيجيريه|nigeria|nigerian',
  'الكويت|كويتي|كويتيه|kuwait|kuwaiti', 'البحرين|بحريني|بحرينيه|bahrain|bahraini', 'الامارات|اماراتي|اماراتيه|uae|emirati', 'عمان|عماني|عمانيه|oman|omani', 'قطر|قطري|قطريه|qatar|qatari',
];
const NATION = new Map(NATIONS.flatMap((line, i) => line.split('|').map((w) => [w, i])));
['السعوديه', 'المملكه العربيه السعوديه', 'العربيه السعوديه'].forEach((w) => NATION.set(w, 0));
export const isNationality = (value) => NATION.has(plain(value));
export function nationalityKey(value) {
  const t = plain(value);
  const i = NATION.get(t) ?? NATION.get(t.replace(/^ال/, '')) ?? NATION.get(`ال${t}`);
  return i === undefined ? t : `n${i}`;
}

/** The comparable form of a value, by column type. '' means nothing to compare. */
export function keyOf(type, value) {
  if (isBlank(value)) return '';
  switch (type) {
    case 'id': return idKey(value) || plain(value);
    case 'phone': return phoneKey(value) || plain(value);
    case 'iban': return ibanKey(value);
    case 'email': return emailKey(value);
    case 'number': { const n = numberKey(value); return n === null ? plain(value) : String(Math.round(n * 100) / 100); }
    case 'date': return dateKey(value)?.iso || plain(value);
    case 'gender': return genderKey(value);
    case 'nationality': return nationalityKey(value);
    default: return plain(value);
  }
}
