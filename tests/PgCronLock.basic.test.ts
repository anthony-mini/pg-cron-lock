import { PgCronLock } from '../src/PgCronLock';
import { ConfigurationError } from '../src/errors';

// Mock Sequelize for basic configuration tests
const mockSequelize = {
  authenticate: jest.fn().mockResolvedValue(true),
  query: jest.fn().mockResolvedValue([{ acquired: true }]),
  close: jest.fn().mockResolvedValue(undefined),
} as any;

describe('PgCronLock - Basic Configuration', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Configuration Validation', () => {
    it('should throw ConfigurationError when database.sequelize is missing', () => {
      expect(() => {
        new PgCronLock({} as any);
      }).toThrow(ConfigurationError);
      expect(() => {
        new PgCronLock({} as any);
      }).toThrow('database.sequelize is required');
    });

    it('should throw ConfigurationError when lockKeyPrefix is not a string', () => {
      expect(() => {
        new PgCronLock({
          database: { sequelize: mockSequelize },
          lockKeyPrefix: 123 as any,
        });
      }).toThrow(ConfigurationError);
      expect(() => {
        new PgCronLock({
          database: { sequelize: mockSequelize },
          lockKeyPrefix: 123 as any,
        });
      }).toThrow('lockKeyPrefix must be a string');
    });

    it('should initialize successfully with valid minimal config', () => {
      expect(() => {
        const cronLock = new PgCronLock({
          database: { sequelize: mockSequelize },
        });
        // Clean up immediately
        cronLock.destroy({ force: true });
      }).not.toThrow();
    });

    it('should initialize successfully with full config', () => {
      expect(() => {
        const cronLock = new PgCronLock({
          database: { sequelize: mockSequelize },
          logger: {
            info: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
          },
          defaults: {
            retryOnFailure: true,
            maxRetries: 5,
            timeout: 60000,
          },
          lockKeyPrefix: 'test',
          debug: true,
        });
        // Clean up immediately
        cronLock.destroy({ force: true });
      }).not.toThrow();
    });
  });

  describe('Task Definition Validation', () => {
    let cronLock: PgCronLock;

    beforeEach(() => {
      cronLock = new PgCronLock({
        database: { sequelize: mockSequelize },
      });
    });

    afterEach(async () => {
      await cronLock.destroy({ force: true });
    });

    it('should throw ConfigurationError for missing task name', () => {
      expect(() => {
        cronLock.schedule({
          name: '',
          schedule: '0 9 * * *',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123456,
          },
        } as any);
      }).toThrow(ConfigurationError);
      expect(() => {
        cronLock.schedule({
          name: '',
          schedule: '0 9 * * *',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123456,
          },
        } as any);
      }).toThrow('Task name is required');
    });

    it('should throw ConfigurationError for missing schedule', () => {
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: '',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123456,
          },
        } as any);
      }).toThrow(ConfigurationError);
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: '',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123456,
          },
        } as any);
      }).toThrow('Task schedule is required');
    });

    it('should throw ConfigurationError for missing handler', () => {
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: '0 9 * * *',
          options: {
            lockKey: 123456,
          },
        } as any);
      }).toThrow(ConfigurationError);
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: '0 9 * * *',
          options: {
            lockKey: 123456,
          },
        } as any);
      }).toThrow('Task handler is required');
    });

    it('should throw ConfigurationError for missing lockKey', () => {
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: '0 9 * * *',
          handler: async () => ({ success: true }),
          options: {},
        } as any);
      }).toThrow(ConfigurationError);
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: '0 9 * * *',
          handler: async () => ({ success: true }),
          options: {},
        } as any);
      }).toThrow('Task lockKey is required');
    });

    it('should throw ConfigurationError for invalid cron expression', () => {
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: 'invalid-cron',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123456,
          },
        });
      }).toThrow(ConfigurationError);
      expect(() => {
        cronLock.schedule({
          name: 'test-task',
          schedule: 'invalid-cron',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123456,
          },
        });
      }).toThrow('Invalid cron expression: invalid-cron');
    });

    it('should accept valid cron expressions', () => {
      const validCrons = [
        '0 9 * * *',      // 5 parts
        '0 0 9 * * *',    // 6 parts
        '*/5 * * * *',    // Every 5 minutes
        '0 0 1 1 *',      // New year
      ];

      validCrons.forEach((schedule, index) => {
        expect(() => {
          cronLock.schedule({
            name: `valid-task-${index}`,
            schedule,
            handler: async () => ({ success: true }),
            options: {
              lockKey: 123456 + index,
            },
          });
        }).not.toThrow();
      });
    });

    it('should throw ConfigurationError for duplicate task names', () => {
      cronLock.schedule({
        name: 'duplicate-task',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: {
          lockKey: 123456,
        },
      });

      expect(() => {
        cronLock.schedule({
          name: 'duplicate-task',
          schedule: '0 10 * * *',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123457,
          },
        });
      }).toThrow(ConfigurationError);
      expect(() => {
        cronLock.schedule({
          name: 'duplicate-task',
          schedule: '0 10 * * *',
          handler: async () => ({ success: true }),
          options: {
            lockKey: 123457,
          },
        });
      }).toThrow("Task 'duplicate-task' is already scheduled");
    });
  });

  describe('Task Management', () => {
    let cronLock: PgCronLock;

    beforeEach(() => {
      cronLock = new PgCronLock({
        database: { sequelize: mockSequelize },
      });
    });

    afterEach(async () => {
      await cronLock.destroy({ force: true });
    });

    it('should schedule tasks successfully', () => {
      const task = cronLock.schedule({
        name: 'test-task',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: {
          lockKey: 123456,
        },
      });

      expect(task).toBeDefined();
      expect(task.name).toBe('test-task');
    });

    it('should get task names', () => {
      cronLock.schedule({
        name: 'task1',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123456 },
      });

      cronLock.schedule({
        name: 'task2',
        schedule: '0 10 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123457 },
      });

      const taskNames = cronLock.getTaskNames();
      expect(taskNames).toContain('task1');
      expect(taskNames).toContain('task2');
      expect(taskNames).toHaveLength(2);
    });

    it('should get specific task', () => {
      cronLock.schedule({
        name: 'get-task',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123456 },
      });

      const task = cronLock.getTask('get-task');
      expect(task).toBeDefined();
      expect(task!.name).toBe('get-task');

      const nonExistentTask = cronLock.getTask('non-existent');
      expect(nonExistentTask).toBeNull();
    });

    it('should remove tasks', () => {
      cronLock.schedule({
        name: 'removable-task',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123456 },
      });

      expect(cronLock.removeTask('removable-task')).toBe(true);
      expect(cronLock.removeTask('non-existent')).toBe(false);
    });

    it('should throw ConfigurationError for non-existent tasks operations', () => {
      expect(() => cronLock.startTask('non-existent')).toThrow(ConfigurationError);
      expect(() => cronLock.stopTask('non-existent')).toThrow(ConfigurationError);
    });
  });

  describe('Statistics', () => {
    let cronLock: PgCronLock;

    beforeEach(() => {
      cronLock = new PgCronLock({
        database: { sequelize: mockSequelize },
      });
    });

    afterEach(async () => {
      await cronLock.destroy({ force: true });
    });

    it('should return null stats for non-existent task', () => {
      const stats = cronLock.getStats('non-existent');
      expect(stats).toBeNull();
    });

    it('should return stats for existing task', () => {
      cronLock.schedule({
        name: 'stats-task',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123456 },
      });

      const stats = cronLock.getStats('stats-task');
      expect(stats).toBeDefined();
      expect(stats!.taskName).toBe('stats-task');
      expect(stats!.totalExecutions).toBe(0);
    });

    it('should return all stats', () => {
      cronLock.schedule({
        name: 'task1',
        schedule: '0 9 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123456 },
      });

      cronLock.schedule({
        name: 'task2',
        schedule: '0 10 * * *',
        handler: async () => ({ success: true }),
        options: { lockKey: 123457 },
      });

      const allStats = cronLock.getAllStats();
      expect(Object.keys(allStats)).toContain('task1');
      expect(Object.keys(allStats)).toContain('task2');
      expect(Object.keys(allStats)).toHaveLength(2);
    });
  });

  describe('Lifecycle', () => {
    it('should throw error when using destroyed instance', async () => {
      const cronLock = new PgCronLock({
        database: { sequelize: mockSequelize },
      });

      await cronLock.destroy({ force: true });

      expect(() => {
        cronLock.schedule({
          name: 'after-destroy',
          schedule: '0 9 * * *',
          handler: async () => ({ success: true }),
          options: { lockKey: 123456 },
        });
      }).toThrow('PgCronLock instance has been destroyed');
    });
  });
});