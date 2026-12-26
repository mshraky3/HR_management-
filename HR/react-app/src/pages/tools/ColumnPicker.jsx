/** Which columns the new file has, in which order and under which titles, with a look at its first rows. */
import { Chip, ChipGroup, IconButton, Input } from '../../ui';

const PREVIEW = 4;

export default function ColumnPicker({ columns, onChange, names, sheet }) {
  const groups = [['both', 'بيانات الملفين'], ['a', `من ${names.a}`], ['b', `من ${names.b}`], ['info', 'معلومات المقارنة']]
    .map(([from, title]) => ({ from, title, list: columns.filter((c) => c.from === from) })).filter((g) => g.list.length);
  const set = (ids, patch) => onChange(columns.map((c) => (ids.includes(c.id) ? { ...c, ...patch } : c)));
  const on = columns.filter((c) => c.on);
  /** Moves a column past the next one that is in the file; the ones switched off in between do not count. */
  const move = (id, step) => {
    const other = on[on.findIndex((c) => c.id === id) + step];
    if (!other) return;
    const next = columns.filter((c) => c.id !== id);
    next.splice(next.findIndex((c) => c.id === other.id) + (step > 0 ? 1 : 0), 0, columns.find((c) => c.id === id));
    onChange(next);
  };
  return (
    <div className="tl-columns">
      <h3 className="tl-h3">الأعمدة في الملف ({on.length})</h3>
      <p className="tl-muted">اضغط على العمود لإضافته أو إزالته.</p>
      {groups.map((g) => {
        const all = g.list.every((c) => c.on);
        return (
          <div key={g.from} className="tl-column-group">
            <div><strong>{g.title}</strong>
              <button type="button" className="tl-link" onClick={() => set(g.list.map((c) => c.id), { on: !all })}>{all ? 'إزالة الكل' : 'إضافة الكل'}</button></div>
            <ChipGroup aria-label={g.title}>
              {g.list.map((c) => <Chip key={c.id} selected={c.on} onClick={() => set([c.id], { on: !c.on })}>{c.label || c.title}</Chip>)}
            </ChipGroup>
          </div>
        );
      })}
      {on.length > 0 && (
        <details className="tl-more">
          <summary>ترتيب الأعمدة وتغيير عناوينها</summary>
          <ol className="tl-order">
            {on.map((c, i) => (
              <li key={c.id}>
                <Input value={c.label ?? c.title} maxLength={80} aria-label={`عنوان ${c.title}`} onChange={(e) => set([c.id], { label: e.target.value })} />
                <IconButton icon="chevron-up" size="sm" label={`تقديم ${c.title}`} disabled={i === 0} onClick={() => move(c.id, -1)} />
                <IconButton icon="chevron-down" size="sm" label={`تأخير ${c.title}`} disabled={i === on.length - 1} onClick={() => move(c.id, 1)} />
              </li>
            ))}
          </ol>
        </details>
      )}
      {on.length > 0 && sheet.rows.length > 0 && (
        <div className="tl-preview" role="region" aria-label="معاينة أول الصفوف" tabIndex={0}>
          <table>
            <thead><tr>{sheet.header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
            <tbody>{sheet.rows.slice(0, PREVIEW).map((r, i) => <tr key={i}>{r.map((v, n) => <td key={n}><bdi>{v ?? ''}</bdi></td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
