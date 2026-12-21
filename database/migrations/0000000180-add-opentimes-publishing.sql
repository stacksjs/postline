-- Connect Postline's Blog channel to a remote The Open Times publication
-- (self-hosted or https://theopentimes.org) and track per-post remote sync state.

ALTER TABLE "blog_posts" ADD COLUMN "remote_provider" TEXT;
ALTER TABLE "blog_posts" ADD COLUMN "remote_connection_id" INTEGER;
ALTER TABLE "blog_posts" ADD COLUMN "remote_post_id" TEXT;
ALTER TABLE "blog_posts" ADD COLUMN "remote_url" TEXT;
ALTER TABLE "blog_posts" ADD COLUMN "remote_synced_at" TEXT;

CREATE TABLE IF NOT EXISTS "opentimes_connections" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "uuid" TEXT NOT NULL UNIQUE,
  "account_id" INTEGER NOT NULL,
  "site_url" TEXT NOT NULL,
  "publication_slug" TEXT NOT NULL,
  "publication_name" TEXT NOT NULL,
  "public_url" TEXT,
  "auth_status" TEXT CHECK ("auth_status" IN ('connected', 'expired', 'revoked')) NOT NULL DEFAULT 'connected',
  "access_token" TEXT,
  "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "opentimes_connections_status_index"
  ON "opentimes_connections" ("auth_status", "updated_at");
