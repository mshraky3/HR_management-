import { useEffect, useState } from 'react';
import { accessFor } from '../utils/access';
import { referralsAPI } from '../utils/api';

const EVERY = 2 * 60 * 1000;

/** How many family requests nobody has started on (0 for everyone but the main manager). */
export default function useNewReferrals(user, pathname) {
  const [count, setCount] = useState(0);
  const access = accessFor(user);
  const isMain = user?.role === 'main_manager' || (access.isHr && !access.limited && access.can('referrals'));

  useEffect(() => {
    if (!isMain) { setCount(0); return undefined; }
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      referralsAPI.newCount()
        .then((r) => { if (alive) setCount(r.data.data.count); })
        .catch(() => { /* the badge is a hint; the page itself reports errors */ });
    };
    load();
    const timer = setInterval(load, EVERY);
    window.addEventListener('referrals-changed', load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('referrals-changed', load);
    };
  }, [isMain, pathname]);

  return count;
}
