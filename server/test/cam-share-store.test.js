'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createCamStore, customerQuote, renderCamQuote } = require('../cam-store')

const day = 86400000
const inactive = { status: 404, message: '分享已失效或不存在' }
const start = Date.UTC(2026, 11, 23, 7, 8, 9)

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cnc-public-quote-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  let clock = start
  const open = () => createCamStore(dir, { now: () => clock })
  const store = open()
  const order = await store.save({
    source: 'sample', programId: 'PLATE-01', programVersion: 'v1.1',
    programFingerprint: 'a'.repeat(64), previewId: 'b'.repeat(64),
    materialName: '铝合金 6061', precisionName: '普通', finishName: '本色氧化',
    part: { name: '安装板', length: 100, width: 40, height: 20, quantity: 10,
      pricePerKg: 39.38, machineRule: { actualHours: 11.2 } },
    operations: [{ title: '内部刀路' }], ratePerHour: 234.56, warnings: ['内部警告'],
    time: { machineMin: 223.456, programmingMin: 36.23 },
    cost: { subtotal: 1190.82, markup: 43.68, total: 1234.5, unit: 123.45 }
  })
  return { dir, open, store, order, tick: value => { clock += value } }
}

test('跨实例并发创建复用单个分享编号、凭证和期限，原档不变', async t => {
  const { dir, open, order, tick } = await setup(t)
  assert.deepEqual(await open().shareStatus(order.id), { active: false })
  const results = await Promise.all(Array.from({ length: 12 }, () => open().createShare(order.id)))
  const first = results[0]
  assert.equal(first.active, true)
  assert.match(first.reference, /^QS-[A-F0-9]{16}$/)
  assert.match(first.token, /^[a-f0-9]{64}$/)
  assert.equal(first.expiresAt, new Date(start + 7 * day).toISOString())
  results.forEach(row => assert.deepEqual(row, first))
  tick(5 * day)
  assert.deepEqual(await open().createShare(order.id, 30), first)
  assert.deepEqual(await open().shareStatus(order.id), first)
  assert.deepEqual(await open().get(order.id), order)
  for (const name of await fs.readdir(dir)) {
    assert.ok(!name.includes(first.token) && !name.endsWith('.tmp'))
    assert.equal((await fs.stat(path.join(dir, name))).mode & 0o077, 0)
  }
})

test('客户数据和打印版只含展示字段，旧编号、凭证、采购和刀路不外泄', async t => {
  const { order, store } = await setup(t)
  const { token, reference, expiresAt } = await store.createShare(order.id, 1)
  const result = await store.sharedQuote(token)
  assert.deepEqual(result, {
    source: 'sample', id: reference, createdAt: order.createdAt, expiresAt, programId: 'PLATE-01', programVersion: 'v1.1',
    materialName: '铝合金 6061', precisionName: '普通', finishName: '本色氧化',
    part: { name: '安装板', length: 100, width: 40, height: 20, quantity: 10 },
    time: { machineMin: 223.456 }, cost: { total: 1234.5, unit: 123.45 }
  })
  const page = renderCamQuote(result)
  for (const field of ['样例试算单', '分享编号', reference, '有效至', '2026年12月24日', '15:08:09',
    '北京时间', '1,234.50', '223.46 分钟', 'v1.1']) assert.ok(page.includes(field), field)
  for (const field of [order.id, order.programFingerprint, order.previewId, token, '39.38', '234.56',
    '内部警告', '内部刀路', '43.68', '1190.82', '36.23']) assert.ok(!page.includes(field), field)
  await assert.rejects(store.get(reference), { status: 404 })
  await assert.rejects(store.sharedQuote(reference), inactive)
  await assert.rejects(store.sharedQuote(order.id), inactive)
  result.cost.total = 0
  assert.equal((await store.sharedQuote(token)).cost.total, 1234.5)
})

test('用户文本中的内部单号和指纹不进入公开信息，离线客户版不回退至内部单号', async t => {
  const { order } = await setup(t)
  order.programId = 'P-' + order.id
  order.programVersion = 'v1.' + order.previewId
  order.part.name = '<img onerror="alert(1)"> ' + order.id.toLowerCase()
  const result = customerQuote(order)
  assert.ok(!Object.hasOwn(result, 'id') && !Object.hasOwn(result, 'expiresAt'))
  assert.equal(customerQuote(order, order.id).id, undefined)
  assert.doesNotMatch(JSON.stringify(result), /CQ-|[a-f0-9]{64}/i)
  const printed = renderCamQuote(result)
  assert.match(printed, /&lt;img/)
  assert.doesNotMatch(printed, /<img|有效至|分享编号|undefined|CQ-/i)
})

test('到期边界自动失效，重开后独立计时，撤销不影响旧单，旧链接不能复活', async t => {
  const { dir, open, order, tick } = await setup(t)
  const { token } = await open().createShare(order.id, 1)
  const files = await fs.readdir(dir)
  tick(day - 1)
  assert.equal((await open().sharedQuote(token)).cost.total, 1234.5)
  tick(1)
  await assert.rejects(open().sharedQuote(token), inactive)
  assert.deepEqual(await fs.readdir(dir), files)
  assert.deepEqual(await open().shareStatus(order.id), { active: false })
  const next = await open().createShare(order.id, 30)
  assert.notEqual(next.token, token)
  assert.equal(next.expiresAt, new Date(start + 31 * day).toISOString())
  await assert.rejects(open().sharedQuote(token), inactive)
  await Promise.all(Array.from({ length: 8 }, () => open().revokeShare(order.id)))
  assert.deepEqual(await open().revokeShare(order.id), { active: false })
  assert.deepEqual(await open().shareStatus(order.id), { active: false })
  const restored = await open().createShare(order.id)
  assert.notEqual(restored.reference, next.reference)
  tick(-day)
  await assert.rejects(open().sharedQuote(token), inactive)
  await assert.rejects(open().sharedQuote(next.token), inactive)
  assert.equal((await open().sharedQuote(restored.token)).id, restored.reference)
  assert.deepEqual(await open().get(order.id), order)
})

test('同一版本新报价可独立分享和撤销，分享读取不随调价变化', async t => {
  const { store, order } = await setup(t)
  const revised = await store.save({ ...order, previewId: 'c'.repeat(64), cost: { total: 2000, unit: 200 } })
  const a = await store.createShare(order.id)
  const b = await store.createShare(revised.id)
  assert.notEqual(a.token, b.token)
  assert.notEqual(a.reference, b.reference)
  assert.equal((await store.sharedQuote(a.token)).cost.total, 1234.5)
  assert.equal((await store.sharedQuote(b.token)).cost.total, 2000)
  await store.revokeShare(revised.id)
  await assert.rejects(store.sharedQuote(b.token), inactive)
  assert.deepEqual(await store.shareStatus(order.id), a)
})

test('拒绝非法期限、未知单号、路径穿越和非法凭证，不为错误请求创建文件', async t => {
  const { store, order, dir } = await setup(t)
  const files = await fs.readdir(dir)
  for (const n of [null, -1, 0, 2, 365, '7', true, [], {}]) {
    await assert.rejects(store.createShare(order.id, n), { status: 400 })
  }
  for (const id of ['../.env', null, 'CQ-' + '1'.repeat(24), 'QS-' + 'A'.repeat(16)]) {
    await assert.rejects(store.createShare(id), { status: 404 })
    await assert.rejects(store.shareStatus(id), { status: 404 })
    await assert.rejects(store.revokeShare(id), { status: 404 })
  }
  for (const token of ['../.env', '', null, [], 'a'.repeat(63), 'A'.repeat(64), 'f'.repeat(64)]) {
    await assert.rejects(store.sharedQuote(token), inactive)
  }
  assert.deepEqual(await fs.readdir(dir), files)
})
