/**
 * Tools: compare two files (or a file with the system's own list), decide on the differences, save a third file,
 * and correct the system from a file. Files are read in the browser and never uploaded.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, Page, PageHeader, Tabs, employeeStatusLabel, useConfirm } from '../../ui';
import { ACCEPT, FileProblem, openFile, saveSheets } from './load';
import { defaultDedupe, editedTable, emptySide, finalTable, rawTable } from './engine/side';
import { idKey } from './engine/text';
import { AccessContext } from '../../ui/accessContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { toolsAPI } from '../../utils/api';
import { suggestPairs } from './engine/compare';
import { suggestKey } from './engine/match';
import { carryOver, runComparison } from './engine/session';
import { tableSheet } from './engine/exportFile';
import { systemTable } from './engine/system';
import { fileSource, systemSource, useSide } from './useSide';
import SideCard from './SideCard';
import TableEditor from './TableEditor';
import MethodCard from './MethodCard';
import Results from './Results';
import ExportModal from './ExportModal';
import SystemUpdates, { PastUpdates } from './SystemUpdates';
import './Tools.css';

const SYSTEM_NAMES = { employees: 'موظفو النظام', beneficiaries: 'مستفيدو النظام' };

/** What a comparison was made from. Compared as text, because the tables are worked out again on returning to the page. */
const signature = (sources, setup, ...sides) => JSON.stringify([sources, setup, ...sides.map((s) => [s.columns, s.edits, s.removed, s.filters, s.dedupe])]);

/** Work in progress survives moving to another page and back. Memory only: closing the tab forgets it. */
let kept = null;

export default function Tools() {
  const { user, access } = useAuth();
  const { showError, showSuccess } = useNotification();
  const { confirm } = useConfirm();
  const [start] = useState(() => (kept?.user === user?.username ? kept : null));
  const a = useSide(start?.a);
  const b = useSide(start?.b);
  const [custom, setCustom] = useState(start?.custom || null);
  const [result, setResult] = useState(start?.result || null);
  const [past, setPast] = useState([]);
  const [tab, setTab] = useState(start?.tab || 'files');
  const [picked, setPicked] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [job, setJob] = useState(null);
  const [version, setVersion] = useState(0);
  const [working, setWorking] = useState(false);
  const topRef = useRef(null);
  const fixInput = useRef(null);
  const fixing = useRef('');

  const mayFix = access.can('employees') && access.canEdit('employees') && access.canEdit('tools') && access.shows('identity');
  const systemChoices = useMemo(() => [
    access.can('employees') && { kind: 'employees', label: 'الموظفون', icon: 'users' },
    access.can('beneficiaries') && { kind: 'beneficiaries', label: 'المستفيدون', icon: 'graduation-cap' },
  ].filter(Boolean), [access]);

  useEffect(() => { kept = { user: user?.username, a: a.state, b: b.state, custom, result, tab: tab === 'system' ? 'files' : tab }; });
  const hasFiles = a.sources.length > 0 || b.sources.length > 0;
  useEffect(() => {
    if (!hasFiles) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasFiles]);

  const names = useMemo(() => {
    const [x, y] = [a.title.trim() || 'الملف الأول', b.title.trim() || 'الملف الثاني'];
    return x === y ? { a: `${x} (1)`, b: `${y} (2)` } : { a: x, b: y };
  }, [a.title, b.title]);

  // ---- how to compare: worked out from the files, until the user changes it
  const ready = a.final.rows.length > 0 && b.final.rows.length > 0;
  const automatic = useMemo(() => {
    if (!ready) return { pairs: [], key: null, fuzzy: true };
    const pairs = suggestPairs(a.final, b.final);
    return { pairs, key: suggestKey(a.final, b.final, pairs), fuzzy: true };
  }, [a.final, b.final, ready]);
  const setup = useMemo(() => {
    if (!custom) return automatic;
    const has = (table, k) => table.columns.some((c) => c.key === k);
    const pairs = (custom.pairs || automatic.pairs).filter((p) => has(a.final, p.a) && has(b.final, p.b));
    const key = custom.key && has(a.final, custom.key.a) && has(b.final, custom.key.b) ? custom.key : automatic.key;
    return { pairs, key, fuzzy: custom.fuzzy ?? true };
  }, [custom, automatic, a.final, b.final]);
  const sources = `${a.sources.map((s) => `${s.id}/${s.sheet}/${s.headerRow}/${s.allRows}`)}|${b.sources.map((s) => `${s.id}/${s.sheet}/${s.headerRow}/${s.allRows}`)}`;
  const lastSources = useRef(sources);
  useEffect(() => {
    if (lastSources.current === sources) return;
    lastSources.current = sources;
    setCustom(null); setResult(null); setPast([]); setPicked(new Set());
    if (fixing.current) fixing.current = ''; else setJob(null); // the file was opened for this very job
  }, [sources]);

  const inputs = signature(sources, setup, a.state, b.state);
  const stale = result && result.inputs !== inputs;
  const compare = () => {
    let run;
    try { run = runComparison(a.final, b.final, setup.pairs, setup.key, { fuzzy: setup.fuzzy }); } catch (e) {
      console.error('Comparison failed:', e);
      showError('لم تكتمل المقارنة، فلم نعرض نتيجة ناقصة. أعد المحاولة أو راجع الملفين.');
      return;
    }
    const { items, types } = run;
    const ctx = { a: a.final, b: b.final, pairs: setup.pairs, types, names, key: setup.key };
    setResult({ items: result ? carryOver(items, result.items, setup.pairs, types) : items, types, ctx, inputs, run: (result?.run || 0) + 1 });
    setPast([]);
    setPicked(new Set());
    setTab('result');
    topRef.current?.scrollIntoView({ block: 'start' });
  };
  // Renaming a side only changes headings, never the matching
  const shownResult = useMemo(() => (result ? { ...result, ctx: { ...result.ctx, names } } : null), [result, names]);
  const apply = useCallback((fn) => setResult((r) => {
    const items = fn(r.items);
    if (items === r.items) return r;
    setPast((p) => [...p.slice(-29), r.items]);
    return { ...r, items };
  }), []);
  const undo = () => { if (!past.length) return; setResult((r) => ({ ...r, items: past[past.length - 1] })); setPast((p) => p.slice(0, -1)); };

  // ---- the system's own data
  const loadSystem = useCallback(async (kind) => {
    const records = (await toolsAPI.systemRows({ source: kind })).data.data;
    if (!records.length) throw new FileProblem('لا توجد بيانات في النظام ضمن فروعك.');
    return systemSource(kind, SYSTEM_NAMES[kind], systemTable(kind, records, employeeStatusLabel), records);
  }, []);
  const openJob = (next) => { setJob((old) => ({ ...next, id: (old?.id || 0) + 1 })); setTab('system'); };
  /** Employees in the archive by ID number: somebody "missing" from the system may only be archived. */
  const loadArchive = async () => {
    if (!access.can('archive')) return new Map();
    const everyone = (await toolsAPI.systemRows({ source: 'employees', status: 'all' })).data.data;
    return new Map(everyone.filter((r) => !['active', 'pending', null].includes(r.status)).map((r) => [idKey(r.id_or_residency_number), employeeStatusLabel(r.status)]));
  };
  const startFix = async (table, fileName, ready = null) => {
    if (working) return;
    setWorking(true);
    try {
      const archived = await loadArchive();
      if (ready) openJob({ ...ready, fileName, archived });
      else {
        const source = await loadSystem('employees');
        const pairs = suggestPairs(source.table, table);
        const { items, types } = runComparison(source.table, table, pairs, suggestKey(source.table, table, pairs));
        openJob({ items, ctx: { a: source.table, b: table, pairs, types }, systemSide: 'a', records: source.records, fileName, archived });
      }
    } catch (e) { showError(e instanceof FileProblem ? e.message : e.response?.data?.message || 'تعذر تحميل بيانات النظام'); }
    setWorking(false);
  };
  const fixFrom = (id) => {
    const [side, other] = id === 'a' ? [a, b] : [b, a];
    const same = shownResult && !stale && other.system === 'employees';
    return startFix(side.final, names[id], same ? { items: shownResult.items, ctx: shownResult.ctx, systemSide: id === 'a' ? 'b' : 'a', records: other.sources[0].records } : null);
  };
  /** The short way: one file, straight to what it would change. The file also appears under "الملفات" for its settings. */
  const fixFromFile = async (file) => {
    if (working || !file) return;
    const [side, id] = !a.sources.length ? [a, 'a'] : !b.sources.length ? [b, 'b'] : [a.hasSystem ? b : a, a.hasSystem ? 'b' : 'a'];
    if (!(await confirmLoss(side))) return;
    setWorking(true);
    let source;
    try { source = fileSource(await openFile(file)); } catch (e) { showError(e.message); setWorking(false); return; }
    setWorking(false);
    const fresh = { ...emptySide(), sources: [source] };
    const raw = rawTable(fresh);
    const table = finalTable({ ...fresh, dedupe: defaultDedupe(raw) }, editedTable(fresh, raw));
    if (!table.rows.length) { showError('لم نجد جدولاً في هذا الملف.'); return; }
    if (!table.columns.some((c) => c.role === 'id')) { showError('لا يوجد في الملف عمود لرقم الهوية، فلا يمكن التحديث منه.'); return; }
    side.setSources([source], source.name);
    fixing.current = `${id}`;
    await startFix(table, source.name);
  };

  // ---- small helpers for the cards
  const confirmLoss = async (side) => {
    if (!side.past.length) return true;
    return confirm({ title: 'تغيير الملف', message: 'ستُلغى التعديلات التي عملتها على هذا الجدول. هل تريد المتابعة؟', confirmText: 'متابعة', tone: 'warning' });
  };
  const exportSide = async (side, name) => {
    try { await saveSheets([tableSheet(side.final)], `${name} - منظم`); showSuccess('تم تنزيل الملف'); } catch { showError('تعذر إنشاء الملف. حاول مرة أخرى.'); }
  };
  const mayExport = (side) => !side.hasSystem || access.canExport;
  const swap = () => { const [x, y] = [a.state, b.state]; a.setSide(y); b.setSide(x); };
  const restart = async () => {
    if (!(await confirm({ title: 'البدء من جديد', message: 'سيتم إغلاق الملفين وإلغاء كل ما عملته في هذه الصفحة. ملفاتك على جهازك لا تتأثر.', confirmText: 'البدء من جديد', tone: 'warning' }))) return;
    a.setSources([]); b.setSources([]); setTab('files');
  };

  const files = [['a', a], ['b', b]];
  const fixable = files.filter(([, s]) => s.sources.length && !s.hasSystem && s.final.rows.length);
  const card = ([id, side]) => (
    <SideCard
      key={id} id={id} side={side} systemChoices={systemChoices} loadSystem={loadSystem} confirmLoss={confirmLoss}
      onEdit={() => setEditing(id)} onExport={mayExport(side) ? () => exportSide(side, names[id]) : null}
      onUpdateSystem={mayFix && !side.hasSystem ? () => fixFrom(id) : null}
    />
  );
  const current = editing === 'a' ? a : b;

  return (
    <AccessContext.Provider value={null}>
      <Page className="tl-page">
        <PageHeader
          title="مقارنة الملفات" subtitle="قارن ملفين من Excel أو PDF، أو ملفاً مع بيانات النظام، واعرف من ينقص هنا أو هناك وما الذي اختلف."
          actions={hasFiles && <><Button icon="transfer" onClick={swap}>تبديل الطرفين</Button><Button icon="refresh" onClick={restart}>البدء من جديد</Button></>}
        />
        <div ref={topRef} />
        <Tabs value={tab} onChange={setTab} ariaLabel="خطوات المقارنة" items={[
          { id: 'files', label: 'الملفات', icon: 'file' },
          { id: 'result', label: 'النتيجة', icon: 'list-check', disabled: !result },
          ...(mayFix ? [{ id: 'system', label: 'تحديث النظام من ملف', icon: 'check-circle' }] : []),
        ]} />

        {tab === 'files' && (
          <div role="tabpanel" aria-labelledby="tab-files" className="tl-stack">
            <p className="tl-private">ملفاتك تُقرأ داخل جهازك فقط ولا تُرفع إلى أي مكان.</p>
            <div className="tl-sides">{files.map(card)}</div>
            {ready && (
              <>
                <MethodCard a={a.final} b={b.final} names={names} setup={setup} custom={Boolean(custom)} onChange={(c) => setCustom((old) => ({ pairs: setup.pairs, key: setup.key, fuzzy: setup.fuzzy, ...old, ...c }))} onReset={() => setCustom(null)} />
                <div className="tl-go"><Button variant="primary" size="lg" icon="transfer" disabled={!setup.key} onClick={compare}>{result ? 'إعادة المقارنة' : 'قارن الآن'}</Button></div>
              </>
            )}
          </div>
        )}
        {tab === 'result' && shownResult && (
          <div role="tabpanel" aria-labelledby="tab-result" className="tl-stack">
            {stale && <Alert tone="warning" action={<Button size="sm" disabled={!ready || !setup.key} onClick={compare}>إعادة المقارنة</Button>}>غيّرت الملفات أو الإعدادات بعد هذه المقارنة. قراراتك السابقة ستبقى عند الإعادة.</Alert>}
            {mayFix && files.some(([, s]) => s.system === 'employees') && fixable.length > 0 && (
              <Alert tone="info" action={<Button size="sm" loading={working} onClick={() => fixFrom(fixable[0][0])}>عرض التصحيحات</Button>}>يمكنك تحديث بيانات الموظفين في النظام من «{names[fixable[0][0]]}».</Alert>
            )}
            <Results key={result.run} result={shownResult} picked={picked} setPicked={setPicked} apply={apply} canUndo={past.length > 0} onUndo={undo} onExport={mayExport(a) && mayExport(b) ? () => setExporting(true) : null} />
          </div>
        )}
        {tab === 'system' && mayFix && (
          <div role="tabpanel" aria-labelledby="tab-system" className="tl-stack">
            <input ref={fixInput} type="file" accept={ACCEPT} hidden aria-label="اختيار ملف التحديث" onChange={(e) => { const [file] = e.target.files; e.target.value = ''; fixFromFile(file); }} />
            {job ? (
              <>
                <SystemUpdates key={job.id} job={job} identity={!access.isHr} canExport={access.canExport} onApplied={() => setVersion((v) => v + 1)} />
                <div className="tl-actions">
                  {fixable.map(([id]) => <Button key={id} icon="refresh" loading={working} onClick={() => fixFrom(id)}>إعادة الفحص من «{names[id]}»</Button>)}
                  <Button icon="upload" loading={working} onClick={() => fixInput.current?.click()}>ملف آخر</Button>
                </div>
              </>
            ) : (
              <Card title="تحديث بيانات النظام من ملف رسمي" subtitle="مثل كشف التأمينات أو ملف منصة قوى">
                <div className="tl-stack">
                  <ol className="tl-steps">
                    <li>اختر الملف. يُقرأ داخل جهازك ولا يُرفع.</li>
                    <li>نقارنه ببيانات الموظفين في النظام برقم الهوية، ونعرض ما هو ناقص أو مختلف أو خطأ.</li>
                    <li>تختار ما تعتمده من الملف. لا يتغير شيء قبل موافقتك، ويمكنك التراجع بعدها.</li>
                  </ol>
                  <div className="tl-actions">
                    <Button variant="primary" icon="upload" loading={working} onClick={() => fixInput.current?.click()}>اختر الملف</Button>
                    {fixable.map(([id]) => <Button key={id} loading={working} onClick={() => fixFrom(id)}>استخدم «{names[id]}»</Button>)}
                  </div>
                </div>
              </Card>
            )}
            <PastUpdates version={version} onUndone={() => setJob(null)} />
          </div>
        )}

        {editing && <TableEditor side={current} title={names[editing]} onClose={() => setEditing(null)} />}
        {exporting && shownResult && <ExportModal result={shownResult} picked={picked} onClose={(done) => { setExporting(false); if (done) showSuccess('تم تنزيل الملف'); }} />}
      </Page>
    </AccessContext.Provider>
  );
}
