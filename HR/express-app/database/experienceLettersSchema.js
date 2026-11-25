/**
 * Experience letters ("خطاب تعريف بالخبرة الوظيفية", migration 031).
 *  - experience_letters: written by a branch (pending) or the main manager (approved at once)
 *  - experience_letter_assets: the company stamp and signature. Kept in the database on purpose:
 *    the GitHub repository is public and the R2 bucket has a public URL.
 * One definition for migration 031, database/init.js and database/criticalSchema.js. Idempotent.
 */
import sql from '../config/database.js';

export const EXPERIENCE_LETTER_TABLES = ['experience_letters', 'experience_letter_assets'];

export async function ensureExperienceLetterTables(db = sql) {
  await db`
    CREATE TABLE IF NOT EXISTS experience_letters (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      data TEXT NOT NULL,
      created_by_role VARCHAR(40) NOT NULL,
      created_by_name VARCHAR(255),
      decided_by_name VARCHAR(255),
      decided_at TIMESTAMPTZ,
      rejection_note TEXT,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_experience_letters_branch ON experience_letters (branch_id, is_active)`;
  await db`CREATE INDEX IF NOT EXISTS idx_experience_letters_status ON experience_letters (status, is_active)`;

  await db`
    CREATE TABLE IF NOT EXISTS experience_letter_assets (
      kind VARCHAR(20) PRIMARY KEY CHECK (kind IN ('signature', 'stamp')),
      mime_type VARCHAR(50) NOT NULL,
      content_base64 TEXT NOT NULL,
      updated_by_name VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}
