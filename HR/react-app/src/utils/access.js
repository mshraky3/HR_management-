/**
 * What an HR manager account (role `hr_manager`) may open in the interface. The server decides
 * (express-app/services/hrPermissions.js); this file only hides what the server would refuse anyway.
 * Pages that are not listed here belong to the headquarters account only.
 *
 * export:  the page is only useful with file downloads
 * shows:   kinds of data the page prints; it stays closed while one of them is hidden from the account
 * all:     only for accounts that see every branch
 * own:     the page hides its own buttons; most of it works without the right to edit
 */
const PAGES = {
  '/dashboard': {},
  '/employees': { section: 'employees' },
  '/employee-transfer': { section: 'employees', level: 'edit' },
  '/fix-missing-dates': { section: 'employees', level: 'edit', all: true },
  '/employee-expiry': { section: 'expiry' },
  '/employee-statistics': { section: 'statistics' },
  '/employee-statistics-report': { section: 'statistics', export: true, shows: ['financial'], all: true },
  '/archive': { section: 'archive' },
  '/branch-statistics': { section: 'branch_statistics' },
  '/branches-monitoring': { section: 'branch_documents' },
  '/branch-documents': { section: 'branch_documents' },
  '/branch-documents-report': { section: 'branch_documents', export: true, all: true },
  '/bus-transportation': { section: 'buses' },
  '/bus-transportation-report': { section: 'buses', export: true, shows: ['contact', 'identity'] },
  '/students-report': { section: 'buses', export: true, shows: ['contact', 'identity'] },
  '/beneficiaries': { section: 'beneficiaries' },
  '/beneficiaries-archive': { section: 'beneficiaries' },
  '/referrals': { section: 'referrals' },
  '/payroll-absence-admin': { section: 'payroll' },
  '/employee-file': { section: 'certificates', export: true, shows: ['contact', 'identity', 'financial'] },
  '/experience-certificate': { section: 'certificates', export: true, shows: ['identity', 'financial'] },
  '/experience-letters': { section: 'letters' },
  '/reports': { section: 'reports', export: true },
  '/manage-requests': { section: 'requests' },
  '/suggestions': { section: 'suggestions' },
  '/notify-branches': { section: 'notifications', level: 'edit', all: true },
  '/year-cycle': { section: 'years', all: true },
  '/term-management': { section: 'years', all: true },
  '/tools': { section: 'tools', own: true },
};

const pageOf = (path) => {
  const clean = String(path || '').split(/[?#]/)[0].replace(/\/+$/, '');
  if (PAGES[clean]) return PAGES[clean];
  const parent = Object.keys(PAGES).filter((p) => clean.startsWith(`${p}/`)).sort((a, b) => b.length - a.length)[0];
  return parent ? PAGES[parent] : null;
};

/** The values the server hides are sent as bullets. */
export const isMasked = (value) => typeof value === 'string' && value.includes('•');

const OPEN = {
  isHr: false, limited: false, canExport: true,
  can: () => true, canEdit: () => true, shows: () => true, canSave: () => true, canOpen: () => true, readOnly: () => false,
};

/** Rights of the signed-in user. Every other role gets the open answers: their limits live elsewhere. */
export function accessFor(user) {
  if (user?.role !== 'hr_manager') return OPEN;
  const permissions = user.permissions || {};
  const sections = permissions.sections || {};
  const limited = permissions.all_branches !== true;
  const canExport = permissions.can_export === true;
  const shows = (kind) => permissions.show?.[kind] === true;
  const can = (section) => sections[section] === 'view' || sections[section] === 'edit';
  const canEdit = (section) => sections[section] === 'edit';
  return {
    isHr: true,
    limited,
    canExport,
    shows,
    can,
    canEdit,
    /** May download a file that prints these kinds of data (and, with `all`, covers every branch). */
    canSave: (kinds = [], { all = false } = {}) => canExport && kinds.every(shows) && !(all && limited),
    canOpen(path) {
      const page = pageOf(path);
      if (!page) return false;
      if (!page.section) return true;
      return (page.level === 'edit' ? canEdit(page.section) : can(page.section))
        && !(page.all && limited)
        && !(page.export && !canExport)
        && (page.shows || []).every(shows);
    },
    /** True on a page the account may read but not change. */
    readOnly(path) {
      const page = pageOf(path);
      return Boolean(page?.section) && !page.own && !canEdit(page.section);
    },
  };
}
