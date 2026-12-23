'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { readSettings } = require('../config')
const { catalog } = require('../pricing')

function temporaryConfig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cnc-config-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, '.env')
}

test('未提供配置文件时仅监听本机且不启用千问', t => {
  const { host, port, qwen } = readSettings(temporaryConfig(t), {})
  assert.equal(host, '127.0.0.1')
  assert.equal(port, 8787)
  assert.equal(qwen.enabled, false)
})

test('重新读取配置即可启用或清除密钥，删除文件后不沿用旧值', t => {
  const file = temporaryConfig(t)
  const enabled = () => readSettings(file, {}).qwen.enabled
  fs.writeFileSync(file, 'DASHSCOPE_API_KEY=offline-file-only\n')
  assert.equal(enabled(), true)
  assert.equal(readSettings(file, { DASHSCOPE_API_KEY: '' }).qwen.enabled, false)
  fs.writeFileSync(file, 'DASHSCOPE_API_KEY=\n')
  assert.equal(enabled(), false)
  fs.writeFileSync(file, 'DASHSCOPE_API_KEY="offline-replaced"\n')
  assert.equal(enabled(), true)
  fs.unlinkSync(file)
  assert.equal(enabled(), false)
})

test('环境变量优先于文件，服务配置序列化不泄露任何密钥', async t => {
  const file = temporaryConfig(t)
  fs.writeFileSync(file, 'HOST=localhost\nPORT=1234\nDASHSCOPE_API_KEY=offline-file-only\n')
  const env = {
    HOST: '127.0.0.1', PORT: '9876', DASHSCOPE_API_KEY: 'offline-env-only',
    QWEN_BASE_URL: 'https://offline.example.invalid/compatible-mode/v1'
  }
  // 只在本地桩中验证实际使用的授权值。
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }))
  const settings = readSettings(file, env)
  assert.equal(settings.host, env.HOST)
  assert.equal(settings.port, 9876)
  assert.equal(settings.qwen.enabled, true)
  assert.doesNotMatch(JSON.stringify(settings), /offline-(file|env)-only/)
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  await assert.rejects(settings.qwen.analyze(png, catalog), { status: 503 })
  assert.equal(request.mock.callCount(), 1)
  assert.equal(request.mock.calls[0].arguments[1].headers.Authorization, 'Bearer offline-env-only')
})
