/** Text of the experience letter: the defaults the form fills in (every part stays editable). */

export const COMPANY = 'شركة الرعاية المتناهية';
export const DEFAULT_RECIPIENT = 'وحدة التخصصات الاجتماعية';
export const EXTRA_TASK = 'أي متطلبات في مجال الوظيفة، وأي مهام يتم طلبها في نطاق الوظيفة.';

const day = (value) => (value ? String(value).slice(0, 10) : '');

/** '2026-09-01' -> '01-09-2026' */
export const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('-') : '');

export const fullName = (e) => [e.first_name, e.second_name, e.third_name, e.fourth_name].filter(Boolean).join(' ');

const isFemale = (gender) => {
  const g = String(gender || '').trim().toLowerCase();
  return g === 'f' || g.includes('female') || g.includes('أنث') || g.includes('انث');
};

export function composeIntro(f) {
  const she = f.gender === 'female';
  const who = `تشهد إدارة ${COMPANY} للتأهيل أن ${she ? 'الموظفة' : 'الموظف'} ${f.full_name} المذكورة ${she ? 'بياناتها' : 'بياناته'} أعلاه`;
  const start = dmy(f.work_start_date);
  if (f.end_date) {
    return `${who} ${she ? 'عملت' : 'عمل'} لدينا بوظيفة ${f.job_title} من تاريخ ${start} م إلى تاريخ ${dmy(f.end_date)} م.`;
  }
  return `${who} ${she ? 'تعمل' : 'يعمل'} لدينا بوظيفة ${f.job_title} منذ تاريخ ${start} م و${she ? 'ما زالت' : 'ما زال'} على رأس العمل حتى تاريخه.`;
}

export function composeClosing(f) {
  const she = f.gender === 'female';
  return `وقد أُعطي ${she ? 'لها' : 'له'} هذا الخطاب بناءً على ${she ? 'طلبها' : 'طلبه'} لتقديمه إلى ${f.recipient} لغرض التسجيل والتصنيف المهني عبر منصة التخصصات الاجتماعية.`;
}

/** A new form filled from the employee record. */
export function formFromEmployee(employee, branchName) {
  const job = employee.job_title || employee.occupation || '';
  const start = day(employee.work_start_date_gregorian || employee.contract_start_date_gregorian);
  return {
    gender: isFemale(employee.gender) ? 'female' : 'male',
    full_name: fullName(employee),
    id_number: employee.id_or_residency_number || '',
    id_source: '',
    job_title: job,
    actual_job: job,
    employer: branchName ? `${COMPANY} - ${branchName}` : COMPANY,
    work_start_date: start,
    hire_date: start,
    end_date: '',
    recipient: DEFAULT_RECIPIENT,
    intro_text: '',
    closing_text: '',
    tasks_text: '',
  };
}

export const tasksToText = (tasks) => [...tasks.filter((t) => t !== EXTRA_TASK), EXTRA_TASK].join('\n');
export const textToTasks = (text) => String(text || '').split('\n').map((t) => t.trim()).filter(Boolean);
