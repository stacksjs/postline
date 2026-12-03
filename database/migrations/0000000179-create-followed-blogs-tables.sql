CREATE TABLE IF NOT EXISTS "followed_blogs" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "uuid" TEXT,
  "account_id" INTEGER NOT NULL REFERENCES "accounts"("id"),
  "name" TEXT NOT NULL,
  "site_url" TEXT NOT NULL,
  "feed_url" TEXT NOT NULL,
  "description" TEXT,
  "author_name" TEXT,
  "icon_url" TEXT,
  "category" TEXT,
  "tags_json" TEXT,
  "priority" TEXT NOT NULL DEFAULT 'normal' CHECK ("priority" IN ('favorite', 'normal', 'quiet', 'muted')),
  "active" INTEGER NOT NULL DEFAULT 1,
  "etag" TEXT,
  "last_modified" TEXT,
  "last_checked_at" TEXT,
  "last_error" TEXT,
  "entry_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "followed_blogs_uuid_unique" ON "followed_blogs" ("uuid");
CREATE UNIQUE INDEX IF NOT EXISTS "followed_blogs_account_feed_url_unique" ON "followed_blogs" ("account_id", "feed_url");

CREATE TABLE IF NOT EXISTS "followed_blog_entries" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "uuid" TEXT,
  "followed_blog_id" INTEGER NOT NULL REFERENCES "followed_blogs"("id"),
  "account_id" INTEGER NOT NULL REFERENCES "accounts"("id"),
  "entry_key" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "url" TEXT,
  "author_name" TEXT,
  "summary" TEXT,
  "body_text" TEXT,
  "image_url" TEXT,
  "tags_json" TEXT,
  "reading_minutes" INTEGER NOT NULL DEFAULT 1,
  "published_at" TEXT NOT NULL,
  "read_at" TEXT,
  "bookmarked_at" TEXT,
  "feedback" INTEGER NOT NULL DEFAULT 0,
  "opened_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "followed_blog_entries_uuid_unique" ON "followed_blog_entries" ("uuid");
CREATE UNIQUE INDEX IF NOT EXISTS "followed_blog_entries_blog_key_unique" ON "followed_blog_entries" ("followed_blog_id", "entry_key");
CREATE INDEX IF NOT EXISTS "followed_blog_entries_account_published_index" ON "followed_blog_entries" ("account_id", "published_at");

CREATE TABLE IF NOT EXISTS "timeline_preferences" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "uuid" TEXT,
  "account_id" INTEGER NOT NULL REFERENCES "accounts"("id"),
  "preferred_topics_json" TEXT,
  "muted_topics_json" TEXT,
  "default_mode" TEXT NOT NULL DEFAULT 'for_you' CHECK ("default_mode" IN ('for_you', 'latest', 'saved')),
  "default_source" TEXT NOT NULL DEFAULT 'all' CHECK ("default_source" IN ('all', 'blogs', 'bluesky')),
  "include_read" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "timeline_preferences_uuid_unique" ON "timeline_preferences" ("uuid");
CREATE UNIQUE INDEX IF NOT EXISTS "timeline_preferences_account_unique" ON "timeline_preferences" ("account_id");
