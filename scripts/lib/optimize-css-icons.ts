import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ICON_BLOCK_RE = /:where\((\.i-[a-z0-9-]+)\)\{([^}]+)\}/g
const SVG_DATA_URL_RE = /^url\("data:image\/svg\+xml[^"]+"\)$/
const VAR_ICON_MASK_RE = /^var\(--stx-icon\)(?:\s*no-repeat)?$/
const SVG_COMMAND_ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }

function splitDeclarations(block: string): string[] {
  const parts: string[] = []
  let start = 0
  let quote = ''
  let parenDepth = 0
  for (let i = 0; i < block.length; i++) {
    const ch = block[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === '\'') {
      quote = ch
    }
    else if (ch === '(') {
      parenDepth++
    }
    else if (ch === ')') {
      if (parenDepth > 0) parenDepth--
    }
    else if (ch === ';' && parenDepth === 0) {
      const part = block.slice(start, i).trim()
      if (part) parts.push(part)
      start = i + 1
    }
  }
  const tail = block.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function extractStandardIconUrl(block: string): string | null {
  if (!block.includes('data:image/svg+xml')) return null
  const decls = splitDeclarations(block)
  if (decls.length < 9 || decls.length > 10) return null

  const seen = new Set<string>()
  let stxIconUrl = ''
  let webkitMask = ''
  let mask = ''

  for (const decl of decls) {
    const colon = decl.indexOf(':')
    if (colon <= 0) return null
    const prop = decl.slice(0, colon).trim().toLowerCase()
    const value = decl.slice(colon + 1).trim()
    if (seen.has(prop)) return null
    seen.add(prop)

    switch (prop) {
      case 'display':
        if (value !== 'inline-block') return null
        break
      case 'width':
      case 'height':
        if (value !== '1em') return null
        break
      case 'background-color':
        if (value.toLowerCase() !== 'currentcolor') return null
        break
      case 'vertical-align':
        if (!/^-?0?\.125em$/.test(value)) return null
        break
      case '-webkit-mask-size':
      case 'mask-size':
        if (value !== '100% 100%') return null
        break
      case '--stx-icon':
        if (!SVG_DATA_URL_RE.test(value)) return null
        stxIconUrl = value
        break
      case '-webkit-mask':
        webkitMask = value
        break
      case 'mask':
        mask = value
        break
      default:
        return null
    }
  }

  for (const required of ['display', 'width', 'height', 'background-color', 'vertical-align', '-webkit-mask-size', 'mask-size', '-webkit-mask', 'mask']) {
    if (!seen.has(required)) return null
  }

  if (stxIconUrl) {
    return VAR_ICON_MASK_RE.test(webkitMask) && VAR_ICON_MASK_RE.test(mask) ? stxIconUrl : null
  }

  const cleanWebkit = webkitMask.replace(/\s*no-repeat$/, '')
  const cleanMask = mask.replace(/\s*no-repeat$/, '')
  if (cleanWebkit !== cleanMask || !SVG_DATA_URL_RE.test(cleanWebkit)) return null
  return cleanWebkit
}

function formatScaledNumber(value: number, scale: number): string {
  const rounded = Math.round(value * scale) / scale
  if (Object.is(rounded, -0) || rounded === 0) return '0'
  const decimals = scale >= 20 ? 2 : 1
  return rounded.toFixed(decimals).replace(/\.?0+$/, '').replace(/^0\./, '.').replace(/^-0\./, '-.')
}

/**
 * Round SVG `<path d='...'>` coordinates using error-feedback against the exact
 * unrounded absolute cursor `(trueX, trueY)` so chained relative Bezier/line
 * segments never accumulate drift.
 *
 * `scale = 20` (`0.05` grid on `24×24` viewBoxes) and `scale = 10` (`0.1` grid
 * on `56×56` viewBoxes) keep every anchor and control point within `~0.03`
 * physical Retina pixels of the source outline at `16px`.
 */
export function roundSvgPathZeroDrift(pathData: string, scale = 20): string {
  const out: string[] = []
  const appendNumber = (numText: string) => {
    const prev = out[out.length - 1] ?? ''
    if (prev && !/^[a-zA-Z]$/.test(prev) && /^[\d.]/.test(numText)) {
      if (!(numText.startsWith('.') && prev.includes('.') && !/[eE]/.test(prev)))
        out.push(' ')
    }
    out.push(numText)
  }

  let index = 0
  let command = ''
  let argIndex = 0
  let trueX = 0
  let trueY = 0
  let emitX = 0
  let emitY = 0
  let startTrueX = 0
  let startTrueY = 0
  let startEmitX = 0
  let startEmitY = 0
  let tuple: number[] = []

  while (index < pathData.length) {
    while (index < pathData.length && /[\s,]/.test(pathData[index]!)) index++
    if (index >= pathData.length) break
    const char = pathData[index]!
    if (/[a-zA-Z]/.test(char)) {
      command = char
      argIndex = 0
      tuple = []
      out.push(char)
      if (char === 'Z' || char === 'z') {
        trueX = startTrueX
        trueY = startTrueY
        emitX = startEmitX
        emitY = startEmitY
      }
      index++
      continue
    }

    const upper = command.toUpperCase()
    const relative = command !== upper
    const arity = SVG_COMMAND_ARITY[upper] ?? 0
    if (upper === 'A' && (argIndex % 7 === 3 || argIndex % 7 === 4) && (char === '0' || char === '1')) {
      tuple.push(Number(char))
      argIndex++
      index++
    }
    else {
      const match = pathData.slice(index).match(/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?/i)
      if (!match) return pathData
      tuple.push(Number(match[0]))
      index += match[0].length
      argIndex++
    }

    if (arity > 0 && tuple.length === arity) {
      if (upper === 'M' || upper === 'L' || upper === 'T') {
        const tx = relative ? trueX + tuple[0]! : tuple[0]!
        const ty = relative ? trueY + tuple[1]! : tuple[1]!
        const rx = Math.round(tx * scale) / scale
        const ry = Math.round(ty * scale) / scale
        appendNumber(formatScaledNumber(relative ? rx - emitX : rx, scale))
        appendNumber(formatScaledNumber(relative ? ry - emitY : ry, scale))
        trueX = tx
        trueY = ty
        emitX = rx
        emitY = ry
        if (upper === 'M') {
          startTrueX = tx
          startTrueY = ty
          startEmitX = rx
          startEmitY = ry
          command = relative ? 'l' : 'L'
        }
      }
      else if (upper === 'H') {
        const tx = relative ? trueX + tuple[0]! : tuple[0]!
        const rx = Math.round(tx * scale) / scale
        appendNumber(formatScaledNumber(relative ? rx - emitX : rx, scale))
        trueX = tx
        emitX = rx
      }
      else if (upper === 'V') {
        const ty = relative ? trueY + tuple[0]! : tuple[0]!
        const ry = Math.round(ty * scale) / scale
        appendNumber(formatScaledNumber(relative ? ry - emitY : ry, scale))
        trueY = ty
        emitY = ry
      }
      else if (upper === 'C') {
        for (let k = 0; k < 6; k += 2) {
          const tx = relative ? trueX + tuple[k]! : tuple[k]!
          const ty = relative ? trueY + tuple[k + 1]! : tuple[k + 1]!
          const rx = Math.round(tx * scale) / scale
          const ry = Math.round(ty * scale) / scale
          appendNumber(formatScaledNumber(relative ? rx - emitX : rx, scale))
          appendNumber(formatScaledNumber(relative ? ry - emitY : ry, scale))
          if (k === 4) {
            trueX = tx
            trueY = ty
            emitX = rx
            emitY = ry
          }
        }
      }
      else if (upper === 'S' || upper === 'Q') {
        for (let k = 0; k < 4; k += 2) {
          const tx = relative ? trueX + tuple[k]! : tuple[k]!
          const ty = relative ? trueY + tuple[k + 1]! : tuple[k + 1]!
          const rx = Math.round(tx * scale) / scale
          const ry = Math.round(ty * scale) / scale
          appendNumber(formatScaledNumber(relative ? rx - emitX : rx, scale))
          appendNumber(formatScaledNumber(relative ? ry - emitY : ry, scale))
          if (k === 2) {
            trueX = tx
            trueY = ty
            emitX = rx
            emitY = ry
          }
        }
      }
      else if (upper === 'A') {
        appendNumber(formatScaledNumber(tuple[0]!, scale))
        appendNumber(formatScaledNumber(tuple[1]!, scale))
        appendNumber(formatScaledNumber(tuple[2]!, scale))
        appendNumber(String(tuple[3]!))
        appendNumber(String(tuple[4]!))
        const tx = relative ? trueX + tuple[5]! : tuple[5]!
        const ty = relative ? trueY + tuple[6]! : tuple[6]!
        const rx = Math.round(tx * scale) / scale
        const ry = Math.round(ty * scale) / scale
        appendNumber(formatScaledNumber(relative ? rx - emitX : rx, scale))
        appendNumber(formatScaledNumber(relative ? ry - emitY : ry, scale))
        trueX = tx
        trueY = ty
        emitX = rx
        emitY = ry
      }
      tuple = []
    }
  }

  return out.join('')
}

function compactIconSvgUrl(urlExpression: string): string {
  const viewBoxMatch = urlExpression.match(/viewBox='0 0 (\d+) (\d+)'/)
  const scale = viewBoxMatch && Number(viewBoxMatch[1]) >= 48 ? 10 : 20
  return urlExpression
    .replace(/ width='(\d+)' height='\1'/g, '')
    .replace(/\bd='([^']+)'/g, (_match, pathData: string) => `d='${roundSvgPathZeroDrift(pathData, scale)}'`)
}

/**
 * Deduplicate repeated `-webkit-mask` / `mask` SVG data URLs across Iconify
 * utility rules into a single `--stx-icon` custom property per icon and one
 * shared `center/contain` mask rule.
 *
 * All `:where(.i-...)` rules have zero specificity, so placing the sorted icon
 * block at the end of the stylesheet preserves cascade order while preventing
 * high-entropy SVG path data from flushing gzip's 32 KiB sliding window
 * across regular CSS rules.
 */
export function optimizeCssIcons(css: string): string {
  const icons = new Map<string, string>()
  const rewritten = css.replace(ICON_BLOCK_RE, (match, selector: string, body: string) => {
    const urlExpression = extractStandardIconUrl(body)
    if (!urlExpression) return match
    icons.set(selector, compactIconSvgUrl(urlExpression))
    return ''
  })
  if (!icons.size) return css
  const entries = [...icons.entries()].sort(([a], [b]) => a.localeCompare(b))
  const sharedRule = `:where(${entries.map(([selector]) => selector).join(',')}){display:inline-block;-webkit-mask:var(--stx-icon) no-repeat center/contain;mask:var(--stx-icon) no-repeat center/contain;vertical-align:-.125em;background-color:currentColor;width:1em;height:1em}`
  const iconVars = entries.map(([selector, urlExpression]) => `:where(${selector}){--stx-icon:${urlExpression}}`).join('')
  return `${rewritten}${sharedRule}${iconVars}`
}

function walkFiles(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(full))
    else files.push(full)
  }
  return files
}

export function optimizeBuiltCssDirectory(distDir: string): number {
  const stxDir = join(distDir, '_stx')
  if (!existsSync(stxDir)) return 0
  const renamed = new Map<string, string>()
  let updated = 0
  for (const entry of readdirSync(stxDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.css')) continue
    const filePath = join(stxDir, entry.name)
    const original = readFileSync(filePath, 'utf8')
    const optimized = optimizeCssIcons(original)
    if (optimized === original) continue

    const hashMatch = entry.name.match(/^(.*\.)([0-9a-f]{8,16})(\.css)$/)
    if (hashMatch) {
      const digest = createHash('sha256').update(optimized).digest('hex').slice(0, hashMatch[2]!.length)
      const nextName = `${hashMatch[1]}${digest}${hashMatch[3]}`
      writeFileSync(join(stxDir, nextName), optimized)
      if (nextName !== entry.name) {
        rmSync(filePath, { force: true })
        renamed.set(`/_stx/${entry.name}`, `/_stx/${nextName}`)
      }
    }
    else {
      writeFileSync(filePath, optimized)
    }
    updated++
  }

  if (renamed.size > 0) {
    for (const file of walkFiles(distDir)) {
      if (!/\.(?:html|js|json|css)$/.test(file)) continue
      const contents = readFileSync(file, 'utf8')
      let next = contents
      for (const [oldHref, newHref] of renamed)
        next = next.replaceAll(oldHref, newHref)
      if (next !== contents)
        writeFileSync(file, next)
    }
  }
  return updated
}
