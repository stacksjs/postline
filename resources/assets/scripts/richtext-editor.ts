/** Mount the lazy long-form editor against the composer's controlled textarea. */
import { sanitize } from '@stacksjs/sanitizer'
import { parseMarkdown } from '@stacksjs/ts-md'
import { isEmptyHtml, toMarkdown } from 'ts-medium-editor'
import { mountMediumEditor } from 'ts-medium-editor/stx'
import en from '../../../locales/blog-editor/en.json'
import es from '../../../locales/blog-editor/es.json'
import { blogToolbarIcons } from '../../components/blog-toolbar-icons'

/** Seed or refresh an editor from the Markdown stored in a draft. */
function renderDraft(surface: HTMLElement, markdown: string): void {
  const html = parseMarkdown(markdown, { breaks: true, headerIds: false })
  // security-ignore: code/inner-html The Markdown renderer's output passes through the shared sanitizer.
  surface.innerHTML = sanitize(html, 'markdown').trim()
}

const toolbarLabels = {
  en: en satisfies Record<keyof typeof blogToolbarIcons, string>,
  es: es satisfies typeof en,
}

const editorCopy = {
  en: {
    label: 'Blog post body',
    placeholder: 'Write the post…',
    toolbar: 'Formatting',
    link: 'Paste or type a link',
  },
  es: {
    label: 'Texto de la entrada del blog',
    placeholder: 'Escribe el artículo…',
    toolbar: 'Formato',
    link: 'Pega o escribe un enlace',
  },
}

function toolbarButtons(root: HTMLElement) {
  const labels = toolbarLabels[root.lang === 'es' ? 'es' : 'en']
  return (Object.keys(blogToolbarIcons) as Array<keyof typeof blogToolbarIcons>).map(name => ({
    name,
    aria: labels[name],
    contentDefault: `<span class="block size-4 ${blogToolbarIcons[name]}" data-icon="${name}" aria-hidden="true"></span>`,
  }))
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
    const copy = editorCopy[root.lang === 'es' ? 'es' : 'en']
    surface.setAttribute('aria-label', field.getAttribute('aria-label') || host.dataset.editorLabel || copy.label)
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
        placeholder: { text: host.dataset.editorPlaceholder || copy.placeholder },
        anchor: { placeholderText: host.dataset.linkPlaceholder || copy.link },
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
          ariaLabel: host.dataset.toolbarLabel || copy.toolbar,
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
