import client from 'prom-client';

/**
 * Prometheus metric registry.
 *
 * - http_requests_total            Counter    {method, route, status_code}
 * - http_request_duration_seconds  Histogram   {method, route, status_code}
 *     Explicit buckets (seconds) so p50/p95/p99 are computable with
 *     histogram_quantile(). Averages/summaries are deliberately NOT used —
 *     they hide latency outliers.
 * - http_requests_active           Gauge       (in-flight requests)
 */
const register = new client.Registry();
register.setDefaultLabels({ app: 'observability-lab-web' });

const httpRequestTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests processed.',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds.',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [register],
});

const httpRequestsActive = new client.Gauge({
  name: 'http_requests_active',
  help: 'Number of HTTP requests currently in flight.',
  registers: [register],
});

export { register, httpRequestTotal, httpRequestDuration, httpRequestsActive };
