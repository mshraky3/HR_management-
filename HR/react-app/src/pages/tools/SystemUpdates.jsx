/**
 * Updating the system from an official file. Only employees whose ID number is identical in both and whose name
 * agrees (or whose stored ID number is provably mistyped). Filling an empty value or repairing an impossible one is
 * ticked in advance; replacing a valid value is not: the user says, per kind of information, whether to trust the file.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Button, Card, Chip, ChipGroup, DataTable, Checkbox, EmptyState, ErrorState, Pagination, SearchInput, Spinner, Tabs, Toolbar, useConfirm,
} from '../../ui';
import { toolsAPI } from '../../utils/api';
import { plain } from './engine/text';
import { peopleGaps, shownValue, suggestUpdates, toRequests } from './engine/system';
import { reasonText } from './engine/exportFile';
import { saveSheets } from './load';

const KINDS = { fill: { label: 'فارغ في النظام', tone: 'info' }, repair: { label: 'غير صحيح في النظام', tone: 'warning' }, change: { label: 'قيمة مختلفة', tone: 'neutral' },
  number: { label: 'رقم خطأ في النظام', tone: 'danger' }, shift: { label: 'فرق يوم أو يومين', tone: 'neutral' } };
const PAGE = 50;

export function PastUpdates({ version, onUndone }) {
  const { confirm } = useConfirm();
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState(null);
  const busy = useRef(false);
  const load = useCallback(() => {
    setFailed(false);
    toolsAPI.getUpdates().then((r) => setRows(r.data.data)).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load, version]);
  const undo = async (row) => {
    if (busy.current) return;
    if (!(await confirm({ title: 'التراجع عن التحديث', message: `ستعود بيانات ${row.count} موظف إلى ما كانت عليه قبل هذا التحديث. أي قيمة عُدّلت بعده تبقى كما هي.`, confirmText: 'تراجع', tone: 'warning' }))) return;
    busy.current = true;
    try {
      const { restored, kept } = (await toolsAPI.undoUpdates(row.id)).data.data;
      setNote({ tone: 'success', text: `تمت إعادة بيانات ${restored} موظف${kept ? `، وبقيت ${kept} قيمة كما هي لأنها عُدّلت بعد التحديث` : ''}.` });
      onUndone?.();
    } catch (e) { setNote({ tone: 'danger', text: e.response?.data?.message || 'تعذر التراجع عن التحديث' }); }
    busy.current = false;
    load();
  };
  if (failed) return <Card title="التحديثات السابقة"><ErrorState onRetry={load} compact /></Card>;
  if (rows && !rows.length) return null;
  return (
    <Card title="التحديثات السابقة" subtitle="يمكن التراجع عن أي تحديث" flush>
      {note && <Alert tone={note.tone} onClose={() => setNote(null)}>{note.text}</Alert>}
      <DataTable loading={!rows} rows={rows || []} columns={[
        { key: 'source_name', header: 'الملف', mobilePrimary: true, render: (r) => <bdi>{r.source_name || 'ملف'}</bdi> },
        { key: 'count', header: 'عدد الموظفين' },
        { key: 'created_by_name', header: 'بواسطة' },
        { key: 'created_at', header: 'التاريخ', nowrap: true, render: (r) => new Date(r.created_at).toLocaleString('ar-SA-u-ca-gregory-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }) },
        { key: 'undo', header: 'الحالة', render: (r) => (r.undone_at ? <Badge>تم التراجع</Badge> : <Button size="sm" onClick={() => undo(r)}>تراجع</Button>) },
      ]} />
    </Card>
  );
}

/** Ticking a whole kind of correction for one piece of information. */
function FieldRules({ fields, ticked, tick }) {
  const group = (list, label, warn) => (list.length === 0 ? <span className="tl-muted">—</span> : (
    <Checkbox label={`${label} (${list.length})`} checked={list.every((f) => ticked.has(f.id))} onChange={(e) => tick(list.map((f) => f.id), e.target.checked)} className={warn} />
  ));
  return (
    <DataTable rows={fields} rowKey={(f) => f.key} dense columns={[
      { key: 'label', header: 'المعلومة', mobilePrimary: true, render: (f) => <strong>{f.label}</strong> },
      { key: 'gaps', header: 'ناقص أو خطأ في النظام', render: (f) => group(f.list.filter((x) => ['fill', 'repair', 'number'].includes(x.kind)), 'خذها من الملف') },
      { key: 'change', header: 'مختلف بين الملف والنظام', render: (f) => group(f.list.filter((x) => x.kind === 'change'), 'اعتمد الملف') },
    ]} />
  );
}

/** People on one side only, or whom a person has to look at. */
function People({ rows, columns, empty, note, fileName, canExport }) {
  const [branch, setBranch] = useState('');
  const [page, setPage] = useState(1);
  const branches = useMemo(() => { const n = new Map(); rows.forEach((r) => { if (r.branch) n.set(r.branch, (n.get(r.branch) || 0) + 1); }); return [...n]; }, [rows]);
  const list = branch ? rows.filter((r) => r.branch === branch) : rows;
  const [failed, setFailed] = useState(false);
  const save = () => {
    setFailed(false);
    saveSheets([{ name: fileName.slice(0, 31), header: columns.map((c) => c.header), rows: list.map((r) => columns.map((c) => c.text(r))), marks: new Map() }], fileName).catch(() => setFailed(true));
  };
  if (!rows.length) return <EmptyState icon="check-circle" title={empty} compact />;
  return (
    <div className="tl-stack">
      <p className="tl-muted">{note}</p>
      {branches.length > 1 && (
        <ChipGroup aria-label="الفرع">
          <Chip selected={!branch} onClick={() => { setBranch(''); setPage(1); }}>كل الفروع ({rows.length})</Chip>
          {branches.map(([b, n]) => <Chip key={b} selected={branch === b} onClick={() => { setBranch(b); setPage(1); }}>{b} ({n})</Chip>)}
        </ChipGroup>
      )}
      {canExport && <div className="tl-actions"><Button size="sm" icon="download" onClick={save}>تنزيل القائمة Excel ({list.length})</Button></div>}
      {failed && <Alert tone="danger">تعذر إنشاء الملف. حاول مرة أخرى.</Alert>}
      <DataTable rows={list.slice((page - 1) * PAGE, page * PAGE)} rowKey={(r) => r.key} dense columns={columns.map((c, i) => ({ key: c.key, header: c.header, mobilePrimary: i === 0, render: c.render || ((r) => <bdi>{c.text(r) || '—'}</bdi>) }))} />
      <Pagination page={page} pageSize={PAGE} total={list.length} onPageChange={setPage} />
    </div>
  );
}

export default function SystemUpdates({ job, identity, canExport, onApplied }) {
  const { confirm } = useConfirm();
  const every = useMemo(() => suggestUpdates(job.items, { ...job.ctx, systemSide: job.systemSide, identity }), [job, identity]);
  const shifts = useMemo(() => every.filter((f) => f.kind === 'shift'), [every]);
  const [withShifts, setWithShifts] = useState(false);
  const found = useMemo(() => (withShifts ? every : every.filter((f) => f.kind !== 'shift')), [every, withShifts]);
  const gaps = useMemo(() => peopleGaps(job.items, { ...job.ctx, systemSide: job.systemSide, archived: job.archived, solved: new Set(every.filter((f) => f.kind === 'number').map((f) => f.employeeId)) }), [job, every]);
  const [view, setView] = useState('fixes');
  const [ticked, setTicked] = useState(() => new Set(every.filter((f) => ['fill', 'repair'].includes(f.kind) || f.chosen).map((f) => f.id)));
  const [field, setField] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const once = useRef(false);

  const fields = useMemo(() => [...new Map(found.map((f) => [f.field, f.label])).entries()].map(([key, label]) => ({ key, label, list: found.filter((f) => f.field === key), n: found.filter((f) => f.field === key).length })), [found]);
  const list = useMemo(() => {
    const words = plain(search).split(' ').filter(Boolean);
    return found.filter((f) => (!field || f.field === field) && words.every((w) => plain(`${f.name} ${f.idNumber}`).includes(w)));
  }, [found, field, search]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const current = Math.min(page, pages);
  const shown = list.slice((current - 1) * PAGE, current * PAGE);
  const chosen = found.filter((f) => ticked.has(f.id));
  const people = new Set(chosen.map((f) => f.employeeId)).size;
  const tick = (ids, on) => setTicked((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });

  const save = async () => {
    if (once.current || !chosen.length) return;
    if (!(await confirm({ title: 'تحديث بيانات النظام', message: `سيتم تحديث ${chosen.length} معلومة لعدد ${people} موظف في النظام، منها ${chosen.filter((f) => !['fill', 'repair'].includes(f.kind)).length} قيمة ستُستبدل بقيمة الملف. يمكنك التراجع لاحقاً من «التحديثات السابقة».`, confirmText: 'تحديث' }))) return;
    once.current = true;
    setBusy(true);
    const records = new Map(job.records.map((r) => [r.id, r]));
    const names = new Map(chosen.map((f) => [f.employeeId, f.name]));
    let updated = 0;
    const problems = [];
    try {
      for (const updates of toRequests(chosen, records)) {
        const { data } = (await toolsAPI.applyUpdates({ source_name: job.fileName, updates })).data;
        updated += data.updated;
        for (const r of data.results) {
          if (!r.ok) problems.push(`${names.get(r.employee_id) || 'موظف'}: ${r.message}`);
          for (const s of r.skipped || []) problems.push(`${names.get(r.employee_id)}: ${s.label || ''} ${s.message || ''}`.trim());
        }
      }
    } catch (e) { problems.push(e.response?.data?.message || 'انقطع الاتصال قبل اكتمال التحديث. ما تم حفظه يظهر في «التحديثات السابقة».'); }
    once.current = false;
    setBusy(false);
    setOutcome({ updated, problems });
    onApplied();
  };

  if (outcome) {
    return (
      <Card title="نتيجة التحديث">
        <div className="tl-stack">
          {outcome.updated > 0 && <Alert tone="success">تم تحديث بيانات {outcome.updated} موظف في النظام.</Alert>}
          {outcome.problems.length > 0 && <Alert tone="warning" title={`لم يُحفظ ${outcome.problems.length}`}><ul className="tl-problems">{outcome.problems.slice(0, 50).map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
        </div>
      </Card>
    );
  }
  const fixes = !every.length ? <EmptyState icon="check-circle" title="لا يوجد ما يحتاج إلى تحديث" description="بيانات الموظفين المشتركة بين الملف والنظام متطابقة، أو لا توجد في الملف أعمدة يمكن التحديث منها." compact /> : (
    <div className="tl-stack">
      <p className="tl-muted">حددنا لك ما هو ناقص أو غير صحيح في النظام. أما المختلف، فاختر «اعتمد الملف» للمعلومة التي تثق فيها، أو حدد الموظفين واحداً واحداً من القائمة.</p>
      <FieldRules fields={fields} ticked={ticked} tick={tick} />
      {found.some((f) => f.kind === 'number') && <Alert tone="warning" title="أرقام هوية فيها خطأ كتابة في النظام">رقم التحقق في رقم النظام غير صحيح، وفي رقم الملف صحيح، والاسم مطابق. راجعها ثم حددها.</Alert>}
      {shifts.length > 0 && <Checkbox label={`أظهر أيضاً ${shifts.length} تاريخاً يختلف بيوم أو يومين فقط. سببه التحويل بين الهجري والميلادي، وليس خطأ.`} checked={withShifts} onChange={(e) => { setWithShifts(e.target.checked); if (!e.target.checked) tick(shifts.map((f) => f.id), false); }} />}
      <Toolbar><SearchInput value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} onClear={() => setSearch('')} placeholder="بحث بالاسم أو رقم الهوية…" /></Toolbar>
      {fields.length > 1 && (
        <ChipGroup aria-label="المعلومة">
          <Chip selected={!field} onClick={() => { setField(''); setPage(1); }}>الكل ({found.length})</Chip>
          {fields.map((f) => <Chip key={f.key} selected={field === f.key} onClick={() => { setField(f.key); setPage(1); }}>{f.label} ({f.n})</Chip>)}
        </ChipGroup>
      )}
      <DataTable rows={shown} selectable selectedKeys={ticked} onSelectionChange={setTicked} emptyTitle="لا توجد نتائج" dense columns={[
        { key: 'name', header: 'الموظف', mobilePrimary: true, render: (f) => <><bdi>{f.name}</bdi> <bdi className="tl-id">{f.idNumber}</bdi></> },
        { key: 'label', header: 'المعلومة' },
        { key: 'old', header: 'في النظام الآن', render: (f) => <bdi className="tl-old">{f.old || 'فارغ'}</bdi> },
        { key: 'value', header: 'من الملف', render: (f) => <strong><bdi>{shownValue(f)}</bdi></strong> },
        { key: 'kind', header: 'السبب', render: (f) => <Badge tone={KINDS[f.kind].tone}>{KINDS[f.kind].label}</Badge> },
      ]} />
      <Pagination page={current} pageSize={PAGE} total={list.length} onPageChange={setPage} />
      {busy && <Spinner label="جاري التحديث" />}
    </div>
  );
  const person = [{ key: 'name', header: 'الاسم', text: (r) => r.name }, { key: 'id', header: 'رقم الهوية', text: (r) => r.id }];
  const branch = { key: 'branch', header: 'الفرع', text: (r) => r.branch };
  return (
    <Card title="ما الذي يحتاج إلى تحديث؟" subtitle={`من «${job.fileName}»`} actions={view === 'fixes' && every.length > 0 && <Button variant="primary" icon="check" loading={busy} disabled={!chosen.length} onClick={save}>تحديث النظام ({chosen.length})</Button>}>
      <Tabs value={view} onChange={setView} ariaLabel="نتيجة الفحص" items={[
        { id: 'fixes', label: 'بيانات للتحديث', count: found.length },
        { id: 'missing', label: 'في الملف وغير موجودين في النظام', count: gaps.missing.length },
        { id: 'absent', label: 'في النظام وغير موجودين في الملف', count: gaps.absent.length },
        ...(gaps.check.length ? [{ id: 'check', label: 'يحتاج تحقق', count: gaps.check.length }] : []),
      ]} />
      <div role="tabpanel" aria-labelledby={`tab-${view}`} className="tl-stack">
        {view === 'fixes' && fixes}
        {view === 'missing' && <People key="missing" rows={gaps.missing} canExport={canExport} fileName="في الملف وغير موجودين في النظام" empty="كل من في الملف موجود في النظام"
          note="لا نضيفهم تلقائياً. قد يكونون موظفين لم يُسجلوا بعد، أو في الأرشيف." columns={[...person, { key: 'state', header: 'الحالة في النظام', text: (r) => (r.state ? `في الأرشيف: ${r.state}` : 'غير مسجل') }]} />}
        {view === 'absent' && <People key="absent" rows={gaps.absent} canExport={canExport} fileName="في النظام وغير موجودين في الملف" empty="كل موظفي النظام موجودون في الملف"
          note="قد يكونون تركوا العمل أو لم يُسجلوا لدى الجهة. إذا كان الملف يخص فرعاً واحداً فاختر ذلك الفرع فقط. لا ننقل أحداً إلى الأرشيف تلقائياً." columns={[...person, branch]} />}
        {view === 'check' && <People key="check" rows={gaps.check} canExport={canExport} fileName="يحتاج تحقق" empty="" note="غالباً الشخص نفسه، لكن يوجد ما يدعو للشك. صحّح بياناته من ملف الموظف بعد التأكد."
          columns={[{ ...person[0], header: 'الاسم في النظام' }, { ...person[1], header: 'الهوية في النظام' }, { key: 'oname', header: 'الاسم في الملف', text: (r) => r.other.name }, { key: 'oid', header: 'الهوية في الملف', text: (r) => r.other.id }, branch,
            { key: 'why', header: 'السبب', text: (r) => reasonText(r.reasons, job.systemSide === 'a' ? { a: 'النظام', b: 'الملف' } : { a: 'الملف', b: 'النظام' }) }]} />}
      </div>
    </Card>
  );
}
