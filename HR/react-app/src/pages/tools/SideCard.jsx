/** One side: pick files (or the system's list), then the few settings that decide which rows take part. */
import { useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, Chip, ChipGroup, FormField, Icon, IconButton, Input, Select, Spinner } from '../../ui';
import { filterable, valueCounts } from './engine/side';
import { ACCEPT, FileProblem, openFile } from './load';
import { fileSource } from './useSide';

const TITLES = { a: 'الملف الأول', b: 'الملف الثاني' };

function cleanupNote(info) {
  if (!info) return '';
  const parts = [];
  if (info.header > 0) parts.push(`${info.header} صف قبل العناوين`);
  if (info.repeated) parts.push(`${info.repeated} صف عناوين مكرر`);
  if (info.totals) parts.push(`${info.totals} صف إجمالي`);
  if (info.extra) parts.push(`${info.extra} صف خارج الجدول`);
  return parts.length ? `لم تُحسب مع البيانات: ${parts.join('، ')}` : '';
}

const headerPreview = (row) => (row || []).filter(Boolean).slice(0, 4).join(' | ').slice(0, 60);

export default function SideCard({ id, side, systemChoices, loadSystem, onEdit, onExport, onUpdateSystem, confirmLoss }) {
  const input = useRef(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [filterKey, setFilterKey] = useState('');
  const { sources, raw, edited, final } = side;

  const run = async (work) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try { await work(); } catch (e) { setError(e instanceof FileProblem ? e.message : e?.response?.data?.message || 'حدث خطأ غير متوقع. حاول مرة أخرى.'); }
    busyRef.current = false;
    setBusy(false);
  };

  const addFiles = (list) => run(async () => {
    const files = [...list];
    if (!files.length || !(await confirmLoss(side))) return;
    const opened = [];
    const problems = [];
    for (const f of files) {
      try { opened.push(fileSource(await openFile(f))); } catch (e) { problems.push(`${f.name}: ${e.message}`); }
    }
    if (opened.length) side.setSources((old) => [...old, ...opened]);
    if (problems.length) throw new FileProblem(problems.join('\n'));
  });
  const addSystem = (kind) => run(async () => { side.setSources([await loadSystem(kind)], 'النظام'); });
  const change = async (sourceId, patch) => { if (await confirmLoss(side)) side.setSources((old) => old.map((s) => (s.id === sourceId ? { ...s, ...patch } : s))); };
  const remove = async (sourceId) => { if (await confirmLoss(side)) side.setSources((old) => old.filter((s) => s.id !== sourceId)); };

  const files = sources.filter((s) => s.sheets);
  const columnsToFilter = useMemo(() => filterable(edited), [edited]);
  const activeFilters = Object.entries(side.filters).filter(([, v]) => v.length);
  const shownFilter = filterKey && columnsToFilter.some((c) => c.key === filterKey) ? filterKey : activeFilters[0]?.[0] || '';
  const filterValues = useMemo(() => (shownFilter ? valueCounts(edited.rows, shownFilter) : []), [edited, shownFilter]);
  const toggle = (value) => {
    const now = side.filters[shownFilter] || [];
    side.patch({ filters: { ...side.filters, [shownFilter]: now.includes(value) ? now.filter((v) => v !== value) : [...now, value] } });
  };

  const keyColumns = edited.columns.filter((c) => ['id', 'name', 'phone', 'code', 'text', 'iban', 'email'].includes(c.type));
  const dates = edited.columns.filter((c) => c.type === 'date');
  const labelOf = (key) => edited.columns.find((c) => c.key === key)?.label || '';
  const dropped = final.duplicates.reduce((n, g) => n + g.others.length, 0);
  const setDedupe = (value) => {
    if (value === 'none') { side.patch({ dedupe: null }); return; }
    const [keep, dateColumn] = value.split('|');
    const keyColumn = side.dedupe?.keyColumn || edited.columns.find((c) => c.role === 'id')?.key || edited.columns.find((c) => c.role === 'name')?.key || keyColumns[0]?.key;
    side.patch({ dedupe: { keyColumn, keep, dateColumn } });
  };

  const repeatField = (
    <FormField label="إذا تكرر الشخص">
      <Select value={side.dedupe ? [side.dedupe.keep, side.dedupe.dateColumn].filter(Boolean).join('|') : 'none'} onChange={(e) => setDedupe(e.target.value)}>
        <option value="none">أبقِ كل الصفوف</option>
        {dates.map((d) => <option key={d.key} value={`latest|${d.key}`}>أبقِ الأحدث حسب «{d.label}»</option>)}
        <option value="first">أبقِ أول صف</option>
        <option value="last">أبقِ آخر صف</option>
      </Select>
    </FormField>
  );

  const drop = {
    onDragOver: (e) => { e.preventDefault(); setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); },
  };
  const picker = (
    <input ref={input} type="file" accept={ACCEPT} multiple hidden aria-label={`اختيار ${TITLES[id]}`} onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; addFiles(files); }} />
  );

  if (!sources.length) {
    return (
      <Card title={TITLES[id]} className="tl-side">
        {picker}
        <button type="button" className={`tl-drop${over ? ' is-over' : ''}`} onClick={() => input.current?.click()} disabled={busy} {...drop}>
          {busy ? <Spinner size={28} label="جاري قراءة الملف" /> : <Icon name="upload" size={28} />}
          <strong>{busy ? 'جاري قراءة الملف…' : 'اسحب الملف هنا أو اضغط لاختياره'}</strong>
          <span>Excel أو PDF يحتوي على جدول. يمكن اختيار أكثر من ملف معاً.</span>
        </button>
        {error && <Alert tone="danger">{error}</Alert>}
        {systemChoices.length > 0 && (
          <div className="tl-system">
            <span>أو استخدم بيانات النظام:</span>
            {systemChoices.map((s) => <Button key={s.kind} size="sm" icon={s.icon} disabled={busy} onClick={() => addSystem(s.kind)}>{s.label}</Button>)}
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card title={TITLES[id]} className={`tl-side${over ? ' is-over' : ''}`} actions={!side.hasSystem && <Button size="sm" icon="plus" loading={busy} onClick={() => input.current?.click()}>إضافة ملف آخر</Button>}>
      {picker}
      <div className="tl-stack" {...(side.hasSystem ? {} : drop)}>
        <FormField label="الاسم في النتيجة" hint="يظهر في عناوين الأعمدة، مثل: التأمينات أو كشف الرواتب">
          <Input value={side.title} maxLength={40} onChange={(e) => side.patch({ title: e.target.value })} />
        </FormField>
        <ul className="tl-files">
          {sources.map((s) => {
            const sheet = s.sheets?.[s.sheet];
            return (
              <li key={s.id}>
                <div className="tl-file">
                  <Icon name={s.system ? 'home' : 'file-text'} size={20} />
                  <bdi title={s.name}>{s.name}</bdi>
                  <IconButton icon="x" label={`إزالة ${s.name}`} size="sm" onClick={() => remove(s.id)} />
                </div>
                {sheet && s.sheets.length > 1 && (
                  <div className="tl-file-options">
                      <FormField label="ورقة العمل">
                        <Select value={s.sheet} onChange={(e) => change(s.id, { sheet: Number(e.target.value), headerRow: undefined })} options={s.sheets.map((x, i) => ({ value: i, label: `${x.name}${x.hidden ? ' (مخفية)' : ''}` }))} />
                      </FormField>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {error && <Alert tone="danger" onClose={() => setError('')}>{error}</Alert>}

        {raw.rows.length === 0 ? <Alert tone="warning">لم نجد بيانات بهذا الاختيار. جرّب ورقة عمل أخرى أو صف عناوين آخر.</Alert> : (
          <>
            <p className="tl-count">
              <strong><bdi>{final.rows.length}</bdi></strong> صف يدخل في المقارنة
              {final.rows.length !== raw.rows.length && <> من أصل <bdi>{raw.rows.length}</bdi></>}
              <span>، <bdi>{edited.columns.length}</bdi> عمود</span>
              {cleanupNote(raw.info) && <small>{cleanupNote(raw.info)}</small>}
            </p>

            {raw.info?.hidden > 0 && (
              <div className="tl-setting is-note">
                {files.some((s) => s.allRows)
                  ? <p>تُستخدم كل الصفوف، ومنها <bdi>{raw.info.hidden}</bdi> صف مخفي بالتصفية المحفوظة في الملف.</p>
                  : <p>الملف محفوظ وفيه تصفية. استخدمنا الصفوف الظاهرة فقط، وتركنا <bdi>{raw.info.hidden}</bdi> صف مخفي.</p>}
                <Button size="sm" onClick={async () => { if (await confirmLoss(side)) { const all = !files.some((s) => s.allRows); side.setSources((old) => old.map((s) => ({ ...s, allRows: all }))); } }}>{files.some((s) => s.allRows) ? 'استخدم الظاهر فقط' : 'استخدم كل الصفوف'}</Button>
              </div>
            )}
            {(final.duplicates.length > 0 || side.dedupe) && (
              <div className="tl-setting is-note">
                <p>{final.duplicates.length > 0
                  ? <><bdi>{final.duplicates.length}</bdi> مكررون في أكثر من صف حسب «{labelOf(side.dedupe.keyColumn)}»، واستُبعد <bdi>{dropped}</bdi> صف.</>
                  : 'لا يوجد تكرار بهذا الاختيار.'}</p>
                <div className="tl-file-options">
                  {repeatField}
                  {side.dedupe && (
                    <FormField label="التكرار حسب">
                      <Select value={side.dedupe.keyColumn} onChange={(e) => side.patch({ dedupe: { ...side.dedupe, keyColumn: e.target.value } })} options={keyColumns.map((c) => ({ value: c.key, label: c.label }))} />
                    </FormField>
                  )}
                </div>
              </div>
            )}
            {columnsToFilter.length > 0 && (
              <div className="tl-file-options">
                <FormField label="استخدم بعض الصفوف فقط">
                  <Select value={shownFilter} onChange={(e) => { setFilterKey(e.target.value); if (!e.target.value) side.patch({ filters: {} }); }}>
                    <option value="">كل الصفوف</option>
                    {columnsToFilter.map((c) => <option key={c.key} value={c.key}>حسب «{c.label}»{side.filters[c.key]?.length ? ' ✓' : ''}</option>)}
                  </Select>
                </FormField>
              </div>
            )}
            {shownFilter && (
              <ChipGroup aria-label={`قيم ${labelOf(shownFilter)}`}>
                {filterValues.map((v) => (
                  <Chip key={v.value} selected={(side.filters[shownFilter] || []).includes(v.value)} onClick={() => toggle(v.value)}>{v.value || 'فارغ'} ({v.count})</Chip>
                ))}
              </ChipGroup>
            )}

            </>
        )}
            {files.length > 0 && (
              <details className="tl-more">
                <summary>خيارات إضافية</summary>
                <div className="tl-file-options">
                  {files.map((s) => (
                  <FormField key={s.id} label={files.length > 1 ? `صف العناوين في ${s.name}` : 'صف العناوين'}>
                    <Select
                      value={s.headerRow === undefined ? 'auto' : s.headerRow}
                      onChange={(e) => change(s.id, { headerRow: e.target.value === 'auto' ? undefined : Number(e.target.value) })}
                      options={[{ value: 'auto', label: 'تلقائي' }, { value: -1, label: 'الملف بدون عناوين' },
                        ...s.sheets[s.sheet].matrix.slice(0, 12).map((row, i) => ({ value: i, label: `صف ${i + 1}: ${headerPreview(row)}` })).filter((o, i) => headerPreview(s.sheets[s.sheet].matrix[i]))]}
                    />
                  </FormField>
                  ))}
                  {!side.dedupe && raw.rows.length > 0 && repeatField}
                </div>
              </details>
            )}
        {raw.rows.length > 0 && (
            <div className="tl-actions">
              <Button size="sm" icon="edit" onClick={onEdit}>عرض وتعديل الجدول</Button>
              {onExport && <Button size="sm" icon="download" onClick={onExport}>تنزيل هذا الجدول</Button>}
              {onUpdateSystem && <Button size="sm" icon="check-circle" onClick={onUpdateSystem}>تحديث بيانات النظام منه</Button>}
            </div>
        )}
      </div>
    </Card>
  );
}
