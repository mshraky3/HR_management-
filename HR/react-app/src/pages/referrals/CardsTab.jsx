import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Button, Card, DataTable, Pagination, SearchInput, Select, Toolbar, copyToClipboard, useConfirm,
} from '../../ui';
import { referralsAPI } from '../../utils/api';
import { useNotification } from '../../contexts/NotificationContext';
import { useAuth } from '../../contexts/AuthContext';
import { normalizeSearch } from '../employees/employeeUtils';
import PrintCards from './PrintCards';
import { drawCard, cardUrl } from './cardImage';
import { suspectEmail, whatsappNumber } from './labels';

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
  const [page, setPage] = useState(1);
  const [printing, setPrinting] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const myCardUrl = `${window.location.origin}/my-card`;
  const { confirm } = useConfirm();
  const { markActivity } = useAuth();
  const [mail, setMail] = useState({ cap: 0, sent_today: 0 });
  const [mailing, setMailing] = useState(null); // { done, total } while a run is going
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await referralsAPI.cards();
      setCards(r.data.data || []);
      if (r.data.mail) setMail(r.data.mail);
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
      && (!q || normalizeSearch(`${c.name} ${c.id_or_residency_number} ${c.employee_id_number} ${c.phone_number} ${c.email} ${c.job_title}`).includes(q)));
  }, [cards, search, branch]);

  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)));

  const copy = async (text) => {
    if (await copyToClipboard(text)) showSuccess('تم النسخ');
    else showError('تعذر النسخ');
  };

  const send = (card) => {
    const message = `السلام عليكم ${card.name}،\nهذه بطاقتك الخاصة. اعرض رمزها على أي أسرة لديها طفل يحتاج خدماتنا، وكل طفل جديد يسجَّل عبرها يُحسب لك:\n${cardUrl(card.code)}`;
    window.open(`https://wa.me/${whatsappNumber(card.phone_number)}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    referralsAPI.markSent(card.id)
      .then((r) => setCards((list) => list.map((c) => (c.id === card.id ? { ...c, sent_at: r.data.data.sent_at } : c))))
      .catch(() => showError('تم فتح واتساب لكن تعذر تسجيل الإرسال'));
  };

  const waiting = rows.filter((c) => c.email && !c.emailed_at && !suspectEmail(c.email));
  const suspects = rows.filter((c) => c.email && !c.emailed_at && suspectEmail(c.email)).length;
  const nextRun = Math.min(waiting.length, Math.max(0, mail.cap - mail.sent_today));

  // one at a time: each card is drawn here and mailed by the server
  const mailCards = async (list) => {
    let done = 0;
    let failures = 0;
    let lastError = '';
    setMailing({ done: 0, total: list.length });
    for (const [i, card] of list.entries()) {
      if (!alive.current) return;
      markActivity(); // a long run must not end in the idle sign-out
      try {
        const r = await referralsAPI.emailCard(card.id, await drawCard(card));
        done += 1;
        failures = 0;
        setCards((all) => all.map((c) => (c.id === card.id ? { ...c, emailed_at: r.data.data.emailed_at } : c)));
        setMail((m) => ({ ...m, sent_today: m.sent_today + 1 }));
      } catch (error) {
        failures += 1;
        lastError = error.response?.data?.message || 'تعذر الإرسال';
        if ([424, 429].includes(error.response?.status) || failures >= 3) break;
      }
      setMailing({ done: i + 1, total: list.length });
    }
    setMailing(null);
    if (done) showSuccess(`أُرسلت ${done} من ${list.length}`);
    if (done < list.length) showError(lastError);
  };

  const mailNext = async () => {
    const ok = await confirm({
      title: 'إرسال البطاقات بالبريد',
      message: `سترسل الآن ${nextRun} رسالة، في كل منها صورة بطاقة الموظف. يبقى بعدها ${waiting.length - nextRun}. الحد ${mail.cap} رسالة في اليوم، من حساب بريد منفصل لا تتأثر به رموز الدخول. لا تغادر هذه الصفحة حتى ينتهي الإرسال.`,
      confirmText: 'إرسال',
    });
    if (ok) mailCards(waiting.slice(0, nextRun));
  };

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
      key: 'emailed_at',
      header: 'أُرسلت',
      render: (c) => (c.emailed_at || c.sent_at ? (
        <>
          {c.emailed_at && <div>بريد {day(c.emailed_at)}</div>}
          {c.sent_at && <div>واتساب {day(c.sent_at)}</div>}
        </>
      ) : (c.email && suspectEmail(c.email) && <><Badge tone="warning">راجع البريد</Badge><div className="ref-sub"><bdi dir="ltr">{c.email}</bdi></div></>) || '—'),
    },
    {
      key: 'actions',
      header: 'البطاقة',
      render: (c) => (
        <div className="ref-actions">
          <Button size="sm" variant="soft" icon="mail" onClick={() => mailCards([c])} disabled={!c.email || Boolean(mailing)}>بريد</Button>
          <Button size="sm" variant="soft" icon="message" onClick={() => send(c)} disabled={!whatsappNumber(c.phone_number)}>واتساب</Button>
          <Button size="sm" variant="secondary" icon="link" onClick={() => copy(cardUrl(c.code))}>نسخ الرابط</Button>
          <Button size="sm" variant="secondary" icon="eye" href={cardUrl(c.code)} target="_blank" rel="noreferrer">عرض</Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <Alert tone="info" title="البطاقات لموظفي مراكز الرعاية النهارية فقط" action={<Button size="sm" variant="secondary" icon="link" onClick={() => copy(myCardUrl)}>نسخ الرابط</Button>}>
        زر «إرسال بالبريد» يرسل لكل موظف صورة بطاقته على دفعات يومية (أُرسل اليوم {mail.sent_today} من {mail.cap}). ومن لم تصله يمكنه طلبها من <bdi dir="ltr">{myCardUrl}</bdi>.
        {suspects > 0 && <> عناوين بريد تبدو خاطئة: {suspects}. لن تُرسل ضمن الدفعة حتى تُصحَّح في ملف الموظف.</>}
      </Alert>
      <Card flush>
        <Toolbar className="ref-toolbar">
          <SearchInput value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} onClear={() => setSearch('')} placeholder="الاسم أو الهوية أو الجوال أو البريد…" />
          <Select aria-label="المركز" value={branch} onChange={(e) => { setBranch(e.target.value); setPage(1); }} placeholder="كل المراكز" options={branches} />
          <Button icon="mail" onClick={mailNext} loading={Boolean(mailing)} disabled={!nextRun}>
            {mailing ? `جاري الإرسال ${mailing.done}/${mailing.total}` : `إرسال بالبريد (${nextRun})`}
          </Button>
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
