import { closeSync, existsSync, openSync, readdirSync, readSync } from 'node:fs'
import { join } from 'node:path'

const MACHO_MAGICS = new Set([
  0xFEEDFACE,
  0xCEFAEDFE,
  0xFEEDFACF,
  0xCFFAEDFE,
  0xCAFEBABE,
  0xBEBAFECA,
  0xCAFEBABF,
  0xBFBAFECA,
])

function isMachOBinary(filePath: string): boolean {
  let fd: number | undefined
  try {
    fd = openSync(filePath, 'r')
    const header = new Uint8Array(4)
    if (readSync(fd, header, 0, 4, 0) < 4) return false
    const magic = new DataView(header.buffer).getUint32(0, false)
    return MACHO_MAGICS.has(magic)
  }
  catch {
    return false
  }
  finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function walkMachOBinaries(directory: string, found: Set<string>): void {
  if (!existsSync(directory)) return
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) walkMachOBinaries(fullPath, found)
    else if (entry.isFile() && isMachOBinary(fullPath)) found.add(fullPath)
  }
}

export function verifyDeploymentTarget(file: string, supported: string, command: string[]): void {
  const result = Bun.spawnSync(command)
  const failure = `Could not verify the macOS deployment target for ${file}.`
  const buildCommands = result.stdout.toString()
    .split(/^[ \t]*Load command \d+[ \t]*$/m)
    .filter(block => /^[ \t]*cmd[ \t]+LC_BUILD_VERSION[ \t]*$/m.test(block))
  if (result.exitCode !== 0 || !buildCommands.length) throw new Error(failure)

  const normalize = (version: string) => `${version}.0.0`.split('.').slice(0, 3).join('.')
  const maximum = normalize(supported)
  for (const block of buildCommands) {
    const platform = /^[ \t]*platform[ \t]+(\S+)[ \t]*$/m.exec(block)?.[1]
    const version = /^[ \t]*minos[ \t]+(\d+(?:\.\d+){0,2})[ \t]*$/m.exec(block)?.[1]
    if (!platform || !version) throw new Error(failure)
    // vtool names the platform. otool reports its numeric Mach-O ID.
    if (platform !== 'MACOS' && platform !== '1')
      throw new Error(`${file} targets ${platform}. A macOS executable is required.`)
    if (Bun.semver.order(normalize(version), maximum) > 0)
      throw new Error(`${file} requires macOS ${version}, and this Postline app supports macOS ${supported}.`)
  }
}

export function verifyLinkedLibraries(file: string, command: string[] = ['/usr/bin/otool', '-L', file]): void {
  const result = Bun.spawnSync(command, { stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0)
    throw new Error(`Could not inspect linked libraries for ${file}.`)
  const dependencies = result.stdout.toString().split('\n').slice(1)
    .map(line => line.trim().split(' (', 1)[0]?.trim())
    .filter((entry): entry is string => Boolean(entry))
  for (const dependency of dependencies) {
    const allowed = dependency.startsWith('/usr/lib/')
      || dependency.startsWith('/System/Library/')
      || dependency.startsWith('@executable_path/')
      || dependency.startsWith('@loader_path/')
      || dependency.startsWith('@rpath/')
    if (!allowed)
      throw new Error(`${file} links non-system library ${dependency}, which breaks clean macOS installs.`)
  }
}

export function verifyAppDeploymentTarget(app: string): void {
  const plist = join(app, 'Contents/Info.plist')
  const result = Bun.spawnSync(['/usr/libexec/PlistBuddy', '-c', 'Print :LSMinimumSystemVersion', plist])
  const minimum = result.stdout.toString().trim()
  if (result.exitCode !== 0 || !/^\d+(?:\.\d+){0,2}$/.test(minimum))
    throw new Error('The built app needs a valid minimum macOS version.')

  const binaries = new Set<string>([
    join(app, 'Contents', 'MacOS', 'Postline'),
    join(app, 'Contents', 'MacOS', 'craft-runtime'),
  ])
  walkMachOBinaries(join(app, 'Contents'), binaries)

  for (const executable of [...binaries].sort()) {
    verifyDeploymentTarget(executable, minimum, ['/usr/bin/vtool', '-arch', 'arm64', '-show-build', executable])
    verifyLinkedLibraries(executable)
  }
}
