import { loadConfig } from '../src/config.mjs'
import { dueAt, readJson, readState } from '../src/state.mjs'

const config = loadConfig()
const state = await readState(config)
const health = await readJson(config.healthFile, null)
console.log(JSON.stringify({ state, health, nextDueAt: dueAt(state, config).toISOString() }, null, 2))
