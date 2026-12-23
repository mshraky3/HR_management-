/** The child's medical record: the same lists as express-app/services/referralMedical.js. */
export const DIAGNOSES = [
  'التوحد', 'فرط الحركة وتشتت الانتباه', 'متلازمة داون', 'الشلل الدماغي', 'إعاقة ذهنية', 'تأخر النطق واللغة',
  'تأخر النمو', 'إعاقة حركية', 'إعاقة سمعية', 'إعاقة بصرية', 'أخرى', 'لم يتم التشخيص بعد',
];

export const CHOICES = [
  { key: 'severity', label: 'درجة الحالة', options: ['بسيطة', 'متوسطة', 'شديدة', 'لا أعرف'] },
  { key: 'mobility', label: 'الحركة', options: ['يمشي بمفرده', 'يمشي بمساعدة', 'يستخدم كرسياً متحركاً', 'لا يمشي'] },
  { key: 'speech', label: 'الكلام', options: ['يتكلم بجمل', 'كلمات قليلة', 'لا يتكلم'] },
  { key: 'epilepsy', label: 'هل يعاني من نوبات صرع؟', options: ['لا', 'نعم'] },
  { key: 'medical_report', label: 'هل لديه تقرير طبي؟', options: ['نعم', 'لا'] },
];

export const TEXTS = [
  { key: 'chronic_diseases', label: 'أمراض مزمنة' },
  { key: 'medications', label: 'أدوية يتناولها' },
  { key: 'allergies', label: 'حساسية' },
  { key: 'previous_therapy', label: 'جلسات أو مراكز سابقة' },
];

export const diagnosisText = (medical) => (medical?.diagnoses || [])
  .map((d) => (d === 'أخرى' && medical.other_diagnosis ? medical.other_diagnosis : d))
  .join('، ');
