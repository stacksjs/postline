/** Load optional workspace modules when the current visit needs them. */
import { runFreshSplash } from './app-splash'

runFreshSplash()

const editorUrl = new URL('/assets/scripts/richtext-editor.ts', import.meta.url)
let loaded: Promise<typeof import('./richtext-editor')> | undefined
let composer: HTMLElement | null = null
let observer: MutationObserver | undefined

export function loadDesktopAlerts(): Promise<typeof import('./desktop-alerts')> {
  const url = new URL('/assets/scripts/desktop-alerts.ts', import.meta.url)
  return import(url.href)
}

export function loadAnalyticsChart(): Promise<typeof import('./analytics-chart')> {
  const url = new URL('/assets/scripts/analytics-chart.ts', import.meta.url)
  return import(url.href)
}

export function loadXBrowserReview(): Promise<typeof import('./x-browser-review')> {
  const url = new URL('/assets/scripts/x-browser-review.ts', import.meta.url)
  return import(url.href)
}

export function loadXBrowserDelete(): Promise<typeof import('./x-browser-delete')> {
  const url = new URL('/assets/scripts/x-browser-delete.ts', import.meta.url)
  return import(url.href)
}

export function loadWorkspaceErasure(): Promise<typeof import('./workspace-erasure')> {
  const url = new URL('/assets/scripts/workspace-erasure.ts', import.meta.url)
  return import(url.href)
}

export const composerModules = {
  attachments: () => import(new URL('/assets/scripts/composer-attachments.ts', import.meta.url).href) as Promise<typeof import('./composer-attachments')>,
  languages: () => import(new URL('/assets/scripts/composer-languages.ts', import.meta.url).href) as Promise<typeof import('./composer-languages')>,
  networkOptions: () => import(new URL('/assets/scripts/composer-network-options.ts', import.meta.url).href) as Promise<typeof import('./composer-network-options')>,
  previews: () => import(new URL('/assets/scripts/composer-previews.ts', import.meta.url).href) as Promise<typeof import('./composer-previews')>,
  savedText: () => import(new URL('/assets/scripts/composer-saved-text.ts', import.meta.url).href) as Promise<typeof import('./composer-saved-text')>,
  submit: () => import(new URL('/assets/scripts/composer-submit.ts', import.meta.url).href) as Promise<typeof import('./composer-submit')>,
}

function watchComposer(): void {
  const root = document.querySelector<HTMLElement>('[data-postline-page="composer"]')
  if (root && location.hash.startsWith('#postline-share=') && !location.search) {
    const shareUrl = new URL('/assets/scripts/browser-share.ts', import.meta.url)
    void import(shareUrl.href).then(({ offerBrowserShare }) => offerBrowserShare(root)).catch(console.error)
  }

  if (root === composer) return
  observer?.disconnect()
  observer = undefined
  composer = root

  const title = root?.querySelector('[data-compose-title]')
  if (!root || !title) return
  const load = () => {
    if (root !== composer || title.classList.contains('hidden')) return
    observer?.disconnect()
    observer = undefined
    const pending = loaded ??= import(editorUrl.href)
    void pending.then(({ setupRichText }) => {
      if (root === composer && root.isConnected) setupRichText(root)
    }).catch((error) => {
      // Keep the plain editor available and retry on the next visit.
      if (loaded === pending) loaded = undefined
      console.error('The Blog editor did not load.', error)
    })
  }
  observer = new MutationObserver(load)
  observer.observe(title, { attributes: true, attributeFilter: ['class'] })
  load()
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchComposer, { once: true })
else watchComposer()

// The persistent layout stays in place across workspace navigation.
window.addEventListener('stx:load', watchComposer)
window.addEventListener('hashchange', watchComposer)
