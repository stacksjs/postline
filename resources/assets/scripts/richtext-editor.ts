/** Mount the lazy long-form editor against the composer's controlled textarea. */
import type { WysiwygExtension } from 'ts-wysiwyg/wysiwyg'
import { mountWysiwyg } from 'ts-wysiwyg/stx'
import { BLOG_FONT_SIZES, DEFAULT_BLOG_FONT_SIZE } from '../../../app/Support/Social/blog-markdown'
import en from '../../../locales/blog-editor/en.json'
import es from '../../../locales/blog-editor/es.json'
import { blogToolbarIcons } from '../../components/blog-toolbar-icons'

const toolbarLabels = {
  en: en satisfies Record<keyof typeof blogToolbarIcons, string>,
  es: es satisfies typeof en,
}

const editorCopy = {
  en: {
    label: 'Blog post body',
    placeholder: 'Write the post…',
    toolbar: 'Formatting',
    fontSize: 'Font size',
    decreaseFontSize: 'Decrease font size',
    increaseFontSize: 'Increase font size',
  },
  es: {
    label: 'Texto de la entrada del blog',
    placeholder: 'Escribe el artículo…',
    toolbar: 'Formato',
    fontSize: 'Tamaño de letra',
    decreaseFontSize: 'Reducir tamaño de letra',
    increaseFontSize: 'Aumentar tamaño de letra',
  },
}

const ACTION_TO_ICON_KEY: Record<string, keyof typeof blogToolbarIcons> = {
  bold: 'bold',
  italic: 'italic',
  link: 'anchor',
  h2: 'h2',
  h3: 'h3',
  blockquote: 'quote',
  bulletList: 'unorderedlist',
  orderedList: 'orderedlist',
}

// Underline has no Markdown spelling, so swallow Cmd/Ctrl+U rather than
// producing formatting that disappears on the next Markdown save.
const swallowUnderlineExtension: WysiwygExtension = {
  name: 'postline-swallow-underline',
  onKeyDown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'u') {
      event.preventDefault()
      return true
    }
    return false
  },
}

function decorateToolbar(root: HTMLElement, toolbarEl: HTMLElement | null): void {
  if (!toolbarEl) return
  toolbarEl.setAttribute('data-richtext-toolbar', '')
  const locale = root.lang === 'es' ? 'es' : 'en'
  const labels = toolbarLabels[locale]
  const copy = editorCopy[locale]

  for (const [action, iconKey] of Object.entries(ACTION_TO_ICON_KEY)) {
    const btn = toolbarEl.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)
    if (!btn) continue
    const label = labels[iconKey]
    btn.setAttribute('aria-label', label)
    btn.title = label
    // security-ignore: code/inner-html Static icon class from blogToolbarIcons map.
    btn.innerHTML = `<span class="block size-4 ${blogToolbarIcons[iconKey]}" data-icon="${iconKey}" aria-hidden="true"></span>`
  }

  const sizeGroup = toolbarEl.querySelector<HTMLElement>('[data-fontsize-group]')
  sizeGroup?.classList.add('inline-flex', 'items-center', 'gap-0.5', 'px-1')
  const popover = toolbarEl.querySelector<HTMLElement>('.wysiwyg-popover')
  popover?.classList.add('flex', 'items-center', 'gap-1.5', 'p-1.5', 'bg-panel', 'border', 'border-line', 'rounded-lg', 'absolute', 'left-0', 'top-full', 'mt-1.5', 'z-30')

  const decBtn = toolbarEl.querySelector<HTMLButtonElement>('[data-fontsize-step="-1"]')
  if (decBtn) {
    decBtn.setAttribute('aria-label', copy.decreaseFontSize)
    decBtn.title = copy.decreaseFontSize
  }
  const incBtn = toolbarEl.querySelector<HTMLButtonElement>('[data-fontsize-step="1"]')
  if (incBtn) {
    incBtn.setAttribute('aria-label', copy.increaseFontSize)
    incBtn.title = copy.increaseFontSize
  }
  const sizeSelect = toolbarEl.querySelector<HTMLSelectElement>('[data-fontsize-select]')
  if (sizeSelect) {
    sizeSelect.classList.add('h-7', 'px-1.5', 'font-mono', 'text-xs', 'text-ink', 'bg-panel', 'border', 'border-line', 'rounded-md', 'cursor-pointer')
    sizeSelect.setAttribute('aria-label', copy.fontSize)
    sizeSelect.title = copy.fontSize
  }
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
    const copy = editorCopy[root.lang === 'es' ? 'es' : 'en']
    host.replaceChildren()
    host.classList.remove('hidden')
    field.classList.add('hidden')
    mountedField = field

    const mounted = mountWysiwyg({
      element: host,
      textarea: field,
      mode: 'toolbar',
      format: 'markdown',
      inlineStyles: false,
      storageKey: false,
      modelEvent: false,
      ariaLabel: field.getAttribute('aria-label') || host.dataset.editorLabel || copy.label,
      toolbarAriaLabel: host.dataset.toolbarLabel || copy.toolbar,
      placeholder: host.dataset.editorPlaceholder || copy.placeholder,
      fontSizes: BLOG_FONT_SIZES,
      defaultFontSize: DEFAULT_BLOG_FONT_SIZE,
      markdownFontSizes: true,
      toolbar: ['bold', 'italic', 'fontSize', 'link', 'h2', 'h3', 'blockquote', 'bulletList', 'orderedList'],
      extensions: [swallowUnderlineExtension],
    })

    mounted.editor.surface.classList.add('relative', 'min-h-36', 'text-lg', 'leading-relaxed', 'outline-none')
    mounted.editor.surface.setAttribute('data-focus-outline', '')
    decorateToolbar(root, mounted.editor.toolbarElement)

    function updateFromModel(event: Event): void {
      const value: unknown = (event as CustomEvent).detail
      if (typeof value !== 'string') return
      mounted.editor.setValue(value, 'markdown')
    }

    function focus(event: Event): void {
      event.preventDefault()
      mounted.editor.focus()
    }

    field.addEventListener('postline:composer-text', updateFromModel)
    field.addEventListener('postline:composer-focus', focus)

    unmount = () => {
      field.removeEventListener('postline:composer-text', updateFromModel)
      field.removeEventListener('postline:composer-focus', focus)
      mounted.teardown()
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
