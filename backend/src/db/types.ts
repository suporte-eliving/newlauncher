export type DbDialect = 'sqlite' | 'postgres';

export type SqlParam = string | number | boolean | null | undefined | Buffer | Uint8Array;

export interface ExecuteResult {
  changes: number;
}

export interface DbExecutor {
  readonly dialect: DbDialect;
  query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  execute(sql: string, params?: SqlParam[]): Promise<ExecuteResult>;
}

export interface DbAdapter extends DbExecutor {
  init(): Promise<void>;
  close(): Promise<void>;
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>, rlsContext?: RlsContext): Promise<T>;
  listTables(): Promise<string[]>;
}

export interface RlsContext {
  role: 'super_admin' | 'reseller_owner' | 'reseller_tech' | 'device' | 'system';
  tenantId: string | null;
}

export function asBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true' || value === 't';
  return false;
}

export function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'object') {
    return raw as T;
  }
  if (typeof raw !== 'string' || raw.trim() === '') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
