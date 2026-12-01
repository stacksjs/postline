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
