/** Migration 032: employee referral cards and the leads families submit. Additive and idempotent. */
import sql from '../../config/database.js';
import { ensureReferralTables } from '../referralsSchema.js';

export async function up(db = sql) {
  await ensureReferralTables(db);
}

export async function down() {
  console.warn('Rollback not supported for migration 032 (additive).');
  return { success: false, message: 'Rollback not supported' };
}
