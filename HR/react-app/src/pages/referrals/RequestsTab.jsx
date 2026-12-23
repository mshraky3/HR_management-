import { useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Button, Card, CopyText, DataTable, FormField, Modal, Pagination, SearchInput, Select, Textarea, Toolbar,
} from '../../ui';
import { referralsAPI } from '../../utils/api';
import { useNotification } from '../../contexts/NotificationContext';
import { normalizeSearch } from '../employees/employeeUtils';
import {
  CHECK, SERVICES, STATUS, whatsappNumber,
} from './labels';
import { CHOICES, TEXTS, diagnosisText } from './medical';

const PAGE = 25;
const day = (value) => new Date(value).toLocaleDateString('en-GB');

const statusBadge = (lead) => (lead.enrolled && lead.check_result === 'new'
  ? <Badge tone="success">مسجل في النظام</Badge>
  : <Badge tone={STATUS[lead.status].tone}>{STATUS[lead.status].label}</Badge>);

function LeadModal({ lead, onClose, onSaved }) {
  const { showSuccess } = useNotification();
  const [status, setStatus] = useState(lead.status);
  const [note, setNote] = useState(lead.follow_up_note || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const whatsapp = whatsappNumber(lead.guardian_phone);
  const services = SERVICES.filter((s) => lead[s.key]).map((s) => s.label).join('، ');

  const save = async () => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    setError('');
    try {
      await referralsAPI.update(lead.id, { status, follow_up_note: note });
      showSuccess('تم حفظ المتابعة');
      onSaved();
    } catch (e) {
      setError(e.response?.data?.message || 'تعذر حفظ المتابعة');
    } finally {
      running.current = false;
      setSaving(false);
    }
  };

  const rows = [
    ['اسم الطفل', lead.child_name],
    ['رقم الهوية', <CopyText key="id" value={lead.child_id_number}>{lead.child_id_number}</CopyText>],
    ['العمر / الجنس', `${lead.age} / ${lead.gender}`],
    ['ولي الأمر', lead.guardian_name],
    ['الجوال', <CopyText key="ph" value={lead.guardian_phone}>{lead.guardian_phone}</CopyText>],
    ['المركز المطلوب', lead.preferred_branch_name || 'لم يحدد'],
    ['الخدمات', services || 'لم تحدد'],
    ['ملاحظة الأسرة', lead.family_note || '—'],
    ['صاحب البطاقة', `${lead.referrer_name}${lead.referrer_branch_name ? ` - ${lead.referrer_branch_name}` : ''}${lead.referrer_active ? '' : ' (غير نشط)'}`],
    ['تاريخ الطلب', day(lead.created_at)],
  ];
  const medical = lead.medical || {};
  const medicalRows = [
    ['التشخيص', diagnosisText(medical) || '—'],
    ...CHOICES.map((c) => [c.label, medical[c.key] || '—']),
    ...TEXTS.map((t) => [t.label, medical[t.key] || '—']),
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title="متابعة الطلب"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>إغلاق</Button>
          <Button variant="primary" onClick={save} loading={saving}>حفظ</Button>
        </>
      )}
    >
      <div className="ui-form-stack">
        {lead.check_result !== 'new' && (
          <Alert tone="warning">
            {lead.check_result === 'already_registered'
              ? 'هذا الطفل مسجل لدينا مسبقاً، لذلك لا يُحسب للموظف.'
              : 'هذا الطفل قُدّم سابقاً عبر بطاقة موظف آخر، والحساب للأول.'}
          </Alert>
        )}
        {lead.check_result === 'new' && lead.name_match && (
          <Alert tone="warning">يوجد مستفيد مسجل بنفس الاسم لكن برقم هوية مختلف. تأكد قبل احتساب الطفل للموظف.</Alert>
        )}
        {lead.known_phone && !lead.enrolled && <Alert tone="info">رقم ولي الأمر مسجل لدينا مع مستفيد آخر (ربما أخ أو أخت).</Alert>}
        <dl className="ref-details">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <h3 className="ref-section">السجل الطبي (كما كتبته الأسرة)</h3>
        <dl className="ref-details">
          {medicalRows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {whatsapp && (
          <Button variant="soft" icon="message" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer">مراسلة ولي الأمر في واتساب</Button>
        )}
        <FormField label="حالة المتابعة">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))} />
        </FormField>
        <FormField label="ملاحظات المتابعة">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        </FormField>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function RequestsTab({ leads, failed, reload }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [check, setCheck] = useState('new');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  const rows = useMemo(() => {
    const q = normalizeSearch(search).trim();
    return (leads || []).filter((l) => (!check || l.check_result === check)
      && (!status || (status === 'registered' ? l.enrolled : l.status === status && !l.enrolled))
      && (!q || normalizeSearch(`${l.child_name} ${l.child_id_number} ${l.guardian_name} ${l.guardian_phone} ${l.referrer_name}`).includes(q)));
  }, [leads, search, status, check]);

  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)));
  const filter = (setter) => (e) => { setter(e.target.value); setPage(1); };

  const columns = [
    { key: 'child_name', header: 'الطفل', mobilePrimary: true, render: (l) => <><strong>{l.child_name}</strong><div className="ref-sub">{l.child_id_number}</div></> },
    { key: 'guardian', header: 'ولي الأمر', render: (l) => <>{l.guardian_name}<div className="ref-sub"><bdi>{l.guardian_phone}</bdi></div></> },
    { key: 'diagnosis', header: 'التشخيص', render: (l) => diagnosisText(l.medical) || '—' },
    { key: 'referrer', header: 'صاحب البطاقة', render: (l) => <>{l.referrer_name}<div className="ref-sub">{l.referrer_branch_name}</div></> },
    { key: 'check', header: 'التحقق', render: (l) => (l.check_result === 'new' && l.name_match
      ? <Badge tone="warning">اسم مطابق لمسجل</Badge>
      : <Badge tone={CHECK[l.check_result].tone}>{CHECK[l.check_result].label}</Badge>) },
    { key: 'status', header: 'المتابعة', render: statusBadge },
    { key: 'created_at', header: 'التاريخ', nowrap: true, render: (l) => day(l.created_at) },
  ];

  return (
    <Card flush>
      <Toolbar className="ref-toolbar">
        <SearchInput value={search} onChange={filter(setSearch)} onClear={() => setSearch('')} placeholder="اسم الطفل أو ولي الأمر أو الموظف أو رقم…" />
        <Select
          aria-label="التحقق"
          value={check}
          onChange={filter(setCheck)}
          placeholder="كل الطلبات"
          options={Object.entries(CHECK).map(([value, c]) => ({ value, label: c.label }))}
        />
        <Select
          aria-label="المتابعة"
          value={status}
          onChange={filter(setStatus)}
          placeholder="كل الحالات"
          options={[...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label })), { value: 'registered', label: 'مسجل في النظام' }]}
        />
      </Toolbar>
      <DataTable
        columns={columns}
        rows={rows.slice((current - 1) * PAGE, current * PAGE)}
        loading={!leads && !failed}
        error={failed}
        onRetry={reload}
        onRowClick={setOpen}
        emptyTitle="لا توجد طلبات"
        emptyDescription="ستظهر هنا طلبات الأسر التي تمسح بطاقات الموظفين."
        footer={<Pagination page={current} pageSize={PAGE} total={rows.length} onPageChange={setPage} />}
      />
      {open && <LeadModal lead={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </Card>
  );
}
