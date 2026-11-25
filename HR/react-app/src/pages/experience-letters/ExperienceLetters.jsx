/**
 * "خطاب تعريف بالخبرة": a branch writes it, the main manager approves it, then the branch can download it
 * with the signature and stamp. The main manager can also write one directly.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Page, PageHeader, Card, Button, Badge, Alert, DataTable, Modal, ErrorState, useConfirm,
} from '../../ui';
import { experienceLettersAPI } from '../../utils/api';
import { downloadFile } from '../../utils/downloadFile';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { useBranches } from '../../hooks/useBranches';
import LetterForm from './LetterForm';
import './ExperienceLetters.css';

const STATUS = {
  pending: { label: 'بانتظار الاعتماد', tone: 'warning' },
  approved: { label: 'معتمد', tone: 'success' },
  rejected: { label: 'أعيد للتعديل', tone: 'danger' },
};

export const LETTERS_CHANGED = 'experience-letters-changed';

const ASSETS = [{ kind: 'signature', label: 'صورة التوقيع' }, { kind: 'stamp', label: 'صورة الختم' }];

const errorText = async (error, fallback) => {
  // a failed PDF request carries its JSON error inside a Blob
  const data = error.response?.data;
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text()).message || fallback; } catch { return fallback; }
  }
  return data?.message || fallback;
};

export default function ExperienceLetters() {
  const { isMainManager } = useAuth();
  const isMain = isMainManager();
  const { showError, showSuccess } = useNotification();
  const { confirm, prompt } = useConfirm();
  const { branches } = useBranches();
  const [letters, setLetters] = useState(null);
  const [hasAssets, setHasAssets] = useState(true);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(null); // null | { letter?: object }
  const [preview, setPreview] = useState(null); // { letter, blob, url }
  const [busyId, setBusyId] = useState(null);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await experienceLettersAPI.list();
      setLetters(r.data.data || []);
      setHasAssets(Boolean(r.data.has_assets));
      window.dispatchEvent(new Event(LETTERS_CHANGED));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const branchNameOf = (id) => branches.find((b) => b.id === id)?.branch_name || '';

  const closePreview = () => {
    if (preview) window.URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  /** One action at a time; the list is reloaded afterwards, also after a refusal. */
  const run = async (letter, action, fallback) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(letter.id);
    try {
      await action();
    } catch (error) {
      showError(await errorText(error, fallback));
      await load();
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const fileName = (letter) => `خطاب_تعريف_بالخبرة_${letter.data.full_name}.pdf`;

  const view = (letter) => run(letter, async () => {
    const r = await experienceLettersAPI.pdf(letter.id);
    setPreview({ letter, blob: r.data, url: window.URL.createObjectURL(r.data) });
  }, 'تعذر فتح الخطاب');

  const download = (letter) => run(letter, async () => {
    const r = await experienceLettersAPI.pdf(letter.id);
    downloadFile(r.data, fileName(letter));
  }, 'تعذر تحميل الخطاب');

  const approve = async (letter) => {
    if (!(await confirm({
      title: 'اعتماد الخطاب',
      message: `سيُضاف التوقيع والختم إلى خطاب ${letter.data.full_name} ويصل إشعار للفرع.`,
      confirmText: 'اعتماد',
    }))) return;
    await run(letter, async () => {
      await experienceLettersAPI.approve(letter.id, letter.updated_at);
      showSuccess('تم اعتماد الخطاب وإشعار الفرع');
      closePreview();
      await load();
    }, 'تعذر اعتماد الخطاب');
  };

  const sendBack = async (letter) => {
    const note = await prompt({ title: 'إعادة الخطاب للفرع', label: 'سبب الإعادة', required: true, confirmText: 'إعادة' });
    if (!note) return;
    await run(letter, async () => {
      await experienceLettersAPI.reject(letter.id, note);
      showSuccess('أعيد الخطاب للفرع');
      closePreview();
      await load();
    }, 'تعذر إعادة الخطاب');
  };

  const remove = async (letter) => {
    if (!(await confirm({ title: 'حذف الخطاب', message: `حذف خطاب ${letter.data.full_name}؟`, tone: 'danger', confirmText: 'حذف' }))) return;
    await run(letter, async () => {
      await experienceLettersAPI.remove(letter.id);
      showSuccess('تم حذف الخطاب');
      await load();
    }, 'تعذر حذف الخطاب');
  };

  const uploadAsset = async (kind, input) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 1024 * 1024) {
      showError('اختر صورة PNG أو JPG لا تتجاوز 1 ميجابايت');
      return;
    }
    try {
      const r = await experienceLettersAPI.uploadAsset(kind, file);
      setHasAssets(Boolean(r.data.has_assets));
      showSuccess('تم حفظ الصورة');
    } catch (error) {
      showError(await errorText(error, 'تعذر حفظ الصورة'));
    }
  };

  const actions = (letter) => {
    const busy = busyId === letter.id;
    const open = letter.status !== 'approved';
    return (
      <div className="xl-actions">
        {isMain && <Button size="sm" variant="soft" icon="file-text" loading={busy} onClick={() => view(letter)}>عرض</Button>}
        {!open && <Button size="sm" variant="primary" icon="download" loading={busy} onClick={() => download(letter)}>تحميل</Button>}
        {isMain && letter.status === 'pending' && (
          <>
            <Button size="sm" variant="success" icon="check" onClick={() => approve(letter)}>اعتماد</Button>
            <Button size="sm" variant="secondary" onClick={() => sendBack(letter)}>إعادة للتعديل</Button>
          </>
        )}
        {!isMain && open && <Button size="sm" variant="secondary" onClick={() => setEditing({ letter })}>تعديل</Button>}
        {(isMain || open) && <Button size="sm" variant="ghost" onClick={() => remove(letter)}>حذف</Button>}
      </div>
    );
  };

  const columns = [
    { key: 'name', header: 'الموظف', mobilePrimary: true, render: (l) => <strong>{l.data.full_name}</strong> },
    { key: 'job', header: 'المسمى الوظيفي', render: (l) => l.data.job_title },
    ...(isMain ? [{ key: 'branch', header: 'الفرع', render: (l) => l.branch_name }] : []),
    {
      key: 'status', header: 'الحالة',
      render: (l) => (
        <>
          <Badge tone={STATUS[l.status].tone} dot>{STATUS[l.status].label}</Badge>
          {l.status === 'rejected' && <p className="xl-note">{l.rejection_note}</p>}
        </>
      ),
    },
    { key: 'date', header: 'آخر تحديث', mobileHidden: true, render: (l) => <bdi>{String(l.updated_at).slice(0, 10)}</bdi> },
    { key: 'actions', header: '', align: 'end', render: actions },
  ];

  const pending = (letters || []).filter((l) => l.status === 'pending').length;

  return (
    <Page>
      <PageHeader
        title="خطابات التعريف بالخبرة"
        subtitle={isMain
          ? `راجع خطابات الفروع واعتمدها${pending ? ` · ${pending} بانتظار الاعتماد` : ''}`
          : 'أنشئ الخطاب وأرسله للاعتماد، ويظهر زر التحميل بعد اعتماد المدير الرئيسي'}
        actions={!editing && <Button variant="primary" icon="file-text" onClick={() => setEditing({})}>خطاب جديد</Button>}
      />

      {isMain && (
        <Card title="التوقيع والختم" subtitle="يُضافان إلى الخطاب عند الاعتماد فقط">
          {!hasAssets && <Alert tone="warning" title="ارفع صورة التوقيع وصورة الختم لتتمكن من اعتماد الخطابات" />}
          <div className="xl-assets">
            {ASSETS.map((a) => (
              <label key={a.kind} className="xl-asset">
                <span>{a.label} (PNG أو JPG)</span>
                <input type="file" accept="image/png,image/jpeg" onChange={(e) => uploadAsset(a.kind, e.target)} />
              </label>
            ))}
          </div>
          {hasAssets && <p className="xl-note">الصورتان محفوظتان. اختيار ملف جديد يستبدل الصورة الحالية في الخطابات.</p>}
        </Card>
      )}

      {editing && (
        <LetterForm
          key={editing.letter?.id || 'new'}
          letter={editing.letter}
          isMain={isMain}
          branchNameOf={branchNameOf}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}

      <Card title="الخطابات" flush>
        {failed
          ? <ErrorState compact title="تعذر تحميل الخطابات" onRetry={load} />
          : <DataTable columns={columns} rows={letters || []} rowKey="id" loading={!letters} emptyIcon="award" emptyTitle="لا توجد خطابات بعد" />}
      </Card>

      <Modal
        open={Boolean(preview)}
        onClose={closePreview}
        title="معاينة الخطاب"
        size="xl"
        footer={preview && (
          <>
            {preview.letter.status === 'approved' && <Button variant="primary" icon="download" onClick={() => downloadFile(preview.blob, fileName(preview.letter))}>تحميل</Button>}
            {preview.letter.status === 'pending' && (
              <>
                <Button variant="success" icon="check" onClick={() => approve(preview.letter)}>اعتماد وإضافة التوقيع والختم</Button>
                <Button variant="secondary" onClick={() => sendBack(preview.letter)}>إعادة للتعديل</Button>
              </>
            )}
            <Button variant="ghost" onClick={closePreview}>إغلاق</Button>
          </>
        )}
      >
        {preview && <iframe className="xl-preview" src={preview.url} title="معاينة الخطاب" />}
      </Modal>
    </Page>
  );
}
