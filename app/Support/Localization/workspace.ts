import type { AppConfig } from '@stacksjs/types'
import { createI18n } from '@stacksjs/i18n/client'
import app from '../../../config/app'
import en from '../../../locales/en.json'
import es from '../../../locales/es.json'
import { CHANNELS_PATH } from '../settings-paths'

const messages = { en, es: es satisfies typeof en }
const configuredApp = app as AppConfig

// The same catalog is used for static builds and live workspace rendering.
const language = Bun.env.POSTLINE_WORKSPACE_LOCALE
export const workspaceLocale = language === 'en' || language === 'es' ? language : configuredApp.locale === 'es' ? 'es' : 'en'

const workspaceI18n = createI18n({
  locale: workspaceLocale,
  fallbackLocale: configuredApp.fallbackLocale ?? 'en',
  messages,
})

export const workspaceText = workspaceI18n.t.bind(workspaceI18n)
export const workspacePlural = workspaceI18n.tc.bind(workspaceI18n)

export function workspaceDeletePhrase(locale: keyof typeof messages = workspaceLocale): string {
  return messages[locale].workspace.settings.client.deleteDataTypedPhrase
}

export const workspaceNotFoundText = workspaceI18n.tm('workspace.notFound') as typeof en.workspace.notFound
export const workspaceShellText = workspaceI18n.tm('workspace.shell') as typeof en.workspace.shell
export const workspaceCommandsText = workspaceI18n.tm('workspace.commands')
export const unreadText = workspaceI18n.tm('workspace.unread')

export const workspaceNavigation = [
  { href: '/composer', view: 'composer', shortcut: '1', icon: 'i-f7-square-pencil', primary: true, mobile: true },
  { href: '/queue', view: 'queue', shortcut: '2', icon: 'i-f7-calendar', primary: true, mobile: true },
  { href: '/timeline', view: 'timeline', shortcut: '3', icon: 'i-f7-square-list', primary: true },
  { href: '/analytics', view: 'analytics', shortcut: '4', icon: 'i-f7-chart-bar-square', primary: true },
  { href: '/campaigns', view: 'campaigns', shortcut: '5', icon: 'i-f7-flowchart', primary: true },
  { href: '/listening', view: 'listening', shortcut: '6', icon: 'i-f7-dot-radiowaves-left-right', primary: true },
  { href: '/inbox', view: 'inbox', shortcut: '7', icon: 'i-f7-bubble-left-bubble-right', primary: true, mobile: true },
  { href: '/writing', view: 'writing', shortcut: '8', icon: 'i-f7-doc-text', primary: true },
  { href: '/activity', view: 'activity', shortcut: '9', icon: 'i-f7-waveform-path-ecg' },
  { href: CHANNELS_PATH, view: 'channels', icon: 'i-f7-paperplane' },
  { href: '/settings', view: 'settings', shortcut: ',', icon: 'i-f7-gear-alt' },
].map(({ view, ...link }) => ({
  ...link,
  label: workspaceText(`workspace.navigation.${view}`),
  mobileLabel: workspaceText(`workspace.navigation.${view === 'composer' ? 'compose' : view}`),
}))

export function workspaceRoutePath(url: string): string {
  return (URL.parse(url, 'http://localhost')?.pathname ?? '/').replace(/\/$/, '') || '/'
}

export const workspaceMediaErrors = workspaceI18n.tm('workspace.mediaErrors') as typeof en.workspace.mediaErrors
export const workspaceFetchErrors = workspaceI18n.tm('workspace.fetchErrors') as typeof en.workspace.fetchErrors
export const workspaceCleanupErrors = workspaceI18n.tm('workspace.cleanupErrors') as typeof en.workspace.cleanupErrors
export const workspaceErrorStateText = workspaceI18n.tm('workspace.errorState') as typeof en.workspace.errorState
export const workspaceQueueText = workspaceI18n.tm('workspace.queue') as typeof en.workspace.queue
export const workspaceFirstCommentErrors = workspaceI18n.tm('workspace.firstCommentErrors') as typeof en.workspace.firstCommentErrors
export const workspaceQueueErrors = workspaceI18n.tm('workspace.queueErrors') as typeof en.workspace.queueErrors
export const workspaceQueueValidation = workspaceI18n.tm('workspace.queueValidation') as typeof en.workspace.queueValidation
export const workspaceQueuePanelsText = workspaceI18n.tm('workspace.queuePanels') as typeof en.workspace.queuePanels

export const workspaceActivityText = workspaceI18n.tm('workspace.activity') as typeof en.workspace.activity
export const workspaceTimelineText = workspaceI18n.tm('workspace.timeline') as typeof en.workspace.timeline
export const workspaceListeningText = workspaceI18n.tm('workspace.listening') as typeof en.workspace.listening
export const workspaceNetworkErrors = workspaceI18n.tm('workspace.networkErrors') as typeof en.workspace.networkErrors
export const workspaceListeningErrors = workspaceI18n.tm('workspace.listeningErrors') as typeof en.workspace.listeningErrors
export const workspaceAnalyticsText = workspaceI18n.tm('workspace.analytics') as typeof en.workspace.analytics
export const workspaceAccountErrors = workspaceI18n.tm('workspace.accountErrors') as typeof en.workspace.accountErrors
export const workspaceTrackedLinkErrors = workspaceI18n.tm('workspace.trackedLinkErrors') as typeof en.workspace.trackedLinkErrors
export const workspaceAnalyticsLinksText = workspaceI18n.tm('workspace.analyticsLinks') as typeof en.workspace.analyticsLinks
export const workspaceAutomationText = workspaceI18n.tm('workspace.automation') as typeof en.workspace.automation
export const workspaceWritingText = workspaceI18n.tm('workspace.writing') as typeof en.workspace.writing
export const workspaceBlogErrors = workspaceI18n.tm('workspace.blogErrors') as typeof en.workspace.blogErrors
export const workspaceInboxText = workspaceI18n.tm('workspace.inbox') as typeof en.workspace.inbox
export const workspaceInboxErrors = workspaceI18n.tm('workspace.inboxErrors') as typeof en.workspace.inboxErrors
export const workspaceInboxPublicText = workspaceI18n.tm('workspace.inboxPublic') as typeof en.workspace.inboxPublic
export const workspaceChannelsText = workspaceI18n.tm('workspace.channels') as typeof en.workspace.channels
export const workspaceNetworkAppErrors = workspaceI18n.tm('workspace.networkAppErrors') as typeof en.workspace.networkAppErrors
export const workspaceNetworkConsentText = workspaceI18n.tm('workspace.networkConsent') as typeof en.workspace.networkConsent
export const workspaceChannelCardText = workspaceI18n.tm('workspace.channelCard') as typeof en.workspace.channelCard
export const workspaceInstagramPagePickerText = workspaceI18n.tm('workspace.instagramPagePicker') as typeof en.workspace.instagramPagePicker
export const workspaceXBrowserSessionText = workspaceI18n.tm('workspace.xBrowserSession') as typeof en.workspace.xBrowserSession
export const workspaceXBrowserErrors = workspaceI18n.tm('workspace.xBrowserErrors') as typeof en.workspace.xBrowserErrors
export const workspacePostOptionsErrors = workspaceI18n.tm('workspace.postOptionsErrors') as typeof en.workspace.postOptionsErrors
export const workspaceCampaignErrors = workspaceI18n.tm('workspace.campaignErrors') as typeof en.workspace.campaignErrors
export const workspaceCampaignText = workspaceI18n.tm('workspace.campaigns') as typeof en.workspace.campaigns
export const workspaceArchiveErrors = workspaceI18n.tm('workspace.archiveErrors') as typeof en.workspace.archiveErrors
export const workspaceSettingsText = workspaceI18n.tm('workspace.settings') as typeof en.workspace.settings
export const workspaceProfileErrors = workspaceI18n.tm('workspace.profileErrors') as typeof en.workspace.profileErrors
export const workspaceAISettingsErrors = workspaceI18n.tm('workspace.aiSettingsErrors') as typeof en.workspace.aiSettingsErrors
export const workspaceLoginText = workspaceI18n.tm('workspace.login') as typeof en.workspace.login
export const workspaceSetupText = workspaceI18n.tm('workspace.setup') as typeof en.workspace.setup
export const workspaceSetupErrors = workspaceI18n.tm('workspace.setupErrors') as typeof en.workspace.setupErrors
export const workspaceRecoveryCodeErrors = workspaceI18n.tm('workspace.recoveryCodeErrors') as typeof en.workspace.recoveryCodeErrors
export const workspaceComposerText = workspaceI18n.tm('workspace.composer') as typeof en.workspace.composer
export const workspaceComposerErrors = workspaceI18n.tm('workspace.composerErrors') as typeof en.workspace.composerErrors
export const workspaceSavedText = workspaceI18n.tm('workspace.savedText') as typeof en.workspace.savedText
