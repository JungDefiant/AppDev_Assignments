import logger from '../logger.js';

/**
 * Structured access logging.
 *
 * Emits exactly ONE JSON log line per request on `finish`, including:
 * timestamp, level, correlationId, method, path, route (parameterized),
 * statusCode, and durationMs. 5xx requests are logged at `error` level and
 * carry `errorMessage` + full `stack` (attached by the error handler).
 */
function levelForStatus(status) {
  if (status >= 500) return 'error';
  if (status >= 400) return 'warn';
  return 'info';
}

function routeFor(req) {
  return req.route ? req.baseUrl + req.route.path : 'unmatched';
}

export function requestLogger(req, res, next) {
  res.on('finish', () => {
    const durationMs =
      Number(process.hrtime.bigint() - req.startedAt) / 1e6;
    const err = res.locals.error;

    logger.log({
      level: levelForStatus(res.statusCode),
      message: 'http_request',
      correlationId: req.correlationId,
      method: req.method,
      path: req.path,
      route: routeFor(req),
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      ...(err ? { errorMessage: err.message, stack: err.stack } : {}),
    });
  });
  next();
}
