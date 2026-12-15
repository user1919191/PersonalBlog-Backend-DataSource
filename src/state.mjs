import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const EMPTY_STATE = Object.freeze({
  schemaVersion: 1,
  lastFullSuccessAt: null,
  lastAttemptAt: null,
  nextRetryAt: null,
  consecutiveFailures: 0,
  lastError: null,
  lastResult: null
})

export async function ensureStateDir(config) {
  await fs.mkdir(config.stateDir, { recursive: true })
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return structuredClone(fallback)
    throw new Error(`Cannot read ${file}: ${error.message}`)
  }
}

export async function writeJsonAtomic(file, value) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`)
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await fs.rename(temporary, file)
}

export async function readState(config) {
  return readJson(config.stateFile, EMPTY_STATE)
}

export async function writeState(config, state) {
  await writeJsonAtomic(config.stateFile, { ...EMPTY_STATE, ...state, schemaVersion: 1 })
}

export async function readOrCreateWorkerId(config) {
  try {
    const value = (await fs.readFile(config.workerIdFile, 'utf8')).trim()
    if (value) return value
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const workerId = `arena-worker-${crypto.randomUUID()}`
  await fs.writeFile(config.workerIdFile, `${workerId}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  return workerId
}

export function dueAt(state, config, now = new Date()) {
  if (state.consecutiveFailures > 0 && state.nextRetryAt) return new Date(state.nextRetryAt)
  if (!state.lastFullSuccessAt) return now
  return new Date(new Date(state.lastFullSuccessAt).getTime() + config.intervalMs)
}

export function retryDelayMs(failureCount, config) {
  return Math.min(config.retryBaseMs * (2 ** Math.max(0, failureCount - 1)), config.retryMaxMs)
}

export async function acquireLock(config, now = new Date()) {
  const token = crypto.randomUUID()
  const lock = { token, pid: process.pid, acquiredAt: now.toISOString() }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await fs.open(config.lockFile, 'wx', 0o600)
      await handle.writeFile(`${JSON.stringify(lock)}\n`)
      await handle.close()
      return token
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const existing = await readJson(config.lockFile, {})
      const acquiredAt = Date.parse(existing.acquiredAt)
      if (!Number.isFinite(acquiredAt) || now.getTime() - acquiredAt > config.lockStaleMs) {
        await fs.rm(config.lockFile, { force: true })
        continue
      }
      return null
    }
  }
  return null
}

export async function releaseLock(config, token) {
  const existing = await readJson(config.lockFile, {})
  if (existing.token === token) await fs.rm(config.lockFile, { force: true })
}

export async function writeHeartbeat(config, status, details = {}) {
  await writeJsonAtomic(config.healthFile, {
    status,
    pid: process.pid,
    updatedAt: new Date().toISOString(),
    ...details
  })
}
