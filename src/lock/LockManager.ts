import { SequelizeAdapter } from '../adapters/SequelizeAdapter';
import { Logger } from '../logger/Logger';
import { LockAcquisitionError, TaskTimeoutError } from '../errors';
import { LockResult, TaskMetadata } from '../types';

/**
 * Lock acquisition strategies
 */
export enum LockStrategy {
  TRY_ONCE = 'try_once',
  RETRY_WITH_BACKOFF = 'retry',
}

/**
 * Lock options
 */
export interface LockOptions {
  strategy?: LockStrategy;
  timeout?: number;
  maxRetries?: number;
  retryDelay?: number;
  taskName?: string;
}

/**
 * Active lock information
 */
interface ActiveLock {
  lockKey: number;
  taskName?: string;
  acquiredAt: Date;
  nodeId: string;
}

/**
 * Lock manager handles acquisition and release of PostgreSQL advisory locks
 */
export class LockManager {
  private adapter: SequelizeAdapter;
  private logger: Logger;
  private activeLocks: Map<number, ActiveLock>;
  private lockKeyPrefix: string;

  constructor(adapter: SequelizeAdapter, logger: Logger, lockKeyPrefix = '') {
    this.adapter = adapter;
    this.logger = logger;
    this.activeLocks = new Map();
    this.lockKeyPrefix = lockKeyPrefix;
  }

  /**
   * Generate prefixed lock key
   */
  private generateLockKey(baseKey: number): number {
    if (!this.lockKeyPrefix) {
      return baseKey;
    }

    // Use hash of prefix + baseKey to create unique lock key
    const combined = `${this.lockKeyPrefix}-${baseKey}`;
    let hash = 0;
    for (let i = 0; i < combined.length; i++) {
      const char = combined.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash; // Convert to 32-bit integer
    }

    // Ensure positive value and combine with base key
    return Math.abs(hash) + baseKey;
  }

  /**
   * Acquire a lock using the specified strategy
   */
  async acquireLock(
    baseKey: number,
    options: LockOptions = {}
  ): Promise<LockResult> {
    const lockKey = this.generateLockKey(baseKey);
    const {
      strategy = LockStrategy.TRY_ONCE,
      maxRetries = 3,
      retryDelay = 1000,
      taskName,
    } = options;

    this.logger.logDebug(
      `Attempting to acquire lock with strategy: ${strategy}`,
      taskName,
      lockKey
    );

    switch (strategy) {
      case LockStrategy.TRY_ONCE:
        return await this.tryAcquireOnce(lockKey, taskName);

      case LockStrategy.RETRY_WITH_BACKOFF:
        return await this.retryAcquire(
          lockKey,
          maxRetries,
          retryDelay,
          taskName
        );

      default:
        throw new LockAcquisitionError(
          `Unknown lock strategy: ${strategy}`,
          lockKey,
          taskName
        );
    }
  }

  /**
   * Try to acquire lock once (non-blocking)
   */
  private async tryAcquireOnce(
    lockKey: number,
    taskName?: string
  ): Promise<LockResult> {
    try {
      const result = await this.adapter.tryAcquireLock(lockKey);

      if (result.acquired) {
        this.trackActiveLock(lockKey, taskName, result.acquiredAt!);
        this.logger.logLockAcquired(taskName || 'unknown', lockKey);
      } else {
        this.logger.logLockFailed(
          taskName || 'unknown',
          lockKey,
          'Lock already held by another process'
        );
      }

      return result;
    } catch (error) {
      const errorMessage = (error as Error).message;
      this.logger.logLockFailed(taskName || 'unknown', lockKey, errorMessage);
      throw error;
    }
  }

  /**
   * Retry lock acquisition with exponential backoff
   */
  private async retryAcquire(
    lockKey: number,
    maxRetries: number,
    baseDelay: number,
    taskName?: string
  ): Promise<LockResult> {
    let attempt = 1;
    let delay = baseDelay;

    while (attempt <= maxRetries) {
      try {
        const result = await this.adapter.tryAcquireLock(lockKey);

        if (result.acquired) {
          this.trackActiveLock(lockKey, taskName, result.acquiredAt!);
          this.logger.logLockAcquired(taskName || 'unknown', lockKey, attempt);
          return result;
        }

        // Log failed attempt
        this.logger.logLockFailed(
          taskName || 'unknown',
          lockKey,
          `Lock not available on attempt ${attempt}/${maxRetries}`,
          attempt
        );

        // Don't wait after last attempt
        if (attempt < maxRetries) {
          await this.sleep(delay);
          delay = Math.min(delay * 2, 10000); // Exponential backoff with cap
        }

        attempt++;
      } catch (error) {
        const errorMessage = (error as Error).message;
        this.logger.logLockFailed(
          taskName || 'unknown',
          lockKey,
          errorMessage,
          attempt
        );

        if (attempt === maxRetries) {
          throw error;
        }

        await this.sleep(delay);
        delay = Math.min(delay * 2, 10000);
        attempt++;
      }
    }

    return {
      acquired: false,
      lockKey,
      nodeId: this.adapter.getNodeId(),
    };
  }

  /**
   * Release a specific lock
   */
  async releaseLock(baseKey: number, taskName?: string): Promise<boolean> {
    const lockKey = this.generateLockKey(baseKey);

    try {
      const released = await this.adapter.releaseLock(lockKey);

      if (released) {
        this.untrackActiveLock(lockKey);
        this.logger.logLockReleased(taskName || 'unknown', lockKey);
      }

      return released;
    } catch (error) {
      this.logger.logSystemError(
        `Failed to release lock ${lockKey}: ${(error as Error).message}`,
        taskName,
        lockKey
      );
      throw error;
    }
  }

  /**
   * Execute a function with automatic lock management
   */
  async withLock<T>(
    baseKey: number,
    taskName: string,
    fn: (metadata: TaskMetadata) => Promise<T>,
    options: LockOptions & { timeout?: number } = {}
  ): Promise<T | null> {
    const lockKey = this.generateLockKey(baseKey);
    const { timeout: executionTimeout = 30000, ...lockOptions } = options;

    // Try to acquire lock
    const lockResult = await this.acquireLock(baseKey, {
      ...lockOptions,
      taskName,
    });

    if (!lockResult.acquired) {
      this.logger.logTaskSkipped(taskName, lockKey, 'Could not acquire lock');
      return null;
    }

    const startTime = Date.now();
    let taskResult: T;

    try {
      this.logger.logTaskStarted(taskName, lockKey);

      // Create metadata for the task
      const metadata: TaskMetadata = {
        nodeId: this.adapter.getNodeId(),
        lockAcquiredAt: lockResult.acquiredAt!,
        taskName,
        lockKey,
        attempt: 1, // TODO: Track retry attempts
      };

      // Execute with timeout
      taskResult = await Promise.race([
        fn(metadata),
        this.createTimeoutPromise<T>(executionTimeout, taskName),
      ]);

      const duration = Date.now() - startTime;
      this.logger.logTaskCompleted(taskName, lockKey, duration);

      return taskResult;
    } catch (error) {
      const duration = Date.now() - startTime;

      if (error instanceof TaskTimeoutError) {
        this.logger.logTaskTimeout(taskName, lockKey, executionTimeout);
      } else {
        this.logger.logTaskFailed(
          taskName,
          lockKey,
          (error as Error).message,
          duration
        );
      }

      throw error;
    } finally {
      // Always release the lock
      await this.releaseLock(baseKey, taskName);
    }
  }

  /**
   * Get all currently active locks
   */
  getActiveLocks(): Array<ActiveLock> {
    return Array.from(this.activeLocks.values());
  }

  /**
   * Get number of active locks
   */
  getActiveLockCount(): number {
    return this.activeLocks.size;
  }

  /**
   * Check if a specific lock is active
   */
  isLockActive(baseKey: number): boolean {
    const lockKey = this.generateLockKey(baseKey);
    return this.activeLocks.has(lockKey);
  }

  /**
   * Release all locks managed by this instance
   */
  async releaseAllLocks(): Promise<void> {
    const lockKeys = Array.from(this.activeLocks.keys());

    for (const lockKey of lockKeys) {
      const activeLock = this.activeLocks.get(lockKey);
      try {
        await this.adapter.releaseLock(lockKey);
        this.untrackActiveLock(lockKey);
        this.logger.logLockReleased(activeLock?.taskName || 'unknown', lockKey);
      } catch (error) {
        this.logger.logSystemError(
          `Failed to release lock ${lockKey} during cleanup: ${(error as Error).message}`,
          activeLock?.taskName,
          lockKey
        );
      }
    }

    // Also release all locks at database level
    try {
      await this.adapter.releaseAllLocks();
    } catch (error) {
      this.logger.logSystemError(
        `Failed to release all locks at database level: ${(error as Error).message}`
      );
    }
  }

  /**
   * Track an active lock
   */
  private trackActiveLock(
    lockKey: number,
    taskName: string | undefined,
    acquiredAt: Date
  ): void {
    this.activeLocks.set(lockKey, {
      lockKey,
      taskName,
      acquiredAt,
      nodeId: this.adapter.getNodeId(),
    });
  }

  /**
   * Stop tracking an active lock
   */
  private untrackActiveLock(lockKey: number): void {
    this.activeLocks.delete(lockKey);
  }

  /**
   * Create a timeout promise that rejects after specified time
   */
  private createTimeoutPromise<T>(
    timeoutMs: number,
    taskName: string
  ): Promise<T> {
    return new Promise((_, reject) => {
      setTimeout(() => {
        reject(
          new TaskTimeoutError(
            `Task '${taskName}' timed out after ${timeoutMs}ms`,
            taskName,
            timeoutMs
          )
        );
      }, timeoutMs);
    });
  }

  /**
   * Get the node ID from the adapter
   */
  getNodeId(): string {
    return this.adapter.getNodeId();
  }

  /**
   * Sleep utility function
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
