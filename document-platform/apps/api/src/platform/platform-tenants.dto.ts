import { TenantStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsEnum, IsIn, IsISO8601, IsOptional, IsString, IsUUID,
  MaxLength, MinLength, ValidateNested,
} from 'class-validator';
import { TenantMembersQueryDto, TenantSettingsDto } from '../tenancy/tenant.dto';

export class PlatformTenantsQueryDto extends TenantMembersQueryDto {
  @IsOptional() @IsEnum(TenantStatus) status?: TenantStatus;
  @IsOptional() @IsString() @MaxLength(40) app?: string;
  @IsOptional() @IsString() @MaxLength(80) plan?: string;
  @IsOptional() @IsISO8601() createdAfter?: string;
  @IsOptional() @IsISO8601() createdBefore?: string;
}

export class ProvisionPlatformTenantDto extends TenantSettingsDto {
  @IsUUID() ownerUserId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsString({ each: true }) apps?: string[];
}

export class TenantChangeReasonDto {
  @IsString() @MinLength(1) @MaxLength(500) reason!: string;
}

export class TenantAppChangeDto extends TenantChangeReasonDto {
  @IsIn(['ENABLED', 'DISABLED']) status!: 'ENABLED' | 'DISABLED';
  @IsOptional() @IsISO8601() expiresAt?: string | null;
}

class TenantCeilingOverrideDto extends TenantChangeReasonDto {
  @IsString() @MinLength(1) @MaxLength(120) permissionKey!: string;
  @IsIn(['ALLOW', 'DENY']) effect!: 'ALLOW' | 'DENY';
}

export class TenantCeilingOverridesDto {
  @IsArray() @ArrayMaxSize(500) @ArrayUnique((item: TenantCeilingOverrideDto) => item?.permissionKey)
  @ValidateNested({ each: true }) @Type(() => TenantCeilingOverrideDto)
  items!: TenantCeilingOverrideDto[];
}
