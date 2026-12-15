import { loadConfig } from '../src/config.mjs'
import { readJson } from '../src/state.mjs'

try {
  const config = loadConfig()
  const health = await readJson(config.healthFile, null)
  if (!health?.updatedAt) throw new Error('Heartbeat has not been created')
  const age = Date.now() - Date.parse(health.updatedAt)
  if (!Number.isFinite(age) || age > config.heartbeatMaxAgeMs) {
    throw new Error(`Heartbeat is stale: ${age}ms`)
  }
  if (health.status === 'stopped') throw new Error('Worker is stopped')
  console.log(`healthy status=${health.status} ageMs=${age}`)
} catch (error) {
  console.error(`unhealthy: ${error.message}`)
  process.exitCode = 1
}
