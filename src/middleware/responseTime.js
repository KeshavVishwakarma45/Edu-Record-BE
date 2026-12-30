import { env } from '../config/env.js';

function elapsedMs(startNs) {
  return Number(process.hrtime.bigint() - startNs) / 1_000_000;
}

// Measures backend request duration with nanosecond precision, sets X-Response-Time
// before headers flush, and emits a sanitized performance/slow-API log once per request.
export function createResponseTimeMiddleware({
  slowThresholdMs = env.SLOW_API_THRESHOLD_MS,
  logger = console,
  enableInfoLog = env.NODE_ENV !== 'test',
} = {}) {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();
    const originalWriteHead = res.writeHead.bind(res);
    let headerWritten = false;
    let logged = false;

    const getDurationMs = () => Number(elapsedMs(startNs).toFixed(2));

    res.writeHead = (...args) => {
      if (!headerWritten && !res.headersSent) {
        headerWritten = true;
        res.setHeader('X-Response-Time', `${getDurationMs().toFixed(2)}ms`);
      }
      return originalWriteHead(...args);
    };

    const logCompletion = (completed) => {
      if (logged) return;
      logged = true;

      const durationMs = getDurationMs();
      const path = (req.originalUrl || req.url || '/').split('?')[0];
      const entry = {
        timestamp: new Date().toISOString(),
        method: req.method,
        path,
        statusCode: res.statusCode,
        durationMs,
        completed,
      };

      if (durationMs >= slowThresholdMs) {
        logger.warn(
          JSON.stringify({
            level: 'warn',
            event: 'slow_api_request',
            thresholdMs: slowThresholdMs,
            ...entry,
          }),
        );
      } else if (enableInfoLog) {
        logger.info(
          JSON.stringify({
            level: 'info',
            event: 'api_request',
            ...entry,
          }),
        );
      }
    };

    res.once('finish', () => logCompletion(true));
    res.once('close', () => logCompletion(false));

    next();
  };
}

export const responseTime = createResponseTimeMiddleware();
