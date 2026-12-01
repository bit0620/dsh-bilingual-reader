import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertPublicUrl, isPrivateIp } from '../src/security.js'

test('rejects loopback, private, link-local and metadata hosts', async () => {
  for (const url of [
    'http://127.0.0.1/',
    'http://localhost/',
    'http://10.1.2.3/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[fc00::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://metadata.google.internal/',
  ]) {
    await assert.rejects(assertPublicUrl(url), /拒绝/)
  }
})

test('rejects unsupported protocols and malformed urls', async () => {
  await assert.rejects(assertPublicUrl('ftp://example.com/file'), /协议/)
  await assert.rejects(assertPublicUrl('file:///etc/passwd'), /协议/)
  await assert.rejects(assertPublicUrl('not a url'), /URL/)
})

test('allows fake-ip ranges unless blockFakeIp is set', async () => {
  await assert.doesNotReject(assertPublicUrl('http://198.18.0.1/'))
  await assert.rejects(assertPublicUrl('http://198.18.0.1/', { blockFakeIp: true }), /拒绝/)
})

test('isPrivateIp handles IPv4 and IPv6 edge cases', () => {
  assert.equal(isPrivateIp('127.0.0.1'), true)
  assert.equal(isPrivateIp('10.0.0.1'), true)
  assert.equal(isPrivateIp('172.31.255.255'), true)
  assert.equal(isPrivateIp('172.32.0.1'), false)
  assert.equal(isPrivateIp('192.168.0.1'), true)
  assert.equal(isPrivateIp('169.254.1.1'), true)
  assert.equal(isPrivateIp('8.8.8.8'), false)
  assert.equal(isPrivateIp('::1'), true)
  assert.equal(isPrivateIp('fc00::1'), true)
  assert.equal(isPrivateIp('fe80::1'), true)
  assert.equal(isPrivateIp('2001:db8::1'), true)
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true)
  assert.equal(isPrivateIp('2001:4860:4860::8888'), false)
})
