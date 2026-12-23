/**
 * /referrals — head office: families who scanned an employee card, who brought the most children,
 * and the employees' cards to hand out.
 */
import { useCallback, useEffect, useState } from 'react';
import { Page, PageHeader, Button, Tabs } from '../../ui';
import { referralsAPI } from '../../utils/api';
import { downloadFile } from '../../utils/downloadFile';
import { useNotification } from '../../contexts/NotificationContext';
import RequestsTab from './RequestsTab';
import RankingTab from './RankingTab';
import CardsTab from './CardsTab';
import './Referrals.css';

export const REFERRALS_CHANGED = 'referrals-changed';

const TABS = [
  { id: 'requests', label: 'طلبات الأسر' },
  { id: 'ranking', label: 'أكثر الموظفين استقطاباً' },
  { id: 'cards', label: 'بطاقات الموظفين' },
];

export default function Referrals() {
  const { showError } = useNotification();
  const [tab, setTab] = useState('requests');
  // once opened, the cards stay mounted: looking at another tab must not stop a mail run
  const [cardsOpened, setCardsOpened] = useState(false);
  const [leads, setLeads] = useState(null);
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await referralsAPI.leads();
      setLeads(r.data.data || []);
      window.dispatchEvent(new Event(REFERRALS_CHANGED));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const exportSheet = async () => {
    setExporting(true);
    try {
      const r = await referralsAPI.exportSheet();
      downloadFile(r.data, `طلبات_الأسر_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch {
      showError('تعذر إنشاء الملف');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page>
      <PageHeader
        title="استقطاب المستفيدين"
        subtitle="طلبات الأسر من بطاقات الموظفين. لا يُحسب للموظف إلا طفل غير مسجل لدينا من قبل."
        actions={(
          <>
            <Button variant="secondary" icon="refresh" onClick={load}>تحديث</Button>
            <Button variant="primary" icon="download" onClick={exportSheet} loading={exporting}>تصدير Excel</Button>
          </>
        )}
      />
      <Tabs items={TABS} value={tab} onChange={(id) => { setTab(id); if (id === 'cards') setCardsOpened(true); }} />
      <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'requests' && <RequestsTab leads={leads} failed={failed} reload={load} />}
        {tab === 'ranking' && <RankingTab />}
        {cardsOpened && <div hidden={tab !== 'cards'}><CardsTab /></div>}
      </div>
    </Page>
  );
}
