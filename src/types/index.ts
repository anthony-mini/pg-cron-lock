import { Sequelize } from 'sequelize';

/**
 * Task metadata provided to handlers
 */
export interface TaskMetadata {
  /** Unique identifier for the current node */
  nodeId: string;
  /** Timestamp when the lock was acquired */
  lockAcquiredAt: Date;
  /** Name of the task */
  taskName: string;
  /** Lock key used for this task */
  lockKey: number;
  /** Execution attempt number */
  attempt: number;
}

/**
 * Task handler function
 */
export type TaskHandler = (metadata: TaskMetadata) => Promise<unknown>;

/**
 * Logger interface
 */
export interface Logger {
  info: (message: string, ...args: unknown[]) => void;
  error: (message: string, ...args: unknown[]) => void;
  warn: (message: string, ...args: unknown[]) => void;
  debug?: (message: string, ...args: unknown[]) => void;
}

/**
 * Database configuration for Sequelize
 */
export interface DatabaseConfig {
  sequelize: Sequelize;
}

/**
 * Task-specific options
 */
export interface TaskOptions {
  /** Unique lock key for this task */
  lockKey: number;
  /** Task execution timeout in milliseconds */
  timeout?: number;
  /** Run task immediately when scheduled */
  runOnStart?: boolean;
  /** Maximum retry attempts */
  maxRetries?: number;
  /** Retry delay in milliseconds */
  retryDelay?: number;

  /** Callback fired when task completes successfully */
  onSuccess?: (result: unknown, metadata: TaskMetadata) => void;
  /** Callback fired when task fails */
  onFailure?: (error: Error, metadata: TaskMetadata) => void;
  /** Callback fired when task is skipped (lock not acquired) */
  onSkipped?: (metadata: TaskMetadata) => void;
}

/**
 * Task definition for scheduling
 */
export interface TaskDefinition {
  /** Unique name for the task */
  name: string;
  /** Cron expression (5 or 6 positions) */
  schedule: string;
  /** Task handler function */
  handler: TaskHandler;
  /** Task-specific options */
  options: TaskOptions;
  /** Timezone for schedule (optional) */
  timezone?: string;
}

/**
 * Global configuration defaults
 */
export interface DefaultConfig {
  /** Retry failed tasks */
  retryOnFailure?: boolean;
  /** Maximum retry attempts */
  maxRetries?: number;
  /** Retry delay in milliseconds */
  retryDelay?: number;
  /** Log successful task executions */
  logSuccess?: boolean;
  /** Log failed task executions */
  logFailure?: boolean;
  /** Log skipped task executions */
  logSkipped?: boolean;
  /** Default task timeout in milliseconds */
  timeout?: number;
}

/**
 * Main configuration for PgCronLock
 */
export interface PgCronLockConfig {
  /** Database configuration */
  database: DatabaseConfig;
  /** Logger configuration (optional) */
  logger?: Partial<Logger>;
  /** Global defaults (optional) */
  defaults?: DefaultConfig;
  /** Prefix for lock keys to avoid collisions (optional) */
  lockKeyPrefix?: string;
  /** Debug mode (optional) */
  debug?: boolean;
}

/**
 * Task execution statistics
 */
export interface TaskStats {
  taskName: string;
  totalExecutions: number;
  successfulExecutions: number;
  failedExecutions: number;
  skippedExecutions: number;
  averageDuration: number;
  lastExecution: Date | null;
  lastSuccess: Date | null;
  lastFailure: Date | null;
  lastError: string | null;
}

/**
 * Health check status
 */
export interface HealthStatus {
  databaseConnected: boolean;
  activeLocks: number;
  scheduledTasks: number;
  runningTasks: number;
  lastError?: string;
}

/**
 * Lock acquisition result
 */
export interface LockResult {
  acquired: boolean;
  lockKey: number;
  nodeId: string;
  acquiredAt?: Date;
}

/**
 * Schedulable task interface
 */
export interface ScheduledTask {
  /** Task name */
  name: string;
  /** Start the scheduled task */
  start(): void;
  /** Stop the scheduled task */
  stop(): void;
  /** Trigger immediate execution */
  trigger(): Promise<unknown>;
  /** Check if task is running */
  isRunning(): boolean;
  /** Get task statistics */
  getStats(): TaskStats;
}
