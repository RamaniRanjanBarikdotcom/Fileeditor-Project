import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max,
  MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';

export class TenantSettingsDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
}

export class TenantMembersQueryDto {
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class CreateTenantRoleDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsString({ each: true }) permissionKeys!: string[];
}

export class UpdateTenantRoleDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsString({ each: true }) permissionKeys?: string[];
}

export class ReplaceMemberRolesDto {
  @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each: true }) roleIds!: string[];
  @IsOptional() @IsISO8601() expiresAt?: string | null;
}

class MemberOverrideDto {
  @IsString() @MinLength(1) @MaxLength(120) permissionKey!: string;
  @IsIn(['ALLOW', 'DENY']) effect!: 'ALLOW' | 'DENY';
  @IsOptional() @IsISO8601() expiresAt?: string | null;
  @IsOptional() @IsString() @MaxLength(500) reason?: string | null;
}

export class ReplaceOverridesDto {
  @IsArray() @ArrayMaxSize(500) @ArrayUnique((item: MemberOverrideDto) => item?.permissionKey)
  @ValidateNested({ each: true }) @Type(() => MemberOverrideDto)
  items!: MemberOverrideDto[];
}

export class TransferOwnershipDto {
  @IsUUID() membershipId!: string;
  @IsString() @MinLength(1) @MaxLength(256) password!: string;
}

export class TenantDeleteDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export function futureExpiry(value?: string | null): Date | undefined | null {
  if (!value) return value === null ? null : undefined;
  const parsed = new Date(value);
  if (parsed <= new Date()) throw new BadRequestException('Grant expiration must be in the future.');
  return parsed;
}
