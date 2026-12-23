import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Button, Card, DataTable, Pagination, SearchInput, Select, Toolbar, copyToClipboard,
} from '../../ui';
import { referralsAPI } from '../../utils/api';
import { useNotification } from '../../contexts/NotificationContext';
import { normalizeSearch } from '../employees/employeeUtils';
import PrintCards from './PrintCards';
import { drawCard, cardUrl } from './cardImage';
import { whatsappNumber } from './labels';

const PAGE = 25;
/** Cards drawn in one print run; more than this freezes a phone or an old laptop. */
const PRINT_LIMIT = 120;
const day = (date) => new Date(date).toLocaleDateString('en-GB');

export default function CardsTab() {
  const { showError, showSuccess } = useNotification();
  const [cards, setCards] = useState(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [branch, setBranch] = useState('');
  const [waitingOnly, setWaitingOnly] = useState('');
  const [page, setPage] = useState(1);
  const [printing, setPrinting] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const myCardUrl = `${window.location.origin}/my-card`;
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await referralsAPI.cards();
      setCards(r.data.data || []);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const branches = useMemo(() => [...new Map((cards || []).map((c) => [c.branch_id, c.branch_name])).entries()]
    .map(([value, label]) => ({ value, label })), [cards]);

  const rows = useMemo(() => {
    const q = normalizeSearch(search).trim();
    return (cards || []).filter((c) => (!branch || String(c.branch_id) === branch)
      && (!waitingOnly || !c.opened_at)
      && (!q || normalizeSearch(`${c.name} ${c.id_or_residency_number} ${c.employee_id_number} ${c.phone_number} ${c.email} ${c.job_title}`).includes(q)));
  }, [cards, search, branch, waitingOnly]);

  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)));

  const copy = async (text) => {
    if (await copyToClipboard(text)) showSuccess('تم النسخ');
    else showError('تعذر النسخ');
  };

  const send = (card) => {
    const message = `السلام عليكم ${card.name}،\nهذه بطاقتك الخاصة. اعرض رمزها على أي أسرة لديها طفل يحتاج خدماتنا:\n${cardUrl(card.code)}`;
    window.open(`https://wa.me/${whatsappNumber(card.phone_number)}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    referralsAPI.markSent(card.id)
      .then((r) => setCards((list) => list.map((c) => (c.id === card.id ? { ...c, sent_at: r.data.data.sent_at } : c))))
      .catch(() => showError('تم فتح واتساب لكن تعذر تسجيل الإرسال'));
  };

  const collected = (cards || []).filter((c) => c.opened_at).length;
  const groupMessage = `السلام عليكم،\nلكل موظف في مراكز الرعاية النهارية بطاقة خاصة. افتح الرابط، وأدخل رقم هويتك ورقم جوالك المسجل لدى الإدارة، ثم احفظ بطاقتك:\n${myCardUrl}`;

  const print = async (list) => {
    setPreparing(true);
    try {
      const images = [];
      for (const card of list) images.push(await drawCard(card));
      setPrinting(images);
    } catch {
      showError('تعذر تجهيز البطاقات');
    } finally {
      setPreparing(false);
    }
  };

  const columns = [
    { key: 'name', header: 'الموظف', mobilePrimary: true, render: (c) => <><strong>{c.name}</strong><div className="ref-sub">{c.job_title}</div></> },
    { key: 'branch_name', header: 'المركز' },
    { key: 'phone_number', header: 'الجوال', render: (c) => (c.phone_number ? <bdi>{c.phone_number}</bdi> : <Badge tone="warning">لا يوجد</Badge>) },
    { key: 'lead_count', header: 'طلبات', align: 'center' },
    {
      key: 'opened_at',
      header: 'أخذ بطاقته',
      render: (c) => (
        <>
          {c.opened_at ? <Badge tone="success">{day(c.opened_at)}</Badge> : <Badge tone="neutral">لم يأخذها</Badge>}
          {c.sent_at && <div className="ref-sub">واتساب {day(c.sent_at)}</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: 'البطاقة',
      render: (c) => (
        <div className="ref-actions">
          <Button size="sm" variant="soft" icon="message" onClick={() => send(c)} disabled={!whatsappNumber(c.phone_number)}>واتساب</Button>
          <Button size="sm" variant="secondary" icon="link" onClick={() => copy(cardUrl(c.code))}>نسخ الرابط</Button>
          <Button size="sm" variant="secondary" icon="eye" href={cardUrl(c.code)} target="_blank" rel="noreferrer">عرض</Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <Alert tone="info" title="أرسل رابطاً واحداً لكل الموظفين" action={<Button size="sm" variant="secondary" icon="link" onClick={() => copy(groupMessage)}>نسخ الرسالة والرابط</Button>}>
        يفتح الموظف <bdi dir="ltr">{myCardUrl}</bdi> ويدخل رقم هويته وجواله المسجل، فتظهر بطاقته. أخذ بطاقته {collected} من {(cards || []).length}. البطاقات لموظفي مراكز الرعاية النهارية فقط.
      </Alert>
      <Card flush>
        <Toolbar className="ref-toolbar">
          <SearchInput value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} onClear={() => setSearch('')} placeholder="الاسم أو الهوية أو الجوال أو البريد…" />
          <Select aria-label="المركز" value={branch} onChange={(e) => { setBranch(e.target.value); setPage(1); }} placeholder="كل المراكز" options={branches} />
          <Select aria-label="أخذ البطاقة" value={waitingOnly} onChange={(e) => { setWaitingOnly(e.target.value); setPage(1); }} placeholder="الكل" options={[{ value: '1', label: 'لم يأخذوا بطاقاتهم' }]} />
          <Button
            variant="secondary"
            icon="file"
            loading={preparing}
            disabled={!rows.length || rows.length > PRINT_LIMIT}
            title={rows.length > PRINT_LIMIT ? `اختر مركزاً أولاً (الحد ${PRINT_LIMIT} بطاقة)` : undefined}
            onClick={() => print(rows)}
          >
            طباعة المعروض ({rows.length})
          </Button>
        </Toolbar>
        <DataTable
          columns={columns}
          rows={rows.slice((current - 1) * PAGE, current * PAGE)}
          loading={!cards && !failed}
          error={failed}
          onRetry={load}
          emptyTitle="لا يوجد موظفون"
          footer={<Pagination page={current} pageSize={PAGE} total={rows.length} onPageChange={setPage} />}
        />
      </Card>
      {printing && <PrintCards images={printing} onDone={() => setPrinting(null)} />}
    </>
  );
}
