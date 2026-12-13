import { Injectable, NotFoundException } from '@nestjs/common';
import { ALL_PERMISSIONS, type PermissionKey } from '@docconv/app-registry';
import type { Request } from 'express';
import type { PermissionResolver } from '../access/decorators';

@Injectable()
export class ToolPermissionResolver implements PermissionResolver {
  resolve(request: Request): PermissionKey {
    const slug = request.params.slug;
    const key = `tools.run.${slug}` as const;
    if (typeof slug !== 'string' || !ALL_PERMISSIONS.has(key)) {
      throw new NotFoundException('The requested tool was not found.');
    }
    return key;
  }
}
