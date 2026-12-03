import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'FollowedBlog',
  table: 'followed_blogs',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useUuid: true, useTimestamps: true },
  belongsTo: ['Account'],
  hasMany: ['FollowedBlogEntry'],
  indexes: [
    { name: 'followed_blogs_account_feed_url_unique', columns: ['account_id', 'feed_url'], unique: true },
  ],
  attributes: {
    name: { required: true, fillable: true, validation: { rule: schema.string().required().max(120) } },
    siteUrl: { required: true, fillable: true, validation: { rule: schema.string().required().max(2048) } },
    feedUrl: { required: true, fillable: true, validation: { rule: schema.string().required().max(2048) } },
    description: { required: false, fillable: true, validation: { rule: schema.string().max(400).optional() } },
    authorName: { required: false, fillable: true, validation: { rule: schema.string().max(120).optional() } },
    iconUrl: { required: false, fillable: true, validation: { rule: schema.string().max(1000).optional() } },
    category: { required: false, fillable: true, validation: { rule: schema.string().max(60).optional() } },
    tagsJson: { required: false, fillable: true, validation: { rule: schema.string().max(2000).optional() } },
    priority: {
      required: true,
      fillable: true,
      default: 'normal',
      validation: { rule: schema.enum(['favorite', 'normal', 'quiet', 'muted']).required() },
    },
    active: { required: true, fillable: true, default: true, validation: { rule: schema.boolean() } },
    etag: { required: false, fillable: true, validation: { rule: schema.string().max(300).optional() } },
    lastModified: { required: false, fillable: true, validation: { rule: schema.string().max(120).optional() } },
    lastCheckedAt: { required: false, fillable: true, validation: { rule: schema.timestamp().optional() } },
    lastError: { required: false, fillable: true, validation: { rule: schema.string().max(300).optional() } },
    entryCount: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0).required() } },
  },
} as const)
