import path from 'node:path'

export const BOARDS = Object.freeze([
  { key: 'text', config: 'text' },
  { key: 'webdev', config: 'webdev' },
  { key: 'vision', config: 'vision' },
  { key: 'text-to-image', config: 'text_to_image' },
  { key: 'image-edit', config: 'image_edit' },
  { key: 'text-to-video', config: 'text_to_video' },
  { key: 'image-to-video', config: 'image_to_video' },
  { key: 'document', config: 'document' },
  { key: 'search', config: 'search' },
  { key: 'agent', config: 'agent' },
  { key: 'video-edit', config: 'video_edit' }
])

function numberSetting(env, name, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name]
  if (raw == null || String(raw).trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number between ${min} and ${max}`)
  }
  return value
}

function optionalUrl(value, name) {
  const normalized = value?.trim()
  if (!normalized) return undefined
  const parsed = new URL(normalized)
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${name} must use http:// or https://`)
  }
  return parsed.toString()
}

export function loadConfig(env = process.env) {
  const syncUrl = env.BLOG_ARENA_SYNC_URL?.trim()
  const syncToken = env.BLOG_ARENA_SYNC_TOKEN?.trim()

  if (!syncUrl || !syncToken) {
    throw new Error('BLOG_ARENA_SYNC_URL and BLOG_ARENA_SYNC_TOKEN are required')
  }
  const syncProtocol = new URL(syncUrl).protocol
  if (!['http:', 'https:'].includes(syncProtocol)) {
    throw new Error('BLOG_ARENA_SYNC_URL must use http:// or https://')
  }
  if (syncToken.length < 32) {
    throw new Error('BLOG_ARENA_SYNC_TOKEN must contain at least 32 characters')
  }
  const commandBaseUrl = new URL(syncUrl)
  if (!commandBaseUrl.pathname.endsWith('/sync')) {
    throw new Error('BLOG_ARENA_SYNC_URL path must end with /sync')
  }
  commandBaseUrl.pathname = commandBaseUrl.pathname.slice(0, -'/sync'.length) + '/sync-commands'

  const stateDir = path.resolve(env.SYNC_STATE_DIR?.trim() || './data')
  const retryBaseMinutes = numberSetting(env, 'SYNC_RETRY_BASE_MINUTES', 15, { max: 1440 })
  const retryMaxMinutes = numberSetting(env, 'SYNC_RETRY_MAX_MINUTES', 60, { max: 10080 })
  if (retryMaxMinutes < retryBaseMinutes) {
    throw new Error('SYNC_RETRY_MAX_MINUTES must be greater than or equal to SYNC_RETRY_BASE_MINUTES')
  }

  return Object.freeze({
    syncUrl,
    commandBaseUrl: commandBaseUrl.toString().replace(/\/$/, ''),
    syncToken,
    hfDatasetServer: env.HF_DATASET_SERVER?.trim() || 'https://datasets-server.huggingface.co',
    datasetId: env.HF_DATASET_ID?.trim() || 'lmarena-ai/leaderboard-dataset',
    split: 'latest',
    category: 'overall',
    pageSize: numberSetting(env, 'HF_PAGE_SIZE', 100, { max: 100 }),
    maxPages: numberSetting(env, 'HF_MAX_PAGES', 10, { max: 100 }),
    requestTimeoutMs: numberSetting(env, 'SYNC_REQUEST_TIMEOUT_SECONDS', 60, { max: 600 }) * 1000,
    maxAttempts: numberSetting(env, 'SYNC_HTTP_MAX_ATTEMPTS', 3, { max: 10 }),
    boardDelayMs: numberSetting(env, 'SYNC_BOARD_DELAY_SECONDS', 1, { min: 0, max: 60 }) * 1000,
    intervalMs: numberSetting(env, 'SYNC_INTERVAL_HOURS', 12, { max: 720 }) * 60 * 60 * 1000,
    pollIntervalMs: numberSetting(env, 'SYNC_POLL_INTERVAL_SECONDS', 60, { max: 3600 }) * 1000,
    retryBaseMs: retryBaseMinutes * 60 * 1000,
    retryMaxMs: retryMaxMinutes * 60 * 1000,
    lockStaleMs: numberSetting(env, 'SYNC_LOCK_STALE_MINUTES', 45, { max: 1440 }) * 60 * 1000,
    heartbeatIntervalMs: numberSetting(env, 'SYNC_HEARTBEAT_SECONDS', 30, { max: 300 }) * 1000,
    heartbeatMaxAgeMs: numberSetting(env, 'SYNC_HEALTH_MAX_AGE_SECONDS', 120, { max: 3600 }) * 1000,
    stateDir,
    stateFile: path.join(stateDir, 'state.json'),
    lockFile: path.join(stateDir, 'worker.lock'),
    healthFile: path.join(stateDir, 'health.json'),
    workerIdFile: path.join(stateDir, 'worker-id'),
    hfProxyUrl: optionalUrl(env.HF_PROXY_URL || env.HTTPS_PROXY || env.https_proxy, 'HF_PROXY_URL'),
    blogProxyUrl: optionalUrl(env.BLOG_PROXY_URL, 'BLOG_PROXY_URL')
  })
}

export function publicConfig(config) {
  return {
    syncHost: new URL(config.syncUrl).host,
    datasetId: config.datasetId,
    intervalHours: config.intervalMs / 3_600_000,
    pollIntervalSeconds: config.pollIntervalMs / 1000,
    retryBaseMinutes: config.retryBaseMs / 60_000,
    retryMaxMinutes: config.retryMaxMs / 60_000,
    stateDir: config.stateDir,
    hfProxyEnabled: Boolean(config.hfProxyUrl),
    blogProxyEnabled: Boolean(config.blogProxyUrl)
  }
}
