import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { exportPublic, PUBLIC_FILES } from '../scripts/export-open-source.mjs'

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-public-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  for (const file of PUBLIC_FILES) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), 'public example\n')
  }
  return root
}

test('public export copies only declared files, even when extra private files exist', async t => {
  const root = await fixture(t)
  await fs.writeFile(path.join(root, '.env'), 'BLOG_ARENA_SYNC_TOKEN=fixture-private-token-123456789\n')
  await fs.writeFile(path.join(root, 'src', 'private-notes.txt'), 'private notes')
  await fs.mkdir(path.join(root, '.git'))
  await fs.writeFile(path.join(root, '.git', 'config'), 'private identity')
  const output = await exportPublic(root)
  const files = (await fs.readdir(output, { recursive: true, withFileTypes: true }))
    .filter(item => item.isFile())
  assert.equal(files.length, PUBLIC_FILES.length + 1)
  await assert.rejects(fs.access(path.join(output, '.env')), { code: 'ENOENT' })
  await assert.rejects(fs.access(path.join(output, '.git')), { code: 'ENOENT' })
  await assert.rejects(fs.access(path.join(output, 'src', 'private-notes.txt')), { code: 'ENOENT' })
  assert.match(await fs.readFile(path.join(output, 'PUBLIC_FILES.sha256'), 'utf8'), /^[a-f0-9]{64}  /)
})

test('public export rejects leaked local secrets and domains without echoing them', async t => {
  const root = await fixture(t)
  const token = 'fixture-private-token-123456789'
  const hostname = 'private-fixture.invalid'
  await fs.writeFile(path.join(root, '.env'), `BLOG_ARENA_SYNC_TOKEN=${token}\nBLOG_ARENA_SYNC_URL=https://${hostname}/sync\n`)
  for (const privateValue of [token, hostname]) {
    await fs.writeFile(path.join(root, 'README.md'), privateValue)
    await assert.rejects(exportPublic(root), error => {
      assert.equal(error.message, 'Privacy check failed: README.md')
      assert.ok(!error.message.includes(privateValue))
      return true
    })
    await assert.rejects(fs.access(path.join(root, 'dist')), { code: 'ENOENT' })
  }
})
