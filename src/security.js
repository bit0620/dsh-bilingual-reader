import dns from 'node:dns/promises'
import net from 'node:net'

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.lan',
]

const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata',
])

function ipv4Parts(ip) {
  const parts = ip.split('.').map(Number)
  return parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255)
    ? parts
    : null
}

function isPrivateIpv4(ip, options = {}) {
  const parts = ipv4Parts(ip)
  if (parts === null) return false
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0) return true
  if (a === 192 && b === 168) return true
  // 198.18.0.0/15 is RFC 2544 benchmarking space, but Clash/Mihomo TUN mode
  // hands out fake IPs from this range for every domain. Blocking it by
  // default would break fetching for a large share of Chinese DSH users.
  // Set DSH_BILINGUAL_BLOCK_FAKE_IP=1 to reject it and keep the strict SSRF
  // guarantee (at the cost of breaking fake-IP TUN mode).
  if (a === 198 && (b === 18 || b === 19)) return options.blockFakeIp === true
  if (a >= 224) return true
  return false
}

function ipv6Hextets(rawIp) {
  const text = rawIp.toLowerCase().split('%')[0]
  if (net.isIP(text) !== 6) return null
  const halves = text.split('::')
  if (halves.length > 2) return null

  function parsePart(part) {
    if (part === '') return []
    const pieces = []
    for (const piece of part.split(':')) {
      if (piece.includes('.')) {
        const v4 = ipv4Parts(piece)
        if (v4 === null) return null
        pieces.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(piece)) return null
        pieces.push(Number.parseInt(piece, 16))
      }
    }
    return pieces
  }

  const head = parsePart(halves[0])
  if (head === null) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const tail = parsePart(halves[1])
  if (tail === null) return null
  const missing = 8 - head.length - tail.length
  if (missing < 0) return null
  return [...head, ...Array(missing).fill(0), ...tail]
}

function embeddedIpv4(high, low) {
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
}

function isPrivateIpv6(rawIp, options = {}) {
  const h = ipv6Hextets(rawIp)
  if (h === null) return false
  const zeroPrefix = count => h.slice(0, count).every(value => value === 0)

  if (zeroPrefix(7)) return h[7] === 0 || h[7] === 1
  // IPv4-mapped ::ffff:0:0/96. WHATWG URL canonicalizes every mapped form
  // (::ffff:127.0.0.1, 0:0:0:0:0:ffff:7f00:1) to ::ffff:7f00:1.
  if (zeroPrefix(5) && h[5] === 0xffff) {
    return isPrivateIpv4(embeddedIpv4(h[6], h[7]), options)
  }
  // IPv4-compatible ::/96 (deprecated, but still routable on some stacks).
  if (zeroPrefix(6)) return isPrivateIpv4(embeddedIpv4(h[6], h[7]), options)
  // NAT64 64:ff9b::/96.
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every(value => value === 0)) {
    return isPrivateIpv4(embeddedIpv4(h[6], h[7]), options)
  }
  // 6to4 2002::/16 embeds the IPv4 address in the next two hextets.
  if (h[0] === 0x2002) return isPrivateIpv4(embeddedIpv4(h[1], h[2]), options)
  // Unique local fc00::/7, link-local fe80::/10, deprecated site-local fec0::/10.
  if ((h[0] & 0xfe00) === 0xfc00) return true
  if ((h[0] & 0xffc0) === 0xfe80) return true
  if ((h[0] & 0xffc0) === 0xfec0) return true
  // Multicast ff00::/8.
  if ((h[0] & 0xff00) === 0xff00) return true
  // Documentation 2001:db8::/32.
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true
  return false
}

export function isPrivateIp(ip, options = {}) {
  const version = net.isIP(ip)
  if (version === 4) return isPrivateIpv4(ip, options)
  if (version === 6) return isPrivateIpv6(ip, options)
  return false
}

function bareHostname(hostname) {
  return hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '')
}

/**
 * Resolve and reject hosts that point at loopback, private networks,
 * link-local, CGNAT, multicast, or cloud metadata endpoints. The URL can come
 * from a model, so it must be treated as hostile.
 */
export async function assertPublicUrl(rawUrl, config = {}) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error('URL 格式不正确，需要以 http:// 或 https:// 开头')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`不支持的协议：${url.protocol}；只允许 http/https`)
  }
  const host = bareHostname(url.hostname)
  if (host === '') throw new Error('URL 缺少主机名')
  if (config.allowPrivate === true) return url

  if (BLOCKED_HOSTS.has(host)) throw new Error(`拒绝访问本机/内网地址：${host}`)
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) throw new Error(`拒绝访问本机/内网地址：${host}`)
  }

  const ipOptions = { blockFakeIp: config.blockFakeIp === true }
  if (net.isIP(host) !== 0) {
    if (isPrivateIp(host, ipOptions)) throw new Error(`拒绝访问本机/内网地址：${host}`)
    return url
  }

  let addresses
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true })
  } catch {
    throw new Error(`无法解析域名：${host}`)
  }
  if (addresses.length === 0) throw new Error(`域名没有可用地址：${host}`)
  for (const { address } of addresses) {
    if (isPrivateIp(address, ipOptions)) {
      throw new Error(`域名 ${host} 解析到内网地址 ${address}，已拒绝`)
    }
  }
  return url
}

export async function assertResponseUrl(responseUrl, config) {
  return assertPublicUrl(responseUrl, config)
}
