/** One side of the comparison: its files, the edits made to them and the tables that come out. */
import { useCallback, useMemo, useState } from 'react';
import { bestSheet, defaultDedupe, editedTable, emptySide, finalTable, rawTable } from './engine/side';

let nextId = 1;
export const fileSource = ({ name, sheets }) => ({ id: `f${nextId++}`, name, sheets, sheet: bestSheet(sheets) });
export const systemSource = (kind, name, table, records) => ({ id: `s${nextId++}`, name, table, system: kind, records });

const EDITS = ['columns', 'edits', 'removed'];

export function useSide(initial) {
  const [side, setSide] = useState(() => initial || { ...emptySide(), title: '', past: [] });
  const { sources, columns, edits, removed, filters, dedupe } = side;
  const raw = useMemo(() => rawTable({ sources }), [sources]);
  const edited = useMemo(() => editedTable({ columns, edits, removed }, raw), [columns, edits, removed, raw]);
  const final = useMemo(() => finalTable({ filters, dedupe }, edited), [filters, dedupe, edited]);

  /** New files or another sheet: the old edits speak of rows that may no longer exist, so they go. */
  const setSources = useCallback((next, title) => setSide((s) => {
    const list = typeof next === 'function' ? next(s.sources) : next;
    const fresh = rawTable({ sources: list });
    return { ...emptySide(), sources: list, title: title ?? (s.sources.length && list.length ? s.title : list[0]?.name || ''), past: [], dedupe: defaultDedupe(fresh) };
  }), []);

  /** An edit that can be undone. */
  const edit = useCallback((fn) => setSide((s) => ({ ...s, ...fn(s), past: [...s.past.slice(-49), Object.fromEntries(EDITS.map((k) => [k, s[k]]))] })), []);
  const undo = useCallback(() => setSide((s) => (s.past.length ? { ...s, ...s.past[s.past.length - 1], past: s.past.slice(0, -1) } : s)), []);
  const patch = useCallback((change) => setSide((s) => ({ ...s, ...change })), []);

  const system = sources.length === 1 ? sources[0].system || null : null;
  return { ...side, raw, edited, final, system, hasSystem: sources.some((s) => s.system), setSide, setSources, edit, undo, patch, state: side };
}

export const mergeEdits = (current, added) => {
  const next = { ...current };
  for (const [row, values] of Object.entries(added)) next[row] = { ...next[row], ...values };
  return next;
};
