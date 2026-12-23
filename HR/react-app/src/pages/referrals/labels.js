export const SERVICES = [
  { key: 'speech_therapy', label: 'نطق وتخاطب' },
  { key: 'physical_therapy', label: 'علاج طبيعي' },
  { key: 'occupational_therapy', label: 'علاج وظيفي' },
  { key: 'autism_therapy', label: 'توحد' },
  { key: 'transport_service', label: 'خدمة النقل' },
];

/** Follow-up stages set by hand. "Registered" is not one: it turns on when a branch adds the child. */
export const STATUS = {
  new: { label: 'جديد', tone: 'warning' },
  contacted: { label: 'تم التواصل', tone: 'info' },
  in_progress: { label: 'جاري التسجيل', tone: 'info' },
  not_interested: { label: 'غير مهتم', tone: 'neutral' },
  invalid: { label: 'بيانات غير صحيحة', tone: 'danger' },
};

export const CHECK = {
  new: { label: 'طفل جديد', tone: 'success' },
  already_registered: { label: 'مسجل لدينا مسبقاً', tone: 'danger' },
  already_submitted: { label: 'سبقه موظف آخر', tone: 'neutral' },
};

/** An address that was almost certainly typed wrong: mail to it bounces without anyone noticing. */
export const suspectEmail = (email) => /@(gmail\.(co|con|cm|om|comm)|gmai\.com|gmial\.com|gamil\.com|gmil\.com|hotmial\.com|hotmai\.com|hotmail\.co|icloud\.co|yahoo\.co)$|\.$|\.\.|,|[^ -~]/i
  .test(String(email ?? '').trim());

/** A mobile number in the form wa.me expects, or null. */
export function whatsappNumber(phone) {
  const digits = String(phone ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/\D/g, '')
    .replace(/^00/, '');
  if (/^05\d{8}$/.test(digits)) return `966${digits.slice(1)}`;
  if (/^5\d{8}$/.test(digits)) return `966${digits}`;
  return digits.length >= 11 ? digits : null;
}
