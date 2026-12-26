/** The third file: what goes in it. */
import { useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, FormField, Input, Modal, Select } from '../../ui';
import { MODES, buildSheets, draftSheet, splitChoices } from './engine/exportFile';
import { differences, openDifferences, tally } from './engine/session';
import { saveSheets } from './load';
import ColumnPicker from './ColumnPicker';

export default function ExportModal({ result, picked, onClose }) {
  const { ctx } = result;
  const chosen = result.items.filter((i) => picked.has(i.id));
  const [mode, setMode] = useState('merged');
  const [separate, setSeparate] = useState(false);
  const [addRows, setAddRows] = useState(false);
  const [split, setSplit] = useState('');
  const [layouts, setLayouts] = useState({}); // the user's columns, kept for each kind of file
  const [stats, setStats] = useState(false);
  const [prefer, setPrefer] = useState('a');
  const [include, setInclude] = useState({ matched: true, onlyA: true, onlyB: true });
  const [onlyPicked, setOnlyPicked] = useState(false);
  const [name, setName] = useState(`مقارنة ${ctx.names.a} و${ctx.names.b}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const once = useRef(false);

  const items = useMemo(() => (onlyPicked ? result.items.filter((i) => picked.has(i.id)) : result.items), [onlyPicked, picked, result.items]);
  const n = tally(items);
  const repeated = (side) => (ctx[side].duplicates || []).reduce((sum, g) => sum + (items.some((i) => i[side] === g.main) ? g.others.length : 0), 0);
  const count = {
    full: items.length, matched: n.matched, different: items.filter((i) => i.status === 'matched' && differences(i).length).length, onlyA: n.onlyA, onlyB: n.onlyB,
    merged: (include.matched ? n.matched + n.review * 2 : 0) + (include.onlyA ? n.onlyA : 0) + (include.onlyB ? n.onlyB : 0),
    plusB: n.matched + n.review + n.onlyA + repeated('a') + (addRows ? n.onlyB + n.review : 0),
    plusA: n.matched + n.review + n.onlyB + repeated('b') + (addRows ? n.onlyA + n.review : 0),
  };
  const plus = mode === 'plusB' ? 'b' : mode === 'plusA' ? 'a' : null; // the side the additions come from

  // ---- the columns: what this kind of file can have, in the user's order
  const draft = useMemo(() => draftSheet(items, ctx, { mode, prefer, include, addRows }), [items, ctx, mode, prefer, include, addRows]);
  const layout = layouts[mode];
  const columns = useMemo(() => {
    const now = draft.cols.map((c) => ({ id: c.id, title: c.label, from: c.from, on: !c.off }));
    if (!layout) return now;
    const known = layout.map((l) => { const c = now.find((x) => x.id === l.id); return c && { ...c, on: l.on, label: l.label }; }).filter(Boolean);
    return [...known, ...now.filter((c) => !layout.some((l) => l.id === c.id))];
  }, [draft, layout]);
  const splits = useMemo(() => splitChoices(draft), [draft]);
  const splitOn = splits.some((c) => c.id === split) ? split : '';
  const options = { mode, separate: separate && !splitOn, prefer, include, addRows, stats, split: splitOn, layout: columns };
  const preview = useMemo(() => buildSheets(items, ctx, { mode, prefer, include, addRows, layout: columns })[0], [items, ctx, mode, prefer, include, addRows, columns]);
  const nothingAdded = plus && !addRows && !columns.some((c) => c.from === plus && c.on);
  const open = items.reduce((s, i) => s + (i.status === 'matched' ? openDifferences(i).length : 0), 0);
  const text = (m) => m.label.replace('الأول', ctx.names.a).replace('الثاني', ctx.names.b);
  const hint = (m) => m.hint.replace('الملف الأول', ctx.names.a).replace('الملف الثاني', ctx.names.b);

  const save = async () => {
    if (once.current) return;
    once.current = true;
    setBusy(true);
    setError('');
    try {
      await saveSheets(buildSheets(items, ctx, options), name);
      onClose(true);
    } catch (e) {
      console.error('Could not create the file:', e);
      setError('تعذر إنشاء الملف. حاول مرة أخرى.');
      setBusy(false);
    }
    once.current = false;
  };

  return (
    <Modal open onClose={() => onClose(false)} size="lg" title="إنشاء الملف الناتج" description="ملف Excel جديد. الملفان الأصليان لا يتغيران."
      footer={<><Button variant="primary" icon="download" loading={busy} disabled={!count[mode] || !preview.header.length} onClick={save}>تنزيل ({count[mode]} صف)</Button><Button onClick={() => onClose(false)}>إلغاء</Button></>}
    >
      <div className="tl-stack">
        <fieldset className="tl-modes">
          <legend>ماذا تريد في الملف؟</legend>
          {MODES.map((m) => (
            <label key={m.id} className={`tl-mode${mode === m.id ? ' is-chosen' : ''}`}>
              <input type="radio" name="tl-mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} />
              <span><strong>{text(m)}</strong><small>{hint(m)}</small></span>
              <bdi>{count[m.id]}</bdi>
            </label>
          ))}
        </fieldset>
        {mode === 'full' && !splitOn && <Checkbox label="أضف ورقة منفصلة لكل قسم (الاختلافات، المراجعة، الموجود في ملف واحد)" checked={separate} onChange={(e) => setSeparate(e.target.checked)} />}
        {mode === 'merged' && (
          <>
            <div className="tl-checks">
              <Checkbox label="الموجودون في الملفين" checked={include.matched} onChange={(e) => setInclude({ ...include, matched: e.target.checked })} />
              <Checkbox label={`من هم في ${ctx.names.a} فقط`} checked={include.onlyA} onChange={(e) => setInclude({ ...include, onlyA: e.target.checked })} />
              <Checkbox label={`من هم في ${ctx.names.b} فقط`} checked={include.onlyB} onChange={(e) => setInclude({ ...include, onlyB: e.target.checked })} />
            </div>
            <FormField label="إذا اختلفت القيمتان ولم تختر" hint="القيمة الفارغة تُعبأ دائماً من الملف الآخر">
              <Select value={prefer} onChange={(e) => setPrefer(e.target.value)} options={[{ value: 'a', label: `خذ قيمة ${ctx.names.a}` }, { value: 'b', label: `خذ قيمة ${ctx.names.b}` }]} />
            </FormField>
            {open > 0 && <Alert tone="info">{open} اختلاف لم تختر له قيمة، وسيُطبّق عليه الاختيار أعلاه.</Alert>}
          </>
        )}
        {plus && <Checkbox label={`أضف أيضاً صفوف من هم في ${ctx.names[plus]} فقط (${plus === 'b' ? n.onlyB : n.onlyA})`} checked={addRows} onChange={(e) => setAddRows(e.target.checked)} />}
        {nothingAdded && <Alert tone="info">اختر من الأسفل الأعمدة التي تريد إضافتها من «{ctx.names[plus]}».</Alert>}
        <ColumnPicker columns={columns} names={ctx.names} sheet={preview} onChange={(next) => setLayouts((old) => ({ ...old, [mode]: next }))} />
        {splits.length > 0 && (
          <FormField label="تقسيم الملف إلى أوراق" hint="مثال: ورقة لكل فرع">
            <Select value={splitOn} onChange={(e) => setSplit(e.target.value)}>
              <option value="">ورقة واحدة</option>
              {splits.map((c) => <option key={c.id} value={c.id}>حسب «{c.label}» ({c.n} أوراق)</option>)}
            </Select>
          </FormField>
        )}
        <Checkbox label="أضف ملخص الأعداد في أعلى الملف" checked={stats} onChange={(e) => setStats(e.target.checked)} />
        {chosen.length > 0 && <Checkbox label={`الصفوف المحددة فقط (${chosen.length})`} checked={onlyPicked} onChange={(e) => setOnlyPicked(e.target.checked)} />}
        <FormField label="اسم الملف"><Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></FormField>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}
