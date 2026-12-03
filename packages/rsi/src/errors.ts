/** Base error class for `@anvia/rsi` failures. */
export class RsiError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RsiError";
    this.code = code;
  }
}

/** Raised when a harness config or patch violates code-defined safety bounds. */
export class RsiBoundsError extends RsiError {
  readonly issues: readonly string[];

  constructor(message: string, issues: readonly string[]) {
    super("RSI_BOUNDS_ERROR", message);
    this.name = "RsiBoundsError";
    this.issues = Object.freeze([...issues]);
  }
}

/** Raised when a revision or rollout transition violates the RSI state machine. */
export class RsiStateError extends RsiError {
  constructor(message: string) {
    super("RSI_STATE_ERROR", message);
    this.name = "RsiStateError";
  }
}

/** Raised when a requested revision, run, or rollout record does not exist. */
export class RsiNotFoundError extends RsiError {
  constructor(message: string) {
    super("RSI_NOT_FOUND", message);
    this.name = "RsiNotFoundError";
  }
}

/** Optional lock holder metadata attached to `RsiLockError`. */
export type RsiLockErrorDetails = {
  readonly lockKey?: string | undefined;
  readonly holderId?: string | undefined;
  readonly expiresAt?: string | undefined;
};

/** Raised when an evolution or rollout worker cannot acquire a lease lock. */
export class RsiLockError extends RsiError {
  readonly lockKey?: string | undefined;
  readonly holderId?: string | undefined;
  readonly expiresAt?: string | undefined;

  constructor(message: string, details?: RsiLockErrorDetails) {
    super("RSI_LOCK_ERROR", message);
    this.name = "RsiLockError";
    this.lockKey = details?.lockKey;
    this.holderId = details?.holderId;
    this.expiresAt = details?.expiresAt;
  }
}

/** Raised on storage persistence or schema incompatibility errors. */
export class RsiStorageError extends RsiError {
  constructor(message: string, options?: ErrorOptions) {
    super("RSI_STORAGE_ERROR", message, options);
    this.name = "RsiStorageError";
  }
}
