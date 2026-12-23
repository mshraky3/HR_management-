/** The numbers of the monthly report, worked out from the list of requests. */
import { CHOICES, DIAGNOSES } from './medical';
import { SERVICES } from './labels';

/** "2026-12" in Riyadh time. */
export const monthOf = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(date)).slice(0, 7);

const AGE_GROUPS = [['1 - 3', 1, 3], ['4 - 6', 4, 6], ['7 - 12', 7, 12], ['13 - 18', 13, 18], ['أكبر من 18', 19, 200]];

/**
 * `month` is "YYYY-MM", or '' for everything. The medical and centre numbers count new children only
 * (not already registered, not sent twice, not marked as wrong data).
 */
export function buildReport(leads, month) {
  const inMonth = (leads || []).filter((l) => !month || monthOf(l.created_at) === month);
  const children = inMonth.filter((l) => l.check_result === 'new' && l.status !== 'invalid');
  const count = (labels, matches) => labels
    .map((label) => ({ label, count: children.filter((l) => matches(l, label)).length }))
    .filter((row) => row.count > 0);
  const centres = [...new Set(children.map((l) => l.preferred_branch_name || 'لم يحدد'))];

  return {
    totals: {
      requests: inMonth.length,
      children: children.length,
      registered: children.filter((l) => l.enrolled).length,
      waiting: children.filter((l) => !l.enrolled && l.status === 'new').length,
    },
    sections: [
      { title: 'التشخيص', rows: count(DIAGNOSES, (l, d) => l.medical?.diagnoses?.includes(d)).sort((a, b) => b.count - a.count) },
      ...CHOICES.map((c) => ({ title: c.label, rows: count(c.options, (l, v) => l.medical?.[c.key] === v) })),
      { title: 'العمر', rows: count(AGE_GROUPS.map((g) => g[0]), (l, label) => {
        const [, from, to] = AGE_GROUPS.find((g) => g[0] === label);
        return l.age >= from && l.age <= to;
      }) },
      { title: 'الجنس', rows: count(['ذكر', 'أنثى'], (l, v) => l.gender === v) },
      { title: 'الخدمات المطلوبة', rows: count(SERVICES.map((s) => s.label), (l, label) => l[SERVICES.find((s) => s.label === label).key]) },
      { title: 'المركز المطلوب', rows: count(centres, (l, name) => (l.preferred_branch_name || 'لم يحدد') === name).sort((a, b) => b.count - a.count) },
    ],
  };
}
