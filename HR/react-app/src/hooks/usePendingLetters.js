import { useEffect, useState } from 'react';
import { accessFor } from '../utils/access';
import { experienceLettersAPI } from '../utils/api';

const EVERY = 2 * 60 * 1000;

/** How many experience letters wait for the main manager (0 for everyone else). */
export default function usePendingLetters(user, pathname) {
  const [count, setCount] = useState(0);
  const access = accessFor(user);
  const isMain = user?.role === 'main_manager' || (access.isHr && !access.limited && access.can('letters'));

  useEffect(() => {
    if (!isMain) { setCount(0); return undefined; }
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      experienceLettersAPI.pendingCount()
        .then((r) => { if (alive) setCount(r.data.data.count); })
        .catch(() => { /* the badge is a hint; the page itself reports errors */ });
    };
    load();
    const timer = setInterval(load, EVERY);
    window.addEventListener('experience-letters-changed', load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('experience-letters-changed', load);
    };
  }, [isMain, pathname]);

  return count;
}
