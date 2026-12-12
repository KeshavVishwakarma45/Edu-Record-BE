import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { closePdfBrowser } from './modules/tc/tc.pdf.service.js';

// Connect to the database first, then start accepting requests
await connectDB();

const server = createApp().listen(env.PORT, () => {
  console.info(`API running on http://localhost:${env.PORT}/api/v1 (${env.NODE_ENV})`);
});

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

// Finish open requests and close the database cleanly on Ctrl+C or when PM2 stops the app
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  const forceTimer = setTimeout(() => {
    console.error(`Forced shutdown after ${SHUTDOWN_TIMEOUT_MS}ms timeout (${signal})`);
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  try {
    await new Promise((resolve) => server.close(resolve));
    await closePdfBrowser();
    await disconnectDB();
    clearTimeout(forceTimer);
    process.exit(0);
  } catch (error) {
    console.error('Error during shutdown:', error);
    process.exit(1);
  }
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
