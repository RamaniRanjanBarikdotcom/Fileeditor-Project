// ═══════════════════════════════════════════════════════════════
// Logging — Pino-based structured JSON logging
// ═══════════════════════════════════════════════════════════════

import pino from 'pino';
import { getLogContext } from './context';
export * from './context';
export * from './observability';

// ─── Configuration ───────────────────────────────────────────

export interface LoggerConfig {
  level?: string;
  pretty?: boolean;
  serviceName: string;
  destination?: pino.DestinationStream;
}

// ─── Create Logger ───────────────────────────────────────────

export function createLogger(config: LoggerConfig): pino.Logger {
  const {
    level = 'info',
    pretty = process.env['NODE_ENV'] === 'development',
    serviceName,
  } = config;

  const options: pino.LoggerOptions = {
    level,
    name: serviceName,
    mixin: () => {
      const context = getLogContext();
      return {
        product: context?.product ?? 'platform', orgId: context?.orgId ?? null,
        jobId: context?.jobId ?? null, requestId: context?.requestId ?? null,
      };
    },
    // Redact sensitive fields — never log file contents or secrets
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'password',
        'passwordHash',
        'token',
        'refreshToken',
        'accessToken',
        'credentials',
        'fixtureToken',
        'apiKey',
        'secret',
        'fileContent',
        'documentContent',
        'memory.content',
        'memory.embedding',
        'messages',
        'prompt',
        'embedding',
      ],
      censor: '[REDACTED]',
    },
    serializers: {
      err: pino.stdSerializers.err,
      req: pino.stdSerializers.req,
      res: pino.stdSerializers.res,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (pretty) {
    return pino({
      ...options,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:HH:MM:ss.l',
          ignore: 'pid,hostname',
        },
      },
    });
  }

  return config.destination ? pino(options, config.destination) : pino(options);
}

// ─── Child Logger Helpers ────────────────────────────────────

export function withRequestId(logger: pino.Logger, requestId: string): pino.Logger {
  return logger.child({ requestId });
}

export function withJobId(logger: pino.Logger, jobId: string): pino.Logger {
  return logger.child({ jobId });
}

export function withUserId(logger: pino.Logger, userId: string): pino.Logger {
  return logger.child({ userId });
}

export function withOrgId(logger: pino.Logger, organizationId: string): pino.Logger {
  return logger.child({ orgId: organizationId });
}

// ─── Pre-configured Loggers ─────────────────────────────────

export const apiLogger = createLogger({
  serviceName: 'docconv-api',
  level: process.env['LOG_LEVEL'] || 'info',
});

export const workerLogger = createLogger({
  serviceName: 'docconv-worker',
  level: process.env['LOG_LEVEL'] || 'info',
});

export type { Logger } from 'pino';
