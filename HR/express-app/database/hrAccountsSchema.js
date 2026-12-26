/**
 * HR manager accounts and data updates made from the Tools page (migration 033).
 *  - users.role may be 'hr_manager'; users.permissions holds what that account may open and see
 *    (services/hrPermissions.js); its branches are rows of user_branch_assignments
 *  - data_update_batches: every "update the system from a file" run with the values before it, so it can be undone
 * One definition for migration 033, database/init.js and database/criticalSchema.js. Idempotent.
 */
import sql from '../config/database.js';

export const HR_ACCOUNT_TABLES = ['data_update_batches'];
export const USER_ROLES = ['main_manager', 'branch_manager', 'branch_operations_manager', 'hr_manager'];

export async function ensureHrAccountSchema(db = sql) {
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB`;

  const [check] = await db`
    SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
    WHERE conrelid = 'users'::regclass AND conname = 'users_role_check'`;
  if (!check?.def?.includes('hr_manager')) {
    // one statement, so there is never a moment without the check
    const roles = USER_ROLES.map((r) => `'${r}'`).join(', ');
    await db.unsafe(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check,
      ADD CONSTRAINT users_role_check CHECK (role IN (${roles}))`);
  }

  await db`
    CREATE TABLE IF NOT EXISTS data_update_batches (
      id SERIAL PRIMARY KEY,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_by_name VARCHAR(255),
      source_name VARCHAR(255),
      items JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      undone_at TIMESTAMPTZ,
      undone_by_name VARCHAR(255)
    )
  `;
}
