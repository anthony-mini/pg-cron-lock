const { PgCronLock } = require('pg-cron-lock');
const { Sequelize } = require('sequelize');

// Initialize Sequelize (replace with your database config)
const sequelize = new Sequelize('postgresql://user:password@localhost:5432/mydatabase', {
  logging: false, // Disable SQL logging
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
  defaults: {
    retryOnFailure: true,
    maxRetries: 3,
    timeout: 30000,
  },
  lockKeyPrefix: 'myapp',
  debug: process.env.NODE_ENV === 'development',
});

// Example 1: Simple daily processing
const dailyReportTask = cronLock.schedule({
  identifier: 'send-daily-processing',
  schedule: '0 9 * * *', // Every day at 9 AM
  handler: async (metadata) => {
    console.log(`[${metadata.nodeId}] Generating daily processing...`);

    // Simulate processing generation
    await new Promise(resolve => setTimeout(resolve, 5000));

    console.log('Daily processing sent successfully!');
    return { messagesSent: 42, processingDate: new Date() };
  },
  options: {
    lockKey: 123456,
    timeout: 60000, // 1 minute timeout
    onSuccess: (result, metadata) => {
      console.log(`Report completed: ${result.messagesSent} messages sent`);
    },
    onFailure: (error, metadata) => {
      console.error(`Report failed: ${error.message}`);
    },
    onSkipped: (metadata) => {
      console.log('Report skipped - another instance is running');
    },
  },
});

// Example 2: Cleanup job with retry
const cleanupTask = cronLock.schedule({
  identifier: 'cleanup-old-files',
  schedule: '0 2 * * *', // Every day at 2 AM
  handler: async (metadata) => {
    console.log(`[${metadata.nodeId}] Starting cleanup...`);

    // Simulate cleanup work
    const deletedFiles = Math.floor(Math.random() * 100);
    console.log(`Cleaned up ${deletedFiles} old files`);

    return { deletedFiles };
  },
  options: {
    lockKey: 234567,
    timeout: 30000,
    maxRetries: 3,
    retryDelay: 5000,
  },
});

// Example 3: High-frequency task
const statusCheckTask = cronLock.schedule({
  identifier: 'health-check',
  schedule: '*/5 * * * *', // Every 5 minutes
  handler: async (metadata) => {
    console.log(`[${metadata.nodeId}] Performing health check...`);

    // Check system health
    const status = {
      timestamp: new Date(),
      healthy: Math.random() > 0.1, // 90% success rate
    };

    if (!status.healthy) {
      throw new Error('System unhealthy!');
    }

    return status;
  },
  options: {
    lockKey: 345678,
    timeout: 10000,
  },
});

// Start all scheduled tasks
cronLock.startAll();

console.log('Scheduled tasks:');
cronLock.getTaskNames().forEach(identifier => {
  console.log(`- ${identifier}`);
});

// Example of manual lock usage
async function manualLockExample() {
  console.log('\\n--- Manual Lock Example ---');

  const result = await cronLock.withLock(
    'manual-task',
    999999,
    async (metadata) => {
      console.log(`Manual task running on ${metadata.nodeId}`);
      await new Promise(resolve => setTimeout(resolve, 2000));
      return { processed: true };
    }
  );

  if (result) {
    console.log('Manual task completed:', result);
  } else {
    console.log('Manual task skipped (lock not acquired)');
  }
}

// Run manual example after 10 seconds
setTimeout(manualLockExample, 10000);

// Health check example
async function healthCheckExample() {
  console.log('\\n--- Health Check Example ---');

  const health = await cronLock.getHealthStatus();
  console.log('System health:', health);

  // Get task statistics
  const stats = cronLock.getAllStats();
  console.log('Task statistics:', stats);
}

// Run health check after 15 seconds
setTimeout(healthCheckExample, 15000);

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('\\nReceived SIGTERM, shutting down gracefully...');
  await cronLock.destroy({ timeout: 30000, waitForRunning: true });
  await sequelize.close();
  console.log('Shutdown complete');
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('\\nReceived SIGINT, shutting down gracefully...');
  await cronLock.destroy({ timeout: 30000, waitForRunning: true });
  await sequelize.close();
  console.log('Shutdown complete');
  process.exit(0);
});