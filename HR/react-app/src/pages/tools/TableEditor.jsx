/** The table of one side, open for editing: cells, columns, rows, find and replace. Every step can be undone. */
import { useMemo, useState } from 'react';
import {
  Alert, Button, Checkbox, EmptyState, FormField, Input, Modal, Pagination, RowActions, SearchInput, Select, Toolbar, useConfirm,
} from '../../ui';
import { plain } from './engine/text';
import { replaceIn, unifyColumn, valueCounts } from './engine/side';
import { mergeEdits } from './useSide';

const TYPES = {
  text: 'نص', name: 'اسم', id: 'رقم هوية', phone: 'جوال', email: 'بريد إلكتروني', iban: 'آيبان', date: 'تاريخ', number: 'رقم أو مبلغ', gender: 'الجنس', nationality: 'الجنسية', code: 'رقم مرجعي',
};
const UNIFIES = { id: 'توحيد الأرقام', phone: 'توحيد صيغة الجوال (05)', iban: 'توحيد الآيبان', date: 'توحيد التواريخ (ميلادي)', number: 'توحيد الأرقام', gender: 'توحيد (ذكر، أنثى)' };
const PAGE = 50;

function Cell({ value, label, onSave }) {
  const [draft, setDraft] = useState(null);
  if (draft === null) {
    return <button type="button" className={`tl-cell${value ? '' : ' is-empty'}`} onClick={() => setDraft(value)} aria-label={`تعديل ${label}: ${value || 'فارغ'}`}><bdi>{value || '—'}</bdi></button>;
  }
  const done = (save) => { if (save && draft.trim() !== value) onSave(draft.trim()); setDraft(null); };
  return (
    <input
      className="ui-input tl-cell-input" autoFocus data-own-escape value={draft} dir="auto" aria-label={label}
      onChange={(e) => setDraft(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }}
    />
  );
}

function ReplaceForm({ side, onClose, onDone }) {
  const [form, setForm] = useState({ column: '', find: '', to: '', whole: false });
  const { rows, columns } = side.edited;
  const found = useMemo(() => {
    const keys = form.column ? [form.column] : columns.filter((c) => c.key !== 'source').map((c) => c.key);
    return replaceIn(rows, keys, form.find.trim(), form.to, { whole: form.whole });
  }, [rows, columns, form]);
  const count = Object.keys(found).length;
  const values = useMemo(() => (form.column ? valueCounts(rows, form.column).slice(0, 200) : []), [rows, form.column]);
  return (
    <form className="tl-replace" onSubmit={(e) => { e.preventDefault(); if (count) { onDone(found, count); } }}>
      <FormField label="في العمود"><Select value={form.column} onChange={(e) => setForm({ ...form, column: e.target.value })}><option value="">كل الأعمدة</option>{columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select></FormField>
      <FormField label="ابحث عن"><Input value={form.find} list="tl-values" onChange={(e) => setForm({ ...form, find: e.target.value })} /></FormField>
      <datalist id="tl-values">{values.map((v) => <option key={v.value} value={v.value} />)}</datalist>
      <FormField label="استبدله بـ"><Input value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></FormField>
      <Checkbox label="الخلية كاملة فقط" checked={form.whole} onChange={(e) => setForm({ ...form, whole: e.target.checked })} />
      <div className="tl-actions">
        <Button type="submit" variant="primary" size="sm" disabled={!count}>{count ? `استبدال في ${count} صف` : 'استبدال'}</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>إغلاق</Button>
      </div>
    </form>
  );
}

export default function TableEditor({ side, title, onClose }) {
  const { prompt } = useConfirm();
  const [search, setSearch] = useState('');
  const [only, setOnly] = useState('all');
  const [sort, setSort] = useState(null);
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState(() => new Set());
  const [replacing, setReplacing] = useState(false);
  const [note, setNote] = useState('');
  const { edited } = side;

  const repeated = useMemo(() => new Set(side.final.duplicates.flatMap((g) => [g.main, ...g.others]).map((r) => r.id)), [side.final]);
  const rows = useMemo(() => {
    const words = plain(search).split(' ').filter(Boolean);
    let list = edited.rows;
    if (only === 'edited') list = list.filter((r) => r.edited);
    if (only === 'repeated') list = list.filter((r) => repeated.has(r.id));
    if (words.length) list = list.filter((r) => { const text = plain(edited.columns.map((c) => r.v[c.key]).join(' ')); return words.every((w) => text.includes(w)); });
    if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((x, y) => dir * String(x.v[sort.key] || '').localeCompare(String(y.v[sort.key] || ''), 'ar', { numeric: true }));
    }
    return list;
  }, [edited, search, only, sort, repeated]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * PAGE, current * PAGE);
  const hidden = edited.all.filter((c) => c.hidden);

  const setColumn = (key, change) => side.edit((s) => ({ columns: { ...s.columns, [key]: { ...s.columns[key], ...change } } }));
  const saveEdits = (added) => side.edit((s) => ({ edits: mergeEdits(s.edits, added) }));
  const rename = async (c) => {
    const label = await prompt({ title: 'تغيير اسم العمود', label: 'الاسم', defaultValue: c.label, required: true, minLength: 1, confirmText: 'حفظ' });
    if (label) setColumn(c.key, { label });
  };
  const unify = (c) => {
    const added = unifyColumn(edited.rows, c);
    const n = Object.keys(added).length;
    if (n) saveEdits(added);
    setNote(n ? `تم توحيد ${n} قيمة في «${c.label}».` : `كل قيم «${c.label}» موحدة من قبل.`);
  };
  const removePicked = () => {
    const ids = [...picked];
    side.edit((s) => ({ removed: { ...s.removed, ...Object.fromEntries(ids.map((id) => [id, true])) } }));
    setPicked(new Set());
    setNote(`تم حذف ${ids.length} صف. الملف الأصلي على جهازك لا يتغير، ويمكنك التراجع.`);
  };
  const all = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const pick = (ids, on) => setPicked((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });

  return (
    <Modal open onClose={onClose} size="full" title={title} description="اضغط على أي خلية لتعديلها. التعديلات هنا لا تغيّر ملفك الأصلي." closeOnOverlay={false} footer={<Button variant="primary" onClick={onClose}>تم</Button>}>
      <Toolbar className="tl-toolbar">
        <SearchInput value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} onClear={() => setSearch('')} placeholder="بحث في الجدول…" />
        <Select value={only} onChange={(e) => { setOnly(e.target.value); setPage(1); }} aria-label="الصفوف المعروضة">
          <option value="all">كل الصفوف</option>
          <option value="edited">الصفوف المعدلة</option>
          {repeated.size > 0 && <option value="repeated">المكررون</option>}
        </Select>
        <Button size="sm" icon="search" onClick={() => setReplacing((x) => !x)} aria-expanded={replacing}>بحث واستبدال</Button>
        <Button size="sm" icon="refresh" disabled={!side.past.length} onClick={() => { side.undo(); setNote('تم التراجع عن آخر تعديل.'); }}>تراجع</Button>
        {picked.size > 0 && <Button size="sm" variant="danger" icon="trash" onClick={removePicked}>حذف المحدد ({picked.size})</Button>}
      </Toolbar>
      {replacing && <ReplaceForm side={side} onClose={() => setReplacing(false)} onDone={(added, n) => { saveEdits(added); setNote(`تم الاستبدال في ${n} صف.`); }} />}
      {hidden.length > 0 && (
        <p className="tl-hidden">أعمدة محذوفة: {hidden.map((c) => <Button key={c.key} size="sm" variant="ghost" icon="restore" onClick={() => setColumn(c.key, { hidden: false })}>{c.label}</Button>)}</p>
      )}
      <div aria-live="polite">{note && <Alert tone="info" onClose={() => setNote('')}>{note}</Alert>}</div>

      {shown.length === 0 ? <EmptyState icon="search" title="لا توجد صفوف مطابقة" compact /> : (
        <div className="tl-grid-wrap">
          <table className="tl-grid">
            <thead>
              <tr>
                <th scope="col"><input type="checkbox" checked={all} onChange={() => pick(shown.map((r) => r.id), !all)} aria-label="تحديد صفوف هذه الصفحة" /></th>
                <th scope="col">الصف</th>
                {edited.columns.map((c) => (
                  <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <div className="tl-th">
                      <strong>{c.label}</strong>
                      <RowActions label={`خيارات العمود ${c.label}`} actions={[
                        { label: 'ترتيب تصاعدي', icon: 'chevron-up', onClick: () => setSort({ key: c.key, dir: 'asc' }) },
                        { label: 'ترتيب تنازلي', icon: 'chevron-down', onClick: () => setSort({ key: c.key, dir: 'desc' }) },
                        { label: 'تغيير الاسم', icon: 'edit', onClick: () => rename(c) },
                        { label: UNIFIES[c.type], icon: 'sparkle', hidden: !UNIFIES[c.type], onClick: () => unify(c) },
                        { label: 'حذف العمود', icon: 'trash', danger: true, hidden: edited.columns.length < 2, onClick: () => setColumn(c.key, { hidden: true }) },
                      ]} />
                    </div>
                    <select className="ui-input ui-select tl-type" value={c.type} aria-label={`نوع العمود ${c.label}`} onChange={(e) => setColumn(c.key, { type: e.target.value })}>
                      {Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={[picked.has(r.id) ? 'is-picked' : '', r.edited ? 'is-edited' : ''].filter(Boolean).join(' ') || undefined}>
                  <td><input type="checkbox" checked={picked.has(r.id)} onChange={() => pick([r.id], !picked.has(r.id))} aria-label={`تحديد الصف ${r.line}`} /></td>
                  <td className="tl-line">{r.line}</td>
                  {edited.columns.map((c) => <td key={c.key}><Cell value={r.v[c.key] || ''} label={c.label} onSave={(text) => saveEdits({ [r.id]: { [c.key]: text } })} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={current} pageSize={PAGE} total={rows.length} onPageChange={setPage} />
    </Modal>
  );
}
