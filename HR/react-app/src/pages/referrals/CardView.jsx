/** /card/:code — the employee's own card: save it to the phone, print it, or share the family link. */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert, Button, ErrorState, Spinner, copyToClipboard,
} from '../../ui';
import { publicReferrals, publicError } from '../../utils/publicApi';
import PublicPage from './PublicPage';
import PrintCards from './PrintCards';
import { drawCard, formUrl } from './cardImage';

export default function CardView() {
  const { code } = useParams();
  const [card, setCard] = useState(null);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [printing, setPrinting] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await publicReferrals.card(code);
      setImage(await drawCard(r.data.data));
      setCard(r.data.data);
    } catch (e) {
      setError(publicError(e));
    }
  }, [code]);
  useEffect(() => { load(); }, [load]);

  const title = 'بطاقتي';
  if (error) return <PublicPage title={title}><ErrorState title={error} description="" onRetry={load} /></PublicPage>;
  if (!card) return <PublicPage title={title}><Spinner label="جاري تجهيز البطاقة…" block /></PublicPage>;

  const copyLink = async () => setCopied(Boolean(await copyToClipboard(formUrl(card.code))));

  return (
    <PublicPage title={title} subtitle="إذا عرفت أسرة لديها طفل يحتاج خدماتنا، اعرض عليها الرمز لتمسحه بكاميرا الجوال.">
      <img className="ref-card-image" src={image} alt={`بطاقة ${card.name}`} />
      <Button variant="primary" block icon="download" href={image} download={`card-${card.code}.png`}>حفظ صورة البطاقة</Button>
      <Button variant="secondary" block icon="file" onClick={() => setPrinting([image])}>طباعة البطاقة</Button>
      <Button variant="secondary" block icon="link" onClick={copyLink}>نسخ رابط التسجيل لإرساله للأسرة</Button>
      {copied && <Alert tone="success">تم نسخ الرابط</Alert>}
      {printing && <PrintCards images={printing} onDone={() => setPrinting(null)} />}
    </PublicPage>
  );
}
