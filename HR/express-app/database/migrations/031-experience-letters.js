/** Migration 031: experience letters with main-manager approval. Additive and idempotent. */
import sql from '../../config/database.js';
import { ensureExperienceLetterTables } from '../experienceLettersSchema.js';

export async function up(db = sql) {
  await ensureExperienceLetterTables(db);
}

export async function down() {
  console.warn('Rollback not supported for migration 031 (additive).');
  return { success: false, message: 'Rollback not supported' };
}
