// =============================================================================
// Modo Suporte Fast-Poll (5s por 2 minutos) + Rastreador de Streak Wi-Fi Fraco
// 100% em memória, zero dependência externa, limpeza automática de expirados.
// =============================================================================

export const SUPPORT_FAST_POLL_INTERVAL_SECONDS = 5;
export const DEFAULT_HEARTBEAT_INTERVAL_SECONDS = 60;
export const SUPPORT_FAST_POLL_TTL_MS = 2 * 60 * 1000;

const fastPollUntilByDevice = new Map<string, number>();
const weakWifiStreakByDevice = new Map<string, { count: number; lastRssi: number; updatedAt: number }>();

function pruneExpired(nowMs: number): void {
  if (fastPollUntilByDevice.size > 5_000) {
    for (const [id, exp] of fastPollUntilByDevice.entries()) {
      if (exp <= nowMs) fastPollUntilByDevice.delete(id);
    }
  }
  if (weakWifiStreakByDevice.size > 10_000) {
    const staleCutoff = nowMs - 30 * 60_000;
    for (const [id, entry] of weakWifiStreakByDevice.entries()) {
      if (entry.updatedAt < staleCutoff) weakWifiStreakByDevice.delete(id);
    }
  }
}

export function activateSupportFastPoll(
  deviceId: string,
  durationMs = SUPPORT_FAST_POLL_TTL_MS,
  nowMs = Date.now(),
): number {
  const cleanId = deviceId.trim();
  if (!cleanId) return nowMs;
  pruneExpired(nowMs);
  const expiresAt = nowMs + Math.max(10_000, Math.min(10 * 60_000, durationMs));
  fastPollUntilByDevice.set(cleanId, expiresAt);
  return expiresAt;
}

export function isSupportFastPollActive(deviceId: string, nowMs = Date.now()): boolean {
  const cleanId = deviceId.trim();
  if (!cleanId) return false;
  const expiresAt = fastPollUntilByDevice.get(cleanId);
  if (!expiresAt) return false;
  if (expiresAt <= nowMs) {
    fastPollUntilByDevice.delete(cleanId);
    return false;
  }
  return true;
}

export function getRecommendedHeartbeatIntervalSeconds(
  deviceId: string,
  nowMs = Date.now(),
): number {
  return isSupportFastPollActive(deviceId, nowMs)
    ? SUPPORT_FAST_POLL_INTERVAL_SECONDS
    : DEFAULT_HEARTBEAT_INTERVAL_SECONDS;
}

export function clearSupportFastPoll(deviceId?: string): void {
  if (deviceId) {
    fastPollUntilByDevice.delete(deviceId.trim());
  } else {
    fastPollUntilByDevice.clear();
  }
}

/**
 * Rastreia heartbeats consecutivos com Wi-Fi fraco (`< -80 dBm`) por aparelho.
 * Retorna o número atual de ocorrências seguidas (`0` se sinal normalizou ou mudou para Cabo).
 */
export function recordWifiSignalSample(
  deviceId: string,
  networkType: string,
  wifiRssi: number | null,
  nowMs = Date.now(),
): number {
  const cleanId = deviceId.trim();
  if (!cleanId) return 0;
  pruneExpired(nowMs);

  const isWeakWifi =
    networkType.toUpperCase() === 'WIFI' &&
    wifiRssi !== null &&
    Number.isFinite(wifiRssi) &&
    wifiRssi < -80 &&
    wifiRssi > -127;

  if (!isWeakWifi) {
    weakWifiStreakByDevice.delete(cleanId);
    return 0;
  }

  const prev = weakWifiStreakByDevice.get(cleanId);
  const isFresh = prev && nowMs - prev.updatedAt <= 15 * 60_000;
  const nextCount = isFresh ? prev.count + 1 : 1;
  weakWifiStreakByDevice.set(cleanId, {
    count: nextCount,
    lastRssi: wifiRssi!,
    updatedAt: nowMs,
  });
  return nextCount;
}

export function resetWeakWifiTracker(deviceId?: string): void {
  if (deviceId) {
    weakWifiStreakByDevice.delete(deviceId.trim());
  } else {
    weakWifiStreakByDevice.clear();
  }
}
