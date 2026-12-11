import type { Limit } from './contracts';

export class AuthenticationRequiredError extends Error {
  constructor() {
    super('Authentication required.');
    this.name = 'AuthenticationRequiredError';
  }
}

export class PlanLimitError extends Error {
  constructor(readonly key: string, readonly limit: Limit, readonly upgradeUrl = '/pricing') {
    super('The organization has reached its plan limit.');
    this.name = 'PlanLimitError';
  }
}

export class InsufficientCreditsError extends Error {
  constructor(readonly balance: number, readonly required: number) {
    super('The organization has insufficient credits.');
    this.name = 'InsufficientCreditsError';
  }
}

export class IdempotencyConflictError extends Error {
  constructor() {
    super('The idempotency key already identifies a different operation.');
    this.name = 'IdempotencyConflictError';
  }
}
