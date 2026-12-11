import {
  httpRequestTotal,
  httpRequestDuration,
  httpRequestsActive,
} from '../metrics.js';

/**
 * Prometheus instrumentation middleware.
 *
 * Cardinality note: the only labels used are `method`, `route`
 * (Express's PARAMETERIZED path, e.g. /api/users/:id — never the raw URL
 * with ids in it), and `status_code`. These have small, bounded value
 * sets, so the time-series database cannot explode.
 *
 * The /metrics endpoint itself is excluded so Prometheus scraping does not
 * pollute the application's own traffic metrics.
 */
const METRICS_PATH = '/metrics';

function routeFor(req) {
  return req.route ? req.baseUrl + req.route.path : 'unmatched';
}

export function metricsMiddleware(req, res, next) {
  if (req.path === METRICS_PATH) {
    next();
    return;
  }

  httpRequestsActive.inc();

  res.on('finish', () => {
    try {
      const labels = {
        method: req.method,
        route: routeFor(req),
        status_code: String(res.statusCode),
      };
      const durationSeconds =
        Number(process.hrtime.bigint() - req.startedAt) / 1e9;

      httpRequestTotal.inc(labels);
      httpRequestDuration.observe(labels, durationSeconds);
    } finally {
      httpRequestsActive.dec();
    }
  });

  next();
}
