'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createCamStore, renderCamQuote } = require('../cam-store')

async function testDirectory(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cnc-cam-store-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return path.join(root, 'quotes')
}

function preview(overrides) {
  return {
    source: 'cam', programId: 'PLATE/101', programVersion: 'V1.2',
    programFingerprint: 'a'.repeat(64), previewId: 'b'.repeat(64),
    materialName: '铝合金 6061', precisionName: '普通', finishName: '本色氧化',
    part: { name: '支架', length: 100, width: 40, height: 20, quantity: 10, pricePerKg: 39.38 },
    time: { machineMin: 223.456, programmingMin: 36.23 },
    cost: { subtotal: 1190.82, markup: 43.68, total: 1234.5, unit: 123.45 },
    ...overrides
  }
}

test('重复提交跨实例只出一张单，重启后按原单号和时间读取快照', async t => {
  const dir = await testDirectory(t)
  const original = preview()
  const records = await Promise.all(Array.from({ length: 8 }, () => createCamStore(dir).save(original)))
  const first = records[0]
  for (const row of records) assert.deepEqual(row, first)
  assert.match(first.id, /^CQ-[A-F0-9]{24}$/)
  assert.equal(new Date(first.createdAt).toISOString(), first.createdAt)
  original.cost.total = 0
  records[1].part.name = '已改名'
  const reopened = createCamStore(dir)
  assert.deepEqual(await reopened.get(first.id), first)
  assert.deepEqual(await reopened.save(preview()), first)
  assert.ok((await fs.readdir(dir)).every(file => !file.endsWith('.tmp')))
})

test('程序版本绑定排除批量和价格，禁止覆盖已有加工内容，估算、样例与 CAM 独立', async t => {
  const dir = await testDirectory(t)
  const store = createCamStore(dir)
  const first = await store.save(preview())
  const second = await store.save(preview({
    previewId: 'c'.repeat(64), part: { ...first.part, quantity: 20 }, cost: { total: 2400, unit: 120 }
  }))
  assert.notEqual(second.id, first.id)
  const changed = preview({ programFingerprint: 'd'.repeat(64), previewId: 'e'.repeat(64) })
  await assert.rejects(createCamStore(dir).save(changed), { status: 409 })
  const revision = await store.save({ ...changed, programVersion: 'V1.3', previewId: 'f'.repeat(64) })
  assert.equal(revision.programVersion, 'V1.3')
  const sample = await store.save({ ...changed, source: 'sample', previewId: '1'.repeat(64) })
  const estimate = await store.save({ ...changed, source: 'estimate', previewId: '2'.repeat(64) })
  assert.match(renderCamQuote(sample), /样例试算单/)
  assert.match(renderCamQuote(estimate), /刀路估算单/)
  assert.deepEqual(await store.get(first.id), first)
})

test('并发抢占同一版本时，仅能绑定一份加工内容', async t => {
  const dir = await testDirectory(t)
  const results = await Promise.allSettled(['a', 'c'].map(char => createCamStore(dir).save(
    preview({ programFingerprint: char.repeat(64), previewId: char.repeat(64) })
  )))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409)
})

test('查询和存档均拒绝路径穿越，查询不存在的单号不创建目录', async t => {
  const dir = await testDirectory(t)
  const store = createCamStore(dir)
  for (const id of ['../.env', '../CQ-' + 'A'.repeat(24), 'CQ-' + 'A'.repeat(24), '', null, []]) {
    await assert.rejects(store.get(id), { status: 404 })
  }
  await assert.rejects(store.save(preview({ previewId: '../outside' })), { status: 400 })
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' })
})

test('客户打印页保留程序版本、来源、整批时间和售价，转义文本并隐藏费率与成本', async t => {
  const store = createCamStore(await testDirectory(t))
  const input = preview({ programId: '件 A&B', programVersion: 'V1.2<改>' })
  input.part.name = '<img src=x onerror="alert(1)">'
  const record = await store.save(input)
  const page = renderCamQuote(await store.get(record.id))
  for (const value of [record.id, '铣算 CNC', '件 A&amp;B', 'V1.2&lt;改&gt;', '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;',
    '依据导入的 CAM 报告，未核验外部仿真', '整批预计机时', '223.46 分钟', '10 件', '¥123.45', '¥1,234.50',
    'NC 仿真审核', '@media print', 'window.print()']) assert.ok(page.includes(value), value)
  for (const value of ['<img', '39.38', '36.23', '1190.82', '43.68', '成本', '加价', '费率',
    record.programFingerprint, record.previewId]) assert.ok(!page.includes(value), value)
})
