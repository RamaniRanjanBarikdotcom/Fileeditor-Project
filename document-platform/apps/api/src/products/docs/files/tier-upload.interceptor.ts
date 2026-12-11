import {
  type CallHandler, type ExecutionContext, Injectable, type NestInterceptor,
  BadRequestException, PayloadTooLargeException,
} from '@nestjs/common';
import { ErrorCode, uploadLimit } from '@docconv/shared-types';
import type { Request, Response } from 'express';
import multer from 'multer';
import { getOrganizationAccess } from '../../../common/organization-access';
import { PrismaService } from '../../../common/prisma.service';

export type UploadRequest = Request & {
  user?: { userId: string; orgId: string };
  uploadLimitBytes?: number;
};

export function fileTooLarge(limit: number) {
  return new PayloadTooLargeException({
    statusCode: 413,
    code: ErrorCode.FILE_TOO_LARGE,
    message: `The file exceeds the upload limit of ${limit} bytes.`,
  });
}

export async function parseTierUpload(request: UploadRequest, response: Response, limit: number) {
  await new Promise<void>((resolve, reject) => {
    // Multer stops the file stream at its limit. Permit an upload of exactly
    // the tier limit and reject as soon as one additional byte is received.
    const memory = multer.memoryStorage();
    const storage: multer.StorageEngine = {
      _handleFile(req, file, done) {
        file.stream.once('limit', () => reject(fileTooLarge(limit)));
        memory._handleFile(req, file, done);
      },
      _removeFile: memory._removeFile.bind(memory),
    };
    multer({ preservePath: true, storage, limits: { fileSize: limit + 1, files: 1, fields: 8 } }).single('file')(
      request, response, (error: unknown) => {
        if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
          reject(fileTooLarge(limit));
        } else if (error) {
          reject(new BadRequestException('Invalid multipart upload.'));
        } else {
          resolve();
        }
      },
    );
  });
}

@Injectable()
export class TierUploadInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    const request = http.getRequest<UploadRequest>();
    const access = request.user
      ? await getOrganizationAccess(this.prisma, request.user.userId, request.user.orgId)
      : undefined;
    const maxBytes = uploadLimit(access?.tier ?? null, process.env);
    await parseTierUpload(request, http.getResponse<Response>(), maxBytes);
    request.uploadLimitBytes = maxBytes;
    return next.handle();
  }
}
