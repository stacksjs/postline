import en from '../../../locales/browser-share/en.json'
import es from '../../../locales/browser-share/es.json'
import { takeSharedPage } from '../../functions/composer-share'
import { showNotification } from '../../functions/notification'
import { fetchWorkspaceBootstrap } from '../../functions/postline-client'

const messages = { en, es: es satisfies typeof en }

export async function offerBrowserShare(composer: HTMLElement): Promise<void> {
  // Keep the handoff in the address until authentication succeeds. A 401
  // redirects to sign-in with the same fragment.
  await fetchWorkspaceBootstrap()
  if (!composer.isConnected) return
  const page = takeSharedPage()
  if (!page) return
  const copy = messages[composer.lang === 'es' ? 'es' : 'en']

  showNotification({
    title: copy.title,
    message: page,
    tone: 'info',
    id: 'browser-share',
    dedupeMs: 0,
    action: {
      label: copy.add,
      dismiss: false,
      run: () => composer.dispatchEvent(new CustomEvent('postline:browser-share', { detail: page, bubbles: true })),
    },
  })
}
