/** /my-card — an employee (who has no account) fetches their own card. */
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, FormField, Input } from '../../ui';
import { publicReferrals, publicError } from '../../utils/publicApi';
import PublicPage from './PublicPage';

export default function MyCard() {
  const navigate = useNavigate();
  const [idNumber, setIdNumber] = useState('');
  const [contact, setContact] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const submit = async (e) => {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const r = await publicReferrals.myCard(idNumber, contact);
      navigate(`/card/${r.data.data.code}`);
    } catch (err) {
      setError(publicError(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <PublicPage title="احصل على بطاقتك" subtitle="لموظفي مراكز الرعاية النهارية: أدخل بياناتك المسجلة لدى الإدارة. لا تحتاج إلى حساب.">
      <form className="ui-form-stack" onSubmit={submit}>
        <FormField label="رقم الهوية أو الإقامة" required>
          <Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} inputMode="numeric" maxLength={20} dir="ltr" />
        </FormField>
        <FormField label="رقم الجوال أو البريد الإلكتروني المسجل" required>
          <Input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={255} dir="ltr" />
        </FormField>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" variant="primary" size="lg" block loading={busy}>عرض بطاقتي</Button>
      </form>
    </PublicPage>
  );
}
