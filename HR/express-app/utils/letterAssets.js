/**
 * The company stamp and the HR signature, saved once in the database (table experience_letter_assets,
 * never in git). Used by the experience letters and the assignment decision.
 */
import sql from '../config/database.js';
import { healAndRetry } from '../database/criticalSchema.js';

const ASSET_KINDS = ['signature', 'stamp'];
export const NO_ASSETS = 'التوقيع والختم غير محفوظين في النظام، تواصل مع الدعم الفني';

/** { signature, stamp } as data URLs, or null when one of them is missing. */
export async function loadLetterAssets() {
  const rows = await healAndRetry(() => sql`SELECT kind, mime_type, content_base64 FROM experience_letter_assets`);
  const assets = Object.fromEntries(rows.map((r) => [r.kind, `data:${r.mime_type};base64,${r.content_base64}`]));
  return ASSET_KINDS.every((k) => assets[k]) ? assets : null;
}
