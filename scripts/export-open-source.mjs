import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Deliberately enumerate files: new files are never published implicitly.
export const PUBLIC_FILES = Object.freeze([
  '.dockerignore', '.env.example', '.gitattributes', '.gitignore',
  '.github/workflows/arena-sync.yml',
  'README.md', 'LICENSE', 'BLOG_ARENA_DEPLOYMENT.md',
  'DOCKER_DEPLOYMENT.md', 'PRODUCTION.md',
  'Dockerfile', 'compose.yaml', 'package.json', 'package-lock.json',
  'src/config.mjs', 'src/commands.mjs', 'src/transport.mjs',
  'src/sync.mjs', 'src/state.mjs', 'src/worker.mjs',
  'scripts/arena-sync.mjs', 'scripts/force-sync.mjs',
  'scripts/healthcheck.mjs', 'scripts/inspect-state.mjs',
  'scripts/export-open-source.mjs',
  'deploy/windows/start-worker.ps1',
  'deploy/windows/install-autostart-task.ps1',
  'deploy/windows/uninstall-autostart-task.ps1',
  'test/commands.test.mjs', 'test/state.test.mjs', 'test/sync.test.mjs',
  'test/export.test.mjs'
])

async function privateMarkers(root) {
  const markers = new Set([root, root.replaceAll('\\', '/')])
  try {
    const env = await fs.readFile(path.join(root, '.env'), 'utf8')
    for (const line of env.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([\w]+)\s*=\s*(.*?)\s*$/)
      if (!match) continue
      const [, key, raw] = match
      const value = raw.replace(/^(['"])(.*)\1$/, '$2')
      if (/(TOKEN|PASSWORD|SECRET|API_KEY)/i.test(key) && value.length >= 8) markers.add(value)
      try {
        const url = new URL(value)
        if (!['localhost', '127.0.0.1', 'host.docker.internal'].includes(url.hostname)
          && !/(^|\.)example\.(com|org|net)$/.test(url.hostname)) markers.add(url.hostname)
        if (url.username) markers.add(url.username)
        if (url.password) markers.add(url.password)
      } catch { /* Not a URL. */ }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return [...markers].filter(value => value.length >= 4)
}

export async function exportPublic(sourceRoot) {
  const root = await fs.realpath(sourceRoot)
  const markers = await privateMarkers(root)
  const contents = []
  for (const file of PUBLIC_FILES) {
    const source = path.join(root, file)
    if (await fs.realpath(source) !== source) throw new Error(`Refusing linked public file: ${file}`)
    const buffer = await fs.readFile(source)
    const text = buffer.toString('utf8')
    const suspicious = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[A-Z0-9]{16}\b|\bsk-[A-Za-z0-9_-]{32,}|\b[A-Z]:\\(?:Users|Work|javaDemo)\\/i
    if (markers.some(marker => text.toLowerCase().includes(marker.toLowerCase())) || suspicious.test(text)) {
      // Report only the filename, never the matched secret.
      throw new Error(`Privacy check failed: ${file}`)
    }
    contents.push({ file, buffer })
  }

  const dist = path.join(root, 'dist')
  await fs.mkdir(dist, { recursive: true })
  if (await fs.realpath(dist) !== dist) throw new Error('Refusing linked output directory')
  const output = await fs.mkdtemp(path.join(dist, 'open-source-'))
  const checksums = []
  for (const { file, buffer } of contents) {
    const target = path.join(output, file)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, buffer, { flag: 'wx' })
    checksums.push(`${crypto.createHash('sha256').update(buffer).digest('hex')}  ${file}`)
  }
  await fs.writeFile(path.join(output, 'PUBLIC_FILES.sha256'), `${checksums.join('\n')}\n`, { flag: 'wx' })
  return output
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = await exportPublic(fileURLToPath(new URL('..', import.meta.url)))
    console.log(`Exported ${PUBLIC_FILES.length} public files and checksum manifest to ${output}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
