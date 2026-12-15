function commandSignal(config, signal) {
  const timeout = AbortSignal.timeout(config.requestTimeoutMs)
  return signal ? AbortSignal.any([timeout, signal]) : timeout
}

async function commandRequest(config, fetchBlog, path, options, signal) {
  const response = await fetchBlog(`${config.commandBaseUrl}${path}`, {
    method: 'POST',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Sync-Token': config.syncToken,
      ...options?.headers
    },
    signal: commandSignal(config, signal)
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || payload?.code !== 200) {
    throw new Error(`Blog command API HTTP ${response.status}: ${payload?.message || 'invalid response'}`)
  }
  return payload.data
}

export function claimSyncCommand(config, fetchBlog, workerId, signal) {
  return commandRequest(config, fetchBlog, '/claim', {
    body: JSON.stringify({ workerId })
  }, signal)
}

export function completeSyncCommand(config, fetchBlog, workerId, commandId, result, signal) {
  return commandRequest(config, fetchBlog, `/${commandId}/complete`, {
    headers: { 'X-Worker-Id': workerId },
    body: JSON.stringify(result)
  }, signal)
}
