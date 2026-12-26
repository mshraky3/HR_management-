/** "Find this person on the other side": the closest rows first, and a search in all that are still free. */
import { useMemo, useState } from 'react';
import { Alert, Button, EmptyState, Modal, SearchInput } from '../../ui';
import { plain } from './engine/text';
import { candidatesFor } from './engine/match';
import { reasonText } from './engine/exportFile';
import { link } from './engine/session';
import { identify } from './Results';

export default function LinkModal({ item, result, apply, onClose }) {
  const { items, ctx, types } = result;
  const [search, setSearch] = useState('');
  const [from, to] = item.a ? ['a', 'b'] : ['b', 'a'];
  const row = item[from];
  const free = useMemo(() => items.filter((i) => i.status === (to === 'a' ? 'onlyA' : 'onlyB')), [items, to]);
  const best = useMemo(() => candidatesFor(row, ctx[from], free.map((i) => i[to]), ctx[to]), [row, ctx, free, from, to]);
  const words = plain(search).split(' ').filter(Boolean);
  const list = words.length
    ? free.map((i) => i[to]).filter((r) => { const text = plain(Object.values(r.v).join(' ')); return words.every((w) => text.includes(w)); }).slice(0, 30).map((r) => ({ row: r, reasons: [] }))
    : best.filter((c) => c.p > 0.005);
  const me = identify(ctx[from], row);
  const choose = (other) => {
    const id = free.find((i) => i[to].id === other.id).id;
    apply((all) => (from === 'a' ? link(all, item.id, id, ctx.pairs, types) : link(all, id, item.id, ctx.pairs, types)));
    onClose();
  };
  return (
    <Modal open onClose={onClose} size="lg" title={`البحث عن ${me.name || me.id}`} description={`من لم يُطابق أحداً في ${ctx.names[to]}، والأقرب شبهاً أولاً.`}>
      <div className="tl-stack">
        <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch('')} placeholder={`بحث في ${ctx.names[to]}…`} />
        {list.length === 0 && !words.length && free.length > 0 ? <Alert tone="info">لا يوجد من يشبهه في {ctx.names[to]}. إذا كنت تعرفه باسم آخر فابحث عنه أعلاه.</Alert> : list.length === 0 ? <EmptyState icon="search" title={free.length ? 'لا توجد نتائج' : `كل من في ${ctx.names[to]} مرتبط من قبل`} compact /> : (
          <ul className="tl-candidates">
            {list.map(({ row: other, reasons }) => {
              const x = identify(ctx[to], other);
              return (
                <li key={other.id}>
                  <div><strong><bdi>{x.name || 'بدون اسم'}</bdi></strong> <bdi className="tl-id">{x.id}</bdi>{reasons.length > 0 && <p className="tl-muted">{reasonText(reasons, ctx.names)}</p>}</div>
                  <Button size="sm" icon="link" onClick={() => choose(other)}>هذا هو</Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
