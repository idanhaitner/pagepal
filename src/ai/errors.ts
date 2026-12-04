/** Failure from an upstream AI/API provider. `retryable` is true for 429, 5xx and network errors. */
export class UpstreamError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.retryable = retryable;
  }
}
