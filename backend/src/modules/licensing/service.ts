import { asNumber, nowIso, type DbExecutor } from '../../db/types.js';
import type { AppContext } from '../../shared/context.js';
import { randomId } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError, UnprocessableError } from '../../shared/errors.js';

export type LicensePlanType = 'MONTHLY' | 'ANNUAL' | 'LIFETIME' | 'TRIAL';

export type CreditTxType =
  | 'PURCHASE'
  | 'GRANT'
  | 'CONSUME_LICENSE'
  | 'CONSUME_EXTRA_APP'
  | 'REFUND'
  | 'ADJUST';

export function computeCreditsForPlan(planType: LicensePlanType): number {
  switch (planType) {
    case 'TRIAL':
      return 0;
    case 'MONTHLY':
      return 1;
    case 'ANNUAL':
      return 10;
    case 'LIFETIME':
      return 25;
  }
}

export function computeLicenseExpiry(planType: LicensePlanType, startsAtMs = Date.now()): string | null {
  switch (planType) {
    case 'TRIAL':
      return new Date(startsAtMs + 7 * 24 * 3600_000).toISOString();
    case 'MONTHLY':
      return new Date(startsAtMs + 30 * 24 * 3600_000).toISOString();
    case 'ANNUAL':
      return new Date(startsAtMs + 365 * 24 * 3600_000).toISOString();
    case 'LIFETIME':
      return null;
  }
}

export interface AtomicCreditInput {
  tenantId: string;
  actorUserId: string;
  idempotencyKey: string;
  type: CreditTxType;
  /** Positivo para crédito (PURCHASE/GRANT/REFUND), negativo para débito (CONSUME_LICENSE/CONSUME_EXTRA_APP) */
  delta: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
}

export interface AtomicCreditResult {
  transaction: Record<string, unknown>;
  idempotentReplay: boolean;
  balanceAfter: number;
}

/**
 * Aplica movimentação de créditos dentro de uma transação SQL atômica com idempotency_key.
 * - Duas chamadas com o mesmo idempotency_key devolvem exatamente a mesma transação sem cobrar/creditar 2x.
 * - Saldo insuficiente rejeita com HTTP 422 sem alterar o saldo!
 */
export async function applyAtomicCreditTransaction(
  app: AppContext,
  input: AtomicCreditInput,
  existingTx?: DbExecutor,
): Promise<AtomicCreditResult> {
  if (!input.idempotencyKey.trim()) {
    throw new BadRequestError('O campo idempotency_key é obrigatório para transações de crédito.');
  }
  if (!Number.isInteger(input.delta)) {
    throw new BadRequestError('A quantidade de créditos deve ser um número inteiro.');
  }

  const run = async (tx: DbExecutor): Promise<AtomicCreditResult> => {
    // 1. Verifica idempotência primeiro
    const existing = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM credit_transactions WHERE idempotency_key = ?',
      [input.idempotencyKey],
    );
    if (existing) {
      if (existing.tenant_id !== input.tenantId) {
        throw new BadRequestError(
          'Esta idempotency_key já foi utilizada em outra operação.',
          'IDEMPOTENCY_KEY_CONFLICT',
        );
      }
      return {
        transaction: existing,
        idempotentReplay: true,
        balanceAfter: asNumber(existing.balance_after, 0),
      };
    }

    // 2. Busca saldo atual do revendedor dentro da transação
    const profile = await tx.queryOne<{ id: string; credit_balance: number }>(
      'SELECT id, credit_balance FROM reseller_profiles WHERE tenant_id = ?',
      [input.tenantId],
    );
    if (!profile) {
      throw new NotFoundError('Perfil de revendedor não encontrado para movimentação de créditos.');
    }

    const balanceBefore = asNumber(profile.credit_balance, 0);
    const balanceAfter = balanceBefore + input.delta;

    if (balanceAfter < 0) {
      throw new UnprocessableError(
        `Saldo de créditos insuficiente. Disponível: ${balanceBefore}, necessário: ${Math.abs(input.delta)}.`,
        'INSUFFICIENT_CREDITS',
        { balance_before: balanceBefore, required: Math.abs(input.delta) },
      );
    }

    const now = nowIso();
    // 3. Atualiza saldo com guarda otimista/atômica (credit_balance + delta >= 0)
    const upd = await tx.execute(
      `UPDATE reseller_profiles
       SET credit_balance = credit_balance + ?, updated_at = ?
       WHERE tenant_id = ? AND (credit_balance + ?) >= 0`,
      [input.delta, now, input.tenantId, input.delta],
    );
    if (upd.changes !== 1) {
      throw new UnprocessableError(
        'Não foi possível atualizar o saldo de créditos por concorrência ou saldo insuficiente.',
        'INSUFFICIENT_CREDITS',
      );
    }

    const txId = randomId();
    await tx.execute(
      `INSERT INTO credit_transactions (
        id, tenant_id, actor_user_id, idempotency_key, type, amount,
        balance_before, balance_after, reference_type, reference_id, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        txId,
        input.tenantId,
        input.actorUserId,
        input.idempotencyKey,
        input.type,
        input.delta,
        balanceBefore,
        balanceAfter,
        input.referenceType ?? null,
        input.referenceId ?? null,
        input.notes ?? null,
        now,
      ],
    );

    const saved = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM credit_transactions WHERE id = ?',
      [txId],
    );

    return {
      transaction: saved ?? {
        id: txId,
        tenant_id: input.tenantId,
        idempotency_key: input.idempotencyKey,
        type: input.type,
        amount: input.delta,
        balance_before: balanceBefore,
        balance_after: balanceAfter,
      },
      idempotentReplay: false,
      balanceAfter,
    };
  };

  if (existingTx) {
    return run(existingTx);
  }
  return app.db.transaction(run);
}
