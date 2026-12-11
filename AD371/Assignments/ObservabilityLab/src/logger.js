import winston from 'winston';

/**
 * Structured JSON logger.
 *
 * Every log line is a single, machine-parseable JSON object (no string
 * interpolation anywhere in the codebase). `winston.format.errors` plus
 * the explicit `stack` field on error logs guarantee a complete stack
 * trace is captured for 5xx responses.
 */
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZ' }),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-lab-web' },
  transports: [new winston.transports.Console()],
});

export default logger;
