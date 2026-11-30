/** Mount the lazy long-form editor against the composer's controlled textarea. */
import { sanitize } from '@stacksjs/sanitizer'
import { marked } from 'marked'
import { isEmptyHtml, toMarkdown } from 'ts-medium-editor'
import { mountMediumEditor } from 'ts-medium-editor/stx'
import { safeMarkdown } from '../../../app/Support/Social/safe-markdown'

/** Seed or refresh an editor from the Markdown stored in a draft. */
function renderDraft(surface: HTMLElement, markdown: string): void {
  const html = marked.parse(safeMarkdown(markdown), { async: false, breaks: true })
  // security-ignore: code/inner-html The Markdown renderer's output passes through the shared sanitizer.
  surface.innerHTML = sanitize(html, 'markdown').trim()
}

/** The toolbar, in order. Each of these survives the trip to Markdown and back. */
const TOOLBAR = ['bold', 'italic', 'anchor', 'h2', 'h3', 'quote', 'unorderedlist', 'orderedlist'] as const

/**
 * Each toolbar button's icon and translated name, from the hidden set the
 * composer renders (`[data-richtext-icons]`). The icons live in the template
 * because the CSS engine generates an icon class only where it reads one
 * there. A button with no entry keeps the editor's own label.
 */
function toolbarButtons(root: ParentNode): Array<string | { name: string, aria: string, contentDefault: string }> {
  const icons = root.querySelector<HTMLElement>('[data-richtext-icons]')
  return TOOLBAR.map((name) => {
    const icon = icons?.querySelector<HTMLElement>(`[data-icon="${name}"]`)
    if (!icon) return name
    return { name, aria: icon.dataset.label || name, contentDefault: icon.outerHTML }
  })
}

const boundComposers = new WeakSet<HTMLElement>()

export function setupRichText(root: HTMLElement): void {
  if (boundComposers.has(root)) return
  const posts = root.querySelector('[data-composer-posts]')
  const title = root.querySelector('[data-compose-title]')
  if (!posts || !title) return
  boundComposers.add(root)

  let mountedField: HTMLTextAreaElement | null = null
  let unmount = () => {}

  function mount(field: HTMLTextAreaElement, host: HTMLElement): void {
    const hadFocus = field.ownerDocument.activeElement === field
    const surface = document.createElement('div')
    surface.className = 'min-h-36 w-full leading-relaxed text-[18px] text-ink outline-none medium-editor-element'
    surface.setAttribute('role', 'textbox')
    surface.setAttribute('aria-multiline', 'true')
    surface.setAttribute('aria-label', field.getAttribute('aria-label') || host.dataset.editorLabel || '')
    surface.setAttribute('data-focus-outline', '')
    renderDraft(surface, field.value)
    // The toolbar sits in its own bar above the writing and never hides. A
    // toolbar that appears only on a selection leaves nothing on screen to
    // tell this editor from a plain text box.
    const bar = document.createElement('div')
    bar.setAttribute('data-richtext-toolbar', '')
    host.replaceChildren(bar, surface)
    host.classList.remove('hidden')
    field.classList.add('hidden')
    mountedField = field

    let applyingModel = false
    const teardown = mountMediumEditor({
      element: surface,
      storageKey: false,
      editorOptions: {
        placeholder: { text: host.dataset.editorPlaceholder },
        anchor: { placeholderText: host.dataset.linkPlaceholder },
        // Underline has no Markdown spelling, so the browser's own Cmd+U would
        // add one that disappears on the next save. The chord is swallowed.
        keyboardCommands: {
          commands: [
            { command: 'bold', key: 'b', meta: true },
            { command: 'italic', key: 'i', meta: true },
            { command: false, key: 'u', meta: true },
          ],
        },
        toolbar: {
          static: true,
          relativeContainer: bar,
          updateOnEmptySelection: true,
          ariaLabel: host.dataset.toolbarLabel,
          buttons: toolbarButtons(root),
        },
      },
      onChange(html: string) {
        if (applyingModel || field.readOnly) return
        field.value = isEmptyHtml(html) ? '' : toMarkdown(html)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      },
    })

    function updateFromModel(event: Event): void {
      const value: unknown = (event as CustomEvent).detail
      if (typeof value !== 'string') return
      applyingModel = true
      try { renderDraft(surface, value) }
      finally { applyingModel = false }
    }

    function focus(event: Event): void {
      event.preventDefault()
      surface.focus()
    }

    const updateReadonly = () => {
      surface.setAttribute('contenteditable', String(!field.readOnly))
      surface.setAttribute('aria-readonly', String(field.readOnly))
    }
    const readOnly = new MutationObserver(updateReadonly)
    readOnly.observe(field, { attributes: true, attributeFilter: ['readonly'] })
    updateReadonly()
    if (hadFocus) surface.focus()
    field.addEventListener('postline:composer-text', updateFromModel)
    field.addEventListener('postline:composer-focus', focus)
    unmount = () => {
      readOnly.disconnect()
      field.removeEventListener('postline:composer-text', updateFromModel)
      field.removeEventListener('postline:composer-focus', focus)
      teardown()
      host.replaceChildren()
      host.classList.add('hidden')
      field.classList.remove('hidden')
      mountedField = null
      unmount = () => {}
    }
  }

  const sync = (): void => {
    if (title.classList.contains('hidden')) {
      unmount()
      return
    }
    const host = posts.querySelector<HTMLElement>('[data-richtext-host]')
    const field = host?.closest('[data-composer-post]')?.querySelector<HTMLTextAreaElement>('[data-bluesky-text]')
    if (!host || !field || field === mountedField) return
    unmount()
    mount(field, host)
  }

  const observer = new MutationObserver(sync)
  observer.observe(title, { attributes: true, attributeFilter: ['class'] })
  observer.observe(posts, { childList: true, subtree: true })
  const disposeAfterNavigation = (): void => {
    if (root.isConnected) return
    observer.disconnect()
    unmount()
    window.removeEventListener('stx:load', disposeAfterNavigation)
  }
  window.addEventListener('stx:load', disposeAfterNavigation)
  sync()
}
