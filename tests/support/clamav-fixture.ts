import type { OwnedProcess, OwnedProcessExit } from '@stacksjs/cli/owned-process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnOwnedProcess } from '@stacksjs/cli/owned-process'
import { configureMalware, health, scan } from '@stacksjs/malware'

/** Start a real ClamAV daemon with a private, deterministic test database. */
export async function startClamavFixture(binary: string, env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin' }): Promise<{
  socket: string
  stop: () => Promise<void>
}> {
  // Keep the private socket path short enough for Darwin's Unix socket limit.
  const directory = mkdtempSync('/tmp/postline-test-av-')
  const socket = join(directory, 'clamd.sock')
  const config = join(directory, 'clamd.conf')
  const database = join(directory, 'definitions')
  let scanner: OwnedProcess | undefined

  async function stop(): Promise<void> {
    try {
      await scanner?.stop()
    }
    finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  try {
    mkdirSync(database, { mode: 0o700 })
    const marker = Buffer.from('postline scanner acceptance fixture\n')
    const signature = 'Postline.Scanner.Smoke'
    const hash = new Bun.CryptoHasher('sha256').update(marker).digest('hex')
    writeFileSync(join(database, 'postline.hsb'), `${hash}:${marker.length}:${signature}\n`)
    writeFileSync(config, [
      'Foreground yes',
      `DatabaseDirectory ${database}`,
      `LocalSocket ${socket}`,
      'LocalSocketMode 0600',
      `TemporaryDirectory ${directory}`,
      '',
    ].join('\n'))
    scanner = spawnOwnedProcess([binary, `--config-file=${config}`], {
      cwd: directory, env, stdout: 'inherit', stderr: 'inherit',
    })
    await scanner.started
    let exit: OwnedProcessExit | undefined
    void scanner.exited.then((result) => { exit = result })
    configureMalware({ driver: 'clamd', clamd: { socket }, failClosed: true })
    const deadline = Date.now() + 15_000
    while (!(await health()).ok) {
      if (exit) throw new Error(`The ClamAV fixture exited with status ${exit.code}.`)
      if (Date.now() >= deadline) throw new Error('The ClamAV fixture did not become ready.')
      await Bun.sleep(100)
    }
    const clean = await scan(Buffer.from('clean Postline test attachment'))
    const flagged = await scan(marker)
    if (clean.verdict !== 'clean' || flagged.verdict !== 'infected' || flagged.signature !== `${signature}.UNOFFICIAL`)
      throw new Error('The ClamAV scanner did not classify the test fixtures as expected.')
    return { socket, stop }
  }
  catch (error) {
    await stop()
    throw error
  }
}

/** Start the bundled multi-call zav daemon with a private, deterministic test database. */
export async function startZavFixture(binary: string, env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin' }): Promise<{
  socket: string
  stop: () => Promise<void>
}> {
  const directory = mkdtempSync('/tmp/postline-test-av-')
  const socket = join(directory, 'zavd.sock')
  const config = join(directory, 'zavd.conf')
  const hsb = join(directory, 'postline.hsb')
  const dbPath = join(directory, 'postline.zavdb')
  let scanner: OwnedProcess | undefined

  async function stop(): Promise<void> {
    try {
      await scanner?.stop()
    }
    finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  try {
    const marker = Buffer.from('postline scanner acceptance fixture\n')
    const signature = 'Postline.Scanner.Smoke'
    const hash = new Bun.CryptoHasher('sha256').update(marker).digest('hex')
    writeFileSync(hsb, `${hash}:${marker.length}:${signature}\n`)

    const compile = Bun.spawnSync([binary, 'compile', '--out', dbPath, hsb], {
      cwd: directory,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (compile.exitCode !== 0)
      throw new Error(`Could not compile the zav test database: ${compile.stderr.toString().trim()}`)

    writeFileSync(config, [
      `LocalSocket ${socket}`,
      'LocalSocketMode 0600',
      'MaxThreads 2',
      '',
    ].join('\n'))

    scanner = spawnOwnedProcess([binary, 'daemon', '--db', dbPath, '--clamd-conf', config, '--allow-unsigned'], {
      cwd: directory, env, stdout: 'inherit', stderr: 'inherit',
    })
    await scanner.started
    let exit: OwnedProcessExit | undefined
    void scanner.exited.then((result) => { exit = result })
    configureMalware({ driver: 'guardian', guardian: { socket }, failClosed: true })
    const deadline = Date.now() + 15_000
    while (!(await health()).ok) {
      if (exit) throw new Error(`The zav fixture exited with status ${exit.code}.`)
      if (Date.now() >= deadline) throw new Error('The zav fixture did not become ready.')
      await Bun.sleep(50)
    }
    const clean = await scan(Buffer.from('clean Postline test attachment'))
    const flagged = await scan(marker)
    if (clean.verdict !== 'clean' || flagged.verdict !== 'infected' || flagged.signature !== signature)
      throw new Error(`The zav scanner did not classify the test fixtures as expected (got ${flagged.verdict}:${flagged.signature ?? ''}).`)
    return { socket, stop }
  }
  catch (error) {
    await stop()
    throw error
  }
}
