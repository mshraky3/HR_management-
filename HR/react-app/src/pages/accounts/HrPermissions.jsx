import { Alert, Checkbox, Button } from '../../ui';
import './HrPermissions.css';

const LEVELS = [
  { value: '', label: 'مخفي' },
  { value: 'view', label: 'اطلاع' },
  { value: 'edit', label: 'اطلاع وتعديل' },
];

/** What a new account starts with: daily HR work, nothing about beneficiaries, every sensitive value hidden. */
export const SUGGESTED = {
  all_branches: false,
  can_export: false,
  sections: {
    employees: 'edit', expiry: 'edit', statistics: 'view', archive: 'view', branch_documents: 'view',
    payroll: 'view', letters: 'view', requests: 'edit', suggestions: 'view', tools: 'view',
  },
  show: { contact: false, identity: false, financial: false, medical: false },
};

/** Pages that print whole records: they stay closed until what they print is shown to the account. */
const PRINTS = {
  certificates: { export: true, kinds: ['contact', 'identity', 'financial'] },
  reports: { export: true, kinds: [] },
  letters: { export: false, kinds: ['identity'], what: 'إنشاء الخطاب وتنزيله' },
};

function missingFor(key, permissions, sensitive) {
  const need = PRINTS[key];
  if (!need || !permissions.sections[key]) return null;
  const parts = [];
  if (need.export && !permissions.can_export) parts.push('السماح بتنزيل الملفات');
  for (const kind of need.kinds) {
    if (!permissions.show[kind]) parts.push(`إظهار «${sensitive.find((s) => s.key === kind)?.label || kind}»`);
  }
  if (!parts.length) return null;
  return `${need.what || 'هذه الصفحة'} ${need.what ? 'يحتاج' : 'تحتاج'}: ${parts.join('، ')}`;
}

/**
 * HrPermissions: which pages an HR manager opens, what stays hidden everywhere, and whether files may be downloaded.
 * `sections` and `sensitive` come from the server, so the list here can never drift from what is enforced.
 */
export default function HrPermissions({ value, onChange, sections, sensitive }) {
  const setSection = (key, level) => {
    const next = { ...value.sections };
    if (level) next[key] = level; else delete next[key];
    onChange({ ...value, sections: next });
  };
  const setAll = (level) => {
    const next = {};
    if (level) {
      for (const s of sections) {
        if (s.limited === false && !value.all_branches) continue;
        if (s.sensitive) { if (value.sections[s.key]) next[s.key] = value.sections[s.key]; continue; }
        next[s.key] = level;
      }
    }
    onChange({ ...value, sections: next });
  };
  const shown = sensitive.filter((s) => value.show[s.key]);

  return (
    <>
      <fieldset className="ui-picker">
        <legend className="ui-field-label">الأقسام التي يفتحها الحساب</legend>
        <div className="ui-picker-tools">
          <Button size="sm" variant="secondary" onClick={() => onChange({ ...value, sections: { ...SUGGESTED.sections } })}>الصلاحيات المقترحة</Button>
          <Button size="sm" variant="secondary" onClick={() => setAll('view')}>اطلاع على الكل</Button>
          <Button size="sm" variant="ghost" onClick={() => setAll('')}>إخفاء الكل</Button>
        </div>
        <ul className="hrp-list">
          {sections.map((s) => {
            const closed = s.limited === false && !value.all_branches;
            const level = closed ? '' : (value.sections[s.key] || '');
            const missing = missingFor(s.key, value, sensitive);
            return (
              <li key={s.key} className={`hrp-row${level ? ' is-on' : ''}`}>
                <div className="hrp-text">
                  <strong>{s.label}{' '}{s.sensitive && <span className="hrp-flag">بيانات حساسة</span>}</strong>
                  {s.hint && <span>{closed ? 'متاح للحسابات التي ترى جميع الفروع فقط' : s.hint}</span>}
                  {missing && <span className="hrp-need">{missing}</span>}
                </div>
                <div className="hrp-levels" role="radiogroup" aria-label={s.label}>
                  {LEVELS.filter((l) => l.value !== 'edit' || s.edit).map((l) => (
                    <button
                      key={l.value || 'none'}
                      type="button"
                      role="radio"
                      aria-checked={level === l.value}
                      disabled={closed && l.value !== ''}
                      className={`hrp-level${level === l.value ? ' is-active' : ''}`}
                      onClick={() => setSection(s.key, l.value)}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <fieldset className="ui-picker">
        <legend className="ui-field-label">البيانات المخفية</legend>
        <p className="hrp-note">تظهر بدلها نقاط <bdi>•••••</bdi> في كل الصفحات، حتى داخل الملاحظات وسجل التعديلات. فعّل ما يحتاجه عمله فقط.</p>
        <div className="hrp-checks">
          {sensitive.map((s) => (
            <Checkbox
              key={s.key}
              checked={value.show[s.key]}
              onChange={(e) => onChange({ ...value, show: { ...value.show, [s.key]: e.target.checked } })}
              label={`إظهار ${s.label}`}
            />
          ))}
          <Checkbox
            checked={value.can_export}
            onChange={(e) => onChange({ ...value, can_export: e.target.checked })}
            label="السماح بتنزيل الملفات والتقارير (يُسجَّل كل تنزيل باسمه)"
          />
        </div>
        {value.sections.employee_documents && (!value.show.identity || !value.show.contact) && (
          <Alert tone="warning">قسم «مستندات الموظفين» يعرض صور الهوية والعقود نفسها، والأرقام مقروءة فيها حتى لو كانت مخفية في الجداول.</Alert>
        )}
        {value.can_export && shown.length > 0 && (
          <Alert tone="warning">يستطيع هذا الحساب تنزيل ملفات تحتوي على: {shown.map((s) => s.label).join('، ')}.</Alert>
        )}
      </fieldset>
    </>
  );
}
