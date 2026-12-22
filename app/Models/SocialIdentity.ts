import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'SocialIdentity',
  table: 'social_identities',
  primaryKey: 'id',
  autoIncrement: true,

  indexes: [
    // Accounts are always looked up by network.
    { name: 'social_identities_provider_index', columns: ['provider'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
    useSeeder: { count: 3 },
  },

  belongsTo: ['Account', 'SocialDriver'],
  hasMany: ['PostTarget', 'TimelineItem'],

  attributes: {
    handle: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(3).max(120) },
      factory: faker => `${faker.string.alphanumeric(10).toLowerCase()}.bsky.social`,
    },
    displayName: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(120).optional() },
      factory: faker => faker.person.fullName(),
    },
    provider: {
      required: true,
      fillable: true,
      default: 'bluesky',
      validation: { rule: schema.enum(['bluesky', 'twitter', 'mastodon', 'facebook', 'instagram', 'tiktok', 'linkedin', 'threads', 'reddit', 'opentimes']).required() },
      factory: () => 'bluesky',
    },
    externalId: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
      factory: faker => `did:plc:${faker.string.alphanumeric(24).toLowerCase()}`,
    },
    authTransport: {
      required: true,
      default: 'api',
      validation: { rule: schema.enum(['api', 'browser']).required() },
      factory: () => 'api',
    },
    // The account a plain network target (`bluesky`, not `bluesky:12`)
    // publishes through. Set by the owner; the first account connected on a
    // network gets it. It used to be "whichever row was updated last", and a
    // token refresh updates a row, so the default moved by itself.
    isDefault: {
      required: false,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
      factory: () => false,
    },
    authStatus: {
      required: true,
      fillable: true,
      default: 'connected',
      validation: { rule: schema.enum(['connected', 'expired', 'revoked', 'missing']).required() },
      // Always 'missing'. A seeded identity has no token — `accessToken`
      // below factories to null — so 'connected' described a connection that
      // could not publish, refresh or be signed out of. The Accounts page
      // offered three Bluesky handles nobody owns, and Settings asked for an
      // app password for one of them, which is indistinguishable from a real
      // account whose token has lapsed.
      //
      // The rows themselves stay: TimelineItem and PostTarget both belongsTo
      // this model and seed 30 and 18 rows against it, so the demo timeline
      // and post history need identities to hang off. They just no longer
      // claim to be usable.
      factory: () => 'missing',
    },
    accessToken: {
      required: false,
      hidden: true,
      fillable: true,
      validation: { rule: schema.string().max(4000).optional() },
      factory: () => null,
    },
    refreshToken: {
      required: false,
      hidden: true,
      fillable: true,
      validation: { rule: schema.string().max(4000).optional() },
      factory: () => null,
    },
    twitterDmConsent: {
      required: false,
      hidden: true,
      default: false,
      validation: { rule: schema.boolean() },
      factory: () => false,
    },
    /** Threads: connected while Cleanup asked for `threads_delete` (#291). */
    threadsDeleteConsent: {
      required: false,
      hidden: true,
      default: false,
      validation: { rule: schema.boolean() },
      factory: () => false,
    },
    /** Private pagination checkpoints for the account's X message event stream. */
    twitterDmState: {
      required: false,
      hidden: true,
      validation: { rule: schema.string().optional() },
      factory: () => null,
    },
    /** Facebook Page selected for this connected Instagram account. */
    instagramPageId: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
      factory: () => null,
    },
    /** Facebook User token for Instagram Insights. Publishing uses the Page token. */
    insightsAccessToken: {
      required: false,
      hidden: true,
      fillable: true,
      validation: { rule: schema.string().max(4000).optional() },
      factory: () => null,
    },
    /** Facebook User token for Instagram comments, separate from publishing. */
    instagramCommentsAccessToken: {
      required: false,
      hidden: true,
      validation: { rule: schema.string().max(4000).optional() },
      factory: () => null,
    },
    tokenExpiresAt: {
      required: false,
      hidden: true,
      fillable: true,
      validation: { rule: schema.timestamp().optional() },
      factory: () => null,
    },
  },
} as const)
