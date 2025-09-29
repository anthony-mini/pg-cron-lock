const express = require('express');
const { PgCronLock } = require('pg-cron-lock');
const { Sequelize } = require('sequelize');

// Initialize Express
const app = express();
app.use(express.json());

// Initialize Sequelize
const sequelize = new Sequelize(process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/mydatabase', {
  logging: false,
});

// Initialize PgCronLock
const cronLock = new PgCronLock({
  database: {
    sequelize: sequelize,
  },
  logger: {
    info: console.log,
    error: console.error,
    warn: console.warn,
  },
  lockKeyPrefix: 'webapp',
});

// Schedule background tasks
cronLock.schedule({
  identifier: 'data-processing-task',
  schedule: '*/10 * * * *', // Every 10 minutes
  handler: async (metadata) => {
    console.log(`[${metadata.nodeId}] Executing data processing task...`);

    // Simulate processing work
    const processed = Math.floor(Math.random() * 100);
    console.log(`Processed ${processed} items`);

    return { itemsProcessed: processed };
  },
  options: {
    lockKey: 100001,
    timeout: 300000, // 5 minutes
  },
});

cronLock.schedule({
  identifier: 'periodic-maintenance',
  schedule: '0 */6 * * *', // Every 6 hours
  handler: async (metadata) => {
    console.log(`[${metadata.nodeId}] Running periodic maintenance...`);

    // Simulate maintenance work
    const tasksCompleted = Math.floor(Math.random() * 50);
    console.log(`Completed ${tasksCompleted} maintenance tasks`);

    return { tasksCompleted };
  },
  options: {
    lockKey: 100002,
    timeout: 600000, // 10 minutes
  },
});

// API Routes

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    const health = await cronLock.getHealthStatus();
    const taskStats = cronLock.getAllStats();

    res.json({
      status: health.databaseConnected ? 'healthy' : 'unhealthy',
      database: {
        connected: health.databaseConnected,
        error: health.lastError,
      },
      tasks: {
        scheduled: health.scheduledTasks,
        running: health.runningTasks,
        activeLocks: health.activeLocks,
      },
      statistics: taskStats,
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      error: error.message,
    });
  }
});

// Task management endpoints
app.get('/tasks', (req, res) => {
  const taskNames = cronLock.getTaskNames();
  const tasks = taskNames.map(identifier => {
    const task = cronLock.getTask(identifier);
    const stats = cronLock.getStats(identifier);

    return {
      identifier,
      running: task?.isRunning() || false,
      statistics: stats,
    };
  });

  res.json({ tasks });
});

app.post('/tasks/:identifier/trigger', async (req, res) => {
  try {
    const { identifier } = req.params;

    if (!cronLock.getTask(identifier)) {
      return res.status(404).json({
        error: `Task '${identifier}' not found`,
      });
    }

    const result = await cronLock.triggerTask(identifier);

    res.json({
      message: `Task '${identifier}' triggered successfully`,
      result,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

app.post('/tasks/:identifier/start', (req, res) => {
  try {
    const { identifier } = req.params;

    if (!cronLock.getTask(identifier)) {
      return res.status(404).json({
        error: `Task '${identifier}' not found`,
      });
    }

    cronLock.startTask(identifier);

    res.json({
      message: `Task '${identifier}' started successfully`,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

app.post('/tasks/:identifier/stop', (req, res) => {
  try {
    const { identifier } = req.params;

    if (!cronLock.getTask(identifier)) {
      return res.status(404).json({
        error: `Task '${identifier}' not found`,
      });
    }

    cronLock.stopTask(identifier);

    res.json({
      message: `Task '${identifier}' stopped successfully`,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

// Manual job execution endpoint
app.post('/jobs/execute', async (req, res) => {
  try {
    const { jobName, lockKey } = req.body;

    if (!jobName || !lockKey) {
      return res.status(400).json({
        error: 'jobName and lockKey are required',
      });
    }

    const result = await cronLock.withLock(
      jobName,
      lockKey,
      async (metadata) => {
        console.log(`Manual job '${jobName}' executing on ${metadata.nodeId}`);

        // Simulate job work
        await new Promise(resolve => setTimeout(resolve, 2000));

        return {
          jobName,
          executedAt: new Date(),
          nodeId: metadata.nodeId,
          success: true,
        };
      }
    );

    if (result) {
      res.json({
        message: `Job '${jobName}' executed successfully`,
        result,
      });
    } else {
      res.status(409).json({
        error: `Job '${jobName}' could not acquire lock (already running)`,
      });
    }
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

// Start the server
const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    // Test database connection
    await cronLock.testConnection();
    console.log('Database connection established');

    // Start all scheduled tasks
    cronLock.startAll();
    console.log('Scheduled tasks started');

    // Start Express server
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/health`);
      console.log(`Tasks API: http://localhost:${PORT}/tasks`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown
async function gracefulShutdown() {
  console.log('\\nShutting down gracefully...');

  try {
    await cronLock.destroy({ timeout: 30000, waitForRunning: true });
    await sequelize.close();
    console.log('Shutdown complete');
    process.exit(0);
  } catch (error) {
    console.error('Error during shutdown:', error);
    process.exit(1);
  }
}

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  gracefulShutdown();
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  gracefulShutdown();
});

// Start the server
startServer();