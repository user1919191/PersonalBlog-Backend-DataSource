import assert from 'node:assert/strict'
import test from 'node:test'
import { BOARDS } from '../src/config.mjs'
import { ArenaSyncError, runArenaSync } from '../src/sync.mjs'

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function config() {
  return {
    syncUrl: 'https://sync.example.com/api/internal/arena/sync',
    syncToken: '0123456789abcdef0123456789abcdef',
    hfDatasetServer: 'https://datasets-server.example',
    datasetId: 'lmarena-ai/leaderboard-dataset',
    split: 'latest',
    category: 'overall',
    pageSize: 100,
    maxPages: 10,
    requestTimeoutMs: 1000,
    maxAttempts: 1,
    boardDelayMs: 0
  }
}

test('full sync fetches and pushes all eleven boards serially', async () => {
  const pushed = []
  const result = await runArenaSync(config(), {
    fetchHf: async () => response({
      num_rows_total: 1,
      rows: [{ row: { model_name: 'Mock', category: 'overall', leaderboard_publish_date: '2026-11-21' } }]
    }),
    fetchBlog: async (url, options) => {
      const payload = JSON.parse(options.body)
      pushed.push(payload)
      assert.equal(options.headers['X-Sync-Token'], config().syncToken)
      return response({ code: 200, data: { accepted: 1, duplicated: false } })
    },
    logger: { info() {}, error() {} },
    wait: async () => {}
  })

  assert.equal(result.boardCount, 11)
  assert.deepEqual(pushed.map(item => item.boardKey), BOARDS.map(item => item.key))
  assert.deepEqual(pushed.map(item => item.sourceConfig), BOARDS.map(item => item.config))
})

test('partial board failure is reported after remaining boards continue', async () => {
  let hfCalls = 0
  await assert.rejects(
    runArenaSync(config(), {
      fetchHf: async () => {
        hfCalls++
        if (hfCalls === 2) return response({ message: 'upstream failure' }, 500)
        return response({ num_rows_total: 1, rows: [{ row: { model_name: 'Mock' } }] })
      },
      fetchBlog: async () => response({ code: 200, data: { accepted: 1, duplicated: false } }),
      logger: { info() {}, error() {} },
      wait: async () => {}
    }),
    error => error instanceof ArenaSyncError && error.failures.length === 1 && error.results.length === 10
  )
  assert.equal(hfCalls, 11)
})
