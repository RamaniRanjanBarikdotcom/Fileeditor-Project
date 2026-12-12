// ═══════════════════════════════════════════════════════════════
// AppToolkitLab — NestJS API Entry Point
// ═══════════════════════════════════════════════════════════════

// Must stay the first import: later modules read process.env at load time.
import './load-env';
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
    logger: ['error', 'warn', 'log', 'debug', 'verbose'],
  });

  // Respect reverse proxy topology so client IP addresses and quotas are accurate
  app.getHttpAdapter().getInstance().set('trust proxy', envConfig.trustProxy);

  // ─── Security ──────────────────────────────────────────────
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
  console.log(`🚀 AppToolkitLab API running on http://localhost:${port}`);
  if (swaggerEnabled) console.log(`📚 Swagger docs at http://localhost:${port}/api/docs`);
}

bootstrap();
