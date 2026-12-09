import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

export const WORKSPACE_KEY_SERVICE = 'org.postline.workspace'
export const WORKSPACE_KEY_ID_FILE = 'app.keychain-id'
interface WorkspaceKeyItem { service: string, name: string }
export interface WorkspaceKeychain {
  get(item: WorkspaceKeyItem): Promise<string | null>
  set(item: WorkspaceKeyItem & { value: string }): Promise<void>
  delete(item: WorkspaceKeyItem): Promise<boolean>
}

function macosSecurityKeychain(): WorkspaceKeychain {
  return {
    async get({ service, name }) {
      const result = Bun.spawnSync(['/usr/bin/security', 'find-generic-password', '-s', service, '-a', name, '-w'], {
        stdout: 'pipe',
        stderr: 'pipe',
      })
      if (result.exitCode !== 0) return null
      return result.stdout.toString().trim() || null
    },
    async set({ service, name, value }) {
      const result = Bun.spawnSync(['/usr/bin/security', 'add-generic-password', '-U', '-s', service, '-a', name, '-w', value], {
        stdout: 'pipe',
        stderr: 'pipe',
      })
      if (result.exitCode !== 0) {
        const detail = result.stderr.toString().trim()
        throw new Error(detail ? `Could not store workspace key in macOS Keychain: ${detail}` : 'Could not store workspace key in macOS Keychain.')
      }
    },
    async delete({ service, name }) {
      const result = Bun.spawnSync(['/usr/bin/security', 'delete-generic-password', '-s', service, '-a', name], {
        stdout: 'pipe',
        stderr: 'pipe',
      })
      return result.exitCode === 0
    },
  }
}

function windowsDpapiKeychain(dataDir: string): WorkspaceKeychain {
  const filePath = (name: string) => join(dataDir, `.workspace-key-${name.slice(0, 16)}.dpapi`)
  const runPowerShell = (script: string, env: Record<string, string>) => Bun.spawnSync(
    ['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...env } },
  )
  return {
    async get({ name }) {
      const target = filePath(name)
      if (!existsSync(target)) return null
      const protectedText = readFileSync(target, 'utf8').trim()
      if (!protectedText) return null
      const script = [
        'Add-Type -AssemblyName System.Security',
        '$bytes = [Convert]::FromBase64String($env:POSTLINE_DPAPI_BLOB)',
        '$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
        '[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))',
      ].join('; ')
      const result = runPowerShell(script, { POSTLINE_DPAPI_BLOB: protectedText })
      return result.exitCode === 0 ? result.stdout.toString().trim() || null : null
    },
    async set({ name, value }) {
      mkdirSync(dataDir, { recursive: true })
      const script = [
        'Add-Type -AssemblyName System.Security',
        '$bytes = [Text.Encoding]::UTF8.GetBytes($env:POSTLINE_DPAPI_PLAIN)',
        '$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
        '[Console]::Out.Write([Convert]::ToBase64String($enc))',
      ].join('; ')
      const result = runPowerShell(script, { POSTLINE_DPAPI_PLAIN: value })
      if (result.exitCode !== 0)
        throw new Error('Could not protect workspace key with Windows DPAPI.')
      writeFileSync(filePath(name), `${result.stdout.toString().trim()}\n`)
    },
    async delete({ name }) {
      const target = filePath(name)
      if (!existsSync(target)) return false
      rmSync(target, { force: true })
      return true
    },
  }
}

function linuxKeychain(dataDir: string): WorkspaceKeychain {
  const hasSecretTool = Boolean(Bun.which('secret-tool'))
  const fallbackFile = (name: string) => join(dataDir, `.workspace-key-${name.slice(0, 16)}.secret`)
  return {
    async get({ service, name }) {
      if (hasSecretTool) {
        const result = Bun.spawnSync(['secret-tool', 'lookup', 'service', service, 'account', name], {
          stdout: 'pipe',
          stderr: 'pipe',
        })
        if (result.exitCode === 0) {
          const val = result.stdout.toString().trim()
          if (val) return val
        }
      }
      const target = fallbackFile(name)
      return existsSync(target) ? readFileSync(target, 'utf8').trim() || null : null
    },
    async set({ service, name, value }) {
      if (hasSecretTool) {
        const result = Bun.spawnSync(['secret-tool', 'store', '--label=Postline Workspace Key', 'service', service, 'account', name], {
          stdin: Buffer.from(value, 'utf8'),
          stdout: 'pipe',
          stderr: 'pipe',
        })
        if (result.exitCode === 0) return
      }
      mkdirSync(dataDir, { recursive: true, mode: 0o700 })
      writeFileSync(fallbackFile(name), `${value}\n`, { mode: 0o600 })
    },
    async delete({ service, name }) {
      let removed = false
      if (hasSecretTool) {
        const result = Bun.spawnSync(['secret-tool', 'clear', 'service', service, 'account', name], {
          stdout: 'pipe',
          stderr: 'pipe',
        })
        if (result.exitCode === 0) removed = true
      }
      const target = fallbackFile(name)
      if (existsSync(target)) {
        rmSync(target, { force: true })
        removed = true
      }
      return removed
    },
  }
}

export function defaultWorkspaceKeychain(dataDir: string): WorkspaceKeychain {
  if (typeof Bun !== 'undefined' && Bun.secrets) return Bun.secrets
  if (process.platform === 'darwin') return macosSecurityKeychain()
  if (process.platform === 'win32') return windowsDpapiKeychain(dataDir)
  return linuxKeychain(dataDir)
}

function readOptional(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim()
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

function keyId(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** Reserve the workspace ID without replacing an ID another launch has already written. */
function recordKeyId(path: string, id: string): string {
  const staged = `${path}.${randomUUID()}`
  writeFileSync(staged, `${id}\n`, { mode: 0o600, flag: 'wx' })
  try {
    linkSync(staged, path)
    return id
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return readFileSync(path, 'utf8').trim()
  }
  finally {
    rmSync(staged, { force: true })
  }
}

export async function workspaceKey(dataDir: string, newWorkspace: boolean, keychain: WorkspaceKeychain = defaultWorkspaceKeychain(dataDir)): Promise<{ value: string, complete: () => void }> {
  const legacyPath = join(dataDir, 'app.key')
  const idPath = join(dataDir, WORKSPACE_KEY_ID_FILE)
  const legacy = readOptional(legacyPath)
  const recorded = readOptional(idPath)
  const provided = legacy && /^base64:[\dA-Za-z+/]{43}=$/.test(legacy) ? legacy : undefined
  if ((legacy !== undefined && !provided) || (recorded !== undefined && !/^[a-f0-9]{64}$/.test(recorded)))
    throw new Error('Postline found an invalid workspace key or Keychain identifier. Restore it from your backup before opening the workspace.')
  if (recorded && provided && keyId(provided) !== recorded)
    throw new Error('The app.key file does not match this workspace. Restore the original key before opening Postline.')

  const candidate = provided ?? (!recorded && newWorkspace ? `base64:${randomBytes(32).toString('base64')}` : undefined)
  const id = recorded ?? (candidate ? keyId(candidate) : undefined)
  if (!id)
    throw new Error('The workspace key is missing. Restore app.key from your backup before opening Postline.')

  const item = { service: WORKSPACE_KEY_SERVICE, name: id }
  let saved = await keychain.get(item)
  if (!saved && candidate) {
    await keychain.set({ ...item, value: candidate })
    saved = await keychain.get(item)
  }
  if (!saved || keyId(saved) !== id)
    throw new Error('Postline could not read the original workspace key from Keychain. Unlock the login keychain or restore the matching key before trying again.')

  if (!recorded) {
    const selected = recordKeyId(idPath, id)
    if (selected !== id) {
      await keychain.delete(item)
      return workspaceKey(dataDir, newWorkspace, keychain)
    }
  }

  return {
    value: saved,
    complete() {
      // An older app can still reopen a backup if the database upgrade fails.
      if (legacy !== undefined) rmSync(legacyPath, { force: true })
    },
  }
}
