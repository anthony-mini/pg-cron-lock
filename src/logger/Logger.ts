import { Logger as ILogger } from '../types';

/**
 * Events that can be logged
 */
export enum LogEvent {
  LOCK_ACQUIRED = 'lock_acquired',
  LOCK_FAILED = 'lock_failed',
  LOCK_RELEASED = 'lock_released',
  TASK_STARTED = 'task_started',
  TASK_COMPLETED = 'task_completed',
  TASK_FAILED = 'task_failed',
  TASK_SKIPPED = 'task_skipped',
  TASK_TIMEOUT = 'task_timeout',
  SYSTEM_ERROR = 'system_error',
  DEBUG = 'debug',
}

/**
 * Log entry structure
 */
export interface LogEntry {
  timestamp: Date;
  level: 'debug' | 'info' | 'warn' | 'error';
  event: LogEvent;
  taskName?: string;
  nodeId: string;
  lockKey?: number;
  duration?: number;
  attempt?: number;
  error?: string;
  metadata?: Record<string, any>;
}

/**
 * Enhanced logger with structured logging
 */
export class Logger {
  private logger: ILogger;
  private nodeId: string;
  private debug: boolean;

  constructor(logger: Partial<ILogger> = {}, nodeId: string, debug = false) {
    // Provide default console logger
    this.logger = {
      info: logger.info || console.log,
      error: logger.error || console.error,
      warn: logger.warn || console.warn,
      debug: logger.debug || console.debug || (() => {}),
    };
    this.nodeId = nodeId;
    this.debug = debug;
  }

  /**
   * Log with structured format
   */
  private log(entry: LogEntry): void {
    const message = this.formatMessage(entry);

    switch (entry.level) {
      case 'debug':
        if (this.debug && this.logger.debug) {
          this.logger.debug(message);
        }
        break;
      case 'info':
        this.logger.info(message);
        break;
      case 'warn':
        this.logger.warn(message);
        break;
      case 'error':
        this.logger.error(message);
        break;
    }
  }

  /**
   * Format log message
   */
  private formatMessage(entry: LogEntry): string {
    const parts = [
      `[${entry.timestamp.toISOString()}]`,
      `[${entry.level.toUpperCase()}]`,
      `[${entry.nodeId}]`,
      `[${entry.event.toUpperCase()}]`,
    ];

    if (entry.taskName) {
      parts.push(`[${entry.taskName}]`);
    }

    if (entry.lockKey !== undefined) {
      parts.push(`[lock:${entry.lockKey}]`);
    }

    let message = parts.join(' ');

    if (entry.duration !== undefined) {
      message += ` (${entry.duration}ms)`;
    }

    if (entry.attempt !== undefined && entry.attempt > 1) {
      message += ` (attempt ${entry.attempt})`;
    }

    if (entry.error) {
      message += ` Error: ${entry.error}`;
    }

    if (entry.metadata && Object.keys(entry.metadata).length > 0) {
      message += ` Metadata: ${JSON.stringify(entry.metadata)}`;
    }

    return message;
  }

  /**
   * Log lock acquired
   */
  logLockAcquired(
    taskName: string,
    lockKey: number,
    attempt = 1,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'info',
      event: LogEvent.LOCK_ACQUIRED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      attempt,
      metadata,
    });
  }

  /**
   * Log lock acquisition failure
   */
  logLockFailed(
    taskName: string,
    lockKey: number,
    reason: string,
    attempt = 1,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'warn',
      event: LogEvent.LOCK_FAILED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      attempt,
      error: reason,
      metadata,
    });
  }

  /**
   * Log lock released
   */
  logLockReleased(
    taskName: string,
    lockKey: number,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'info',
      event: LogEvent.LOCK_RELEASED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      metadata,
    });
  }

  /**
   * Log task started
   */
  logTaskStarted(
    taskName: string,
    lockKey: number,
    attempt = 1,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'info',
      event: LogEvent.TASK_STARTED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      attempt,
      metadata,
    });
  }

  /**
   * Log task completed
   */
  logTaskCompleted(
    taskName: string,
    lockKey: number,
    duration: number,
    attempt = 1,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'info',
      event: LogEvent.TASK_COMPLETED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      duration,
      attempt,
      metadata,
    });
  }

  /**
   * Log task failed
   */
  logTaskFailed(
    taskName: string,
    lockKey: number,
    error: string,
    duration: number,
    attempt = 1,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'error',
      event: LogEvent.TASK_FAILED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      duration,
      attempt,
      error,
      metadata,
    });
  }

  /**
   * Log task skipped
   */
  logTaskSkipped(
    taskName: string,
    lockKey: number,
    reason: string,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'info',
      event: LogEvent.TASK_SKIPPED,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      error: reason,
      metadata,
    });
  }

  /**
   * Log task timeout
   */
  logTaskTimeout(
    taskName: string,
    lockKey: number,
    timeout: number,
    attempt = 1,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'error',
      event: LogEvent.TASK_TIMEOUT,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      duration: timeout,
      attempt,
      error: `Task timed out after ${timeout}ms`,
      metadata,
    });
  }

  /**
   * Log system error
   */
  logSystemError(
    error: string,
    taskName?: string,
    lockKey?: number,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'error',
      event: LogEvent.SYSTEM_ERROR,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      error,
      metadata,
    });
  }

  /**
   * Log debug information
   */
  logDebug(
    message: string,
    taskName?: string,
    lockKey?: number,
    metadata?: Record<string, any>
  ): void {
    this.log({
      timestamp: new Date(),
      level: 'debug',
      event: LogEvent.DEBUG,
      taskName,
      nodeId: this.nodeId,
      lockKey,
      error: message,
      metadata,
    });
  }
}
