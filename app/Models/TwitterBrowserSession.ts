import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'TwitterBrowserSession',
  table: 'twitter_browser_sessions',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'twitter_browser_sessions_profile_unique', columns: ['profile'], unique: true },
    { name: 'twitter_browser_sessions_account_handle_index', columns: ['account_id', 'handle'] },
  ],
  belongsTo: ['Account'],
  traits: { useUuid: true, useTimestamps: true },
  attributes: {
    profile: {
      required: true,
      validation: { rule: schema.string().max(120).required() },
    },
    handle: {
      required: false,
      validation: { rule: schema.string().max(15).optional() },
    },
    needsCheck: {
      required: false,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    needsLayoutCheck: {
      required: false,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    listeningAttention: {
      required: false,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    listeningAttemptedAt: {
      required: false,
      validation: { rule: schema.string().max(19).optional() },
    },
    composerAttemptedAt: {
      required: false,
      validation: { rule: schema.string().max(19).optional() },
    },
    composerClaim: {
      required: false,
      hidden: true,
      validation: { rule: schema.string().max(36).optional() },
    },
    composerStatus: {
      required: false,
      validation: { rule: schema.enum(['ready', 'layout', 'unavailable', 'attention']).optional() },
    },
  },
} as const)
