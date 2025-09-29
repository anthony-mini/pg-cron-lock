import { Sequelize, QueryTypes } from 'sequelize';
import { DatabaseConnectionError, LockAcquisitionError } from '../errors';
import { LockResult } from '../types';

/**
 * Sequelize adapter for PostgreSQL Advisory Locks
 */
export class SequelizeAdapter {
  private sequelize: Sequelize;
  private nodeId: string;

  constructor(sequelize: Sequelize) {
    this.sequelize = sequelize;
    this.nodeId = this.generateNodeId();
  }

  /**
   * Generate a unique node identifier
   */
  private generateNodeId(): string {
    const hostname = process.env.HOSTNAME || 'unknown';
    const pid = process.pid;
    const random = Math.random().toString(36).substring(2, 8);
    return `${hostname}-${pid}-${random}`;
  }

  /**
   * Test database connection
   */
  async testConnection(): Promise<boolean> {
    try {
      await this.sequelize.authenticate();
      return true;
    } catch (error) {
      throw new DatabaseConnectionError(
        `Failed to connect to database: ${(error as Error).message}`,
        error as Error
      );
    }
  }

  /**
   * Try to acquire a PostgreSQL advisory lock (non-blocking)
   */
  async tryAcquireLock(lockKey: number): Promise<LockResult> {
    try {
      const [result] = (await this.sequelize.query(
        'SELECT pg_try_advisory_lock(:lockKey) AS acquired',
        {
          replacements: { lockKey },
          type: QueryTypes.SELECT,
        }
      )) as [{ acquired: boolean }];

      return {
        acquired: result.acquired,
        lockKey,
        nodeId: this.nodeId,
        acquiredAt: result.acquired ? new Date() : undefined,
      };
    } catch (error) {
      throw new LockAcquisitionError(
        `Failed to acquire lock ${lockKey}: ${(error as Error).message}`,
        lockKey
      );
    }
  }

  /**
   * Try to acquire a PostgreSQL advisory lock with timeout (blocking)
   */
  async acquireLockWithTimeout(
    lockKey: number,
    timeoutMs: number
  ): Promise<LockResult> {
    const startTime = Date.now();
    const maxRetries = Math.max(1, Math.floor(timeoutMs / 100));
    let attempt = 0;

    while (attempt < maxRetries) {
      const result = await this.tryAcquireLock(lockKey);

      if (result.acquired) {
        return result;
      }

      // Check if timeout exceeded
      if (Date.now() - startTime >= timeoutMs) {
        break;
      }

      // Wait before retry
      await this.sleep(100);
      attempt++;
    }

    return {
      acquired: false,
      lockKey,
      nodeId: this.nodeId,
    };
  }

  /**
   * Release a PostgreSQL advisory lock
   */
  async releaseLock(lockKey: number): Promise<boolean> {
    try {
      const [result] = (await this.sequelize.query(
        'SELECT pg_advisory_unlock(:lockKey) AS released',
        {
          replacements: { lockKey },
          type: QueryTypes.SELECT,
        }
      )) as [{ released: boolean }];

      return result.released;
    } catch (error) {
      throw new LockAcquisitionError(
        `Failed to release lock ${lockKey}: ${(error as Error).message}`,
        lockKey
      );
    }
  }

  /**
   * Release all advisory locks held by this session
   */
  async releaseAllLocks(): Promise<void> {
    try {
      await this.sequelize.query('SELECT pg_advisory_unlock_all()', {
        type: QueryTypes.SELECT,
      });
    } catch (error) {
      throw new LockAcquisitionError(
        `Failed to release all locks: ${(error as Error).message}`,
        0
      );
    }
  }

  /**
   * Get information about currently held locks
   */
  async getActiveLocks(): Promise<Array<{ lockKey: number; acquired: Date }>> {
    try {
      const results = (await this.sequelize.query(
        `SELECT
           classid::bigint as lock_key,
           granted,
           mode
         FROM pg_locks
         WHERE locktype = 'advisory'
           AND pid = pg_backend_pid()
           AND granted = true`,
        {
          type: QueryTypes.SELECT,
        }
      )) as Array<{ lock_key: number; granted: boolean; mode: string }>;

      return results.map((row) => ({
        lockKey: row.lock_key,
        acquired: new Date(), // Approximation - PostgreSQL doesn't store acquisition time
      }));
    } catch (error) {
      throw new DatabaseConnectionError(
        `Failed to query active locks: ${(error as Error).message}`,
        error as Error
      );
    }
  }

  /**
   * Check database connection health
   */
  async getConnectionHealth(): Promise<{
    connected: boolean;
    latency: number;
    error?: string;
  }> {
    const startTime = Date.now();

    try {
      await this.sequelize.query('SELECT 1', { type: QueryTypes.SELECT });
      const latency = Date.now() - startTime;

      return {
        connected: true,
        latency,
      };
    } catch (error) {
      return {
        connected: false,
        latency: Date.now() - startTime,
        error: (error as Error).message,
      };
    }
  }

  /**
   * Get node identifier
   */
  getNodeId(): string {
    return this.nodeId;
  }

  /**
   * Close database connection
   */
  async close(): Promise<void> {
    try {
      await this.releaseAllLocks();
      await this.sequelize.close();
    } catch (error) {
      throw new DatabaseConnectionError(
        `Failed to close database connection: ${(error as Error).message}`,
        error as Error
      );
    }
  }

  /**
   * Sleep utility function
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
