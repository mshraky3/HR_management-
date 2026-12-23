import { useMemo, useState } from 'react';
import {
  Button, Card, EmptyState, ErrorState, Select, Spinner,
} from '../../ui';
import { buildReport, monthOf } from './reportStats';

const monthName = (month) => new Intl.DateTimeFormat('ar-EG', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${month}-01T00:00:00Z`));

/** The monthly report: how many came, and what their medical records say. */
export default function ReportTab({ leads, failed, reload }) {
  const current = monthOf(new Date());
  const [month, setMonth] = useState(current);
  const months = useMemo(() => [...new Set([current, ...(leads || []).map((l) => monthOf(l.created_at))])].sort().reverse(), [leads, current]);
  const report = useMemo(() => buildReport(leads, month), [leads, month]);

  if (failed) return <ErrorState title="تعذر تحميل التقرير" onRetry={reload} />;
  if (!leads) return <Spinner label="جاري التحميل…" block />;

  const totals = [
    ['كل الطلبات', report.totals.requests],
    ['أطفال جدد', report.totals.children],
    ['تم تسجيلهم', report.totals.registered],
    ['لم يبدأ التواصل معهم', report.totals.waiting],
  ];

  return (
    <div className="ref-report">
      <Card>
        <div className="ref-report-head">
          <h2>التقرير الشهري - {month ? monthName(month) : 'كل الفترة'}</h2>
          <div className="ref-actions ref-no-print">
            <Select
              aria-label="الشهر"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              placeholder="كل الفترة"
              options={months.map((m) => ({ value: m, label: monthName(m) }))}
            />
            <Button variant="secondary" icon="file" onClick={() => window.print()}>طباعة</Button>
          </div>
        </div>
        <dl className="ref-totals">
          {totals.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </Card>
      {!report.totals.children ? (
        <Card><EmptyState title="لا يوجد أطفال جدد في هذه الفترة" /></Card>
      ) : (
        <div className="ref-report-grid">
          {report.sections.map((section) => (
            <Card key={section.title} title={section.title}>
              <table className="ref-counts">
                <tbody>
                  {section.rows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.count}</td></tr>)}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
