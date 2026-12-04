const SENSITIVE_KEY_REGEX =
  /pass|secret|token|authorization|cookie|private_key|hmac|webhook_token|api_key|pepper|password|signature|brcode/i;

function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ')) return 'Bearer [REDACTED]';
    if (value.length > 300) return `${value.slice(0, 300)}...`;
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_REGEX.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export type StructuredLogLevel = 'INFO' | 'WARN' | 'ERROR';

export function logStructured(
  level: StructuredLogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  if (process.env.NL_SILENT_LOGS === '1') return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(sanitizeLogValue(fields) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
