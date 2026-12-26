/** The result: who is in both, who is missing, what differs, and the decision on each. */
import { useMemo, useState } from 'react';
import {
  Badge, Button, Card, Checkbox, Chip, ChipGroup, EmptyState, IconButton, Input, Pagination, SearchInput, Tabs, Toolbar, useConfirm,
} from '../../ui';
import { plain } from './engine/text';
import { accept, choose, differences, openDifferences, separate, setNote, tally } from './engine/session';
import { METHODS, STATUS_TEXT, methodCounts, methodOf, reasonText } from './engine/exportFile';
import LinkModal from './LinkModal';

const PAGE = 30;
const keyColumn = (table, role) => table.columns.find((c) => c.role === role)?.key;

/** Name and number shown for a row, whatever the file calls them. */
export function identify(table, row) {
  if (!row) return { name: '', id: '' };
  const name = row.v[keyColumn(table, 'name')] || '';
  const id = row.v[keyColumn(table, 'id')] || '';
  if (name || id) return { name, id };
  const [first, second] = table.columns.filter((c) => c.key !== 'source' && row.v[c.key]).slice(0, 2);
  return { name: first ? row.v[first.key] : '', id: second ? row.v[second.key] : '' };
}

function Value({ text, chosen, onPick, from }) {
  return (
    <button type="button" className={`tl-value${chosen ? ' is-chosen' : ''}${text ? '' : ' is-empty'}`} aria-pressed={chosen} onClick={onPick} aria-label={`اعتماد قيمة ${from}: ${text || 'فارغ'}`}>
      <small>{from}</small><bdi>{text || 'فارغ'}</bdi>
    </button>
  );
}

function Difference({ item, index, ctx, onChoose }) {
  const pair = ctx.pairs[index];
  const picked = item.values[index];
  const { prompt } = useConfirm();
  const [va, vb] = [item.a.v[pair.a] || '', item.b.v[pair.b] || ''];
  const label = ctx.a.columns.find((c) => c.key === pair.a).label;
  const other = async () => {
    const text = await prompt({ title: `قيمة أخرى: ${label}`, label: 'القيمة الصحيحة', defaultValue: picked?.text ?? (va || vb), required: true, minLength: 1, confirmText: 'اعتماد' });
    if (text) onChoose({ text });
  };
  const toggle = (side) => onChoose(picked?.side === side ? null : { side });
  return (
    <div className="tl-diff">
      <span className="tl-diff-label">{label}</span>
      <Value text={va} from={ctx.names.a} chosen={picked?.side === 'a'} onPick={() => toggle('a')} />
      <Value text={vb} from={ctx.names.b} chosen={picked?.side === 'b'} onPick={() => toggle('b')} />
      {picked?.text !== undefined
        ? <Value text={picked.text} from="قيمة أخرى" chosen onPick={() => onChoose(null)} />
        : <IconButton icon="edit" size="sm" label={`كتابة قيمة أخرى لـ${label}`} onClick={other} />}
    </div>
  );
}

function Item({ item, ctx, picked, onPick, apply, onLink }) {
  const [open, setOpen] = useState(false);
  const [a, b] = [identify(ctx.a, item.a), identify(ctx.b, item.b)];
  const both = item.a && item.b;
  const main = item.a ? a : b;
  const diff = both ? differences(item) : [];
  const review = item.status === 'review';
  const undecided = openDifferences(item).length;
  const rest = both ? ctx.pairs.map((_, i) => i).filter((i) => !diff.includes(i) && item.states[i] !== 'none') : [];
  const extras = [['a', item.a], ['b', item.b]].filter(([, row]) => row).flatMap(([side, row]) => ctx[side].columns
    .filter((c) => row.v[c.key] && (!both || !ctx.pairs.some((p) => p[side] === c.key))).map((c) => ({ side, label: c.label, text: row.v[c.key], key: `${side}${c.key}` })));
  const tone = review ? 'warning' : !both ? 'neutral' : diff.length ? (undecided ? 'info' : 'success') : 'success';
  const badge = !both ? `فقط في ${item.a ? ctx.names.a : ctx.names.b}` : review ? STATUS_TEXT.review : diff.length ? (undecided ? `${undecided} اختلاف` : 'تم الاختيار') : 'متطابق';

  return (
    <li className={`tl-item${picked ? ' is-picked' : ''}`}>
      <input type="checkbox" checked={picked} onChange={onPick} aria-label={`تحديد ${main.name || main.id}`} />
      <div className="tl-item-main">
        <div className="tl-item-head">
          <strong><bdi>{main.name || main.id || 'بدون اسم'}</bdi></strong>
          {main.name && main.id && <bdi className="tl-id">{main.id}</bdi>}
          <Badge tone={tone}>{badge}</Badge>
        </div>
        {review && (
          <div className="tl-ask">
            <div className="tl-ask-two">
              <span><small>{ctx.names.a}</small><bdi>{a.name}</bdi><bdi className="tl-id">{a.id || 'بدون رقم'}</bdi></span>
              <span><small>{ctx.names.b}</small><bdi>{b.name}</bdi><bdi className="tl-id">{b.id || 'بدون رقم'}</bdi></span>
            </div>
          </div>
        )}
        <p className="tl-muted">{both && <strong>طريقة المطابقة: {METHODS[methodOf(item)].label}. </strong>}{reasonText(item.reasons, ctx.names)}</p>
        {!review && diff.map((i) => <Difference key={i} item={item} index={i} ctx={ctx} onChoose={(v) => apply((items) => choose(items, [item.id], i, v))} />)}
        {open && (
          <>
            <dl className="tl-details">
              {(review ? diff : []).concat(rest).map((i) => {
                const p = ctx.pairs[i];
                const [x, y] = [item.a.v[p.a], item.b.v[p.b]];
                return <div key={i}><dt>{ctx.a.columns.find((c) => c.key === p.a).label}</dt><dd><bdi>{x || 'فارغ'}</bdi>{x !== y && <> / <bdi>{y || 'فارغ'}</bdi></>}</dd></div>;
              })}
              {extras.map((e) => <div key={e.key}><dt>{e.label}{both && <small> ({ctx.names[e.side]})</small>}</dt><dd><bdi>{e.text}</bdi></dd></div>)}
            </dl>
            <label className="tl-note"><span>ملاحظة تظهر في الملف الناتج</span><Input defaultValue={item.note} maxLength={300} onBlur={(e) => { if (e.target.value.trim() !== item.note) apply((items) => setNote(items, item.id, e.target.value.trim())); }} /></label>
          </>
        )}
      </div>
      <div className="tl-item-actions">
        {review && <Button size="sm" variant="primary" icon="check" onClick={() => apply((items) => accept(items, [item.id]))}>نفس الشخص</Button>}
        {review && <Button size="sm" icon="x" onClick={() => apply((items) => separate(items, [item.id]))}>شخصان مختلفان</Button>}
        {!both && <Button size="sm" icon="link" onClick={() => onLink(item)}>ابحث عنه في الطرف الآخر</Button>}
        <Button size="sm" variant="ghost" icon={open ? 'chevron-up' : 'chevron-down'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'إخفاء' : 'التفاصيل'}</Button>
        {!review && both && item.how !== 'id' && <Button size="sm" variant="ghost" icon="x" onClick={() => apply((items) => separate(items, [item.id]))}>فك الربط</Button>}
      </div>
    </li>
  );
}

export default function Results({ result, picked, setPicked, apply, canUndo, onUndo, onExport }) {
  const { items, ctx } = result;
  const counts = useMemo(() => tally(items), [items]);
  const [tab, setTab] = useState(() => (counts.review ? 'review' : counts.different ? 'different' : counts.onlyA ? 'onlyA' : counts.onlyB ? 'onlyB' : 'same'));
  const [search, setSearch] = useState('');
  const [column, setColumn] = useState(-1);
  const [openOnly, setOpenOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [linking, setLinking] = useState(null);

  const inTab = useMemo(() => items.filter((i) => {
    if (tab === 'all') return true;
    if (tab === 'same') return i.status === 'matched' && !differences(i).length;
    if (tab === 'different') return i.status === 'matched' && differences(i).length > 0;
    return i.status === tab;
  }), [items, tab]);
  const byColumn = useMemo(() => {
    if (tab !== 'different') return [];
    return ctx.pairs.map((p, i) => ({ i, label: ctx.a.columns.find((c) => c.key === p.a).label, n: inTab.filter((x) => differences(x).includes(i)).length })).filter((c) => c.n);
  }, [inTab, tab, ctx]);
  const list = useMemo(() => {
    const words = plain(search).split(' ').filter(Boolean);
    return inTab.filter((i) => {
      if (tab === 'different' && column >= 0 && !differences(i).includes(column)) return false;
      if (tab === 'different' && openOnly && !openDifferences(i).length) return false;
      if (!words.length) return true;
      const text = plain(`${i.a ? Object.values(i.a.v).join(' ') : ''} ${i.b ? Object.values(i.b.v).join(' ') : ''}`);
      return words.every((w) => text.includes(w));
    });
  }, [inTab, search, tab, column, openOnly]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const current = Math.min(page, pages);
  const shown = list.slice((current - 1) * PAGE, current * PAGE);

  const chosen = list.filter((i) => picked.has(i.id));
  const target = chosen.length ? chosen : list;
  const targetText = chosen.length ? `المحدد (${chosen.length})` : `الكل (${list.length})`;
  const move = (id) => { setTab(id); setPage(1); setColumn(-1); setOpenOnly(false); };
  const pick = (ids, on) => setPicked((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });
  const allPicked = list.length > 0 && chosen.length === list.length;
  const takeSide = (side) => apply((all) => {
    const columns = column >= 0 ? [column] : ctx.pairs.map((_, i) => i);
    return columns.reduce((acc, i) => choose(acc, target.filter((x) => differences(x).includes(i)).map((x) => x.id), i, side ? { side } : null), all);
  });

  const tabs = [
    { id: 'review', label: 'يحتاج مراجعة', count: counts.review },
    { id: 'different', label: 'بياناتهم مختلفة', count: counts.different },
    { id: 'onlyA', label: `فقط في ${ctx.names.a}`, count: counts.onlyA },
    { id: 'onlyB', label: `فقط في ${ctx.names.b}`, count: counts.onlyB },
    { id: 'same', label: 'متطابقون', count: counts.matched - counts.different },
    { id: 'all', label: 'الكل', count: items.length },
  ];
  const EMPTY = {
    review: 'لا يوجد من يحتاج مراجعة', different: 'لا توجد اختلافات في الأعمدة المقارنة', same: 'لا يوجد من تتطابق بياناته كلها',
    onlyA: `كل من في ${ctx.names.a} موجود في ${ctx.names.b}`, onlyB: `كل من في ${ctx.names.b} موجود في ${ctx.names.a}`, all: 'لا توجد بيانات',
  };

  return (
    <Card className="tl-results" title="نتيجة المقارنة" subtitle={`${counts.matched} موجود في الملفين، و${counts.onlyA + counts.onlyB} في ملف واحد فقط`}
      actions={<>
        <Button size="sm" icon="refresh" disabled={!canUndo} onClick={onUndo}>تراجع</Button>
        {onExport && <Button variant="primary" icon="download" onClick={onExport}>إنشاء الملف الناتج</Button>}
      </>}
    >
      <div className="tl-methods">
        <h3 className="tl-h3">كيف طابقنا الأشخاص</h3>
        <ul>
          {methodCounts(items).filter((m) => m.id !== 'none').map((m) => (
            <li key={m.id}><bdi>{m.count}</bdi> <span>{m.label}</span> <Badge tone={m.sure && !m.says ? 'success' : 'warning'}>{m.says || (m.sure ? 'معتمد' : 'ينتظر تأكيدك')}</Badge></li>
          ))}
        </ul>
      </div>
      <Tabs items={tabs} value={tab} onChange={move} ariaLabel="أقسام النتيجة" />
      <div role="tabpanel" aria-labelledby={`tab-${tab}`} className="tl-stack">
        {tab === 'review' && counts.review > 0 && <p className="tl-muted">هؤلاء غالباً نفس الشخص لكن يوجد ما يدعو للشك. أكّد أو ارفض. ما لم يُحسم يظهر في الملف الناتج بحالة «يحتاج تأكيد».</p>}
        {tab === 'different' && counts.different > 0 && <p className="tl-muted">اضغط على القيمة الصحيحة. تُستخدم في «ملف واحد مدمج» وفي تصحيح بيانات النظام.</p>}
        <Toolbar>
          <SearchInput value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} onClear={() => setSearch('')} placeholder="بحث بالاسم أو الرقم أو أي معلومة…" />
          {tab === 'different' && <Checkbox label="ما لم يُختر فقط" checked={openOnly} onChange={(e) => { setOpenOnly(e.target.checked); setPage(1); }} />}
        </Toolbar>
        {byColumn.length > 1 && (
          <ChipGroup aria-label="الاختلاف في">
            <Chip selected={column < 0} onClick={() => { setColumn(-1); setPage(1); }}>كل الأعمدة</Chip>
            {byColumn.map((c) => <Chip key={c.i} selected={column === c.i} onClick={() => { setColumn(c.i); setPage(1); }}>{c.label} ({c.n})</Chip>)}
          </ChipGroup>
        )}
        {list.length === 0 ? <EmptyState icon={inTab.length ? 'search' : 'check-circle'} title={inTab.length ? 'لا توجد نتائج بهذا البحث' : EMPTY[tab]} compact /> : (
          <>
            <div className="tl-bulk">
              <Checkbox label={chosen.length ? `تم تحديد ${chosen.length}` : 'تحديد الكل'} checked={allPicked} onChange={() => pick(list.map((i) => i.id), !allPicked)} />
              {tab === 'review' && <>
                <Button size="sm" onClick={() => apply((all) => accept(all, target.map((i) => i.id)))}>نفس الشخص: {targetText}</Button>
                <Button size="sm" onClick={() => apply((all) => separate(all, target.map((i) => i.id)))}>مختلفون: {targetText}</Button>
              </>}
              {tab === 'different' && <>
                <Button size="sm" onClick={() => takeSide('a')}>اعتماد {ctx.names.a}: {targetText}</Button>
                <Button size="sm" onClick={() => takeSide('b')}>اعتماد {ctx.names.b}: {targetText}</Button>
                <Button size="sm" variant="ghost" onClick={() => takeSide(null)}>إلغاء الاختيار</Button>
              </>}
            </div>
            <ul className="tl-items">
              {shown.map((i) => <Item key={i.id} item={i} ctx={ctx} picked={picked.has(i.id)} onPick={() => pick([i.id], !picked.has(i.id))} apply={apply} onLink={setLinking} />)}
            </ul>
            <Pagination page={current} pageSize={PAGE} total={list.length} onPageChange={setPage} />
          </>
        )}
      </div>
      {linking && <LinkModal item={linking} result={result} apply={apply} onClose={() => setLinking(null)} />}
    </Card>
  );
}
