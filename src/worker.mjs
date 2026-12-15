import { loadConfig, publicConfig } from './config.mjs'
import { claimSyncCommand, completeSyncCommand } from './commands.mjs'
import { runArenaSync } from './sync.mjs'
import { acquireLock, dueAt, ensureStateDir, readOrCreateWorkerId, readState, releaseLock, retryDelayMs, writeHeartbeat, writeState } from './state.mjs'
import { createTransports } from './transport.mjs'

const config = loadConfig()
const transports = createTransports(config)
const shutdown = new AbortController()
let heartbeatTimer
let running = false
let workerId

function log(level, message, details) {
  const suffix = details ? ` ${JSON.stringify(details)}` : ''
  console[level](`${new Date().toISOString()} ${message}${suffix}`)
}

function stop(signal) {
  if (shutdown.signal.aborted) return
  log('info', `Received ${signal}; stopping worker`)
  shutdown.abort(new Error(`Worker stopped by ${signal}`))
}

process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))

async function waitUntil(target) {
  while (!shutdown.signal.aborted) {
    const remaining = target.getTime() - Date.now()
    if (remaining <= 0) return
    await new Promise(resolve => {
      const finish = () => {
        shutdown.signal.removeEventListener('abort', abort)
        resolve()
      }
      const timer = setTimeout(finish, Math.min(remaining, config.pollIntervalMs))
      const abort = () => {
        clearTimeout(timer)
        resolve()
      }
      shutdown.signal.addEventListener('abort', abort, { once: true })
    })
  }
}

async function recordFailure(state, error) {
  const failures = (state.consecutiveFailures || 0) + 1
  const nextRetry = new Date(Date.now() + retryDelayMs(failures, config))
  await writeState(config, {
    ...state,
    consecutiveFailures: failures,
    nextRetryAt: nextRetry.toISOString(),
    lastError: String(error?.message ?? error).slice(0, 4000)
  })
  log('error', 'Full sync failed', { consecutiveFailures: failures, nextRetryAt: nextRetry.toISOString() })
}

async function runDueSync() {
  const token = await acquireLock(config)
  if (!token) {
    log('warn', 'Another worker owns the state lock; waiting')
    await waitUntil(new Date(Date.now() + config.pollIntervalMs))
    return { success: false, message: 'Worker state lock is owned by another process' }
  }

  running = true
  let state = await readState(config)
  try {
    state = { ...state, lastAttemptAt: new Date().toISOString() }
    await writeState(config, state)
    await writeHeartbeat(config, 'syncing', { lastAttemptAt: state.lastAttemptAt })
    log('info', 'Starting full 11-board sync')
    const result = await runArenaSync(config, {
      fetchHf: transports.fetchHf,
      fetchBlog: transports.fetchBlog,
      signal: shutdown.signal,
      logger: {
        info: message => log('info', message),
        error: message => log('error', message)
      }
    })
    const completedAt = new Date().toISOString()
    await writeState(config, {
      ...state,
      lastFullSuccessAt: completedAt,
      nextRetryAt: null,
      consecutiveFailures: 0,
      lastError: null,
      lastResult: result
    })
    log('info', 'Full sync completed', { completedAt, boardCount: result.boardCount })
    return { success: true, message: `${result.boardCount} 个榜单同步完成` }
  } catch (error) {
    if (!shutdown.signal.aborted) await recordFailure(state, error)
    return { success: false, message: String(error?.message ?? error).slice(0, 1000) }
  } finally {
    running = false
    await releaseLock(config, token)
    if (!shutdown.signal.aborted) await writeHeartbeat(config, 'idle')
  }
}

async function main() {
  await ensureStateDir(config)
  workerId = await readOrCreateWorkerId(config)
  log('info', 'Arena sync worker started', publicConfig(config))
  await writeHeartbeat(config, 'starting')
  heartbeatTimer = setInterval(() => {
    writeHeartbeat(config, running ? 'syncing' : 'idle').catch(error => {
      log('error', 'Cannot write heartbeat', { error: error.message })
    })
  }, config.heartbeatIntervalMs)

  while (!shutdown.signal.aborted) {
    let command
    try {
      command = await claimSyncCommand(config, transports.fetchBlog, workerId, shutdown.signal)
    } catch (error) {
      if (!shutdown.signal.aborted) log('warn', 'Cannot poll sync commands', { error: error.message })
    }

    if (command) {
      log('info', 'Claimed manual sync command', { commandId: command.id })
      const result = await runDueSync()
      try {
        await completeSyncCommand(config, transports.fetchBlog, workerId, command.id, result, shutdown.signal)
      } catch (error) {
        if (!shutdown.signal.aborted) log('error', 'Cannot complete sync command', { commandId: command.id, error: error.message })
      }
    } else {
      const state = await readState(config)
      const target = dueAt(state, config)
      if (target.getTime() <= Date.now()) await runDueSync()
      else log('info', 'Next sync scheduled', { at: target.toISOString() })
    }

    if (!shutdown.signal.aborted) await waitUntil(new Date(Date.now() + config.pollIntervalMs))
  }
}

try {
  await main()
} catch (error) {
  log('error', 'Worker stopped unexpectedly', { error: error?.stack ?? String(error) })
  process.exitCode = 1
} finally {
  clearInterval(heartbeatTimer)
  await writeHeartbeat(config, 'stopped').catch(() => {})
  await transports.close()
  log('info', 'Arena sync worker stopped')
}
