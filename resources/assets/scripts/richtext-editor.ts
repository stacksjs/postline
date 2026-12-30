/** Mount the lazy long-form editor against the composer's controlled textarea. */
import type { WysiwygEditorInstance, WysiwygExtension } from 'ts-wysiwyg/wysiwyg'
import { mountWysiwyg } from 'ts-wysiwyg/stx'
import {
  BLOG_FONT_FAMILIES,
  BLOG_FONT_SIZES,
  DEFAULT_BLOG_FONT_FAMILY,
  DEFAULT_BLOG_FONT_SIZE,
} from '../../../app/Support/Social/blog-markdown'
import en from '../../../locales/blog-editor/en.json'
import es from '../../../locales/blog-editor/es.json'
import { blogToolbarIcons } from '../../components/blog-toolbar-icons'
import {
  getCraftClipboard,
  insertBlocksIntoEditor,
  isSingleHttpUrl,
  parseClipboardArticle,
  plainTextToParagraphBlocks,
  sanitizeLinkHref,
} from './lib/article-paste'

const toolbarLabels = {
  en: en satisfies Record<keyof typeof blogToolbarIcons, string>,
  es: es satisfies typeof en,
}

const editorCopy = {
  en: {
    label: 'Blog post body',
    placeholder: 'Write the post…',
    toolbar: 'Formatting',
    fontFamily: 'Font family',
    fontSize: 'Font size',
    decreaseFontSize: 'Decrease font size',
    increaseFontSize: 'Increase font size',
    pastePlain: 'Paste plain',
    pastePlainHint: 'Switch pasted content to plain text (⇧⌘V)',
    pasteFormatted: 'Keep formatting',
    pasteFormattedHint: 'Restore formatted article paste (⌘V)',
  },
  es: {
    label: 'Texto de la entrada del blog',
    placeholder: 'Escribe el artículo…',
    toolbar: 'Formato',
    fontFamily: 'Tipo de letra',
    fontSize: 'Tamaño de letra',
    decreaseFontSize: 'Reducir tamaño de letra',
    increaseFontSize: 'Aumentar tamaño de letra',
    pastePlain: 'Pegar sin formato',
    pastePlainHint: 'Convertir el texto pegado a texto sin formato (⇧⌘V)',
    pasteFormatted: 'Mantener formato',
    pasteFormattedHint: 'Restaurar el formato del artículo pegado (⌘V)',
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

interface LastPasteState {
  beforeTitle: string
  formattedTitle: string
  formattedBlocks: HTMLElement[]
  plainBlocks: HTMLElement[]
  currentMode: 'formatted' | 'plain'
}

function setInputValue(input: HTMLInputElement, nextValue: string): void {
  if (input.value === nextValue) return
  input.value = nextValue
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function createArticlePasteExtension(
  titleInput: HTMLInputElement,
  locale: 'en' | 'es',
): {
  extension: WysiwygExtension
  attachToggleButton: (toolbarEl: HTMLElement | null) => void
  hideToggle: () => void
} {
  const copy = editorCopy[locale]
  let shiftPasteUntil = 0
  let toggleBtn: HTMLButtonElement | null = null
  let lastPaste: LastPasteState | null = null
  let activeEditor: WysiwygEditorInstance | null = null
  let applyingPasteSwap = false

  function hideToggle(): void {
    lastPaste = null
    if (toggleBtn) toggleBtn.hidden = true
  }

  function syncToggleButton(): void {
    if (!toggleBtn) return
    if (!lastPaste) {
      toggleBtn.hidden = true
      return
    }
    const toPlain = lastPaste.currentMode === 'formatted'
    const label = toPlain ? copy.pastePlain : copy.pasteFormatted
    const hint = toPlain ? copy.pastePlainHint : copy.pasteFormattedHint
    toggleBtn.textContent = label
    toggleBtn.title = hint
    toggleBtn.setAttribute('aria-label', `${label}: ${hint}`)
    toggleBtn.hidden = false
  }

  function runArticlePaste(
    editor: WysiwygEditorInstance,
    rawHtml: string,
    rawPlain: string,
    forcePlainText: boolean,
  ): void {
    const doc = editor.surface.ownerDocument
    const wasEmpty = editor.isEmpty()
    const beforeTitle = titleInput.value
    const richParsed = parseClipboardArticle(rawHtml, rawPlain, doc, { forcePlainText: false })
    const plainBlocks = plainTextToParagraphBlocks(rawPlain, doc)
    const sliceCount = richParsed.titleSliceCount ?? 1
    const canExtractTitle = wasEmpty && !beforeTitle.trim() && Boolean(richParsed.extractedTitle) && richParsed.blocks.length > sliceCount
    const formattedBlocks = canExtractTitle ? richParsed.blocks.slice(sliceCount) : richParsed.blocks
    const formattedTitle = canExtractTitle && richParsed.extractedTitle ? richParsed.extractedTitle : beforeTitle

    applyingPasteSwap = true
    try {
      if (forcePlainText) {
        insertBlocksIntoEditor(editor, plainBlocks)
      }
      else {
        if (canExtractTitle && richParsed.extractedTitle)
          setInputValue(titleInput, richParsed.extractedTitle)
        insertBlocksIntoEditor(editor, formattedBlocks)
      }

      if (richParsed.hasFormatting && plainBlocks.length > 0 && formattedBlocks.length > 0) {
        lastPaste = {
          beforeTitle,
          formattedTitle,
          formattedBlocks,
          plainBlocks,
          currentMode: forcePlainText ? 'plain' : 'formatted',
        }
        syncToggleButton()
      }
      else {
        hideToggle()
      }
    }
    finally {
      applyingPasteSwap = false
    }
  }

  function toggleLastPasteMode(): void {
    if (!lastPaste || !activeEditor) return
    applyingPasteSwap = true
    try {
      activeEditor.undo()
      if (lastPaste.currentMode === 'formatted') {
        setInputValue(titleInput, lastPaste.beforeTitle)
        insertBlocksIntoEditor(activeEditor, lastPaste.plainBlocks)
        lastPaste.currentMode = 'plain'
      }
      else {
        setInputValue(titleInput, lastPaste.formattedTitle)
        insertBlocksIntoEditor(activeEditor, lastPaste.formattedBlocks)
        lastPaste.currentMode = 'formatted'
      }
      syncToggleButton()
      activeEditor.focus()
    }
    finally {
      applyingPasteSwap = false
    }
  }

  const extension: WysiwygExtension = {
    name: 'postline-article-paste',
    onInit(editor) {
      activeEditor = editor
    },
    onInput() {
      if (!applyingPasteSwap) hideToggle()
    },
    onKeyDown(event, editor) {
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      // Underline has no Markdown spelling, so swallow Cmd/Ctrl+U.
      if (mod && !event.shiftKey && !event.altKey && key === 'u') {
        event.preventDefault()
        return true
      }
      // Cmd+Shift+V / Ctrl+Shift+V: plain-text paste in both web browsers and Postline.app.
      if (mod && event.shiftKey && !event.altKey && key === 'v') {
        shiftPasteUntil = Date.now() + 300
        const craftClipboard = getCraftClipboard()
        if (craftClipboard?.readText) {
          event.preventDefault()
          void Promise.all([
            craftClipboard.readText(),
            craftClipboard.readHTML ? craftClipboard.readHTML().catch(() => '') : Promise.resolve(''),
          ]).then(([plain, html]) => {
            if (plain || html)
              runArticlePaste(editor, html || '', plain || '', true)
          }).catch(() => {})
          return true
        }
      }
      return false
    },
    onPaste(event, editor) {
      const clipboard = event.clipboardData
      if (!clipboard) return false
      const rawPlain = clipboard.getData('text/plain') || ''
      const rawHtml = clipboard.getData('text/html') || ''
      // Let pure file/image pastes bubble to composer.stx's attachment handler.
      if (!rawPlain && !rawHtml) return false

      const forcePlain = Date.now() <= shiftPasteUntil || (!rawHtml && !rawPlain)
      shiftPasteUntil = 0
      event.preventDefault()

      // Pasting a single URL onto highlighted text turns that selection into a link.
      if (!forcePlain && rawPlain && isSingleHttpUrl(rawPlain) && !editor.getFormatState().isCollapsed) {
        const href = sanitizeLinkHref(rawPlain)
        if (href) {
          hideToggle()
          editor.setLink(href, true)
          return true
        }
      }

      runArticlePaste(editor, rawHtml, rawPlain, forcePlain)
      return true
    },
    onDestroy() {
      hideToggle()
      activeEditor = null
    },
  }

  function attachToggleButton(toolbarEl: HTMLElement | null): void {
    if (!toolbarEl) return
    const btn = toolbarEl.ownerDocument.createElement('button')
    btn.type = 'button'
    btn.hidden = true
    btn.setAttribute('data-paste-format-toggle', '')
    btn.className = 'ml-auto px-2 h-7 font-medium text-muted text-xs hover:text-ink bg-panel border border-line rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus cursor-pointer'
    btn.addEventListener('mousedown', event => event.preventDefault())
    btn.addEventListener('click', toggleLastPasteMode)
    toolbarEl.appendChild(btn)
    toggleBtn = btn
  }

  return { extension, attachToggleButton, hideToggle }
}

function decorateToolbar(toolbarEl: HTMLElement | null): void {
  if (!toolbarEl) return
  toolbarEl.setAttribute('data-richtext-toolbar', '')

  for (const [action, iconKey] of Object.entries(ACTION_TO_ICON_KEY)) {
    const btn = toolbarEl.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)
    if (!btn) continue
    // security-ignore: code/inner-html Static icon class from blogToolbarIcons map.
    btn.innerHTML = `<span class="block size-4 ${blogToolbarIcons[iconKey]}" data-icon="${iconKey}" aria-hidden="true"></span>`
  }

  toolbarEl.querySelector<HTMLElement>('[data-fontsize-group]')
    ?.classList.add('inline-flex', 'items-center', 'gap-0.5', 'px-1')
  toolbarEl.querySelector<HTMLElement>('.wysiwyg-popover')
    ?.classList.add('flex', 'items-center', 'gap-1.5', 'p-1.5', 'bg-panel', 'border', 'border-line', 'rounded-lg', 'absolute', 'left-0', 'top-full', 'mt-1.5', 'z-30')
  toolbarEl.querySelector<HTMLSelectElement>('[data-fontfamily-select]')
    ?.classList.add('h-8', 'px-2', 'text-xs', 'text-ink', 'bg-panel', 'border', 'border-line', 'rounded-lg', 'cursor-pointer')
  toolbarEl.querySelector<HTMLSelectElement>('[data-fontsize-select]')
    ?.classList.add('h-8', 'px-2', 'font-mono', 'text-xs', 'text-ink', 'bg-panel', 'border', 'border-line', 'rounded-lg', 'cursor-pointer')
}

const boundComposers = new WeakSet<HTMLElement>()

export function setupRichText(root: HTMLElement): void {
  if (boundComposers.has(root)) return
  const posts = root.querySelector('[data-composer-posts]')
  const title = root.querySelector<HTMLInputElement>('[data-compose-title]')
  if (!posts || !title) return
  boundComposers.add(root)
  const titleField = title

  let mountedField: HTMLTextAreaElement | null = null
  let unmount = () => {}

  function mount(field: HTMLTextAreaElement, host: HTMLElement): void {
    const locale = root.lang === 'es' ? 'es' : 'en'
    const copy = editorCopy[locale]
    const labels = toolbarLabels[locale]
    host.replaceChildren()
    host.classList.remove('hidden')
    field.classList.add('hidden')
    mountedField = field

    const pasteFeature = createArticlePasteExtension(titleField, locale)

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
      fontFamilies: BLOG_FONT_FAMILIES,
      defaultFontFamily: DEFAULT_BLOG_FONT_FAMILY,
      markdownFontFamilies: true,
      toolbar: ['bold', 'italic', 'fontFamily', 'fontSize', 'link', 'h2', 'h3', 'blockquote', 'bulletList', 'orderedList'],
      labels: {
        toolbar: host.dataset.toolbarLabel || copy.toolbar,
        buttons: {
          bold: labels.bold,
          italic: labels.italic,
          link: labels.anchor,
          h2: labels.h2,
          h3: labels.h3,
          blockquote: labels.quote,
          bulletList: labels.unorderedlist,
          orderedList: labels.orderedlist,
        },
        fontFamily: {
          label: copy.fontFamily,
        },
        fontSize: {
          label: copy.fontSize,
          decrease: copy.decreaseFontSize,
          increase: copy.increaseFontSize,
        },
      },
      extensions: [pasteFeature.extension],
    })

    mounted.editor.surface.classList.add('relative', 'min-h-36', 'text-lg', 'leading-relaxed', 'outline-none')
    mounted.editor.surface.setAttribute('data-focus-outline', '')
    decorateToolbar(mounted.editor.toolbarElement)
    pasteFeature.attachToggleButton(mounted.editor.toolbarElement)

    function updateFromModel(event: Event): void {
      const value: unknown = (event as CustomEvent).detail
      if (typeof value !== 'string') return
      if (mounted.editor.getValue('markdown') === value) return
      pasteFeature.hideToggle()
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
    if (titleField.classList.contains('hidden')) {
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
  observer.observe(titleField, { attributes: true, attributeFilter: ['class'] })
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
