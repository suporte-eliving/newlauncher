/**
 * Utilitários puros de data/mês no fuso horário operacional padrão (America/Sao_Paulo).
 * Garante que buckets diários (`period_bucket`) e janelas mensais (`YYYY-MM`)
 * nunca sofram deslocamento de virada de dia/mês entre UTC e horário de Brasília.
 */

export const DEFAULT_BUSINESS_TIMEZONE = 'America/Sao_Paulo';

const MONTH_KEY_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * Valida se uma string está no formato canônico `YYYY-MM` (mês 01..12).
 */
export function isValidMonthKey(value: string | null | undefined): value is string {
  return typeof value === 'string' && MONTH_KEY_REGEX.test(value.trim());
}

/**
 * Retorna a data local no formato `'YYYY-MM-DD'` para o fuso horário informado
 * (padrão: `'America/Sao_Paulo'`).
 */
export function getLocalDateBucket(
  date: Date = new Date(),
  tz: string = DEFAULT_BUSINESS_TIMEZONE,
): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  let year = '';
  let month = '';
  let day = '';
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/**
 * Retorna a chave de mês local no formato `'YYYY-MM'` para o fuso horário informado
 * (padrão: `'America/Sao_Paulo'`).
 */
export function getLocalMonthKey(
  date: Date = new Date(),
  tz: string = DEFAULT_BUSINESS_TIMEZONE,
): string {
  return getLocalDateBucket(date, tz).slice(0, 7);
}

/**
 * Dado um `monthKey` (`'YYYY-MM'`), devolve o intervalo semiaberto
 * `[startDate, endDateExclusive)` em `'YYYY-MM-DD'` para filtros indexáveis
 * em `period_bucket >= startDate AND period_bucket < endDateExclusive`.
 */
export function getMonthRange(monthKey: string): {
  startDate: string;
  endDateExclusive: string;
} {
  const trimmed = monthKey.trim();
  const match = MONTH_KEY_REGEX.exec(trimmed);
  if (!match) {
    throw new Error(`Chave de mês inválida: '${monthKey}'. Use o formato YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    startDate: `${year}-${String(month).padStart(2, '0')}-01`,
    endDateExclusive: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`,
  };
}
