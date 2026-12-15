import crypto from 'node:crypto'
import { BOARDS } from './config.mjs'

export class ArenaSyncError extends Error {
  constructor(failures, results) {
    super(`Arena sync failed for ${failures.length} board(s): ${failures.map(item => `${item.boardKey}: ${item.error}`).join(' | ')}`)
    this.name = 'ArenaSyncError'
    this.failures = failures
    this.results = results
  }
}

export function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new Error('Aborted'))
    }
    if (signal) {
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
  })
}

function requestSignal(timeoutMs, externalSignal) {
  const timeout = AbortSignal.timeout(timeoutMs)
  return externalSignal ? AbortSignal.any([timeout, externalSignal]) : timeout
}

function retryDelay(attempt, retryAfter) {
  const retryAfterSeconds = Number(retryAfter)
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return Math.min(retryAfterSeconds * 1000, 60_000)
  }
  return 2_000 * (2 ** (attempt - 1)) + Math.random() * 2_000
}

async function requestWithRetry(fetchImpl, url, options, label, config, signal) {
  let lastError
  for (let attempt = 1; attempt <= config.maxAttempts; attempt++) {
    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: requestSignal(config.requestTimeoutMs, signal)
      })
      if (response.ok) return response

      const responseBody = (await response.text()).slice(0, 500)
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500
      const error = new Error(`${label} HTTP ${response.status}: ${responseBody}`)
      if (!retryable) throw error
      lastError = error
      if (attempt < config.maxAttempts) {
        await sleep(retryDelay(attempt, response.headers.get('retry-after')), signal)
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      lastError = error
      const nonRetryableHttpError = /HTTP 4\d\d/.test(String(error?.message))
        && !/HTTP (408|429)/.test(String(error?.message))
      if (attempt === config.maxAttempts || nonRetryableHttpError) break
      await sleep(retryDelay(attempt), signal)
    }
  }
  throw lastError
}

async function fetchBoard(board, config, fetchHf, signal) {
  const rows = []
  let total = Number.MAX_SAFE_INTEGER
  let pageCount = 0

  while (pageCount < config.maxPages && rows.length < total) {
    const params = new URLSearchParams({
      dataset: config.datasetId,
      config: board.config,
      split: config.split,
      where: `"category"='${config.category}'`,
      offset: String(pageCount * config.pageSize),
      length: String(config.pageSize)
    })
    const response = await requestWithRetry(
      fetchHf,
      `${config.hfDatasetServer}/filter?${params}`,
      { headers: { Accept: 'application/json', 'User-Agent': 'PersonalBlog-Arena-Sync/2.0' } },
      `fetch ${board.config} page ${pageCount + 1}`,
      config,
      signal
    )
    const page = await response.json()
    if (!Array.isArray(page.rows)) throw new Error(`${board.config} response has no rows array`)
    for (const wrapper of page.rows) {
      const row = wrapper?.row ?? wrapper
      if (row && typeof row === 'object') rows.push(row)
    }
    total = Number.isFinite(Number(page.num_rows_total)) ? Number(page.num_rows_total) : rows.length
    pageCount++
    if (page.rows.length < config.pageSize) break
  }

  if (rows.length === 0) throw new Error(`${board.config} returned no overall rows`)
  if (rows.length < total) throw new Error(`${board.config} exceeded the ${config.maxPages}-page safety limit`)
  return { rows, pageCount }
}

async function pushBoard(board, fetched, config, fetchBlog, signal, now) {
  const payload = {
    schemaVersion: 1,
    boardKey: board.key,
    sourceConfig: board.config,
    fetchedAt: now().toISOString(),
    datasetId: config.datasetId,
    pageCount: fetched.pageCount,
    rows: fetched.rows
  }
  const body = JSON.stringify(payload)
  const response = await requestWithRetry(
    fetchBlog,
    config.syncUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Token': config.syncToken,
        'X-Payload-SHA256': crypto.createHash('sha256').update(body).digest('hex')
      },
      body
    },
    `push ${board.key}`,
    config,
    signal
  )

  let result
  try {
    result = await response.json()
  } catch {
    throw new Error(`push ${board.key} returned a non-JSON response`)
  }
  if (result?.code !== 200 || !result.data) {
    throw new Error(`push ${board.key} rejected: ${result?.message ?? 'unknown error'}`)
  }
  return result.data
}

export async function runArenaSync(config, dependencies) {
  const {
    fetchHf,
    fetchBlog,
    signal,
    logger = console,
    now = () => new Date(),
    wait = sleep
  } = dependencies
  const startedAt = now()
  const results = []
  const failures = []

  for (let index = 0; index < BOARDS.length; index++) {
    if (signal?.aborted) throw signal.reason ?? new Error('Sync aborted')
    const board = BOARDS[index]
    try {
      const fetched = await fetchBoard(board, config, fetchHf, signal)
      const pushed = await pushBoard(board, fetched, config, fetchBlog, signal, now)
      const result = {
        boardKey: board.key,
        fetchedRows: fetched.rows.length,
        accepted: pushed.accepted,
        duplicated: Boolean(pushed.duplicated),
        sourcePublishDate: pushed.sourcePublishDate ?? null
      }
      results.push(result)
      logger.info(`${board.key}: rows=${result.fetchedRows}, accepted=${result.accepted}, duplicated=${result.duplicated}`)
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      const failure = { boardKey: board.key, error: error?.message ?? String(error) }
      failures.push(failure)
      logger.error(`${board.key}: failed: ${failure.error}`)
    }
    if (index + 1 < BOARDS.length) await wait(config.boardDelayMs, signal)
  }

  if (failures.length > 0) throw new ArenaSyncError(failures, results)
  return {
    startedAt: startedAt.toISOString(),
    finishedAt: now().toISOString(),
    boardCount: results.length,
    results
  }
}
