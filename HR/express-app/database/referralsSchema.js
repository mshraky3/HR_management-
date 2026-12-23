/**
 * Referral cards ("بطاقات الموظفين", migration 032).
 *  - referral_cards: one secret code per employee; the QR on the card carries it
 *  - referral_leads: what a family typed after scanning a card, and how head office followed it up
 * One definition for migration 032, database/init.js and database/criticalSchema.js. Idempotent.
 */
import sql from '../config/database.js';

export const REFERRAL_TABLES = ['referral_cards', 'referral_leads'];

export async function ensureReferralTables(db = sql) {
  await db`
    CREATE TABLE IF NOT EXISTS referral_cards (
      employee_id INTEGER PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
      code VARCHAR(12) NOT NULL UNIQUE,
      sent_at TIMESTAMPTZ,
      opened_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  // referrer_name / referrer_branch_id are copies taken at submission time, so the history of who brought whom
  // survives an employee being transferred or deleted.
  await db`
    CREATE TABLE IF NOT EXISTS referral_leads (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      referrer_name VARCHAR(255) NOT NULL,
      referrer_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      child_name VARCHAR(255) NOT NULL,
      child_id_number VARCHAR(10) NOT NULL,
      age INTEGER NOT NULL CHECK (age BETWEEN 1 AND 60),
      gender VARCHAR(10) NOT NULL CHECK (gender IN ('ذكر', 'أنثى')),
      guardian_name VARCHAR(255) NOT NULL,
      guardian_phone VARCHAR(20) NOT NULL,
      preferred_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      speech_therapy BOOLEAN NOT NULL DEFAULT false,
      physical_therapy BOOLEAN NOT NULL DEFAULT false,
      occupational_therapy BOOLEAN NOT NULL DEFAULT false,
      autism_therapy BOOLEAN NOT NULL DEFAULT false,
      transport_service BOOLEAN NOT NULL DEFAULT false,
      family_note TEXT,
      medical JSONB NOT NULL DEFAULT '{}'::jsonb,
      check_result VARCHAR(20) NOT NULL CHECK (check_result IN ('new', 'already_registered', 'already_submitted')),
      status VARCHAR(20) NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'contacted', 'in_progress', 'not_interested', 'invalid')),
      follow_up_note TEXT,
      updated_by_name VARCHAR(255),
      updated_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  // One child can be credited to one employee only; marking a lead "invalid" frees the ID again.
  await db`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_leads_credited_child
      ON referral_leads (child_id_number) WHERE check_result = 'new' AND status <> 'invalid'
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_referral_leads_employee ON referral_leads (employee_id, created_at)`;
  await db`CREATE INDEX IF NOT EXISTS idx_referral_leads_child ON referral_leads (child_id_number)`;
}
