/** /r/:code — what a family sees after scanning an employee's card. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert, Button, Checkbox, Chip, ChipGroup, ErrorState, FormField, Input, Select, Spinner, Textarea,
} from '../../ui';
import { publicReferrals, publicError } from '../../utils/publicApi';
import PublicPage from './PublicPage';
import { SERVICES } from './labels';

const EMPTY = {
  child_name: '', child_id_number: '', age: '', gender: '', guardian_name: '', guardian_phone: '',
  preferred_branch_id: '', family_note: '', consent: false, website: '',
};

export default function FamilyForm() {
  const { code } = useParams();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const [sending, setSending] = useState(false);
  const busy = useRef(false); // stops a double tap from sending twice

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const r = await publicReferrals.form(code);
      setInfo(r.data.data);
    } catch (e) {
      setLoadError(publicError(e));
    }
  }, [code]);
  useEffect(() => { load(); }, [load]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggle = (key) => setForm((f) => ({ ...f, [key]: !f[key] }));

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError('');
    try {
      const r = await publicReferrals.submit(code, form);
      setSent(r.data.message);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(publicError(err));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const title = 'سجّل طفلك لدينا';
  if (loadError) return <PublicPage title={title}><ErrorState title={loadError} description="" onRetry={load} /></PublicPage>;
  if (!info) return <PublicPage title={title}><Spinner label="جاري التحميل…" block /></PublicPage>;
  if (sent) {
    return (
      <PublicPage title={title}>
        <Alert tone="success" title="شكراً لكم">{sent}</Alert>
        <Button variant="secondary" block onClick={() => { setForm(EMPTY); setSent(''); }}>تسجيل طفل آخر</Button>
      </PublicPage>
    );
  }

  return (
    <PublicPage title={title} subtitle={`دعوة من: ${info.referrer_name}`}>
      <form className="ui-form-stack" onSubmit={submit}>
        <FormField label="اسم الطفل الكامل" required>
          <Input value={form.child_name} onChange={set('child_name')} maxLength={150} autoComplete="off" />
        </FormField>
        <FormField label="رقم هوية الطفل أو إقامته" required hint="10 أرقام">
          <Input value={form.child_id_number} onChange={set('child_id_number')} inputMode="numeric" maxLength={10} dir="ltr" autoComplete="off" />
        </FormField>
        <div className="ref-pair">
          <FormField label="العمر بالسنوات" required>
            <Input value={form.age} onChange={set('age')} inputMode="numeric" maxLength={2} dir="ltr" />
          </FormField>
          <FormField label="الجنس" required>
            <Select value={form.gender} onChange={set('gender')} placeholder="اختر" options={['ذكر', 'أنثى']} />
          </FormField>
        </div>
        <FormField label="اسم ولي الأمر" required>
          <Input value={form.guardian_name} onChange={set('guardian_name')} maxLength={150} autoComplete="name" />
        </FormField>
        <FormField label="رقم جوال ولي الأمر" required hint="مثال: 05XXXXXXXX">
          <Input type="tel" value={form.guardian_phone} onChange={set('guardian_phone')} maxLength={20} dir="ltr" autoComplete="tel" />
        </FormField>
        <FormField label="المركز الأقرب لكم">
          <Select
            value={form.preferred_branch_id}
            onChange={set('preferred_branch_id')}
            placeholder="لا أعرف"
            options={info.centres.map((c) => ({ value: c.id, label: `${c.branch_name} - ${c.branch_location}` }))}
          />
        </FormField>
        <div>
          <span className="ui-field-label">الخدمات التي يحتاجها الطفل</span>
          <ChipGroup aria-label="الخدمات التي يحتاجها الطفل">
            {SERVICES.map((s) => <Chip key={s.key} selected={Boolean(form[s.key])} onClick={() => toggle(s.key)}>{s.label}</Chip>)}
          </ChipGroup>
        </div>
        <FormField label="ملاحظات">
          <Textarea value={form.family_note} onChange={set('family_note')} maxLength={500} />
        </FormField>
        {/* for bots only; people never see it */}
        <input className="ref-hp" name="website" value={form.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true" />
        <Checkbox
          checked={form.consent}
          onChange={set('consent')}
          required
          label="أوافق على حفظ هذه البيانات وتواصل المركز معي بخصوص تسجيل الطفل"
        />
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" variant="primary" size="lg" block loading={sending}>إرسال الطلب</Button>
      </form>
    </PublicPage>
  );
}
