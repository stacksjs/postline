-- Allow `reddit` as a social provider across network apps, drivers, identities,
-- post targets, purge runs, and timeline items. SQLite cannot alter a CHECK
-- constraint in place, so each table is rebuilt with its current columns and
-- indexes intact.
PRAGMA foreign_keys=OFF;
BEGIN;

CREATE TABLE "_qb_tmp_network_apps" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "provider" TEXT CHECK ("provider" IN ('twitter', 'linkedin', 'instagram', 'threads', 'reddit')) not null,
  "client_id" TEXT not null,
  "client_secret" TEXT,
  "redirect_url" TEXT,
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT,
  "organization_pages" INTEGER default 0,
  "engagement_metrics" INTEGER default 0,
  "direct_messages" INTEGER default 0,
  "first_comments" INTEGER default 0,
  "threads_cleanup" INTEGER default 0
);
INSERT INTO "_qb_tmp_network_apps" ("id", "provider", "client_id", "client_secret", "redirect_url", "created_at", "updated_at", "organization_pages", "engagement_metrics", "direct_messages", "first_comments", "threads_cleanup")
  SELECT "id", "provider", "client_id", "client_secret", "redirect_url", "created_at", "updated_at", "organization_pages", "engagement_metrics", "direct_messages", "first_comments", "threads_cleanup" FROM "network_apps";
DROP TABLE "network_apps";
ALTER TABLE "_qb_tmp_network_apps" RENAME TO "network_apps";
CREATE UNIQUE INDEX IF NOT EXISTS "network_apps_provider_unique" ON "network_apps" ("provider");

CREATE TABLE "_qb_tmp_social_drivers" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit')) not null,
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
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit')) not null default 'bluesky',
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

CREATE TABLE "_qb_tmp_post_targets" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit', 'blog', 'opentimes')) not null,
  "status" TEXT CHECK ("status" IN ('draft', 'scheduled', 'publishing', 'published', 'failed', 'skipped')) not null default 'draft',
  "scheduled_at" TEXT,
  "remote_uri" TEXT,
  "remote_cid" TEXT,
  "failure_reason" TEXT,
  "metrics" TEXT,
  "post_id" INTEGER REFERENCES "posts"("id"),
  "social_driver_id" INTEGER REFERENCES "social_drivers"("id"),
  "social_identity_id" INTEGER REFERENCES "social_identities"("id"),
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT,
  "uuid" TEXT,
  "attempts" INTEGER default 0,
  "next_attempt_at" TEXT,
  "remote_url" TEXT,
  "first_comment_body" TEXT,
  "first_comment_status" TEXT CHECK ("first_comment_status" IN ('pending', 'sending', 'sent', 'failed', 'uncertain')),
  "first_comment_started_at" TEXT,
  "first_comment_remote_id" TEXT,
  "first_comment_error" TEXT,
  "archived_account" TEXT,
  "published_at" TEXT
);
INSERT INTO "_qb_tmp_post_targets" ("id", "provider", "status", "scheduled_at", "remote_uri", "remote_cid", "failure_reason", "metrics", "post_id", "social_driver_id", "social_identity_id", "created_at", "updated_at", "uuid", "attempts", "next_attempt_at", "remote_url", "first_comment_body", "first_comment_status", "first_comment_started_at", "first_comment_remote_id", "first_comment_error", "archived_account", "published_at")
  SELECT "id", "provider", "status", "scheduled_at", "remote_uri", "remote_cid", "failure_reason", "metrics", "post_id", "social_driver_id", "social_identity_id", "created_at", "updated_at", "uuid", "attempts", "next_attempt_at", "remote_url", "first_comment_body", "first_comment_status", "first_comment_started_at", "first_comment_remote_id", "first_comment_error", "archived_account", "published_at" FROM "post_targets";
DROP TABLE "post_targets";
ALTER TABLE "_qb_tmp_post_targets" RENAME TO "post_targets";
CREATE INDEX IF NOT EXISTS "post_targets_provider_status_index" ON "post_targets" ("provider", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "post_targets_uuid_unique" ON "post_targets" ("uuid");
CREATE INDEX IF NOT EXISTS "post_targets_post_id_index" ON "post_targets" ("post_id");
CREATE INDEX IF NOT EXISTS "post_targets_status_next_attempt_at_index" ON "post_targets" ("status", "next_attempt_at");
CREATE INDEX IF NOT EXISTS "post_targets_first_comment_status_index" ON "post_targets" ("first_comment_status", "first_comment_started_at");
CREATE INDEX IF NOT EXISTS "post_targets_status_id_index" ON "post_targets" ("status", "id");
CREATE INDEX IF NOT EXISTS "post_targets_social_identity_status_index" ON "post_targets" ("social_identity_id", "status");

CREATE TABLE "_qb_tmp_purge_runs" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit', 'blog', 'opentimes')) not null,
  "handle" TEXT,
  "scope" TEXT CHECK ("scope" IN ('tracked', 'all')) not null default 'tracked',
  "mode" TEXT CHECK ("mode" IN ('preview', 'execute')) not null default 'preview',
  "status" TEXT CHECK ("status" IN ('previewed', 'completed', 'partial', 'failed', 'skipped')) not null default 'previewed',
  "matched_count" INTEGER default 0,
  "deleted_count" INTEGER default 0,
  "failed_count" INTEGER default 0,
  "details" TEXT,
  "failure_reason" TEXT,
  "finished_at" TEXT,
  "account_id" INTEGER REFERENCES "accounts"("id"),
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT,
  "uuid" TEXT
);
INSERT INTO "_qb_tmp_purge_runs" ("id", "provider", "handle", "scope", "mode", "status", "matched_count", "deleted_count", "failed_count", "details", "failure_reason", "finished_at", "account_id", "created_at", "updated_at", "uuid")
  SELECT "id", "provider", "handle", "scope", "mode", "status", "matched_count", "deleted_count", "failed_count", "details", "failure_reason", "finished_at", "account_id", "created_at", "updated_at", "uuid" FROM "purge_runs";
DROP TABLE "purge_runs";
ALTER TABLE "_qb_tmp_purge_runs" RENAME TO "purge_runs";
CREATE INDEX IF NOT EXISTS "purge_runs_provider_created_at_index" ON "purge_runs" ("provider", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "purge_runs_uuid_unique" ON "purge_runs" ("uuid");

CREATE TABLE "_qb_tmp_timeline_items" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "provider" TEXT CHECK ("provider" IN ('bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit')) not null default 'bluesky',
  "remote_uri" TEXT not null,
  "author_handle" TEXT not null,
  "author_name" TEXT,
  "body" TEXT not null,
  "posted_at" TEXT not null,
  "like_count" INTEGER default 0,
  "repost_count" INTEGER default 0,
  "reply_count" INTEGER default 0,
  "social_driver_id" INTEGER REFERENCES "social_drivers"("id"),
  "social_identity_id" INTEGER REFERENCES "social_identities"("id"),
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT,
  "uuid" TEXT
);
INSERT INTO "_qb_tmp_timeline_items" ("id", "provider", "remote_uri", "author_handle", "author_name", "body", "posted_at", "like_count", "repost_count", "reply_count", "social_driver_id", "social_identity_id", "created_at", "updated_at", "uuid")
  SELECT "id", "provider", "remote_uri", "author_handle", "author_name", "body", "posted_at", "like_count", "repost_count", "reply_count", "social_driver_id", "social_identity_id", "created_at", "updated_at", "uuid" FROM "timeline_items";
DROP TABLE "timeline_items";
ALTER TABLE "_qb_tmp_timeline_items" RENAME TO "timeline_items";
CREATE INDEX IF NOT EXISTS "timeline_items_provider_posted_at_index" ON "timeline_items" ("provider", "posted_at");
CREATE UNIQUE INDEX IF NOT EXISTS "timeline_items_remote_uri_unique" ON "timeline_items" ("remote_uri");
CREATE UNIQUE INDEX IF NOT EXISTS "timeline_items_uuid_unique" ON "timeline_items" ("uuid");

PRAGMA foreign_key_check;
COMMIT;
PRAGMA foreign_keys=ON;
