BEGIN;

-- CreateEnum
CREATE TYPE "PermissionScope" AS ENUM ('PLATFORM', 'TENANT');

-- CreateEnum
CREATE TYPE "PermissionRisk" AS ENUM ('LOW', 'HIGH');

-- CreateEnum
CREATE TYPE "AccessAppStatus" AS ENUM ('ACTIVE', 'BETA', 'RETIRED');

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'PENDING_DELETION');

-- CreateEnum
CREATE TYPE "TenantAppStatus" AS ENUM ('ENABLED', 'DISABLED');

-- CreateEnum
CREATE TYPE "TenantAppSource" AS ENUM ('DEFAULT', 'PLAN', 'MANUAL');

-- CreateEnum
CREATE TYPE "GrantEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "RoleBundle" AS ENUM ('NONE', 'ALL_IN_CEILING', 'ALL_GRANTABLE_IN_CEILING');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "AuditCategory" AS ENUM ('SECURITY', 'ACCESS', 'ACTIVITY', 'DENIED', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('ANONYMOUS', 'USER', 'PLATFORM_STAFF', 'SUPER_ADMIN', 'SYSTEM', 'API_KEY');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('ALLOWED', 'DENIED', 'FAILED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "access_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "is_super_admin" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tokens_valid_after" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "refresh_sessions" ADD COLUMN     "active_organization_id" TEXT;

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "access_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "suspended_at" TIMESTAMP(3),
ADD COLUMN     "suspended_reason" TEXT;

-- AlterTable
ALTER TABLE "organization_members" ADD COLUMN     "invited_by_user_id" TEXT,
ADD COLUMN     "status" "MemberStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "access_apps" (
    "key" VARCHAR(40) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "AccessAppStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_core" BOOLEAN NOT NULL DEFAULT false,
    "default_enabled" BOOLEAN NOT NULL DEFAULT false,
    "manifest_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_apps_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "permissions" (
    "key" VARCHAR(120) NOT NULL,
    "app_key" VARCHAR(40) NOT NULL,
    "scope" "PermissionScope" NOT NULL,
    "description" TEXT NOT NULL,
    "risk" "PermissionRisk" NOT NULL DEFAULT 'LOW',
    "grantable" BOOLEAN NOT NULL DEFAULT true,
    "plan_feature" VARCHAR(60),
    "blocked_during_impersonation" BOOLEAN NOT NULL DEFAULT false,
    "deprecated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "tenant_apps" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "app_key" VARCHAR(40) NOT NULL,
    "status" "TenantAppStatus" NOT NULL DEFAULT 'ENABLED',
    "source" "TenantAppSource" NOT NULL,
    "saas_subscription_id" TEXT,
    "expires_at" TIMESTAMP(3),
    "changed_by_user_id" TEXT,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_permission_overrides" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "permission_key" VARCHAR(120) NOT NULL,
    "effect" "GrantEffect" NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_permission_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "scope" "PermissionScope" NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "bundle" "RoleBundle" NOT NULL DEFAULT 'NONE',
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role_id" TEXT NOT NULL,
    "permission_key" VARCHAR(120) NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_key")
);

-- CreateTable
CREATE TABLE "member_roles" (
    "id" TEXT NOT NULL,
    "membership_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "granted_by_user_id" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_permission_overrides" (
    "id" TEXT NOT NULL,
    "membership_id" TEXT NOT NULL,
    "permission_key" VARCHAR(120) NOT NULL,
    "effect" "GrantEffect" NOT NULL,
    "granted_by_user_id" TEXT,
    "reason" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_permission_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_role_assignments" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "granted_by_user_id" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_invites" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role_ids" TEXT[],
    "token_hash" TEXT NOT NULL,
    "invited_by_user_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "accepted_by_user_id" TEXT,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "impersonation_sessions" (
    "id" TEXT NOT NULL,
    "actor_user_id" TEXT NOT NULL,
    "target_user_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "ip_address" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "impersonation_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "permissions_app_key_idx" ON "permissions"("app_key");

-- CreateIndex
CREATE INDEX "tenant_apps_app_key_status_idx" ON "tenant_apps"("app_key", "status");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_apps_organization_id_app_key_key" ON "tenant_apps"("organization_id", "app_key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_permission_overrides_organization_id_permission_key_key" ON "tenant_permission_overrides"("organization_id", "permission_key");

-- CreateIndex
CREATE INDEX "roles_organization_id_deleted_at_idx" ON "roles"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "roles_organization_id_key_key" ON "roles"("organization_id", "key");

-- CreateIndex
CREATE INDEX "role_permissions_permission_key_idx" ON "role_permissions"("permission_key");

-- CreateIndex
CREATE INDEX "member_roles_role_id_idx" ON "member_roles"("role_id");

-- CreateIndex
CREATE INDEX "member_roles_granted_by_user_id_idx" ON "member_roles"("granted_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_roles_membership_id_role_id_key" ON "member_roles"("membership_id", "role_id");

-- CreateIndex
CREATE INDEX "member_permission_overrides_granted_by_user_id_idx" ON "member_permission_overrides"("granted_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_permission_overrides_membership_id_permission_key_key" ON "member_permission_overrides"("membership_id", "permission_key");

-- CreateIndex
CREATE INDEX "platform_role_assignments_granted_by_user_id_idx" ON "platform_role_assignments"("granted_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_role_assignments_user_id_role_id_key" ON "platform_role_assignments"("user_id", "role_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_invites_token_hash_key" ON "organization_invites"("token_hash");

-- CreateIndex
CREATE INDEX "organization_invites_organization_id_email_idx" ON "organization_invites"("organization_id", "email");

-- CreateIndex
CREATE INDEX "impersonation_sessions_actor_user_id_started_at_idx" ON "impersonation_sessions"("actor_user_id", "started_at");

-- CreateIndex
CREATE INDEX "impersonation_sessions_target_user_id_started_at_idx" ON "impersonation_sessions"("target_user_id", "started_at");

-- CreateIndex
CREATE INDEX "impersonation_sessions_organization_id_started_at_idx" ON "impersonation_sessions"("organization_id", "started_at");

-- AddForeignKey
ALTER TABLE "permissions" ADD CONSTRAINT "permissions_app_key_fkey" FOREIGN KEY ("app_key") REFERENCES "access_apps"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_apps" ADD CONSTRAINT "tenant_apps_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_apps" ADD CONSTRAINT "tenant_apps_app_key_fkey" FOREIGN KEY ("app_key") REFERENCES "access_apps"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_permission_overrides" ADD CONSTRAINT "tenant_permission_overrides_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_permission_overrides" ADD CONSTRAINT "tenant_permission_overrides_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_roles" ADD CONSTRAINT "member_roles_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "organization_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_roles" ADD CONSTRAINT "member_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_permission_overrides" ADD CONSTRAINT "member_permission_overrides_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "organization_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_permission_overrides" ADD CONSTRAINT "member_permission_overrides_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_role_assignments" ADD CONSTRAINT "platform_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_role_assignments" ADD CONSTRAINT "platform_role_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Global role keys remain unique even when organization_id is NULL.
CREATE UNIQUE INDEX roles_global_key_unique ON roles (scope, key) WHERE organization_id IS NULL;

INSERT INTO roles (id, scope, key, name, is_system, bundle, updated_at)
VALUES
  (gen_random_uuid()::text, 'TENANT', 'owner', 'Owner', true, 'ALL_IN_CEILING', now()),
  (gen_random_uuid()::text, 'TENANT', 'admin', 'Admin', true, 'ALL_GRANTABLE_IN_CEILING', now()),
  (gen_random_uuid()::text, 'TENANT', 'member', 'Member', true, 'NONE', now()),
  (gen_random_uuid()::text, 'TENANT', 'viewer', 'Viewer', true, 'NONE', now()),
  (gen_random_uuid()::text, 'PLATFORM', 'support', 'Support', true, 'NONE', now());

UPDATE users SET is_super_admin = true WHERE platform_role = 'ADMIN';

INSERT INTO platform_role_assignments (id, user_id, role_id, created_at)
SELECT gen_random_uuid()::text, u.id, r.id, now()
FROM users u
JOIN roles r ON r.organization_id IS NULL AND r.scope = 'PLATFORM' AND r.key = 'support'
WHERE u.platform_role = 'SUPPORT'
ON CONFLICT (user_id, role_id) DO NOTHING;

INSERT INTO member_roles (id, membership_id, role_id, created_at)
SELECT gen_random_uuid()::text, m.id, r.id, now()
FROM organization_members m
JOIN roles r ON r.organization_id IS NULL AND r.scope = 'TENANT' AND r.key = lower(m.role::text)
ON CONFLICT (membership_id, role_id) DO NOTHING;

COMMIT;
