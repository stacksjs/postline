import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

export const WORKSPACE_LANGUAGE_ASSET = 'postline-workspace-language.txt'

function bundledLanguageFile(): string | undefined {
  const execDir = dirname(process.execPath)
  const candidates = [
    process.env.POSTLINE_WEB_ROOT ? join(process.env.POSTLINE_WEB_ROOT, WORKSPACE_LANGUAGE_ASSET) : '',
    resolve(execDir, '..', 'Resources', 'web', WORKSPACE_LANGUAGE_ASSET),
    resolve(execDir, 'resources', 'web', WORKSPACE_LANGUAGE_ASSET),
  ].filter(Boolean)
  return candidates.find(candidate => existsSync(candidate))
}

/** Use the language shipped with the compiled views, including after a Finder launch. */
export async function loadBundledWorkspaceLanguage(): Promise<void> {
  let value: string | undefined
  const embedded = Array.isArray(Bun.embeddedFiles)
    ? Bun.embeddedFiles.find((file: Blob & { name?: string }) =>
        /^postline-workspace-language(?:-[a-z0-9]+)?\.txt$/i.test(file.name?.split('/').at(-1) ?? ''),
      )
    : undefined
  if (embedded) {
    value = (await embedded.text()).trim()
  }
  else {
    const file = bundledLanguageFile()
    if (!file) return
    value = readFileSync(file, 'utf8').trim()
  }

  if (value !== 'en' && value !== 'es')
    throw new Error('The desktop workspace language in the app bundle is invalid.')
  process.env.POSTLINE_WORKSPACE_LOCALE = value
}
