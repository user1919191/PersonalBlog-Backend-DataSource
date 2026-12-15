import { loadConfig } from '../src/config.mjs'
import { runArenaSync } from '../src/sync.mjs'
import { createTransports } from '../src/transport.mjs'

const config = loadConfig()
const transports = createTransports(config)

try {
  await runArenaSync(config, {
    fetchHf: transports.fetchHf,
    fetchBlog: transports.fetchBlog
  })
} finally {
  await transports.close()
}
