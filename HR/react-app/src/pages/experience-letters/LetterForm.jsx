/** Write or edit one experience letter: pick the employee, review the data and the job tasks, send. */
import { useEffect, useRef, useState } from 'react';
import { Card, SearchInput, FormField, Input, Textarea, Select, Button, DataTable, Alert } from '../../ui';
import { employeesAPI, experienceLettersAPI } from '../../utils/api';
import { useNotification } from '../../contexts/NotificationContext';
import {
  composeIntro, composeClosing, formFromEmployee, fullName, tasksToText, textToTasks,
} from './letterText';

const TEXT_SOURCES = ['gender', 'full_name', 'job_title', 'work_start_date', 'end_date', 'recipient'];

export default function LetterForm({ letter, isMain, branchNameOf, onClose, onSaved }) {
  const { showError, showSuccess } = useNotification();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [employee, setEmployee] = useState(null);
  const [form, setForm] = useState(() => (letter ? { ...letter.data, tasks_text: letter.data.tasks.join('\n') } : null));
  const [jobs, setJobs] = useState([]);
  const [jobChoice, setJobChoice] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // a paragraph the user typed in is never overwritten by the automatic text
  const touched = useRef({ intro_text: Boolean(letter), closing_text: Boolean(letter) });

  const term = search.trim();

  useEffect(() => {
    experienceLettersAPI.jobs()
      .then((r) => setJobs(r.data.data || []))
      .catch(() => showError('تعذر تحميل المهام الوظيفية'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (letter || employee || term.length < 2) { setResults([]); return undefined; }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await employeesAPI.getAll({ is_active: true, search: term });
        setResults(r.data.data || []);
      } catch {
        showError('فشل البحث عن الموظفين');
      } finally {
        setSearching(false);
      }
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, employee]);

  const withAutoText = (next) => ({
    ...next,
    intro_text: touched.current.intro_text ? next.intro_text : composeIntro(next),
    closing_text: touched.current.closing_text ? next.closing_text : composeClosing(next),
  });

  const set = (field) => (e) => {
    const { value } = e.target;
    if (field === 'intro_text' || field === 'closing_text') touched.current[field] = true;
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      return TEXT_SOURCES.includes(field) ? withAutoText(next) : next;
    });
  };

  const regenerate = () => {
    touched.current = { intro_text: false, closing_text: false };
    setForm((prev) => withAutoText(prev));
  };

  const applyJob = (title) => {
    setJobChoice(title);
    const job = jobs.find((j) => j.title === title);
    if (job) setForm((prev) => ({ ...prev, tasks_text: tasksToText(job.tasks) }));
  };

  const pick = async (chosen) => {
    setEmployee(chosen);
    const base = withAutoText(formFromEmployee(chosen, chosen.branch_name || branchNameOf(chosen.branch_id)));
    setForm(base);
    try {
      const r = await experienceLettersAPI.jobs(base.job_title);
      const match = (r.data.data || []).find((j) => j.title === r.data.match);
      if (match) {
        setJobChoice(match.title);
        setForm((prev) => (prev.tasks_text ? prev : { ...prev, tasks_text: tasksToText(match.tasks) }));
      }
    } catch { /* the job can still be chosen by hand */ }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const { tasks_text: tasksText, ...rest } = form;
      const data = { ...rest, tasks: textToTasks(tasksText) };
      if (letter) await experienceLettersAPI.update(letter.id, data);
      else await experienceLettersAPI.create(employee.id, data);
      showSuccess(isMain && !letter ? 'تم إصدار الخطاب واعتماده' : 'أُرسل الخطاب للمدير الرئيسي للاعتماد');
      onSaved();
    } catch (error) {
      showError(error.response?.data?.message || 'تعذر حفظ الخطاب، تحقق من الاتصال وحاول مرة أخرى');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const field = (name, label, props = {}) => (
    <FormField label={label} required={!props.optional}>
      <Input value={form[name] || ''} onChange={set(name)} type={props.type || 'text'} />
    </FormField>
  );

  const columns = [
    { key: 'name', header: 'الموظف', mobilePrimary: true, render: (e) => <strong>{fullName(e)}</strong> },
    { key: 'id', header: 'رقم الهوية', render: (e) => <bdi>{e.id_or_residency_number || '—'}</bdi> },
    { key: 'job', header: 'المسمى الوظيفي', render: (e) => e.job_title || e.occupation || '—' },
    { key: 'pick', header: '', align: 'end', width: '1%', render: (e) => <Button size="sm" variant="soft" onClick={() => pick(e)}>اختيار</Button> },
  ];

  if (!form) {
    return (
      <Card title="اختر الموظف" actions={<Button size="sm" variant="ghost" icon="x" onClick={onClose}>إلغاء</Button>}>
        <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch('')} placeholder="ابحث بالاسم أو رقم الهوية أو الجوال أو البريد…" />
        {term.length >= 2 && (
          <DataTable columns={columns} rows={results} rowKey="id" loading={searching} onRowClick={pick} emptyIcon="search" emptyTitle="لا يوجد موظفون ينطبق عليهم البحث" />
        )}
      </Card>
    );
  }

  return (
    <Card title={letter ? `تعديل الخطاب رقم ${letter.id}` : 'بيانات الخطاب'} subtitle="راجع البيانات وعدّل ما يلزم قبل الإرسال">
      <form onSubmit={submit} className="ui-form-stack">
        {letter?.status === 'rejected' && <Alert tone="warning" title="سبب الإعادة">{letter.rejection_note}</Alert>}

        <div className="xl-grid">
          {field('full_name', 'الاسم')}
          <FormField label="الجنس" required>
            <Select value={form.gender} onChange={set('gender')} options={[{ value: 'male', label: 'ذكر' }, { value: 'female', label: 'أنثى' }]} />
          </FormField>
          {field('id_number', 'رقم الهوية')}
          {field('id_source', 'مصدرها (مصدر الهوية)', { optional: true })}
          {field('job_title', 'المسمى الوظيفي')}
          {field('actual_job', 'العمل الفعلي')}
          {field('employer', 'جهة العمل')}
          {field('work_start_date', 'تاريخ بداية العمل (ميلادي)', { type: 'date' })}
          {field('hire_date', 'تاريخ التعيين (ميلادي)', { type: 'date' })}
          {field('end_date', 'تاريخ نهاية العمل (إن انتهى)', { type: 'date', optional: true })}
          {field('recipient', 'الجهة الموجه إليها')}
        </div>

        <FormField label="نص الإفادة" required>
          <Textarea rows={3} value={form.intro_text} onChange={set('intro_text')} />
        </FormField>

        <FormField label="المهام الوظيفية من الدليل الإجرائي" hint="اختيار وظيفة يستبدل قائمة المهام بالأسفل">
          <Select value={jobChoice} onChange={(e) => applyJob(e.target.value)} options={jobs.map((j) => ({ value: j.title, label: j.title }))} placeholder="اختر الوظيفة من الدليل…" />
        </FormField>
        <FormField label="الوصف الوظيفي والمهام الحالية" required hint="كل سطر مهمة مستقلة، ويمكنك التعديل أو الحذف أو الإضافة">
          <Textarea rows={12} value={form.tasks_text} onChange={set('tasks_text')} />
        </FormField>

        <FormField label="نص الختام" required>
          <Textarea rows={3} value={form.closing_text} onChange={set('closing_text')} />
        </FormField>

        <div className="xl-actions">
          <Button type="submit" variant="primary" icon="check" loading={saving}>
            {isMain && !letter ? 'إصدار واعتماد' : 'إرسال للاعتماد'}
          </Button>
          <Button variant="soft" icon="refresh" onClick={regenerate}>إعادة توليد النص</Button>
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
        </div>
      </form>
    </Card>
  );
}
