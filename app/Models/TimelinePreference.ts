import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'TimelinePreference',
  table: 'timeline_preferences',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useUuid: true, useTimestamps: true },
  belongsTo: ['Account'],
  indexes: [
    { name: 'timeline_preferences_account_unique', columns: ['account_id'], unique: true },
  ],
  attributes: {
    preferredTopicsJson: { required: false, fillable: true, validation: { rule: schema.string().max(4000).optional() } },
    mutedTopicsJson: { required: false, fillable: true, validation: { rule: schema.string().max(4000).optional() } },
    defaultMode: {
      required: true,
      fillable: true,
      default: 'for_you',
      validation: { rule: schema.enum(['for_you', 'latest', 'saved']).required() },
    },
    defaultSource: {
      required: true,
      fillable: true,
      default: 'all',
      validation: { rule: schema.enum(['all', 'blogs', 'bluesky']).required() },
    },
    includeRead: { required: true, fillable: true, default: true, validation: { rule: schema.boolean() } },
  },
} as const)
