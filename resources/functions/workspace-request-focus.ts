/** Keep keyboard focus in the same view when a retry hides or disables its button. */
export function retryWorkspaceRequest(target: HTMLElement | null | undefined, request: () => unknown): void {
  target?.focus()
  void request()
}

/** Expand a network's developer app section and focus its client ID field. */
export function focusNetworkApp(container: HTMLElement | null | undefined, provider: string): void {
  if (!container || !/^[a-z0-9-]+$/i.test(provider)) return
  const panel = container.querySelector<HTMLDetailsElement>(`details[data-network-app="${provider}"]`)
  if (!panel) return
  panel.open = true
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  const field = panel.querySelector<HTMLElement>('[data-app-client-id]')
  ;(field ?? panel.querySelector<HTMLElement>('summary'))?.focus()
}

/** Scroll to the Mac X browser session controls and focus the primary Open X action. */
export function focusXBrowserSession(container: HTMLElement | null | undefined): void {
  if (!container) return
  const section = container.querySelector<HTMLElement>('[aria-labelledby="x-browser-session-title"]')
  if (!section) return
  section.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  const target = section.querySelector<HTMLElement>('[data-x-browser-open]')
    ?? section.querySelector<HTMLElement>('[data-x-browser-sessions] button:not([disabled])')
    ?? section.querySelector<HTMLElement>('[data-x-browser-add]')
  target?.focus()
}
