import express from 'express';
import logger from './logger.js';
import { register } from './metrics.js';
import { requestContext } from './middleware/requestContext.js';
import { requestLogger } from './middleware/requestLogger.js';
import { metricsMiddleware } from './middleware/metricsMiddleware.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const SLOW_DELAY_MS = Number(process.env.SLOW_DELAY_MS || 800);
const ERROR_RATE = Number(process.env.ERROR_RATE || 0.5);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.disable('x-powered-by');

// --- Observability middleware (order matters) ---
app.use(requestContext);   // correlationId + start time, first
app.use(metricsMiddleware); // counter / histogram / gauge
app.use(requestLogger);    // one structured JSON line per request

// --- Infrastructure endpoints ---
app.get('/healthz', (req, res) => {
  res.status(200).json({ status: 'ok', correlationId: req.correlationId });
});

app.get('/metrics', async (req, res, next) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    next(err);
  }
});

// --- Business endpoints ---
app.get('/api/fast', (req, res) => {
  res.status(200).json({ message: 'OK', correlationId: req.correlationId });
});

app.get('/api/slow', async (req, res, next) => {
  try {
    await sleep(SLOW_DELAY_MS);
    res.status(200).json({
      message: 'slow response completed',
      delayMs: SLOW_DELAY_MS,
      correlationId: req.correlationId,
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/error', (req, res, next) => {
  // Intermittent synthetic failure: ~ERROR_RATE of requests return 500.
  if (Math.random() < ERROR_RATE) {
    next(new Error('Synthetic intermittent failure (simulated internal error)'));
    return;
  }
  res.status(200).json({
    message: 'lucky request — no error this time',
    correlationId: req.correlationId,
  });
});

// --- 404 handler ---
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found', path: req.path });
});

// --- Error handler: always JSON, attaches the error for the logger ---
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  res.status(status);
  res.locals.error = err; // requestLogger emits ERROR level + stack trace
  res.json({
    error: err.message || 'Internal Server Error',
    status,
    correlationId: req.correlationId,
  });
});

app.listen(PORT, '0.0.0.0', () => {
  logger.log({ level: 'info', message: 'server_started', port: PORT });
});
