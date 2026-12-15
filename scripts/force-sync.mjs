import { loadConfig } from '../src/config.mjs'
import { acquireLock, ensureStateDir, readState, releaseLock, writeState } from '../src/state.mjs'

const config = loadConfig()
await ensureStateDir(config)
const token = await acquireLock(config)

if (!token) {
  console.log('The worker is already syncing; no additional run was scheduled.')
} else {
  try {
    const state = await readState(config)
    await writeState(config, {
      ...state,
      lastFullSuccessAt: null,
      nextRetryAt: null,
      consecutiveFailures: 0,
      lastError: null
    })
    console.log('The next worker poll will start a full sync.')
  } finally {
    await releaseLock(config, token)
  }
}
