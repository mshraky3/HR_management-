/**
 * The child's medical record as the family writes it on the form. It is health data: head office only.
 * The same lists are in react-app/src/pages/referrals/medical.js; the tests compare the two.
 */
export const DIAGNOSES = [
  'التوحد', 'فرط الحركة وتشتت الانتباه', 'متلازمة داون', 'الشلل الدماغي', 'إعاقة ذهنية', 'تأخر النطق واللغة',
  'تأخر النمو', 'إعاقة حركية', 'إعاقة سمعية', 'إعاقة بصرية', 'أخرى', 'لم يتم التشخيص بعد',
];

/** key -> allowed answers. All of these are required. */
export const CHOICES = {
  severity: ['بسيطة', 'متوسطة', 'شديدة', 'لا أعرف'],
  mobility: ['يمشي بمفرده', 'يمشي بمساعدة', 'يستخدم كرسياً متحركاً', 'لا يمشي'],
  speech: ['يتكلم بجمل', 'كلمات قليلة', 'لا يتكلم'],
  epilepsy: ['لا', 'نعم'],
  medical_report: ['نعم', 'لا'],
};

/** key -> longest text kept. All optional, except other_diagnosis when "أخرى" is ticked. */
export const TEXTS = {
  other_diagnosis: 150, chronic_diseases: 300, medications: 300, allergies: 300, previous_therapy: 300,
};

const MISSING = {
  severity: 'اختر درجة الحالة',
  mobility: 'اختر قدرة الطفل على الحركة',
  speech: 'اختر قدرة الطفل على الكلام',
  epilepsy: 'أجب: هل يعاني الطفل من نوبات صرع؟',
  medical_report: 'أجب: هل لدى الطفل تقرير طبي؟',
};

/** Returns { medical } or { error }. `clean(value, max)` is the form's text cleaner. */
export function parseMedical(input, clean) {
  const source = input && typeof input === 'object' ? input : {};
  const ticked = Array.isArray(source.diagnoses) ? source.diagnoses : [];
  const diagnoses = DIAGNOSES.filter((d) => ticked.includes(d));
  if (!diagnoses.length) return { error: 'اختر تشخيص الطفل، أو "لم يتم التشخيص بعد"' };
  const medical = { diagnoses };
  for (const [key, options] of Object.entries(CHOICES)) {
    if (!options.includes(source[key])) return { error: MISSING[key] };
    medical[key] = source[key];
  }
  for (const [key, max] of Object.entries(TEXTS)) {
    const text = clean(source[key], max);
    if (text) medical[key] = text;
  }
  if (!diagnoses.includes('أخرى')) delete medical.other_diagnosis;
  else if (!medical.other_diagnosis) return { error: 'اكتب التشخيص الآخر' };
  return { medical };
}
