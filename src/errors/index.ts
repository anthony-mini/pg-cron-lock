/**
 * Base error class for all PgCronLock errors
 */
export class PgCronLockError extends Error {
  constructor(
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = 'PgCronLockError';
    Object.setPrototypeOf(this, PgCronLockError.prototype);
  }
}

/**
 * Error thrown when lock acquisition fails
 */
export class LockAcquisitionError extends PgCronLockError {
  constructor(
    message: string,
    public readonly lockKey: number,
    public readonly taskName?: string
  ) {
    super(message, 'LOCK_ACQUISITION_ERROR');
    this.name = 'LockAcquisitionError';
    Object.setPrototypeOf(this, LockAcquisitionError.prototype);
  }
}

/**
 * Error thrown when task execution fails
 */
export class TaskExecutionError extends PgCronLockError {
  constructor(
    message: string,
    public readonly taskName: string,
    public readonly originalError?: Error
  ) {
    super(message, 'TASK_EXECUTION_ERROR');
    this.name = 'TaskExecutionError';
    Object.setPrototypeOf(this, TaskExecutionError.prototype);
  }
}

/**
 * Error thrown when database connection fails
 */
export class DatabaseConnectionError extends PgCronLockError {
  constructor(
    message: string,
    public readonly originalError?: Error
  ) {
    super(message, 'DATABASE_CONNECTION_ERROR');
    this.name = 'DatabaseConnectionError';
    Object.setPrototypeOf(this, DatabaseConnectionError.prototype);
  }
}

/**
 * Error thrown when configuration is invalid
 */
export class ConfigurationError extends PgCronLockError {
  constructor(
    message: string,
    public readonly field?: string
  ) {
    super(message, 'CONFIGURATION_ERROR');
    this.name = 'ConfigurationError';
    Object.setPrototypeOf(this, ConfigurationError.prototype);
  }
}

/**
 * Error thrown when task execution times out
 */
export class TaskTimeoutError extends PgCronLockError {
  constructor(
    message: string,
    public readonly taskName: string,
    public readonly timeout: number
  ) {
    super(message, 'TASK_TIMEOUT_ERROR');
    this.name = 'TaskTimeoutError';
    Object.setPrototypeOf(this, TaskTimeoutError.prototype);
  }
}
