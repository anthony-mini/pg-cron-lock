import * as cron from 'node-cron';
import { LockManager, LockStrategy } from '../lock/LockManager';
import { Logger } from '../logger/Logger';
import {
  TaskDefinition,
  TaskStats,
  ScheduledTask,
  TaskMetadata,
} from '../types';
import { TaskExecutionError } from '../errors';

/**
 * Represents a scheduled cron task with distributed locking
 */
export class CronTask implements ScheduledTask {
  private task: cron.ScheduledTask | null = null;
  private lockManager: LockManager;
  private logger: Logger;
  private definition: TaskDefinition;
  private stats: TaskStats;
  private isExecuting = false;

  constructor(
    definition: TaskDefinition,
    lockManager: LockManager,
    logger: Logger
  ) {
    this.definition = definition;
    this.lockManager = lockManager;
    this.logger = logger;

    // Initialize statistics
    this.stats = {
      taskName: definition.name,
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      skippedExecutions: 0,
      averageDuration: 0,
      lastExecution: null,
      lastSuccess: null,
      lastFailure: null,
      lastError: null,
    };

    this.createCronTask();
  }

  /**
   * Create the underlying node-cron task
   */
  private createCronTask(): void {
    const options: cron.ScheduleOptions = {
      scheduled: false, // Don't start immediately
    };

    if (this.definition.timezone) {
      options.timezone = this.definition.timezone;
    }

    this.task = cron.schedule(
      this.definition.schedule,
      () => this.executeWithLock(),
      options
    );
  }

  /**
   * Execute the task with distributed locking
   */
  private async executeWithLock(): Promise<unknown> {
    if (this.isExecuting) {
      this.logger.logDebug(
        'Task already executing, skipping',
        this.definition.name,
        this.definition.options.lockKey
      );
      return undefined;
    }

    this.isExecuting = true;
    this.stats.totalExecutions++;
    this.stats.lastExecution = new Date();

    try {
      const result = await this.lockManager.withLock(
        this.definition.options.lockKey,
        this.definition.name,
        async (metadata: TaskMetadata) => {
          const startTime = Date.now();

          try {
            const taskResult = await this.definition.handler(metadata);

            // Update statistics
            const duration = Date.now() - startTime;
            this.updateSuccessStats(duration);

            // Call success callback if provided
            if (this.definition.options.onSuccess) {
              this.definition.options.onSuccess(taskResult, metadata);
            }

            return taskResult;
          } catch (error) {
            const duration = Date.now() - startTime;
            this.updateFailureStats(error as Error, duration);

            // Call failure callback if provided
            if (this.definition.options.onFailure) {
              this.definition.options.onFailure(error as Error, metadata);
            }

            throw new TaskExecutionError(
              `Task '${this.definition.name}' failed: ${(error as Error).message}`,
              this.definition.name,
              error as Error
            );
          }
        },
        {
          strategy: this.getRetryStrategy(),
          timeout: this.definition.options.timeout,
          maxRetries: this.definition.options.maxRetries,
          retryDelay: this.definition.options.retryDelay,
          taskName: this.definition.name,
        }
      );

      // If result is null, it means lock wasn't acquired
      if (result === null) {
        this.stats.skippedExecutions++;

        // Call skipped callback if provided
        if (this.definition.options.onSkipped) {
          const metadata: TaskMetadata = {
            nodeId: this.lockManager.getNodeId(),
            lockAcquiredAt: new Date(),
            taskName: this.definition.name,
            lockKey: this.definition.options.lockKey,
            attempt: 1,
          };
          this.definition.options.onSkipped(metadata);
        }
      }

      return result;
    } catch (error) {
      this.logger.logSystemError(
        `Unexpected error in task execution: ${(error as Error).message}`,
        this.definition.name,
        this.definition.options.lockKey
      );
      return undefined;
    } finally {
      this.isExecuting = false;
    }
  }

  /**
   * Get retry strategy based on task configuration
   */
  private getRetryStrategy(): LockStrategy {
    if (
      this.definition.options.maxRetries &&
      this.definition.options.maxRetries > 1
    ) {
      return LockStrategy.RETRY_WITH_BACKOFF;
    }
    return LockStrategy.TRY_ONCE;
  }

  /**
   * Update statistics on successful execution
   */
  private updateSuccessStats(duration: number): void {
    this.stats.successfulExecutions++;
    this.stats.lastSuccess = new Date();

    // Update average duration
    const totalDuration =
      this.stats.averageDuration * (this.stats.successfulExecutions - 1) +
      duration;
    this.stats.averageDuration =
      totalDuration / this.stats.successfulExecutions;
  }

  /**
   * Update statistics on failed execution
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  private updateFailureStats(error: Error, _duration: number): void {
    this.stats.failedExecutions++;
    this.stats.lastFailure = new Date();
    this.stats.lastError = error.message;
  }

  /**
   * Start the scheduled task
   */
  start(): void {
    if (!this.task) {
      throw new Error(
        `Task '${this.definition.name}' is not properly initialized`
      );
    }

    this.task.start();
    this.logger.logDebug(
      `Task started with schedule: ${this.definition.schedule}`,
      this.definition.name,
      this.definition.options.lockKey
    );

    // Run immediately if requested
    if (this.definition.options.runOnStart) {
      setImmediate(() => this.executeWithLock());
    }
  }

  /**
   * Stop the scheduled task
   */
  stop(): void {
    if (this.task) {
      this.task.stop();
      this.logger.logDebug(
        'Task stopped',
        this.definition.name,
        this.definition.options.lockKey
      );
    }
  }

  /**
   * Trigger immediate execution
   */
  async trigger(): Promise<unknown> {
    this.logger.logDebug(
      'Manual trigger requested',
      this.definition.name,
      this.definition.options.lockKey
    );

    return await this.executeWithLock();
  }

  /**
   * Check if task is currently running
   */
  isRunning(): boolean {
    return this.isExecuting;
  }

  /**
   * Get task statistics
   */
  getStats(): TaskStats {
    return { ...this.stats };
  }

  /**
   * Get task name
   */
  get name(): string {
    return this.definition.name;
  }

  /**
   * Check if the cron task is scheduled (active)
   */
  isScheduled(): boolean {
    return this.task
      ? (this.task as unknown as { getStatus(): string }).getStatus() ===
          'scheduled'
      : false;
  }

  /**
   * Destroy the task and clean up resources
   */
  destroy(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }

    this.logger.logDebug(
      'Task destroyed',
      this.definition.name,
      this.definition.options.lockKey
    );
  }

  /**
   * Get the next execution dates (from node-cron)
   */
  getNextDates(count = 5): Date[] {
    if (!this.task) {
      return [];
    }

    try {
      // node-cron doesn't expose this directly, so we'll implement basic logic
      // This is a simplified version - in production you might want to use a cron parser library
      return this.calculateNextDates(count);
    } catch (error) {
      this.logger.logDebug(
        `Failed to calculate next dates: ${(error as Error).message}`,
        this.definition.name
      );
      return [];
    }
  }

  /**
   * Basic calculation of next execution dates
   */
  private calculateNextDates(count: number): Date[] {
    // This is a simplified implementation
    // For a production version, consider using a library like 'node-cron-parser'
    const dates: Date[] = [];
    const now = new Date();

    // For demonstration, we'll just return approximate dates
    // This would need proper cron expression parsing
    for (let i = 1; i <= count; i++) {
      const nextDate = new Date(now.getTime() + i * 60 * 60 * 1000); // Every hour as example
      dates.push(nextDate);
    }

    return dates;
  }
}
