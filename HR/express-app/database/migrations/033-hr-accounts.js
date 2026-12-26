/** Migration 033: HR manager accounts with permissions, and undoable data updates. Additive and idempotent. */
import sql from '../../config/database.js';
import { ensureHrAccountSchema } from '../hrAccountsSchema.js';

export async function up(db = sql) {
  await ensureHrAccountSchema(db);
}

export async function down() {
  console.warn('Rollback not supported for migration 033 (additive).');
  return { success: false, message: 'Rollback not supported' };
}
