import assert from 'node:assert/strict'
import test from 'node:test'
import { claimSyncCommand, completeSyncCommand } from '../src/commands.mjs'

const config = {
  commandBaseUrl: 'https://blog.example/api/internal/arena/sync-commands',
  syncToken: '0123456789abcdef0123456789abcdef',
  requestTimeoutMs: 1000
}

test('claims a command with worker identity and sync token', async () => {
  const command = await claimSyncCommand(config, async (url, options) => {
    assert.equal(url, `${config.commandBaseUrl}/claim`)
    assert.equal(options.headers['X-Sync-Token'], config.syncToken)
    assert.deepEqual(JSON.parse(options.body), { workerId: 'worker-1' })
    return new Response(JSON.stringify({ code: 200, data: { id: 9, status: 'RUNNING' } }))
  }, 'worker-1')
  assert.equal(command.id, 9)
})

test('reports command completion with matching worker identity', async () => {
  await completeSyncCommand(config, async (url, options) => {
    assert.equal(url, `${config.commandBaseUrl}/9/complete`)
    assert.equal(options.headers['X-Worker-Id'], 'worker-1')
    assert.deepEqual(JSON.parse(options.body), { success: true, message: 'done' })
    return new Response(JSON.stringify({ code: 200, data: { id: 9, status: 'SUCCESS' } }))
  }, 'worker-1', 9, { success: true, message: 'done' })
})

test('rejects an invalid command API response', async () => {
  await assert.rejects(
    claimSyncCommand(config, async () => new Response('bad gateway', { status: 502 }), 'worker-1'),
    /HTTP 502/
  )
})
