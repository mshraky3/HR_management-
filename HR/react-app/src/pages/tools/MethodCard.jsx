/** How the two sides are compared: what decides that two rows are the same, and which column faces which. */
import { keyOf } from './engine/text';
import { Alert, Button, Card, Checkbox, FormField, Icon, IconButton, Select } from '../../ui';

const KEY_TEXT = { id: 'رقم الهوية', name: 'الاسم الكامل' };

/** The steps the engine follows with these two files, in the order it follows them. */
function Steps({ a, b, names, setup }) {
  const { key, fuzzy } = setup;
  const [ca, cb] = [a.columns.find((c) => c.key === key.a), b.columns.find((c) => c.key === key.b)];
  if (!ca || !cb) return null;
  const filled = (table, c) => table.rows.filter((r) => keyOf(c.type, r.v[c.key])).length;
  const has = (role) => a.columns.some((c) => c.role === role) && b.columns.some((c) => c.role === role);
  const helpers = [['phone', 'رقم الجوال'], ['iban', 'الآيبان'], ['email', 'البريد'], ['birth_date', 'تاريخ الميلاد'], ['gender', 'الجنس'], ['nationality', 'الجنسية']].filter(([r]) => has(r)).map(([, t]) => t);
  const what = key.kind === 'id' ? 'رقم الهوية' : key.kind === 'name' ? 'الاسم الكامل' : `«${ca.label}»`;
  return (
    <div className="tl-methods">
      <h3 className="tl-h3">كيف سنقارن هذين الملفين</h3>
      <ol>
        <li>
          <strong>{what} أولاً:</strong> عمود «{ca.label}» في {names.a} مع عمود «{cb.label}» في {names.b}.
          {' '}القيمة موجودة في {filled(a, ca)} من {a.rows.length} صف، و{filled(b, cb)} من {b.rows.length} صف.
          {' '}{key.kind === 'name' ? 'لا نعتمد إلا الاسم الثلاثي فأكثر إذا كان مطابقاً وغير مكرر.' : 'التطابق يُعتمد، إلا إذا كان الاسم أو الاسم الأول مختلفاً فنسألك.'}
        </li>
        {fuzzy
          ? <li><strong>من بقي نبحث عنه بالاسم المشابه</strong>{key.kind !== 'column' && has('id') ? ' وبرقم هوية يختلف بخانة واحدة' : ''}{helpers.length ? `، ونستعين بـ: ${helpers.join('، ')}` : ''}. هذه اقتراحات فقط: لا نعتمد أياً منها قبل تأكيدك.</li>
          : <li><strong>لن نبحث عن الأسماء المشابهة</strong> لأنك أوقفت هذا الخيار.</li>}
        <li><strong>من لم نجده</strong> يظهر «غير موجود» مع السبب.</li>
      </ol>
      {key.kind === 'name' && <Alert tone="warning">لا يوجد رقم هوية مشترك بين الملفين. قد يحمل شخصان الاسم نفسه، فراجع النتيجة أو أضف عمود رقم الهوية للحصول على نتيجة مؤكدة.</Alert>}
    </div>
  );
}

export default function MethodCard({ a, b, names, setup, onChange, onReset, custom }) {
  const { pairs, key, fuzzy } = setup;
  const role = (table, r) => table.columns.find((c) => c.role === r)?.key;
  const choices = ['id', 'name'].filter((r) => role(a, r) && role(b, r)).map((r) => ({ value: r, label: KEY_TEXT[r] }));
  const label = (table, k) => table.columns.find((c) => c.key === k)?.label || '';
  const same = (p) => (label(a, p.a) === label(b, p.b) ? label(a, p.a) : `${label(a, p.a)} = ${label(b, p.b)}`);
  const columnChoices = pairs.map((p) => ({ value: `${p.a}|${p.b}`, label: `عمود: ${same(p)}` }));
  const value = !key ? '' : key.kind === 'column' ? `${key.a}|${key.b}` : key.kind;
  const setKey = (v) => {
    if (v === 'id' || v === 'name') onChange({ key: { kind: v, a: role(a, v), b: role(b, v) } });
    else { const [x, y] = v.split('|'); onChange({ key: { kind: 'column', a: x, b: y } }); }
  };
  const usedA = new Set(pairs.map((p) => p.a));
  const usedB = new Set(pairs.map((p) => p.b));
  const freeA = a.columns.filter((c) => !usedA.has(c.key) && c.key !== 'source');
  const freeB = b.columns.filter((c) => !usedB.has(c.key) && c.key !== 'source');
  const setPair = (i, side, k) => onChange({ pairs: pairs.map((p, n) => (n === i ? { ...p, [side]: k } : p)) });

  return (
    <Card title="طريقة المقارنة" subtitle="حددناها تلقائياً من الملفين، وعدّلها إذا احتجت." actions={custom && <Button size="sm" variant="ghost" icon="refresh" onClick={onReset}>العودة للتلقائي</Button>}>
      <div className="tl-stack">
        <div className="tl-file-options">
          <FormField label="نعرف أنه نفس الشخص من" hint={value === 'id' ? 'أدق طريقة. من ليس له رقم أو في رقمه خطأ يُقترح عليك للمراجعة.' : undefined}>
            <Select value={value} onChange={(e) => setKey(e.target.value)} placeholder={value ? undefined : 'اختر'} options={[...choices, ...columnChoices]} />
          </FormField>
        </div>
        <Checkbox
          label="اقترح المتشابهين أيضاً: أسماء مكتوبة بشكل مختلف (أ، إ، آ، ا / ة، ه / ى، ي) وأرقام فيها خطأ كتابة"
          checked={fuzzy} onChange={(e) => onChange({ fuzzy: e.target.checked })}
        />
        {key && <Steps a={a} b={b} names={names} setup={setup} />}
        {!key && <Alert tone="warning">لم نجد عموداً مشتركاً بين الملفين. اربط عمودين من الأسفل ثم اختر طريقة المطابقة.</Alert>}

        <div>
          <h3 className="tl-h3">الأعمدة التي نقارنها ({pairs.length})</h3>
          <p className="tl-muted">الأعمدة غير المذكورة هنا لا تُقارن، لكنها تظهر في الملف الناتج.</p>
          <ul className="tl-pairs">
            <li className="tl-pair is-head" aria-hidden="true"><span>{names.a}</span><span /><span>{names.b}</span><span /></li>
            {pairs.map((p, i) => (
              <li key={`${p.a}|${p.b}`} className="tl-pair">
                <Select value={p.a} aria-label={`عمود من ${names.a}`} onChange={(e) => setPair(i, 'a', e.target.value)} options={a.columns.filter((c) => c.key === p.a || freeA.includes(c)).map((c) => ({ value: c.key, label: c.label }))} />
                <Icon name="transfer" size={18} />
                <Select value={p.b} aria-label={`عمود من ${names.b}`} onChange={(e) => setPair(i, 'b', e.target.value)} options={b.columns.filter((c) => c.key === p.b || freeB.includes(c)).map((c) => ({ value: c.key, label: c.label }))} />
                <IconButton icon="x" size="sm" label={`عدم مقارنة ${same(p)}`} onClick={() => onChange({ pairs: pairs.filter((_, n) => n !== i) })} />
              </li>
            ))}
          </ul>
          {freeA.length > 0 && freeB.length > 0 && (
            <Button size="sm" icon="plus" onClick={() => onChange({ pairs: [...pairs, { a: freeA[0].key, b: freeB[0].key }] })}>مقارنة عمودين آخرين</Button>
          )}
        </div>
      </div>
    </Card>
  );
}
