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
