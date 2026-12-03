import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'FollowedBlogEntry',
  table: 'followed_blog_entries',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useUuid: true, useTimestamps: true },
  belongsTo: ['FollowedBlog', 'Account'],
  indexes: [
    { name: 'followed_blog_entries_blog_key_unique', columns: ['followed_blog_id', 'entry_key'], unique: true },
    { name: 'followed_blog_entries_account_published_index', columns: ['account_id', 'published_at'] },
  ],
  attributes: {
    entryKey: { required: true, fillable: true, validation: { rule: schema.string().required().max(64) } },
    title: { required: true, fillable: true, validation: { rule: schema.string().required().max(300) } },
    url: { required: false, fillable: true, validation: { rule: schema.string().max(2048).optional() } },
    authorName: { required: false, fillable: true, validation: { rule: schema.string().max(120).optional() } },
    summary: { required: false, fillable: true, validation: { rule: schema.string().max(500).optional() } },
    bodyText: { required: false, fillable: true, validation: { rule: schema.string().max(12000).optional() } },
    imageUrl: { required: false, fillable: true, validation: { rule: schema.string().max(1000).optional() } },
    tagsJson: { required: false, fillable: true, validation: { rule: schema.string().max(2000).optional() } },
    readingMinutes: { required: true, fillable: true, default: 1, validation: { rule: schema.number().min(1).required() } },
    publishedAt: { required: true, fillable: true, validation: { rule: schema.timestamp().required() } },
    readAt: { required: false, fillable: true, validation: { rule: schema.timestamp().optional() } },
    bookmarkedAt: { required: false, fillable: true, validation: { rule: schema.timestamp().optional() } },
    feedback: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(-1).max(1).required() } },
    openedCount: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0).required() } },
  },
} as const)
