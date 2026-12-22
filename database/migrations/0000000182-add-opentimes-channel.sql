-- Promote `opentimes` (The Open Times) to a first-class publishing channel in
-- `social_drivers` and `social_identities`, and migrate any active legacy row
-- from `opentimes_connections` into `social_identities` so existing connections
-- continue working seamlessly.
PRAGMA foreign_keys=OFF;
BEGIN;

CREATE TABLE "_qb_tmp_social_drivers" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit', 'opentimes')) not null,
  "display_name" TEXT not null,
  "status" TEXT CHECK ("status" IN ('active', 'planned', 'disabled')) not null default 'planned',
  "character_limit" INTEGER not null default 300,
  "capabilities" TEXT,
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT,
  "uuid" TEXT
);
INSERT INTO "_qb_tmp_social_drivers" ("id", "provider", "display_name", "status", "character_limit", "capabilities", "created_at", "updated_at", "uuid")
  SELECT "id", "provider", "display_name", "status", "character_limit", "capabilities", "created_at", "updated_at", "uuid" FROM "social_drivers";
DROP TABLE "social_drivers";
ALTER TABLE "_qb_tmp_social_drivers" RENAME TO "social_drivers";
CREATE UNIQUE INDEX IF NOT EXISTS "social_drivers_provider_unique" ON "social_drivers" ("provider");
CREATE UNIQUE INDEX IF NOT EXISTS "social_drivers_uuid_unique" ON "social_drivers" ("uuid");

CREATE TABLE "_qb_tmp_social_identities" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "handle" TEXT not null,
  "display_name" TEXT,
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit', 'opentimes')) not null default 'bluesky',
  "external_id" TEXT,
  "auth_status" TEXT CHECK ("auth_status" IN ('connected', 'expired', 'revoked', 'missing')) not null default 'connected',
  "access_token" TEXT,
  "refresh_token" TEXT,
  "token_expires_at" TEXT,
  "account_id" INTEGER REFERENCES "accounts"("id"),
  "social_driver_id" INTEGER REFERENCES "social_drivers"("id"),
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT,
  "uuid" TEXT,
  "is_default" INTEGER default 0,
  "insights_access_token" TEXT,
  "instagram_page_id" TEXT,
  "twitter_dm_consent" INTEGER default 0,
  "twitter_dm_state" TEXT,
  "instagram_comments_access_token" TEXT,
  "auth_transport" TEXT CHECK ("auth_transport" IN ('api', 'browser')) not null default 'api',
  "threads_delete_consent" INTEGER default 0
);
INSERT INTO "_qb_tmp_social_identities" ("id", "handle", "display_name", "provider", "external_id", "auth_status", "access_token", "refresh_token", "token_expires_at", "account_id", "social_driver_id", "created_at", "updated_at", "uuid", "is_default", "insights_access_token", "instagram_page_id", "twitter_dm_consent", "twitter_dm_state", "instagram_comments_access_token", "auth_transport", "threads_delete_consent")
  SELECT "id", "handle", "display_name", "provider", "external_id", "auth_status", "access_token", "refresh_token", "token_expires_at", "account_id", "social_driver_id", "created_at", "updated_at", "uuid", "is_default", "insights_access_token", "instagram_page_id", "twitter_dm_consent", "twitter_dm_state", "instagram_comments_access_token", "auth_transport", "threads_delete_consent" FROM "social_identities";
DROP TABLE "social_identities";
ALTER TABLE "_qb_tmp_social_identities" RENAME TO "social_identities";
CREATE UNIQUE INDEX IF NOT EXISTS "social_identities_uuid_unique" ON "social_identities" ("uuid");
CREATE INDEX IF NOT EXISTS "social_identities_provider_index" ON "social_identities" ("provider");

-- Copy any active connection from `opentimes_connections` into `social_identities`
-- and re-point linked `blog_posts.remote_connection_id` rows to the migrated identity.
INSERT INTO "social_identities" ("uuid", "handle", "display_name", "provider", "external_id", "auth_status", "access_token", "account_id", "is_default", "created_at", "updated_at")
SELECT
  "uuid",
  "publication_name",
  COALESCE("public_url", "site_url"),
  'opentimes',
  "site_url" || '|' || "publication_slug" || '|' || COALESCE("public_url", "site_url"),
  "auth_status",
  "access_token",
  "account_id",
  CASE WHEN "auth_status" = 'connected' THEN 1 ELSE 0 END,
  "created_at",
  "updated_at"
FROM "opentimes_connections"
WHERE "auth_status" != 'revoked'
  AND NOT EXISTS (SELECT 1 FROM "social_identities" WHERE "social_identities"."uuid" = "opentimes_connections"."uuid");

UPDATE "blog_posts"
SET "remote_connection_id" = (
  SELECT si."id"
  FROM "opentimes_connections" oc
  JOIN "social_identities" si ON si."uuid" = oc."uuid"
  WHERE oc."id" = "blog_posts"."remote_connection_id"
  LIMIT 1
)
WHERE "remote_provider" = 'opentimes'
  AND "remote_connection_id" IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM "opentimes_connections" oc
    JOIN "social_identities" si ON si."uuid" = oc."uuid"
    WHERE oc."id" = "blog_posts"."remote_connection_id"
  );

PRAGMA foreign_key_check;
COMMIT;
PRAGMA foreign_keys=ON;
