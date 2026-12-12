// ═══════════════════════════════════════════════════════════════
// AppToolkitLab — NestJS API Entry Point
// ═══════════════════════════════════════════════════════════════

// Must stay the first import: later modules read process.env at load time.
import './load-env';
import { randomUUID } from 'node:crypto';
import { apiLogger, recordMetric, reportOperationalError, runWithLogContext } from '@docconv/logging';
import { RedisService } from './common/redis.service';
import { requestProduct } from './core/health/platform-metrics';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { validateEnvironment } from './common/env.validator';
import { UrlSecurityFilter } from './common/url-security.filter';

async function bootstrap() {
  const envConfig = validateEnvironment(process.env);

  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    logger: {
      log: (message, ...args) => apiLogger.info({ context: args.at(-1) }, message),
      error: (message, ...args) => apiLogger.error({ context: args.at(-1) }, message),
      warn: (message, ...args) => apiLogger.warn({ context: args.at(-1) }, message),
      debug: (message, ...args) => apiLogger.debug({ context: args.at(-1) }, message),
      verbose: (message, ...args) => apiLogger.trace({ context: args.at(-1) }, message),
    },
  });

  // Respect reverse proxy topology so client IP addresses and quotas are accurate
  app.getHttpAdapter().getInstance().set('trust proxy', envConfig.trustProxy);

  // ─── Security ──────────────────────────────────────────────
  const metrics = process.env.FEATURE_PLATFORM_OBSERVABILITY === 'true';
  const redis = app.get(RedisService);
  app.use((request: Request, response: Response, next: NextFunction) => {
    const context = { requestId: randomUUID(), product: requestProduct(request.path), orgId: null };
    const start = performance.now();
    response.setHeader('x-request-id', context.requestId);
    if (metrics) response.once('finish', () => runWithLogContext(context, () => {
      const elapsedMs = performance.now() - start;
      const failed = response.statusCode >= 500;
      apiLogger.info({ status: response.statusCode, method: request.method, elapsedMs }, 'Request completed');
      if (failed) reportOperationalError('http_5xx');
      if (redis.isEnabled()) void recordMetric(redis.getClient(), context.product, 'request', elapsedMs, failed)
        .catch(() => undefined);
    }));
    return runWithLogContext(context, next);
  });
  app.use((request: Request, _response: Response, next: NextFunction) => {
    if (request.method === 'GET' && ['/health/live', '/health/ready'].includes(request.path)) {
      request.url = '/api/v1' + request.url;
    }
    next();
  });
  app.use(helmet());
  app.use(cookieParser());
  if (process.env.APP_RUNTIME === 'blog' && process.env.BLOG_CORE_API_URL) {
    const { withBlogExportAuthorization } = await import('./core/blog-core-exports.module');
    app.use((request: Request, _response: Response, next: NextFunction) =>
      withBlogExportAuthorization(request.get('authorization'), next));
  }
  app.useGlobalFilters(new UrlSecurityFilter());

  const corsOrigins = envConfig.corsOrigins;

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // Allow non-browser requests or matching origins
      if (!origin || corsOrigins.includes(origin)) {
        callback(null, true);
      } else if (!envConfig.isProduction) {
        callback(null, true);
      } else {
        callback(new Error(`Origin ${origin} is not allowed by CORS`), false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-Toolsuite-Client',
      'Stripe-Signature',
      'X-Razorpay-Signature',
    ],
  });

  // ─── Global Pipes ─────────────────────────────────────────
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // ─── API Prefix ───────────────────────────────────────────
  app.setGlobalPrefix('api/v1');

  // ─── Swagger / OpenAPI ─────────────────────────────────────
  const swaggerEnabled =
    process.env.SWAGGER_ENABLED === 'true' || process.env.NODE_ENV !== 'production';
  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('AppToolkitLab Platform API')
      .setDescription('Enterprise Multi-Tool, SaaS Subscription & Software Marketplace API')
      .setVersion('1.0')
      .addBearerAuth()
      .addTag('auth', 'Authentication, session & user verification endpoints')
      .addTag('feature-flags', 'Platform feature flag status')
      .addTag('tools', 'Server-authoritative tool registry & execution')
      .addTag('files', 'File upload and storage management')
      .addTag('conversions', 'Document conversion operations & quota management')
      .addTag('ai-memory', 'Project-aware AI conversations, persistent memory, and context')
      .addTag('templates', 'Document templates')
      .addTag('presets', 'Conversion presets')
      .addTag('health', 'Health check endpoints')
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  // ─── Start Server ─────────────────────────────────────────
  const port = process.env.PORT || 4201;
  await app.listen(port);
  apiLogger.info({ port }, 'AppToolkitLab API listening');
  if (swaggerEnabled) apiLogger.info({ port }, 'Swagger docs are available at /api/docs');
}

bootstrap();
