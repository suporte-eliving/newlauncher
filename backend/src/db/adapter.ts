import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import pg from 'pg';
import {
  runPostgresMigrations,
  runSqliteCommercialV3Migration,
  runSqliteCrmSyncMigration,
  runSqliteFireVpnV1Migration,
  runSqliteMonetizationV4Migration,
  runSqliteQuickLinkV41Migration,
  runSqliteSuperAdminOwnTenantMigration,
  runSqliteTrafficMetricsAccuracyMigration,
  runSqliteV500ShieldAndRemoteAssistMigration,
  runSqliteV510HelpRequestsAndDownloaderMigration,
  runSqliteVisualOverrideAndDiagnosticsV44Migration,
} from './migrate.js';
import { SQLITE_INIT_SCHEMA_SQL } from './sqlite-schema.js';
import type { DbAdapter, DbExecutor, ExecuteResult, RlsContext, SqlParam } from './types.js';

const require = createRequire(import.meta.url);
const rlsAsyncStorage = new AsyncLocalStorage<RlsContext>();

export function runWithRlsContext<T>(ctx: RlsContext, fn: () => Promise<T>): Promise<T> {
  return rlsAsyncStorage.run(ctx, fn);
}

export function setCurrentRlsContext(ctx: RlsContext): void {
  const store = rlsAsyncStorage.getStore();
  if (store) {
    store.role = ctx.role;
    store.tenantId = ctx.tenantId;
  }
}

export function getCurrentRlsContext(): RlsContext | undefined {
  return rlsAsyncStorage.getStore();
}

interface NodeSqliteStatement {
  all(...params: unknown[]): Record<string, unknown>[];
  get(...params: unknown[]): Record<string, unknown> | undefined;
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

interface NodeSqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

interface NodeSqliteModule {
  DatabaseSync: new (filename: string) => NodeSqliteDatabase;
}

function normalizeSqliteParams(params: SqlParam[] = []): unknown[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

function convertPlaceholdersToPg(sql: string): string {
  let idx = 0;
  let inSingleQuote = false;
  let result = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        result += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      result += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      idx++;
      result += `$${idx}`;
    } else {
      result += ch;
    }
  }
  return result;
}

function normalizePgParams(params: SqlParam[] = []): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

export class SqliteAdapter implements DbAdapter {
  public readonly dialect = 'sqlite' as const;
  private db: NodeSqliteDatabase | null = null;
  private readonly filePath: string;
  private txDepth = 0;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  public async init(): Promise<void> {
    if (this.db) return;
    if (this.filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(this.filePath)), { recursive: true });
    }
    const sqliteMod = require('node:sqlite') as NodeSqliteModule;
    this.db = new sqliteMod.DatabaseSync(this.filePath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (this.filePath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(SQLITE_INIT_SCHEMA_SQL);
    runSqliteCommercialV3Migration(this.db);
    runSqliteMonetizationV4Migration(this.db);
    runSqliteQuickLinkV41Migration(this.db);
    runSqliteVisualOverrideAndDiagnosticsV44Migration(this.db);
    runSqliteV500ShieldAndRemoteAssistMigration(this.db);
    runSqliteV510HelpRequestsAndDownloaderMigration(this.db);
    runSqliteFireVpnV1Migration(this.db);
    runSqliteCrmSyncMigration(this.db);
    runSqliteSuperAdminOwnTenantMigration(this.db);
    runSqliteTrafficMetricsAccuracyMigration(this.db);
  }

  private getDb(): NodeSqliteDatabase {
    if (!this.db) {
      throw new Error('Banco SQLite ainda não inicializado. Chame init() antes de consultar.');
    }
    return this.db;
  }

  public async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const stmt = this.getDb().prepare(sql);
    const rows = stmt.all(...normalizeSqliteParams(params));
    return rows.map((r) => ({ ...r })) as T[];
  }

  public async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | null> {
    const stmt = this.getDb().prepare(sql);
    const row = stmt.get(...normalizeSqliteParams(params));
    return row ? ({ ...row } as T) : null;
  }

  public async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    const stmt = this.getDb().prepare(sql);
    const res = stmt.run(...normalizeSqliteParams(params));
    return { changes: Number(res.changes) };
  }

  public async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    const db = this.getDb();
    const isOuter = this.txDepth === 0;
    const spName = `sp_nl_${this.txDepth + 1}`;
    this.txDepth++;

    if (isOuter) {
      db.exec('BEGIN IMMEDIATE');
    } else {
      db.exec(`SAVEPOINT ${spName}`);
    }

    try {
      const result = await fn(this);
      if (isOuter) {
        db.exec('COMMIT');
      } else {
        db.exec(`RELEASE SAVEPOINT ${spName}`);
      }
      return result;
    } catch (err) {
      if (isOuter) {
        db.exec('ROLLBACK');
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
      }
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  public async listTables(): Promise<string[]> {
    const rows = await this.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC",
    );
    return rows.map((r) => r.name);
  }

  public async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

export class PostgresAdapter implements DbAdapter {
  public readonly dialect = 'postgres' as const;
  private readonly pool: pg.Pool;
  private readonly migrationsDir: string;

  constructor(connectionString: string, migrationsDir: string) {
    this.pool = new pg.Pool({ connectionString, max: 15, idleTimeoutMillis: 30_000 });
    this.migrationsDir = migrationsDir;
  }

  public async init(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await runPostgresMigrations(client, this.migrationsDir);
    } finally {
      client.release();
    }
  }

  private async runScoped<T>(
    fn: (client: pg.PoolClient) => Promise<T>,
    explicitRls?: RlsContext,
  ): Promise<T> {
    const rls = explicitRls ?? getCurrentRlsContext() ?? { role: 'super_admin' as const, tenantId: null };
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_role', $1, true)", [
        rls.role === 'system' ? 'super_admin' : rls.role,
      ]);
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        rls.tenantId ?? '',
      ]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  public async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    return this.runScoped(async (client) => {
      const res = await client.query(convertPlaceholdersToPg(sql), normalizePgParams(params));
      return res.rows as T[];
    });
  }

  public async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  public async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    return this.runScoped(async (client) => {
      const res = await client.query(convertPlaceholdersToPg(sql), normalizePgParams(params));
      return { changes: res.rowCount ?? 0 };
    });
  }

  public async transaction<T>(fn: (tx: DbExecutor) => Promise<T>, rlsContext?: RlsContext): Promise<T> {
    return this.runScoped(async (client) => {
      const txExecutor: DbExecutor = {
        dialect: 'postgres',
        async query<R = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<R[]> {
          const res = await client.query(convertPlaceholdersToPg(sql), normalizePgParams(params));
          return res.rows as R[];
        },
        async queryOne<R = Record<string, unknown>>(
          sql: string,
          params: SqlParam[] = [],
        ): Promise<R | null> {
          const res = await client.query(convertPlaceholdersToPg(sql), normalizePgParams(params));
          return (res.rows[0] as R) ?? null;
        },
        async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
          const res = await client.query(convertPlaceholdersToPg(sql), normalizePgParams(params));
          return { changes: res.rowCount ?? 0 };
        },
      };
      return fn(txExecutor);
    }, rlsContext);
  }

  public async listTables(): Promise<string[]> {
    const rows = await this.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name ASC",
    );
    return rows.map((r) => r.table_name);
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createDbAdapter(databaseUrl: string, migrationsDir: string): DbAdapter {
  const trimmed = databaseUrl.trim();
  if (trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://')) {
    return new PostgresAdapter(trimmed, migrationsDir);
  }
  if (trimmed.startsWith('sqlite:')) {
    const target = trimmed.slice('sqlite:'.length) || ':memory:';
    return new SqliteAdapter(target);
  }
  return new SqliteAdapter(trimmed || ':memory:');
}
