import { BadRequestException } from '@nestjs/common';

export function cursorListArgs(after: string, rawLimit?: string | number) {
  const size = Number(rawLimit ?? 20);
  if (!Number.isSafeInteger(size) || size < 1 || size > 100) throw new BadRequestException('Choose a page size between 1 and 100.');
  if (after !== 'start' && !/^[a-zA-Z0-9-]{1,100}$/.test(after)) throw new BadRequestException('The page cursor is invalid.');
  return { take: size + 1, ...(after !== 'start' && { cursor: { id: after }, skip: 1 }) };
}

export function cursorPage<T extends { id: string }>(rows: T[], limit: number) {
  const data = rows.slice(0, limit);
  return { data, nextCursor: rows.length > limit ? data.at(-1)?.id ?? null : null };
}

export function optionalCursor(after?: string, limit?: string | number) {
  return after && process.env.FEATURE_CURSOR_PAGINATION === 'true' ? cursorListArgs(after, limit) : undefined;
}

export type CursorListArgs = ReturnType<typeof cursorListArgs>;
