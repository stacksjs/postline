export interface CraftClipboardBridge {
  readText?: () => Promise<string>
  readHTML?: () => Promise<string>
}

export function getCraftClipboard(): CraftClipboardBridge | null {
  const craft = (globalThis as { craft?: { clipboard?: CraftClipboardBridge } }).craft
  return craft?.clipboard && typeof craft.clipboard.readText === 'function'
    ? craft.clipboard
    : null
}

export function insertPlainTextIntoTextControl(
  control: HTMLTextAreaElement | HTMLInputElement,
  plainText: string,
): void {
  if (control.readOnly || control.disabled) return
  const normalized = control instanceof HTMLInputElement
    ? plainText.replace(/[\r\n]+/g, ' ')
    : plainText.replace(/\r\n?/g, '\n')
  const start = control.selectionStart ?? control.value.length
  const end = control.selectionEnd ?? start
  const maxLen = control.maxLength > 0 ? control.maxLength : Number.POSITIVE_INFINITY
  const available = Math.max(0, maxLen - (control.value.length - (end - start)))
  const clipped = available < normalized.length ? normalized.slice(0, available) : normalized
  control.setRangeText(clipped, start, end, 'end')
  control.dispatchEvent(new Event('input', { bubbles: true }))
  control.dispatchEvent(new Event('change', { bubbles: true }))
}

/**
 * Handle `Cmd+Shift+V` / `Ctrl+Shift+V` plain-text paste inside `<textarea>` or
 * text `<input>` controls when running inside `Postline.app` (`craft-runtime`).
 */
export function handleCraftPlainPasteKeydown(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'v')
    return false
  const target = event.target
  const isTextInput = target instanceof HTMLTextAreaElement
    || (target instanceof HTMLInputElement && !['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'range', 'color'].includes(target.type))
  if (!isTextInput) return false
  const clipboard = getCraftClipboard()
  if (!clipboard?.readText) return false
  event.preventDefault()
  void clipboard.readText().then((text) => {
    if (text) insertPlainTextIntoTextControl(target, text)
  }).catch(() => {})
  return true
}
