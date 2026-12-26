/**
 * HR manager accounts: the headquarters creates them, chooses their branches, the pages they open and the data
 * that stays hidden from them. A change applies on the account's next click. Downloads show in the activity log.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Page, PageHeader, Card, Tabs, Toolbar, SearchInput, Button, Badge, DataTable, RowActions, Modal, FormField, Input, Alert,
  useConfirm,
} from '../ui';
import { usersAPI, branchesAPI } from '../utils/api';
import { useNotification } from '../contexts/NotificationContext';
import { normalizeSearch } from './employees/employeeUtils';
import { AccountStatusBadge, LastLogin, ActivityModal, TempPasswordModal } from './accounts/shared';
import BranchPicker from './accounts/BranchPicker';
import HrPermissions, { SUGGESTED } from './accounts/HrPermissions';

const emptyForm = () => ({
  username: '', password: '', full_name: '', email: '', branch_ids: [],
  permissions: { ...SUGGESTED, sections: { ...SUGGESTED.sections }, show: { ...SUGGESTED.show } },
});

export default function HrAccounts() {
  const { showError, showSuccess } = useNotification();
  const { confirm } = useConfirm();

  const [tab, setTab] = useState('active');
  const [data, setData] = useState({ accounts: [], sections: [], sensitive: [] });
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');

  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const errorRef = useRef(null);
  const [tempPassword, setTempPassword] = useState(null);
  const [activityFor, setActivityFor] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(false);
    usersAPI.getHrManagers()
      .then((res) => setData(res.data.data))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    branchesAPI.getAll({ is_active: true }).then((res) => setBranches(res.data.data || [])).catch(() => {});
  }, []);
  useEffect(() => { if (formError) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [formError]);

  const rows = useMemo(() => {
    const q = normalizeSearch(search);
    return data.accounts
      .filter((a) => (a.is_active !== false) === (tab === 'active'))
      .filter((a) => !q || normalizeSearch(`${a.full_name} ${a.username} ${a.email || ''} ${a.assigned_branches.map((b) => b.branch_name).join(' ')}`).includes(q));
  }, [data.accounts, search, tab]);

  const openCreate = () => { setForm(emptyForm()); setFormError(''); };
  const openEdit = (a) => {
    setForm({
      id: a.id, username: a.username, full_name: a.full_name || '', email: a.email || '',
      branch_ids: a.assigned_branches.map((b) => b.branch_id), permissions: a.permissions,
    });
    setFormError('');
  };
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const setPermissions = (permissions) => setForm((f) => ({ ...f, permissions }));

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const fail = (message) => setFormError(message);
    setFormError('');
    if (!form.id && form.password.length < 6) return fail('كلمة المرور يجب أن تكون 6 أحرف على الأقل');
    if (!form.permissions.all_branches && form.branch_ids.length === 0) return fail('اختر فرعاً واحداً على الأقل، أو اختر جميع الفروع');
    if (Object.keys(form.permissions.sections).length === 0) return fail('اختر قسماً واحداً على الأقل يستطيع الحساب فتحه');
    busy.current = true;
    setSaving(true);
    try {
      const { id, ...payload } = form;
      if (id) await usersAPI.updateHrManager(id, payload);
      else await usersAPI.createHrManager(payload);
      showSuccess(id ? 'تم حفظ الحساب والصلاحيات' : 'تم إنشاء الحساب');
      setForm(null);
      load();
    } catch (err) {
      fail(err.response?.data?.message || 'فشل حفظ الحساب');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const run = async (action, success, failure) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await action();
      if (success) showSuccess(success);
      load();
      return res;
    } catch (err) {
      showError(err.response?.data?.message || failure);
    } finally {
      busy.current = false;
    }
  };
  const disable = async (a) => {
    const ok = await confirm({
      title: 'تعطيل الحساب',
      message: `سيتم تسجيل خروج ${a.full_name || a.username} فوراً. تبقى الصلاحيات والفروع محفوظة إن أعدت تفعيله.`,
      tone: 'danger',
      confirmText: 'تعطيل الحساب',
    });
    if (ok) run(() => usersAPI.delete(a.id), 'تم تعطيل الحساب', 'فشل تعطيل الحساب');
  };
  const reset = async (a) => {
    const ok = await confirm({
      title: 'كلمة مرور مؤقتة',
      message: `سيتم إنشاء كلمة مرور مؤقتة لـ ${a.full_name || a.username} وتنتهي جلساته الحالية.`,
      confirmText: 'إنشاء كلمة مرور',
    });
    if (!ok) return;
    const res = await run(() => usersAPI.resetPassword(a.id), '', 'فشل إنشاء كلمة المرور');
    if (res) setTempPassword(res.data.data);
  };

  const columns = [
    {
      key: 'name', header: 'الحساب', mobilePrimary: true,
      render: (a) => (
        <div className="ui-cell-stack">
          <strong>{a.full_name || '—'}</strong>
          <bdi className="ui-cell-sub">{a.username}</bdi>
        </div>
      ),
    },
    {
      key: 'branches', header: 'الفروع',
      render: (a) => {
        if (a.permissions.all_branches) return <Badge tone="info">جميع الفروع</Badge>;
        const list = a.assigned_branches;
        if (list.length === 0) return <Badge tone="warning">بدون فروع</Badge>;
        return (
          <div className="ui-chips" title={list.map((b) => b.branch_name).join('، ')}>
            {list.slice(0, 2).map((b) => <Badge key={b.branch_id}>{b.branch_name}</Badge>)}
            {list.length > 2 && <Badge tone="info">+{list.length - 2}</Badge>}
          </div>
        );
      },
    },
    {
      key: 'sections', header: 'الأقسام',
      render: (a) => {
        const names = data.sections.filter((s) => a.permissions.sections[s.key]);
        const edits = names.filter((s) => a.permissions.sections[s.key] === 'edit').length;
        return (
          <div className="ui-cell-stack" title={names.map((s) => s.label).join('، ')}>
            <span>{names.length} من {data.sections.length}</span>
            <span className="ui-cell-sub">{edits ? `يعدّل في ${edits}` : 'اطلاع فقط'}</span>
          </div>
        );
      },
    },
    {
      key: 'sees', header: 'يرى من البيانات الحساسة', mobileHidden: true,
      render: (a) => {
        const seen = data.sensitive.filter((s) => a.permissions.show[s.key]);
        return (
          <div className="ui-chips">
            {seen.length === 0 && <Badge tone="success">كلها مخفية</Badge>}
            {seen.map((s) => <Badge key={s.key} tone="warning">{s.label}</Badge>)}
            {a.permissions.can_export && <Badge tone="warning">يحمّل الملفات</Badge>}
          </div>
        );
      },
    },
    { key: 'last', header: 'آخر دخول', render: (a) => <LastLogin value={a.last_login_at} /> },
    { key: 'status', header: 'الحالة', render: (a) => <AccountStatusBadge account={a} /> },
    {
      key: 'actions', header: '', align: 'end',
      render: (a) => (
        <div className="ui-row-actions-group">
          {tab === 'active'
            ? <Button size="sm" variant="soft" onClick={() => openEdit(a)}>الصلاحيات</Button>
            : <Button size="sm" variant="primary" onClick={() => run(() => usersAPI.reactivate(a.id), 'تم تفعيل الحساب', 'فشل تفعيل الحساب')}>تفعيل الحساب</Button>}
          <RowActions actions={[
            { label: 'كلمة مرور مؤقتة', icon: 'key', onClick: () => reset(a) },
            { label: 'فك القفل', icon: 'lock', hidden: !(a.locked_until && new Date(a.locked_until) > new Date()), onClick: () => run(() => usersAPI.unlock(a.id), 'تم فك القفل', 'فشل فك القفل') },
            { label: 'سجل الدخول والتنزيلات', icon: 'history', onClick: () => setActivityFor(a) },
            { label: 'تعديل الصلاحيات', icon: 'edit', hidden: tab === 'active', onClick: () => openEdit(a) },
            { label: 'تعطيل الحساب', icon: 'x-circle', danger: true, hidden: tab !== 'active', onClick: () => disable(a) },
          ]} />
        </div>
      ),
    },
  ];

  const createButton = <Button variant="primary" icon="user-plus" onClick={openCreate} disabled={!data.sections.length}>إضافة حساب</Button>;

  return (
    <Page>
      <PageHeader
        title="حسابات الموارد البشرية"
        subtitle="نفس صفحات المقر الرئيسي، لكن بالفروع والأقسام التي تختارها لكل حساب، والبيانات الحساسة مخفية ما لم تُظهرها"
        actions={createButton}
      />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'active', label: 'الحسابات النشطة' }, { id: 'disabled', label: 'الحسابات المعطّلة' }]} />
      <Card flush>
        <Toolbar>
          <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch('')} placeholder="ابحث بالاسم أو الفرع…" />
        </Toolbar>
        <DataTable
          caption="حسابات الموارد البشرية"
          columns={columns}
          rows={rows}
          loading={loading}
          error={error}
          onRetry={load}
          emptyIcon="user-check"
          emptyTitle={tab === 'active' ? 'لا توجد حسابات موارد بشرية بعد' : 'لا توجد حسابات معطّلة'}
          emptyAction={tab === 'active' ? createButton : null}
        />
      </Card>

      <Modal
        open={Boolean(form)}
        onClose={saving ? undefined : () => setForm(null)}
        closeOnOverlay={false}
        size="lg"
        title={form?.id ? `صلاحيات ${form.full_name || form.username}` : 'إضافة حساب موارد بشرية'}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setForm(null)} disabled={saving}>إلغاء</Button>
            <Button variant="primary" type="submit" form="hr-form" loading={saving}>{form?.id ? 'حفظ الصلاحيات' : 'إنشاء الحساب'}</Button>
          </>
        )}
      >
        {form && (
          <form id="hr-form" onSubmit={submit} className="ui-form-stack">
            {formError && <div ref={errorRef}><Alert tone="danger">{formError}</Alert></div>}
            <div className="ui-form-grid">
              <FormField label="الاسم الكامل" required><Input value={form.full_name} onChange={set('full_name')} required /></FormField>
              <FormField label="اسم المستخدم" required><Input value={form.username} onChange={set('username')} dir="ltr" autoComplete="off" required /></FormField>
              {!form.id && (
                <FormField label="كلمة المرور" required hint="6 أحرف على الأقل">
                  <Input type="text" value={form.password} onChange={set('password')} dir="ltr" autoComplete="new-password" required />
                </FormField>
              )}
              <FormField label="البريد الإلكتروني" hint="اختياري"><Input type="email" value={form.email} onChange={set('email')} dir="ltr" /></FormField>
            </div>

            <fieldset className="ui-picker">
              <legend className="ui-field-label">الفروع</legend>
              <div className="hrp-scope" role="radiogroup" aria-label="الفروع">
                <label className="ui-check"><input type="radio" name="hr-scope" checked={form.permissions.all_branches} onChange={() => setPermissions({ ...form.permissions, all_branches: true })} /> <span>جميع الفروع</span></label>
                <label className="ui-check"><input type="radio" name="hr-scope" checked={!form.permissions.all_branches} onChange={() => setPermissions({ ...form.permissions, all_branches: false })} /> <span>فروع محددة</span></label>
              </div>
            </fieldset>
            {!form.permissions.all_branches && (
              <BranchPicker branches={branches} value={form.branch_ids} onChange={(ids) => setForm((f) => ({ ...f, branch_ids: ids }))} label="الفروع التي يراها" />
            )}
            <HrPermissions value={form.permissions} onChange={setPermissions} sections={data.sections} sensitive={data.sensitive} />
          </form>
        )}
      </Modal>

      <TempPasswordModal data={tempPassword} onClose={() => setTempPassword(null)} />
      <ActivityModal
        open={Boolean(activityFor)}
        onClose={() => setActivityFor(null)}
        title={`سجل ${activityFor?.full_name || activityFor?.username || ''}`}
        load={() => usersAPI.getActivity(activityFor.id)}
      />
    </Page>
  );
}
