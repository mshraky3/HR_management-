import { createContext, useContext } from 'react';

/**
 * Lets the shared buttons hide themselves for HR manager accounts, so pages do not each repeat the check:
 *   hides({ access, icon, variant, danger, to }) -> true when the account may not do what the button does.
 * AppShell provides it; without a provider nothing is hidden.
 */
export const AccessContext = createContext(null);

const EDIT_ICONS = new Set(['plus', 'user-plus', 'edit', 'trash', 'upload', 'restore', 'transfer', 'archive']);
const EDIT_VARIANTS = new Set(['danger', 'success', 'warning']);

export function buttonRules(access, readOnly) {
  if (!access?.isHr) return null;
  return ({ access: kind, icon, variant, danger, to }) => {
    if (kind === 'none') return false;
    if (to && typeof to === 'string' && to.startsWith('/')) return !access.canOpen(to);
    if (kind === 'export' || (!kind && icon === 'download')) return !access.canExport;
    if (!readOnly) return false;
    return kind === 'edit' || (!kind && (danger || EDIT_ICONS.has(icon) || EDIT_VARIANTS.has(variant)));
  };
}

export function useButtonRules() {
  return useContext(AccessContext);
}
