import fs from 'node:fs';
import path from 'node:path';
import type pg from 'pg';

export interface SqliteRawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[];
  };
}

const PG_MIGRATION_FILES = [
  '001_init_schema.sql',
  '002_rls_and_indexes.sql',
  '003_seed_protected_apps.sql',
  '004_commercial_v3.sql',
] as const;

/**
 * Executa todas as migrations oficiais PostgreSQL 16 (001..004) de forma 100% idempotente,
 * garantindo compatibilidade tanto com bancos novos quanto com bancos PG16 já em produção.
 */
export async function runPostgresMigrations(
  client: pg.PoolClient,
  migrationsDir: string,
): Promise<void> {
  for (const file of PG_MIGRATION_FILES) {
    const fullPath = path.join(migrationsDir, file);
    if (fs.existsSync(fullPath)) {
      const sql = fs.readFileSync(fullPath, 'utf8');
      await client.query(sql);
    }
  }
}

function addSqliteColumnIfMissing(
  db: SqliteRawDb,
  table: string,
  column: string,
  definition: string,
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const exists = cols.some((c) => String(c.name).toLowerCase() === column.toLowerCase());
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Aplica a Migration 004 (Commercial v3.0) de forma 100% idempotente em bancos SQLite
 * novos ou já existentes usando inspeção `PRAGMA table_info`.
 */
export function runSqliteCommercialV3Migration(db: SqliteRawDb): void {
  // 1. tenants
  addSqliteColumnIfMissing(db, 'tenants', 'billing_mode', "TEXT NOT NULL DEFAULT 'FIXED_PLAN'");
  addSqliteColumnIfMissing(
    db,
    'tenants',
    'plan_name',
    "TEXT NOT NULL DEFAULT 'Plano Fixo 100 Clientes'",
  );
  addSqliteColumnIfMissing(db, 'tenants', 'plan_price_brl', 'REAL NOT NULL DEFAULT 100');
  addSqliteColumnIfMissing(db, 'tenants', 'max_clients', 'INTEGER NOT NULL DEFAULT 100');
  addSqliteColumnIfMissing(db, 'tenants', 'plan_expires_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'tenants', 'pix_config_json', "TEXT NOT NULL DEFAULT '{}'");

  // 2. customers
  addSqliteColumnIfMissing(db, 'customers', 'billing_due_day', 'INTEGER');
  addSqliteColumnIfMissing(db, 'customers', 'next_due_date', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'monthly_price_brl', 'REAL NOT NULL DEFAULT 35');
  addSqliteColumnIfMissing(db, 'customers', 'show_due_date_on_tv', 'INTEGER NOT NULL DEFAULT 1');
  addSqliteColumnIfMissing(db, 'customers', 'tv_username', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'tv_password_enc', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'protected_doc_enc', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'auto_lock_on_overdue', 'INTEGER NOT NULL DEFAULT 0');

  // 3. devices
  addSqliteColumnIfMissing(db, 'devices', 'launcher_locked', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'lock_message', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'locked_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'direct_message_json', "TEXT NOT NULL DEFAULT '{}'");

  // 4. Tabela pix_payments + índices compostos liderados por tenant_id
  db.exec(`
    CREATE TABLE IF NOT EXISTS pix_payments (
      id              TEXT PRIMARY KEY,
      tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      customer_id     TEXT REFERENCES customers(id) ON DELETE SET NULL,
      device_id       TEXT REFERENCES devices(id) ON DELETE SET NULL,
      txid            TEXT NOT NULL,
      amount_brl      REAL NOT NULL CHECK (amount_brl >= 0),
      pix_key         TEXT NOT NULL,
      brcode_payload  TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'PENDING'
                      CHECK (status IN ('PENDING', 'PAID', 'CANCELLED')),
      source          TEXT NOT NULL DEFAULT 'DIRECT_KEY'
                      CHECK (source IN ('DIRECT_KEY', 'WEBHOOK', 'MANUAL_CONFIRM')),
      payer_name      TEXT,
      paid_at         TEXT,
      created_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_status ON pix_payments (tenant_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_txid ON pix_payments (tenant_id, txid);
    CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_customer ON pix_payments (tenant_id, customer_id, created_at DESC);
  `);

  // 5. Código Curto Amigável (XXXX-XXXX) em enrollment_tokens (v3.0.1)
  addSqliteColumnIfMissing(db, 'enrollment_tokens', 'short_code_hash', 'TEXT');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollment_tokens_short_code_hash
    ON enrollment_tokens (short_code_hash) WHERE short_code_hash IS NOT NULL;
  `);

  // 6. Centavos Identificadores Automáticos em customers (v3.2.0)
  addSqliteColumnIfMissing(db, 'customers', 'pix_cent_code', 'INTEGER');
}
