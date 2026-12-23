'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { createServer } = require('../index')
const { createCamStore } = require('../cam-store')
const { sample } = require('../workflow')
const cam = require('../../docs/cam-sample.json')

const day = 86400000

async function listen(t, camStore, publicOnly = false) {
  const server = createServer({ qwen: { enabled: false }, camStore, publicOnly })
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  return async function request(route, body, status = 200) {
    const response = await fetch(origin + route, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    assert.equal(response.status, status, route)
    assert.match(response.headers.get('cache-control') || '', /no-store/)
    return response
  }
}

async function start(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cnc-share-http-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  let now = Date.parse('2027-01-08T07:10:00Z')
  const camStore = createCamStore(dir, { now: () => now })
  const request = await listen(t, camStore)
  const startPublic = () => listen(t, camStore, true)
  async function json(route, body, status) {
    return (await request('/api/cam/' + route, body, status)).json()
  }
  async function issue(quantity = sample.quantity) {
    const payload = { part: { ...sample, quantity }, cam }
    const { previewId } = await json('preview', payload)
    const order = await json('quote', { ...payload, previewId })
    return { order, manage: 'quotes/' + order.id + '/share' }
  }
  async function unavailable(token) {
    const api = await json('shared/' + token, undefined, 404)
    const page = await request('/s/' + token, undefined, 404)
    for (const data of [JSON.stringify(api), await page.text()]) {
      assert.ok(!data.includes(sample.name))
      assert.doesNotMatch(data, /CQ-[0-9A-F]{24}|programFingerprint|previewId/)
    }
  }
  return { request, json, issue, unavailable, startPublic, now: () => now, advance(ms) { now += ms } }
}

test('分享报价单只显示客户字段，分享编号和链接不能查到内部原单', async t => {
  const { request, json, issue, now } = await start(t)
  const { order, manage } = await issue()
  const { createdAt, source, programId, programVersion, materialName, precisionName, finishName } = order
  const { name, quantity, length, width, height } = order.part
  const { total, unit } = order.cost
  const summary = {
    createdAt, source, programId, programVersion,
    part: { name, quantity, length, width, height }, materialName, precisionName, finishName,
    cost: { total, unit }, time: { machineMin: order.time.machineMin }
  }
  const customerPath = 'quotes/' + order.id + '/customer'
  assert.deepEqual(await json(customerPath), summary)
  await json(customerPath, { cost: { total: 1 }, source: 'cam' }, 405)
  assert.deepEqual(await json(customerPath), summary)
  assert.deepEqual(await json(manage), { active: false })
  const share = await json(manage, {})
  assert.equal(share.active, true)
  assert.match(share.token, /^[a-f0-9]{64}$/)
  assert.match(share.reference, /^QS-[A-F0-9]{12,16}$/)
  assert.equal(Date.parse(share.expiresAt), now() + 7 * day)
  assert.deepEqual(await json(manage), share)
  assert.deepEqual(await json(customerPath), summary)
  const customer = await json('shared/' + share.token)
  assert.deepEqual(customer, { ...summary, id: share.reference, expiresAt: share.expiresAt })
  const page = await request('/s/' + share.token)
  assert.match(page.headers.get('content-type'), /text\/html/)
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  const html = await page.text()
  const amount = '¥' + total.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  for (const value of [name, '样例试算单', share.reference, programVersion, amount]) {
    assert.ok(html.includes(value), value)
  }
  assert.doesNotMatch(html, /成本|加价|费率|刀具清单|采购单价|\/api\/cam\/quotes\//)
  for (const value of [order.id, order.previewId, order.programFingerprint, share.token]) {
    assert.ok(!html.includes(value))
  }
  for (const key of [share.reference, share.token]) {
    await json('quotes/' + key, undefined, 404)
    await json('quotes/' + key + '/share', undefined, 404)
  }
})

test('公开服务只读有效分享，隔离内部报价和管理接口，管理端撤销后立即失效', async t => {
  const { issue, json, startPublic } = await start(t)
  const read = await startPublic()
  const { order, manage } = await issue()
  const share = await json(manage, {})
  const orderPath = '/api/cam/quotes/' + order.id
  const api = '/api/cam/shared/' + share.token
  const page = '/s/' + share.token
  assert.deepEqual(await (await read(api)).json(), await json('shared/' + share.token))
  assert.ok((await (await read(page)).text()).includes(share.reference))

  for (const route of ['/', '/api/config', '/api/process-library', orderPath,
    orderPath + '/print', orderPath + '/customer', orderPath + '/share']) {
    await read(route, undefined, 404)
  }
  for (const route of ['/api/cam/quote', '/api/program', orderPath + '/share', orderPath + '/share/revoke']) {
    await read(route, {}, 404)
  }
  for (const route of [api, page]) await read(route, { cost: { total: 1 } }, 405)
  assert.deepEqual(await json(manage), share)
  assert.deepEqual(await json('quotes/' + order.id), order)

  await json(manage + '/revoke', {})
  for (const route of [api, page]) {
    const text = await (await read(route, undefined, 404)).text()
    assert.ok(!text.includes(order.part.name))
    assert.ok(!text.includes(share.reference))
  }
})

test('同程序不同批量独立分享，撤销后旧链接不可恢复，原始存档不变', async t => {
  const { json, issue, unavailable, now, advance } = await start(t)
  const first = await issue(10)
  const second = await issue(20)
  const a = await json(first.manage, { days: 30 })
  const b = await json(second.manage, { days: 7 })
  assert.equal(Date.parse(a.expiresAt), now() + 30 * day)
  assert.notEqual(a.token, b.token)
  advance(day)
  assert.deepEqual(await json(first.manage, { days: 30 }), a)
  assert.deepEqual(await json(first.manage + '/revoke', {}), { active: false })
  assert.deepEqual(await json(first.manage), { active: false })
  await unavailable(a.token)
  const next = await json(first.manage, {})
  assert.notEqual(next.token, a.token)
  await unavailable(a.token)
  assert.equal((await json('shared/' + next.token)).part.quantity, 10)
  assert.equal((await json('shared/' + b.token)).part.quantity, 20)
  assert.deepEqual(await json('quotes/' + first.order.id), first.order)
})

test('分享有效期到点即失效，重建后旧链接仍不可访问', async t => {
  const { json, issue, unavailable, advance } = await start(t)
  const { manage } = await issue()
  const share = await json(manage, { days: 1 })
  advance(day - 1)
  assert.equal((await json('shared/' + share.token)).id, share.reference)
  advance(1)
  await unavailable(share.token)
  assert.deepEqual(await json(manage), { active: false })
  const next = await json(manage, { days: 1 })
  assert.notEqual(next.token, share.token)
  await unavailable(share.token)
})

test('拒绝非法期限和客户端定价，不存在的报价不能分享，异常撤销不改变分享状态', async t => {
  const { json, issue, unavailable } = await start(t)
  const { manage } = await issue()
  await json('quotes/CQ-000000000000000000000000/share', {}, 404)
  for (const body of [{ days: 0 }, { days: 1.5 }, { days: 31 }, { days: null }, { cost: { total: 1 } }]) {
    await json(manage, body, 400)
  }
  assert.deepEqual(await json(manage), { active: false })
  await unavailable('0'.repeat(64))
  const share = await json(manage, {})
  await json(manage + '/revoke', { days: 1 }, 400)
  assert.deepEqual(await json(manage), share)
})
