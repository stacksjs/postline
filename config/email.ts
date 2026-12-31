import type { EmailConfig } from '@stacksjs/types'
import { APEX, FALLBACK_MAIL_DOMAIN, url as siteUrl } from '~/config/domains'
import { env } from '@stacksjs/env'
import { isMarketingSite } from '../app/Support/Marketing/site'

/**
 * **Email Configuration**
 *
 * WHICH ZONE THE MAIL RECORDS LAND IN
 *
 * `domain` is not just a label: `buddy deploy` publishes this zone's MX, SPF,
 * DKIM and DMARC records from it, and registers the tenant with the shared mail
 * daemon under it.
 *
 * The default sending zone is stacksjs.com. Postline's web hosts have
 * independent DNS and TLS configuration.
 *
 * NOTE: mail DNS is the one part of the deploy that is single-provider.
 * `reconcileMailDns` in @stacksjs/buddy reads PORKBUN_API_KEY directly, so a
 * mail domain whose zone is in Route53 (as stacksjs.com is) is skipped and its
 * MX/SPF/DKIM/DMARC records have to exist already.
 */

/** The zone mail is sent from: the env override, the apex, then the fallback. */
const MAIL_DOMAIN: string = env.MAIL_DOMAIN || APEX || FALLBACK_MAIL_DOMAIN

/**
 * The host the sender address uses on an install: MAIL_DOMAIN when set, else
 * this instance's own host from APP_URL. A self-hosted install never sends as
 * a Stacks address (#213); with neither set, the sender is at `localhost`,
 * which no real mailer will accept, so nothing goes out from someone else's
 * domain by accident.
 */
function senderDomain(): string {
  if (env.MAIL_DOMAIN) return String(env.MAIL_DOMAIN)
  const host = String(env.APP_URL || '').trim().replace(/^https?:\/\//, '').replace(/[/:].*$/, '')
  return host && !host.endsWith('.localhost') && host !== 'localhost' ? host : 'localhost'
}

/**
 * Give a host an explicit scheme, and leave one that already has it alone.
 * `.localhost` keeps http so a dev machine without a local certificate can
 * still follow the links in a captured email.
 */
function normalizeOrigin(value: string | undefined): string {
  const host = String(value ?? '').trim().replace(/\/+$/, '')
  if (!host)
    return ''
  if (/^https?:\/\//.test(host))
    return host

  return `${host.endsWith('.localhost') ? 'http' : 'https'}://${host}`
}

export default {
  from: {
    name: env.MAIL_FROM_NAME || 'Postline',
    address: env.MAIL_FROM_ADDRESS || `no-reply@${senderDomain()}`,
  },

  domain: MAIL_DOMAIN,

  /**
   * Mailbox users for IMAP/SMTP access. None: Postline sends mail through the
   * mailer you configure (MAIL_MAILER) and hosts no inboxes. The three that
   * were here were the framework authors' own, inherited by every install (#213).
   */
  mailboxes: [],

  /**
   * The origin templated into mail links (confirmation, unsubscribe).
   *
   * `APP_URL` can be a bare host such as `postline.theopentimes.org`, while this
   * field is concatenated with
   * a path to build a link. Taking it raw produced `<host>/confirm/…`,
   * which a mail client renders as relative text rather than a link. The
   * scaffold's fallback had a scheme and the env value did not, so the bug only
   * appeared once APP_URL was set, which is to say only in production.
   */
  url: normalizeOrigin(env.APP_URL) || siteUrl,
  charset: 'UTF-8',

  server: {
    // The bundled mail server is off: an install sends through its own mailer.
    enabled: false,

    /**
     * Report-only, deliberately.
     *
     * Postline has no sending history of its own to enforce against. The
     * framework default is `p=quarantine`, which is right for an established
     * sender and wrong for a new one: a single alignment problem starts sending
     * account mail to the spam folder. Read the aggregate reports first, then
     * tighten to quarantine.
     */
    dmarc: {
      policy: 'none',
      reportTo: `chris@${MAIL_DOMAIN}`,
    },
  },

  // The hosted-plan waitlist confirms each address by email before it joins
  // (resources/emails/subscription-confirm.stx). Read when the first signup
  // creates the default list.
  // The signup and its confirmation link exist only on the marketing site; an
  // install has no waitlist (#222). Unsubscribe links always work.
  newsletter: { doubleOptIn: true, signup: isMarketingSite() },

  default: (env.MAIL_MAILER || env.MAIL_DRIVER || 'log') as 'ses' | 'sendgrid' | 'mailgun' | 'mailtrap' | 'smtp' | 'log',
} satisfies EmailConfig
