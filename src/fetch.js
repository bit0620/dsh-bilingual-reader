import dns from 'node:dns'
import iconv from 'iconv-lite'
import { Agent, ProxyAgent, fetch as undiciFetch } from 'undici'
import { assertPublicUrl, isPrivateIp } from './security.js'

const proxyAgents = new Map()
const validatingAgents = new Map()

function proxyDispatcher(proxyUrl) {
  if (!proxyUrl) return undefined
  let agent = proxyAgents.get(proxyUrl)
  if (agent === undefined) {
    agent = new ProxyAgent(proxyUrl)
    proxyAgents.set(proxyUrl, agent)
  }
  return agent
}

function validatingAgent(blockFakeIp) {
  const key = blockFakeIp ? 'block-fake-ip' : 'allow-fake-ip'
  let agent = validatingAgents.get(key)
  if (agent !== undefined) return agent
  agent = new Agent({
    connect: {
      // assertPublicUrl checks the hostname once, but the socket resolves it
      // again. This lookup is the enforcement point that closes the DNS
      // rebinding window.
      lookup(hostname, options, callback) {
        dns.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
          if (error) {
            callback(error)
            return
          }
          const allowed = addresses.filter(({ address }) => !isPrivateIp(address, { blockFakeIp }))
          if (allowed.length === 0) {
            callback(new Error(`拒绝连接：${hostname} 解析到内网地址`))
            return
          }
          if (options?.all === true) callback(null, allowed)
          else callback(null, allowed[0].address, allowed[0].family)
        })
      },
    },
  })
  validatingAgents.set(key, agent)
  return agent
}

function dispatcherFor(config, hasInjectedFetch) {
  if (hasInjectedFetch) return undefined
  if (config.allowPrivate === true) return undefined
  if (config.proxy) return proxyDispatcher(config.proxy)
  return validatingAgent(config.blockFakeIp === true)
}

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])
const HTML_TYPES = ['text/html', 'application/xhtml+xml']

function signalWithTimeout(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (signal === undefined || signal === null) return timeout
  return AbortSignal.any([signal, timeout])
}

function charsetFromContentType(contentType) {
  const match = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType || '')
  return match ? match[1].toLowerCase() : undefined
}

function charsetFromHtml(buffer) {
  const head = buffer.subarray(0, 4096).toString('latin1')
  const meta = /<meta[^>]+charset\s*=\s*["']?([^"'\s/>]+)/i.exec(head)
  if (meta !== null) return meta[1].toLowerCase()
  const httpEquiv = /<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset=([^"'\s;]+)/i.exec(head)
  return httpEquiv !== null ? httpEquiv[1].toLowerCase() : undefined
}

function decodeBody(buffer, contentType) {
  const charset = charsetFromContentType(contentType) || charsetFromHtml(buffer) || 'utf-8'
  try {
    return { text: iconv.decode(buffer, charset), charset }
  } catch {
    return { text: buffer.toString('utf8'), charset: 'utf-8' }
  }
}

async function readCapped(response, maxBytes) {
  if (response.body === null) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error(`页面超过大小上限（${Math.floor(maxBytes / 1024)} KB）`)
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks, total)
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Fetch an article with a manual redirect loop, per-hop SSRF validation, a
 * byte cap, and charset detection (GBK/Big5 pages are common on the Chinese
 * web). Returns HTML plus the final URL after redirects.
 */
export async function fetchHtml(rawUrl, config, options = {}) {
  const dispatcher = dispatcherFor(config, options.fetchImpl !== undefined)
  const fetchImpl = options.fetchImpl ?? undiciFetch
  const signal = signalWithTimeout(options.signal, config.timeoutMs)
  let current = rawUrl

  for (let hop = 0; hop <= config.maxRedirects; hop += 1) {
    const url = await assertPublicUrl(current, config)
    const response = await fetchImpl(url, {
      redirect: 'manual',
      signal,
      ...(dispatcher === undefined ? {} : { dispatcher }),
      headers: {
        'user-agent': config.userAgent,
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })

    if (REDIRECT_STATUS.has(response.status)) {
      const location = response.headers.get('location')
      if (location === null) throw new Error(`HTTP ${response.status} 重定向缺少 Location`)
      current = new URL(location, url).toString()
      if (hop === config.maxRedirects) throw new Error('重定向次数过多')
      continue
    }

    if (!response.ok) {
      throw new Error(`抓取失败：HTTP ${response.status} ${response.statusText}`.trim())
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    const buffer = await readCapped(response, config.maxBytes)
    const finalUrl = response.url || url.toString()

    if (HTML_TYPES.some(type => contentType.includes(type)) || contentType === '') {
      const decoded = decodeBody(buffer, contentType)
      return {
        html: decoded.text,
        finalUrl,
        contentType,
        charset: decoded.charset,
        status: response.status,
        bytes: buffer.length,
      }
    }
    if (contentType.includes('text/plain')) {
      const decoded = decodeBody(buffer, contentType)
      return {
        html: `<!doctype html><html><head><meta charset="utf-8"></head><body><pre>${escapeHtml(decoded.text)}</pre></body></html>`,
        finalUrl,
        contentType,
        charset: decoded.charset,
        status: response.status,
        bytes: buffer.length,
      }
    }
    throw new Error(`不支持的内容类型：${contentType.split(';')[0]}；目前只支持 HTML/纯文本`)
  }

  throw new Error('重定向次数过多')
}
