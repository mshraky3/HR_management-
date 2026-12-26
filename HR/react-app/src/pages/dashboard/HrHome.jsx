/** HrHome: the first page of an HR manager account: the pages the headquarters opened for it, one tap away. */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Page, PageHeader, Card, Badge, Icon, EmptyState } from '../../ui';
import { navForUser } from '../../ui/nav.config';
import { useAuth } from '../../contexts/AuthContext';
import './HrHome.css';

export default function HrHome() {
  const { user, access } = useAuth();
  const groups = useMemo(() => navForUser(user)
    .map((g) => ({ ...g, items: g.items.filter((i) => i.to !== '/dashboard') }))
    .filter((g) => g.items.length), [user]);
  const branches = user?.assigned_branches;

  return (
    <Page>
      <PageHeader
        title={`مرحباً ${user?.full_name || user?.username || ''}`}
        subtitle={access.limited ? `حسابك يعرض ${branches?.length === 1 ? 'فرعاً واحداً' : `${branches?.length || 0} من الفروع`}` : 'حسابك يعرض جميع الفروع'}
      />
      {groups.length === 0 ? (
        <Card><EmptyState icon="lock" title="لا توجد صفحات مفتوحة لحسابك" description="تواصل مع المقر الرئيسي لتحديد صلاحياتك." /></Card>
      ) : groups.map((g) => (
        <Card key={g.id} title={g.title}>
          <ul className="hrh-links">
            {g.items.map((item) => (
              <li key={item.to}>
                <Link to={item.to} className="hrh-link">
                  <Icon name={item.icon} size={22} />
                  <span>{item.label}</span>
                  {access.readOnly(item.to) && <Badge>اطلاع</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </Page>
  );
}
