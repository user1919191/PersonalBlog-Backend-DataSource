import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { acquireLock, dueAt, ensureStateDir, readOrCreateWorkerId, readState, releaseLock, retryDelayMs, writeState } from '../src/state.mjs'

function config(stateDir) {
  return {
    stateDir,
    stateFile: path.join(stateDir, 'state.json'),
    lockFile: path.join(stateDir, 'worker.lock'),
    healthFile: path.join(stateDir, 'health.json'),
    workerIdFile: path.join(stateDir, 'worker-id'),
    intervalMs: 12 * 60 * 60 * 1000,
    retryBaseMs: 15 * 60 * 1000,
    retryMaxMs: 60 * 60 * 1000,
    lockStaleMs: 45 * 60 * 1000
  }
}

test('state persists success and schedules twelve hours later', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-state-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const current = config(directory)
  await ensureStateDir(current)
  await writeState(current, { lastFullSuccessAt: '2026-11-21T00:00:00.000Z' })

  const state = await readState(current)
  assert.equal(dueAt(state, current).toISOString(), '2026-11-21T12:00:00.000Z')
})

test('worker identity remains stable in the persistent state directory', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-worker-id-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const current = config(directory)
  await ensureStateDir(current)
  const first = await readOrCreateWorkerId(current)
  assert.match(first, /^arena-worker-/)
  assert.equal(await readOrCreateWorkerId(current), first)
})

test('failed state uses next retry and caps exponential delay', () => {
  const current = config('/tmp/unused')
  const state = {
    lastFullSuccessAt: '2026-11-20T00:00:00.000Z',
    consecutiveFailures: 2,
    nextRetryAt: '2026-11-21T01:30:00.000Z'
  }
  assert.equal(dueAt(state, current).toISOString(), state.nextRetryAt)
  assert.equal(retryDelayMs(1, current), 15 * 60 * 1000)
  assert.equal(retryDelayMs(2, current), 30 * 60 * 1000)
  assert.equal(retryDelayMs(10, current), 60 * 60 * 1000)
})

test('only one process lock can be held', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-lock-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const current = config(directory)
  await ensureStateDir(current)

  const first = await acquireLock(current)
  assert.ok(first)
  assert.equal(await acquireLock(current), null)
  await releaseLock(current, first)
  assert.ok(await acquireLock(current))
})
