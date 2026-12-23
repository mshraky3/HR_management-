import { useCallback, useEffect, useState } from 'react';
import { Card, DataTable } from '../../ui';
import { referralsAPI } from '../../utils/api';

export default function RankingTab() {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await referralsAPI.leaderboard();
      setRows((r.data.data || []).map((row, i) => ({ ...row, rank: i + 1 })));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <Card flush subtitle="الترتيب حسب عدد الأطفال الذين تم تسجيلهم فعلاً، ثم عدد الطلبات الجديدة." title="ترتيب الموظفين">
      <DataTable
        columns={[
          { key: 'rank', header: '#', width: 60 },
          { key: 'name', header: 'الموظف', mobilePrimary: true },
          { key: 'branch_name', header: 'الفرع' },
          { key: 'enrolled_count', header: 'أطفال تم تسجيلهم', align: 'center' },
          { key: 'new_count', header: 'طلبات أطفال جدد', align: 'center' },
        ]}
        rows={rows || []}
        rowKey="rank"
        loading={!rows && !failed}
        error={failed}
        onRetry={load}
        emptyTitle="لا يوجد ترتيب بعد"
        emptyDescription="يظهر الترتيب بعد وصول أول طلب لطفل جديد."
      />
    </Card>
  );
}
