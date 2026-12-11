import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { UrlSecurityError } from '@docconv/url-security';
import type { Response } from 'express';

@Catch(UrlSecurityError)
export class UrlSecurityFilter implements ExceptionFilter {
  catch(error: UrlSecurityError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    response.status(400).json({ statusCode: 400, code: error.code, message: error.message });
  }
}
