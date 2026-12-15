import { fetch, ProxyAgent } from 'undici'

const BLOG_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

export function createTransports(config) {
  const hfDispatcher = config.hfProxyUrl ? new ProxyAgent(config.hfProxyUrl) : undefined
  const blogDispatcher = config.blogProxyUrl ? new ProxyAgent(config.blogProxyUrl) : undefined

  return {
    fetchHf(url, options = {}) {
      return fetch(url, { ...options, dispatcher: hfDispatcher })
    },
    fetchBlog(url, options = {}) {
      const headers = { 'User-Agent': BLOG_USER_AGENT, ...(options.headers || {}) }
      return fetch(url, { ...options, headers, dispatcher: blogDispatcher })
    },
    async close() {
      await Promise.all([hfDispatcher?.close(), blogDispatcher?.close()].filter(Boolean))
    }
  }
}
