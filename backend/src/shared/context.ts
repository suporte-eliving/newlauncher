import type { AppConfig } from '../config/env.js';
import type { SecurityPolicyDocument } from '../config/security-policy.js';
import type { DbAdapter } from '../db/types.js';
import type { RemoteAssistHub } from '../modules/remote-assist/hub.js';
import type { RateLimiter } from './http.js';
import type { PrivateFileStorage } from './storage.js';

export interface AppContext {
  db: DbAdapter;
  config: AppConfig;
  policy: SecurityPolicyDocument;
  storage: PrivateFileStorage;
  rateLimiter: RateLimiter;
  httpMetrics: Map<string, number>;
  remoteAssistHub: RemoteAssistHub;
  aiFetch?: typeof fetch;
  crmSyncFetch?: typeof fetch;
}
