import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { blogStudioFlags } from '../feature-flags/blog-studio-flags';
import { REQUIRED_FEATURES_KEY } from '../feature-flags/require-features.decorator';

export function omitDisabledBlogRoutes(
  controller: { prototype: object },
  flags: ReturnType<typeof blogStudioFlags>,
): void {
  for (const name of Object.getOwnPropertyNames(controller.prototype)) {
    const method = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value;
    if (typeof method !== 'function' || !Reflect.hasMetadata(METHOD_METADATA, method)) continue;
    const required: Array<keyof typeof flags> = Reflect.getMetadata(REQUIRED_FEATURES_KEY, method) ?? [];
    if (required.some((flag) => !flags[flag])) {
      Reflect.deleteMetadata(METHOD_METADATA, method);
      Reflect.deleteMetadata(PATH_METADATA, method);
    }
  }
}
