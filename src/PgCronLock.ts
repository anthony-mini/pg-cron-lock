import { SequelizeAdapter } from './adapters/SequelizeAdapter';
import { LockManager } from './lock/LockManager';
import { Logger } from './logger/Logger';
import { CronTask } from './scheduler/CronTask';
import { ConfigurationError, DatabaseConnectionError } from './errors';
import {
  PgCronLockConfig,
  TaskDefinition,
  ScheduledTask,
  HealthStatus,
  TaskStats,
  TaskMetadata,
  TaskHandler,
  DefaultConfig,
} from './types';

/**
 * Main class for distributed cron jobs using PostgreSQL Advisory Locks
 */
export class PgCronLock {
  private adapter: SequelizeAdapter;
  private lockManager: LockManager;
  private logger: Logger;
  private config: PgCronLockConfig;
  private defaults: DefaultConfig;
  private tasks: Map<string, CronTask>;
  private isDestroyed = false;

  constructor(config: PgCronLockConfig) {
    this.validateConfig(config);
    this.config = config;

    // Set up defaults
    this.defaults = {
      retryOnFailure: false,
      maxRetries: 3,
      retryDelay: 1000,
      logSuccess: true,
      logFailure: true,
      logSkipped: false,
      timeout: 30000,
      ...config.defaults,
    };

    // Initialize components
    this.adapter = new SequelizeAdapter(config.database.sequelize);
    this.logger = new Logger(
      config.logger || {},
      this.adapter.getNodeId(),
      config.debug
    );
    this.lockManager = new LockManager(
      this.adapter,
      this.logger,
      config.lockKeyPrefix
    );

    this.tasks = new Map();

    this.logger.logDebug(
      `PgCronLock initialized on node: ${this.adapter.getNodeId()}`
    );

    // Set up graceful shutdown handlers (disabled in test environment)
    if (process.env.NODE_ENV !== 'test') {
      this.setupGracefulShutdown();
    }
  }

  /**
   * Validate configuration
   */
  private validateConfig(config: PgCronLockConfig): void {
    if (!config.database?.sequelize) {
      throw new ConfigurationError(
        'database.sequelize is required',
        'database.sequelize'
      );
    }

    if (config.lockKeyPrefix && typeof config.lockKeyPrefix !== 'string') {
      throw new ConfigurationError(
        'lockKeyPrefix must be a string',
        'lockKeyPrefix'
      );
    }
  }

  /**
   * Schedule a new cron job with distributed locking
   */
  schedule(definition: TaskDefinition): ScheduledTask {
    this.ensureNotDestroyed();

    if (this.tasks.has(definition.name)) {
      throw new ConfigurationError(
        `Task '${definition.name}' is already scheduled`,
        'name'
      );
    }

    // Validate task definition
    this.validateTaskDefinition(definition);

    // Apply defaults to task options
    const taskDefinition: TaskDefinition = {
      ...definition,
      options: {
        timeout: this.defaults.timeout,
        maxRetries: this.defaults.retryOnFailure ? this.defaults.maxRetries : 1,
        retryDelay: this.defaults.retryDelay,
        runOnStart: false,
        ...definition.options,
      },
    };

    // Create and store the task
    const cronTask = new CronTask(taskDefinition, this.lockManager, this.logger);
    this.tasks.set(definition.name, cronTask);

    this.logger.logDebug(
      `Task scheduled: ${definition.name}`,
      definition.name,
      definition.options.lockKey
    );

    return cronTask;
  }

  /**
   * Validate task definition
   */
  private validateTaskDefinition(definition: TaskDefinition): void {
    if (!definition.name || typeof definition.name !== 'string') {
      throw new ConfigurationError('Task name is required', 'name');
    }

    if (!definition.schedule || typeof definition.schedule !== 'string') {
      throw new ConfigurationError('Task schedule is required', 'schedule');
    }

    if (!definition.handler || typeof definition.handler !== 'function') {
      throw new ConfigurationError('Task handler is required', 'handler');
    }

    if (!definition.options?.lockKey || typeof definition.options.lockKey !== 'number') {
      throw new ConfigurationError('Task lockKey is required', 'options.lockKey');
    }

    // Validate cron expression (basic validation)
    if (!this.isValidCronExpression(definition.schedule)) {
      throw new ConfigurationError(
        `Invalid cron expression: ${definition.schedule}`,
        'schedule'
      );
    }
  }

  /**
   * Basic cron expression validation
   */
  private isValidCronExpression(expression: string): boolean {
    const parts = expression.trim().split(/\s+/);
    return parts.length === 5 || parts.length === 6;
  }

  /**
   * Manually acquire a lock for custom usage
   */
  async acquireLock(taskName: string, lockKey: number): Promise<{
    acquired: boolean;
    release: () => Promise<void>;
  } | null> {
    this.ensureNotDestroyed();

    const result = await this.lockManager.acquireLock(lockKey, {
      taskName,
    });

    if (!result.acquired) {
      return null;
    }

    return {
      acquired: true,
      release: async () => {
        await this.lockManager.releaseLock(lockKey, taskName);
      },
    };
  }

  /**
   * Execute a function with automatic lock management
   */
  async withLock(
    taskName: string,
    lockKey: number,
    handler: TaskHandler
  ): Promise<unknown | null> {
    this.ensureNotDestroyed();

    return await this.lockManager.withLock(
      lockKey,
      taskName,
      handler,
      {
        timeout: this.defaults.timeout,
        maxRetries: this.defaults.retryOnFailure ? this.defaults.maxRetries : 1,
        retryDelay: this.defaults.retryDelay,
        taskName,
      }
    );
  }

  /**
   * Get statistics for a specific task
   */
  getStats(taskName: string): TaskStats | null {
    this.ensureNotDestroyed();

    const task = this.tasks.get(taskName);
    return task ? task.getStats() : null;
  }

  /**
   * Get statistics for all tasks
   */
  getAllStats(): Record<string, TaskStats> {
    this.ensureNotDestroyed();

    const stats: Record<string, TaskStats> = {};
    for (const [name, task] of this.tasks) {
      stats[name] = task.getStats();
    }
    return stats;
  }

  /**
   * Get health status of the system
   */
  async getHealthStatus(): Promise<HealthStatus> {
    this.ensureNotDestroyed();

    const dbHealth = await this.adapter.getConnectionHealth();
    const activeLocks = this.lockManager.getActiveLockCount();
    const scheduledTasks = this.tasks.size;
    const runningTasks = Array.from(this.tasks.values()).filter(task =>
      task.isRunning()
    ).length;

    return {
      databaseConnected: dbHealth.connected,
      activeLocks,
      scheduledTasks,
      runningTasks,
      lastError: dbHealth.error,
    };
  }

  /**
   * Start all scheduled tasks
   */
  startAll(): void {
    this.ensureNotDestroyed();

    for (const task of this.tasks.values()) {
      task.start();
    }

    this.logger.logDebug(`Started ${this.tasks.size} scheduled tasks`);
  }

  /**
   * Stop all scheduled tasks
   */
  stopAll(): void {
    this.ensureNotDestroyed();

    for (const task of this.tasks.values()) {
      task.stop();
    }

    this.logger.logDebug(`Stopped ${this.tasks.size} scheduled tasks`);
  }

  /**
   * Start a specific task
   */
  startTask(taskName: string): void {
    this.ensureNotDestroyed();

    const task = this.tasks.get(taskName);
    if (!task) {
      throw new ConfigurationError(`Task '${taskName}' not found`);
    }

    task.start();
    this.logger.logDebug(`Started task: ${taskName}`);
  }

  /**
   * Stop a specific task
   */
  stopTask(taskName: string): void {
    this.ensureNotDestroyed();

    const task = this.tasks.get(taskName);
    if (!task) {
      throw new ConfigurationError(`Task '${taskName}' not found`);
    }

    task.stop();
    this.logger.logDebug(`Stopped task: ${taskName}`);
  }

  /**
   * Trigger immediate execution of a specific task
   */
  async triggerTask(taskName: string): Promise<any> {
    this.ensureNotDestroyed();

    const task = this.tasks.get(taskName);
    if (!task) {
      throw new ConfigurationError(`Task '${taskName}' not found`);
    }

    return await task.trigger();
  }

  /**
   * Remove a scheduled task
   */
  removeTask(taskName: string): boolean {
    this.ensureNotDestroyed();

    const task = this.tasks.get(taskName);
    if (!task) {
      return false;
    }

    task.destroy();
    this.tasks.delete(taskName);

    this.logger.logDebug(`Removed task: ${taskName}`);
    return true;
  }

  /**
   * Get list of all task names
   */
  getTaskNames(): string[] {
    this.ensureNotDestroyed();
    return Array.from(this.tasks.keys());
  }

  /**
   * Get a specific task
   */
  getTask(taskName: string): ScheduledTask | null {
    this.ensureNotDestroyed();
    return this.tasks.get(taskName) || null;
  }

  /**
   * Test database connection
   */
  async testConnection(): Promise<boolean> {
    this.ensureNotDestroyed();

    try {
      return await this.adapter.testConnection();
    } catch (error) {
      throw new DatabaseConnectionError(
        `Connection test failed: ${(error as Error).message}`,
        error as Error
      );
    }
  }

  /**
   * Gracefully shutdown and cleanup resources
   */
  async destroy(options: {
    timeout?: number;
    force?: boolean;
    waitForRunning?: boolean;
  } = {}): Promise<void> {
    if (this.isDestroyed) {
      return;
    }

    const { timeout = 30000, force = false, waitForRunning = true } = options;

    this.logger.logDebug('Starting graceful shutdown...');

    // Stop all scheduled tasks
    this.stopAll();

    // Wait for running tasks to complete if requested
    if (waitForRunning && !force) {
      await this.waitForRunningTasks(timeout);
    }

    // Destroy all tasks
    for (const task of this.tasks.values()) {
      task.destroy();
    }
    this.tasks.clear();

    // Release all locks
    try {
      await this.lockManager.releaseAllLocks();
    } catch (error) {
      this.logger.logSystemError(
        `Error releasing locks during shutdown: ${(error as Error).message}`
      );
    }

    // Close database connection
    try {
      await this.adapter.close();
    } catch (error) {
      this.logger.logSystemError(
        `Error closing database connection: ${(error as Error).message}`
      );
    }

    this.isDestroyed = true;
    this.logger.logDebug('Graceful shutdown completed');
  }

  /**
   * Wait for all running tasks to complete
   */
  private async waitForRunningTasks(timeout: number): Promise<void> {
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const runningTasks = Array.from(this.tasks.values()).filter(task =>
        task.isRunning()
      );

      if (runningTasks.length === 0) {
        return;
      }

      this.logger.logDebug(`Waiting for ${runningTasks.length} tasks to complete...`);
      await this.sleep(1000);
    }

    this.logger.logDebug('Timeout reached while waiting for tasks to complete');
  }

  /**
   * Set up graceful shutdown handlers
   */
  private setupGracefulShutdown(): void {
    const shutdown = async (signal: string) => {
      this.logger.logDebug(`Received ${signal}, initiating graceful shutdown...`);
      try {
        await this.destroy({ timeout: 30000, waitForRunning: true });
        process.exit(0);
      } catch (error) {
        this.logger.logSystemError(
          `Error during graceful shutdown: ${(error as Error).message}`
        );
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      this.logger.logSystemError(
        `Uncaught exception: ${error.message}`
      );
      shutdown('uncaughtException').catch(() => process.exit(1));
    });

    process.on('unhandledRejection', (reason) => {
      this.logger.logSystemError(
        `Unhandled rejection: ${reason}`
      );
    });
  }

  /**
   * Ensure the instance is not destroyed
   */
  private ensureNotDestroyed(): void {
    if (this.isDestroyed) {
      throw new Error('PgCronLock instance has been destroyed');
    }
  }

  /**
   * Sleep utility function
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}