import type { EnvConfig } from '@stacksjs/env'
import { schema } from '@stacksjs/validation'

/**
 * **Env Configuration & Validations**
 *
 * This configuration defines all of your Env validations. Because Stacks is fully-typed, you
 * may hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  APP_NAME: {
    validation: schema.string(),
    default: 'Stacks',
  },

  APP_ENV: {
    validation: schema.enum(['local', 'dev', 'stage', 'prod']),
    default: 'local',
  },

  APP_KEY: {
    validation: schema.string(),
    default: 'base64:1234567890',
  },

  PORT: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_BACKEND: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_ADMIN: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_LIBRARY: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_DESKTOP: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_EMAIL: {
    validation: schema.number(),
    default: 3000,
  },
  PORT_DOCS: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_INSPECT: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_API: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_SYSTEM_TRAY: {
    validation: schema.number(),
    default: 3000,
  },

  // The host the app is reachable at. Local dev uses the `.localhost` form;
  // deployed environments set it to the canonical domain.
  APP_URL: {
    validation: schema.string(),
    default: 'postline.localhost',
  },

  // Which of the two hosting shapes config/domains.ts should resolve:
  // 'subdomain' -> postline.theopentimes.org, 'domain' -> the apex in
  // config/domains.ts (ignored until one is set).
  // Written by `buddy domain:use`; read by config/domains.ts and nothing else.
  DOMAIN_MODE: {
    validation: schema.enum(['domain', 'subdomain']),
    default: 'subdomain',
  },

  // Hard override for the canonical host, for a staging or preview box that is
  // neither declared mode. Empty in normal use — DOMAIN_MODE decides.
  APP_DOMAIN: {
    validation: schema.string(),
    default: '',
  },

  // Porkbun API credentials, for a Postline domain registered there. Unused
  // while the app lives on the stacksjs.com subdomain; ts-cloud discovers the
  // provider from these two variables alone.
  PORKBUN_API_KEY: {
    validation: schema.string(),
    default: '',
  },

  PORKBUN_SECRET_KEY: {
    validation: schema.string(),
    default: '',
  },

  APP_MAINTENANCE: {
    validation: schema.boolean(),
    default: false,
  },

  APP_MAINTENANCE_SECRET: {
    validation: schema.string(),
    default: '',
  },

  APP_COMING_SOON: {
    validation: schema.boolean(),
    default: false,
  },

  APP_COMING_SOON_SECRET: {
    validation: schema.string(),
    default: '',
  },

  DEBUG: {
    validation: schema.boolean(),
    default: false,
  },

  API_PREFIX: {
    validation: schema.string(),
    default: '/api',
  },

  DOCS_PREFIX: {
    validation: schema.string(),
    default: '/docs',
  },

  DB_CONNECTION: {
    validation: schema.enum(['mysql', 'sqlite', 'postgres']),
    default: 'mysql',
  },

  // SQLite file location. Deployments point this outside the release
  // directory: a release is a fresh tree, so a database living inside one is
  // replaced — and silently emptied — by the next deploy.
  DB_DATABASE_PATH: {
    validation: schema.string(),
    default: 'database/postline.sqlite',
  },

  DB_HOST: {
    validation: schema.string(),
    default: 'localhost',
  },

  DB_PORT: {
    validation: schema.number(),
    default: 3306,
  },

  AWS_ACCOUNT_ID: {
    validation: schema.string(),
    default: '',
  },

  // Hetzner API token. Declared so the encrypted value in .env.production is
  // actually readable: the loader only exposes keys present in this schema, so
  // an undeclared key reads as empty however well it is encrypted.
  HCLOUD_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  SUDO_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  AWS_ACCESS_KEY_ID: {
    validation: schema.string(),
    default: '',
  },

  AWS_SECRET_ACCESS_KEY: {
    validation: schema.string(),
    default: '',
  },

  AWS_DEFAULT_REGION: {
    validation: schema.string(),
    default: '',
  },

  AWS_DEFAULT_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MAIL_MAILER: {
    validation: schema.enum(['ses', 'sendgrid', 'mailgun', 'mailtrap', 'smtp', 'postmark', 'sendmail', 'log']),
    default: 'ses',
  },

  MAIL_HOST: {
    validation: schema.string(),
    default: '',
  },

  MAIL_PORT: {
    validation: schema.number(),
    default: 465,
  },

  MAIL_USERNAME: {
    validation: schema.string(),
    default: '',
  },

  MAIL_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MAIL_FROM_ADDRESS: {
    validation: schema.string(),
    default: '',
  },

  SEARCH_ENGINE_DRIVER: {
    validation: schema.enum(['meilisearch', 'algolia', 'typesense']),
    default: 'meilisearch',
  },

  STRIPE_SECRET_KEY: {
    validation: schema.string(),
    default: '',
  },

  STRIPE_PUBLISHABLE_KEY: {
    validation: schema.string(),
    default: '',
  },

  MEILISEARCH_HOST: {
    validation: schema.string(),
    default: '',
  },

  MEILISEARCH_KEY: {
    validation: schema.string(),
    default: '',
  },

  FRONTEND_APP_ENV: {
    validation: schema.enum(['development', 'staging', 'production']),
    default: 'development',
  },

  FRONTEND_APP_URL: {
    validation: schema.string(),
    default: '',
  },

  // Process timezone used to stamp scheduled posts. Empty falls back to America/Los_Angeles.
  TZ: {
    validation: schema.string(),
    default: '',
  },


  // Which AI driver config/ai.ts selects (openai, anthropic, ollama, bedrock).
  AI_PROVIDER: {
    validation: schema.string(),
    default: '',
  },

  ANTHROPIC_API_KEY: {
    validation: schema.string(),
    default: '',
  },

  OPENAI_API_KEY: {
    validation: schema.string(),
    default: '',
  },




  // Social network credentials. Each is the env-level fallback for a single
  // account; accounts connected from the UI keep their own tokens in the
  // database, which is how more than one account per network is supported.
  BLUESKY_IDENTIFIER: {
    validation: schema.string(),
    default: '',
  },

  BLUESKY_APP_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MASTODON_INSTANCE_URL: {
    validation: schema.string(),
    default: '',
  },

  MASTODON_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  TWITTER_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  LINKEDIN_CLIENT_ID: {
    validation: schema.string(),
    default: '',
  },

  LINKEDIN_CLIENT_SECRET: {
    validation: schema.string(),
    default: '',
  },

  LINKEDIN_REDIRECT_URL: {
    validation: schema.string(),
    default: '',
  },

  LINKEDIN_API_VERSION: {
    validation: schema.string(),
    default: '',
  },

  LINKEDIN_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  LINKEDIN_AUTHOR_URN: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_CLIENT_ID: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_CLIENT_SECRET: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_REDIRECT_URL: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_GRAPH_VERSION: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_COMMENTS_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_INSIGHTS_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_USER_ID: {
    validation: schema.string(),
    default: '',
  },

  INSTAGRAM_USERNAME: {
    validation: schema.string(),
    default: '',
  },

  THREADS_CLIENT_ID: {
    validation: schema.string(),
    default: '',
  },

  THREADS_CLIENT_SECRET: {
    validation: schema.string(),
    default: '',
  },

  THREADS_REDIRECT_URL: {
    validation: schema.string(),
    default: '',
  },

  THREADS_GRAPH_VERSION: {
    validation: schema.string(),
    default: '',
  },

  THREADS_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  THREADS_USER_ID: {
    validation: schema.string(),
    default: '',
  },

  THREADS_USERNAME: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_CLIENT_ID: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_CLIENT_SECRET: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_REDIRECT_URL: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_REFRESH_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_USERNAME: {
    validation: schema.string(),
    default: '',
  },

  REDDIT_USER_AGENT: {
    validation: schema.string(),
    default: '',
  },

  OPENTIMES_SITE_URL: {
    validation: schema.string(),
    default: '',
  },

  OPENTIMES_ACCESS_TOKEN: {
    validation: schema.string(),
    default: '',
  },
} satisfies EnvConfig
