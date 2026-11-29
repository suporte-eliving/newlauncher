export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class BadRequestError extends AppError {
  constructor(message: string, code = 'BAD_REQUEST', details?: Record<string, unknown>) {
    super(400, code, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Autenticação obrigatória ou credenciais inválidas.', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

export class PaymentRequiredError extends AppError {
  constructor(
    message = 'Créditos ou plano insuficiente para concluir esta operação.',
    code = 'PAYMENT_REQUIRED',
    details?: Record<string, unknown>,
  ) {
    super(402, code, message, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = 'Você não tem permissão para realizar esta operação.',
    code = 'FORBIDDEN',
    details?: Record<string, unknown>,
  ) {
    super(403, code, message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Recurso não encontrado.', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = 'CONFLICT', details?: Record<string, unknown>) {
    super(409, code, message, details);
  }
}

export class UnprocessableError extends AppError {
  constructor(message: string, code = 'UNPROCESSABLE_ENTITY', details?: Record<string, unknown>) {
    super(422, code, message, details);
  }
}

export class LockedError extends AppError {
  constructor(message: string, code = 'ACCOUNT_LOCKED') {
    super(423, code, message);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = 'Limite de requisições excedido. Tente novamente em instantes.') {
    super(429, 'RATE_LIMIT_EXCEEDED', message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = 'Serviço temporariamente indisponível. Tente novamente em instantes.',
    code = 'SERVICE_UNAVAILABLE',
    details?: Record<string, unknown>,
  ) {
    super(503, code, message, details);
  }
}
