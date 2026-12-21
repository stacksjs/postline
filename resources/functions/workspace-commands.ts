export interface WorkspaceCommand {
  label: string
  context?: string
  shortcut?: string
  target: HTMLElement
  run?: () => void
}

const actionSelector = 'a[href], button, summary, select, textarea, input, [contenteditable="true"], [role="button"], [role="tab"], [role="switch"], [role="menuitem"]'
const navigationSelector = '[data-postline-sidebar] a.workspace-sidebar-link'
const textFields = 'input:not([type="button"],[type="submit"],[type="reset"],[type="checkbox"],[type="radio"],[type="file"]), textarea, select, [contenteditable="true"]'

function cleanLabel(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

function labelledBy(element: HTMLElement): string {
  return (element.getAttribute('aria-labelledby') ?? '').split(/\s+/)
    .map(id => cleanLabel(element.ownerDocument.getElementById(id)?.textContent)).filter(Boolean).join(' ')
}

function commandLabel(element: HTMLElement): string {
  const explicit = cleanLabel(element.dataset.commandLabel || labelledBy(element) || element.getAttribute('aria-label'))
  if (explicit) return explicit
  if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) {
    const label = Array.from(element.labels ?? [], item => cleanLabel(item.textContent)).join(' ')
    if (label) return label
    return cleanLabel(element.getAttribute('placeholder') || element.title)
  }
  return cleanLabel(element.innerText || element.title)
}

function commandContext(element: HTMLElement): string {
  const row = element.closest<HTMLElement>('article, li, [data-command-context], [role="group"]')
  if (!row) return ''
  const context = row.dataset.commandContext || row.getAttribute('aria-label') || row.querySelector('h2, h3, h4, [data-command-title]')?.textContent
  return cleanLabel(context).slice(0, 96)
}

function actionable(element: HTMLElement): boolean {
  return !element.matches(':disabled, [aria-disabled="true"]')
    && !element.closest('[inert], [aria-hidden="true"], [data-command-dialog], [data-command-ignore]')
    && element.getClientRects().length > 0
    && element.ownerDocument.defaultView?.getComputedStyle(element).visibility === 'visible'
}

export function workspaceCommands(dialog: HTMLDialogElement, navigationOnly = false): WorkspaceCommand[] {
  const document = dialog.ownerDocument
  const navigation = Array.from(document.querySelectorAll<HTMLAnchorElement>(navigationSelector), target => ({
    label: cleanLabel(target.querySelector('.workspace-nav-label')?.textContent),
    context: dialog.dataset.commandNavigation,
    shortcut: target.getAttribute('aria-keyshortcuts') ?? undefined,
    target,
  }))
  // A palette opened above another modal can reach the controls in that
  // modal. The native dialog still prevents access to the page beneath it.
  const modal = Array.from(document.querySelectorAll<HTMLElement>('dialog:modal, [role="dialog"][aria-modal="true"]'))
    .filter(actionable).at(-1)
  if (navigationOnly) return modal ? [] : navigation

  const destinations = new Set(navigation.map(({ target }) => target.href))
  const scope = modal ?? dialog.closest<HTMLElement>('[data-postline-app]') ?? document.body
  const actions: WorkspaceCommand[] = []
  for (const target of scope.querySelectorAll<HTMLElement>(actionSelector)) {
    if (!actionable(target) || target.matches(navigationSelector)) continue
    if (target instanceof HTMLAnchorElement && destinations.has(target.href) && target.closest('[data-postline-sidebar], [data-postline-mobile-nav]')) continue
    const label = commandLabel(target)
    if (label) actions.push({ label: label.slice(0, 120), context: commandContext(target), target })
  }
  const host = document.defaultView as (Window & { craft?: { window?: unknown, notifications?: unknown } }) | null
  if (!modal && (host?.craft?.window || host?.craft?.notifications)) {
    const isSpanish = document.documentElement.lang.toLowerCase().startsWith('es')
    const permissionsTab = document.querySelector<HTMLElement>('[data-settings-item="permissions"]')
    actions.push({
      label: isSpanish ? 'Conceder permisos del sistema…' : 'Grant System Permissions…',
      context: 'macOS',
      target: dialog,
      run: () => {
        if (permissionsTab) {
          permissionsTab.focus()
          permissionsTab.click()
          return
        }
        const event = new CustomEvent('postline:open-settings', {
          cancelable: true,
          detail: { path: '/settings?pane=permissions' },
        })
        if (host.dispatchEvent(event))
          host.location.assign('/settings?pane=permissions')
      },
    })
  }
  return modal ? actions : [...navigation, ...actions]
}

export function runWorkspaceCommand(command: WorkspaceCommand): void {
  if (command.run) {
    command.run()
    return
  }
  const { target } = command
  if (!target.isConnected || target.matches(':disabled, [aria-disabled="true"]')) return
  if (target.matches(textFields)) {
    target.focus()
    if (target instanceof HTMLSelectElement && target.matches(':enabled')) {
      try { target.showPicker?.() }
      catch { /* Focus alone still opens the select from the keyboard. */ }
    }
  }
  else {
    target.focus()
    target.click()
  }
}
