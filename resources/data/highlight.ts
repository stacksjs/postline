/**
 * Server-side TypeScript, CLI, and unified diff syntax highlighter for the
 * marketing landing page.
 *
 * Pre-tokenizes every code block, shell command, and diff hunk inside
 * `<script server>` so highlighted markup ships complete in HTML with zero
 * client runtime overhead and zero layout shift.
 */

/** Escape HTML special characters before matching syntax tokens. */
export function escapeHtml(code: string): string {
  return code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const KEYWORDS = [
  'import', 'export', 'default', 'from', 'as', 'const', 'let', 'var', 'return',
  'async', 'await', 'function', 'new', 'if', 'else', 'for', 'of', 'in', 'class',
  'interface', 'type', 'extends', 'implements', 'throw', 'try', 'catch', 'typeof',
]

const TOKEN = new RegExp([
  '(\\/\\/[^\\n]*|(?:^|\\n)[ \\t]*#[^\\n]*)',
  '(\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*"|`(?:[^`\\\\]|\\\\.)*`)',
  `\\b(${KEYWORDS.join('|')})\\b`,
  '\\b(true|false|null|undefined)\\b',
  '\\b([A-Za-z_$][\\w$]*)(?=\\s*\\()',
  '\\b([A-Za-z_$][\\w$]*)(?=\\s*:)',
].join('|'), 'g')

export function highlight(code: string): string {
  return escapeHtml(code).replace(
    TOKEN,
    (match, comment, string, keyword, literal, call, prop) => {
      if (comment)
        return `<span class="tok-com">${comment}</span>`
      if (string)
        return `<span class="tok-str">${string}</span>`
      if (keyword)
        return `<span class="tok-key">${keyword}</span>`
      if (literal)
        return `<span class="tok-bool">${literal}</span>`
      if (call)
        return `<span class="tok-fn">${call}</span>`
      if (prop)
        return `<span class="tok-prop">${prop}</span>`
      return match
    },
  )
}

const CLI_TOKEN = new RegExp([
  '(\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*")',
  '(https?:\\/\\/[^\\s]+)',
  '(&amp;&amp;|\\|\\||\\|)',
  '(--?[a-zA-Z0-9][a-zA-Z0-9-]*(?:=[^\\s]+)?)',
  '(?:\\.\\/)?\\b(postline|buddy|bootstrap|bun|docker|curl|bash|git|sqlite3)\\b',
  '\\b([a-z]+:[a-z0-9:-]+)\\b',
].join('|'), 'g')

/**
 * Highlights shell, Buddy, Docker, and Postline CLI commands for interactive
 * terminal blocks. Escapes HTML first so arbitrary command text stays safe.
 */
export function highlightCli(command: string): string {
  const highlighted = escapeHtml(command).replace(
    CLI_TOKEN,
    (match, string, url, op, flag, bin, subcmd) => {
      if (string)
        return `<span class="tok-str">${string}</span>`
      if (url)
        return `<span class="tok-str">${url}</span>`
      if (op)
        return `<span class="tok-op">${op}</span>`
      if (flag)
        return `<span class="tok-flag">${flag}</span>`
      if (bin)
        return `<span class="tok-cmd">${match}</span>`
      if (subcmd)
        return `<span class="tok-fn">${subcmd}</span>`
      return match
    },
  )
  // Preserve inter-token spaces across HTML minification (`</span> <span` -> `</span>&nbsp;<span`).
  return highlighted.replace(/<\/span> <span/g, '</span>&nbsp;<span')
}

export interface DiffLine {
  line: number
  kind: 'ctx' | 'add' | 'del'
  code: string
}

/**
 * Renders a unified diff hunk with monospace line numbers, +/- gutter markers,
 * and syntax-highlighted TypeScript inside every row.
 */
export function highlightDiff(lines: DiffLine[]): string {
  return lines
    .map((entry) => {
      const sign = entry.kind === 'add' ? '+' : entry.kind === 'del' ? '-' : ' '
      return `<span class="diff-row diff-row--${entry.kind}"><span class="diff-num">${entry.line}</span><span class="diff-sign">${sign}</span><span class="diff-code">${highlight(entry.code)}</span></span>`
    })
    .join('\n')
}
