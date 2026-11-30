export function verifyDeploymentTarget(file: string, supported: string, command: string[]): void {
  const result = Bun.spawnSync(command)
  const versions = Array.from(result.stdout.toString().matchAll(/^\s+minos ([0-9.]+)$/gm), match => match[1]!)
  if (result.exitCode !== 0 || !versions.length) throw new Error(`Could not verify the macOS deployment target for ${file}.`)
  const normalize = (version: string) => `${version}.0.0`.split('.').slice(0, 3).join('.')
  const tooNew = versions.find(version => Bun.semver.order(normalize(version), normalize(supported)) > 0)
  if (tooNew) throw new Error(`${file} requires macOS ${tooNew}, and this Postline app supports macOS ${supported}.`)
}
