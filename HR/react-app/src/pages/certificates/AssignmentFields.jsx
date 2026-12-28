/** The fields of the assignment decision ("قرار تكليف"), pre-filled from the employee. */
import { FormField, Input, Select } from '../../ui';

export default function AssignmentFields({ data, branches, onChange }) {
  const set = (field) => (e) => onChange({ [field]: e.target.value });
  const missing = (value) => (String(value || '').trim() ? undefined : 'هذا الحقل ناقص');

  const pickBranch = (e) => {
    const branch = branches.find((b) => String(b.id) === e.target.value);
    onChange({ target_branch: e.target.value, city: branch?.branch_location || '' });
  };

  return (
    <div className="ec-grid">
      <FormField label="فرع التكليف" hint="اختياره يعبّئ المدينة">
        <Select value={data.target_branch} onChange={pickBranch} options={branches.map((b) => ({ value: String(b.id), label: b.branch_name }))} placeholder="اختر الفرع…" />
      </FormField>
      <FormField label="مدينة التكليف" error={missing(data.city)} hint="تظهر في العنوان والنص كما تكتبها">
        <Input value={data.city} onChange={set('city')} placeholder="مثال: سكاكا" />
      </FormField>
      <FormField label="المهنة" error={missing(data.profession)}>
        <Input value={data.profession} onChange={set('profession')} placeholder="أدخل المهنة" />
      </FormField>
      <FormField label="الجنس">
        <Select value={data.gender} onChange={set('gender')} options={[{ value: 'male', label: 'ذكر' }, { value: 'female', label: 'أنثى' }]} />
      </FormField>
      <FormField label="العام التأهيلي" error={missing(data.academic_year)}>
        <Input value={data.academic_year} onChange={set('academic_year')} dir="ltr" placeholder="2026-2027" />
      </FormField>
      <FormField label="تاريخ القرار (ميلادي)" error={missing(data.decision_date)}>
        <Input type="date" value={data.decision_date} onChange={set('decision_date')} />
      </FormField>
      <FormField label="رقم القرار" hint="إن تركته فارغاً يضع النظام رقماً تلقائياً">
        <Input value={data.decision_number} onChange={set('decision_number')} dir="ltr" placeholder="77" />
      </FormField>
    </div>
  );
}
