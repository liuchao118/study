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
const { catalog } = require('../pricing')

// 只替换识图服务。几何来自样图标注，编程、扫掠、计价和存档都使用实际实现。
const mount = (x, y) => ({ x, y, levels: [{ diameterMm: 9, depthMm: 24 }, { diameterMm: 16, depthMm: 9 }] })
const geometry = {
  cornerRadiusMm: 12, chamferMm: 1,
  holes: [mount(13, 13), mount(107, 13), {
    x: 60, y: 40, levels: [
      { diameterMm: 42, depthMm: 24 }, { diameterMm: 54, depthMm: 6 }, { diameterMm: 64, depthMm: 2 }
    ]
  }, mount(13, 67), mount(107, 67)]
}
const simulation = { geometry, confirmed: true, rapidMmMin: 12000 }
const part = { ...sample, allowance: 2, ratePerHour: 147, pricePerKg: 31, removalPct: 1,
  recovery: { mode: 'budget', ratePct: 75, pricePerKg: 9 } }
const options = { utilizationPct: 80, extraLoss: 7, programmingRate: 168 }

async function start(t, qwen = { enabled: false }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cnc-generated-'))
  const server = createServer({ qwen, camStore: createCamStore(dir) })
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await fs.rm(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  return async function request(route, body, status = 200) {
    const url = origin + (route.startsWith('/') ? '' : '/api/cam/') + route
    const response = await fetch(url, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    const result = response.headers.get('content-type').includes('text/html') ? await response.text() : await response.json()
    assert.equal(response.status, status, route + ' ' + (result.error || ''))
    return result
  }
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' ≠ ' + expected)
}
const cents = n => Math.round(n * 100)

// 独立复核本图的直线、四分之一圆和整圆。圆弧按半径和圆心角计，不能用弦长。
function travel({ mode, from, to, center }) {
  const chord = Math.hypot(...to.map((v, i) => v - from[i]))
  if (mode === 'rapid' || mode === 'line') return chord
  assert.ok(mode === 'ccw' || mode === 'cw')
  const radius = Math.hypot(from[0] - center[0], from[1] - center[1])
  close(Math.hypot(to[0] - center[0], to[1] - center[1]), radius)
  if (chord === 0) return 2 * Math.PI * radius
  close(chord, Math.SQRT2 * radius)
  return Math.PI * radius / 2
}

function verifyBilling(quote) {
  const { simulation: sim, time, stock, cost } = quote
  assert.equal(quote.source, 'simulated')
  assert.equal(sim.passed, true)
  assert.equal(sim.rapidCollisions, 0)
  assert.ok(sim.volumeErrorPct <= 0.5)
  assert.deepEqual(sim.geometry, geometry)
  assert.deepEqual([...new Set(sim.paths.map(p => p.setup))], [1, 2])
  assert.equal(quote.operations.length, sim.paths.length)
  const cuts = { roughing: 0, finishing: 0, drilling: 0 }
  let feed = 0, rapid = 0, change = 0, segments = 0
  for (const [i, step] of sim.paths.entries()) {
    const op = quote.operations[i]
    let cutting = 0, positioning = 0
    for (const move of step.moves) {
      if (move.mode === 'rapid') positioning += travel(move)
      else cutting += travel(move)
      segments++
    }
    close(op.lengthMm, cutting)
    close(op.cutMin, cutting / step.feedMmMin)
    close(op.rapidSec, positioning * 60 / simulation.rapidMmMin)
    cuts[step.kind] += cutting / step.feedMmMin
    change += step.toolChangeSec / 60
    feed += cutting
    rapid += positioning
  }
  assert.equal(sim.segmentCount, segments)
  close(sim.feedMm, feed)
  close(sim.rapidMm, rapid)
  close(time.rapidMin, rapid / simulation.rapidMmMin)
  close(time.toolChangeMin, change)
  for (const [kind, min] of Object.entries(cuts)) {
    assert.ok(min > 0)
    close(time[kind + 'Min'], min)
  }
  const cycle = cuts.roughing + cuts.finishing + cuts.drilling + change + rapid / simulation.rapidMmMin +
    time.handlingMin + time.clampingMin + time.flipMin
  const batch = cycle * part.quantity + time.setupMin + time.firstArticleMin
  close(time.cycleMin, cycle)
  close(time.machineMin, batch)
  close(time.totalMin, batch + time.programmingMin)
  assert.equal(cents(cost.machining), cents(batch * part.ratePerHour / 60))
  assert.equal(cents(cost.programming), cents(time.programmingMin * options.programmingRate / 60))

  const size = [part.length, part.width, part.height].map(n => n + 2 * part.allowance)
  assert.deepEqual([stock.length, stock.width, stock.height], size)
  const grossCm3 = size[0] * size[1] * size[2] / 1000
  const density = catalog.materials.find(m => m.id === part.material).density
  close(sim.operationRemovedCm3.reduce((a, b) => a + b, 0), sim.removedCm3)
  close(sim.remainingCm3 + sim.removedCm3, grossCm3)
  close(stock.removedCm3, sim.removedCm3)
  close(stock.netWeightKg, sim.remainingCm3 * density / 1000)
  close(stock.weightKg, grossCm3 * density / 1000)
  close(quote.part.removalPct, (1 - sim.remainingCm3 * 1000 / (part.length * part.width * part.height)) * 100)
  assert.notEqual(quote.part.removalPct, part.removalPct)
  const purchased = stock.weightKg * part.quantity * 100 / options.utilizationPct
  const credit = sim.removedCm3 * density / 1000 * part.quantity * part.recovery.ratePct / 100 * part.recovery.pricePerKg
  close(stock.purchaseWeightKg, purchased)
  assert.equal(cents(stock.grossMaterial), cents(purchased * part.pricePerKg + options.extraLoss))
  assert.equal(cents(stock.recovery), cents(credit))
  assert.equal(cents(cost.material), cents(stock.grossMaterial) - cents(credit))
}

test('千问读图后确认孔表，按双面刀位仿真核算机时和材料，版本单私有刀位不进分享或打印', async t => {
  const image = 'data:image/png;base64,' + await fs.readFile(path.resolve(__dirname, '../../src/static/sample.png'), 'base64')
  let calls = 0
  const request = await start(t, { enabled: true, async camGeometry(url, input) {
    calls++
    assert.equal(url, image)
    assert.equal(input.material, part.material)
    assert.equal(input.holes, part.holes)
    return geometry
  } })
  const recognized = await request('geometry', { image, part })
  assert.deepEqual(recognized, { source: 'qwen', geometry })
  const payload = { part, simulation: { ...simulation, geometry: recognized.geometry }, options }
  const preview = await request('preview', payload)
  verifyBilling(preview)
  const order = await request('quote', { ...payload, previewId: preview.previewId })
  assert.equal(calls, 1)
  assert.deepEqual(order, { ...preview, id: order.id, createdAt: order.createdAt })
  const internal = 'quotes/' + order.id
  assert.deepEqual(await request(internal), order)
  const share = await request(internal + '/share', {})
  const customer = await request('shared/' + share.token)
  assert.equal(customer.source, 'simulated')
  assert.equal(customer.cost.total, preview.cost.total)
  assert.equal(customer.time.machineMin, preview.time.machineMin)
  const sharedPage = await request('/s/' + share.token)
  const print = await request(internal + '/print')
  for (const text of [JSON.stringify(customer), sharedPage, print]) {
    assert.ok(text.includes(order.programVersion))
    assert.doesNotMatch(text, /simulation|paths|moves|feedMmMin|previewRows|toolNumber|operationRemovedCm3/)
    for (const value of [order.simulationId, order.programFingerprint, order.previewId]) assert.ok(!text.includes(value))
  }
  assert.ok(!sharedPage.includes(order.id))
  assert.ok(!JSON.stringify(customer).includes(order.id))
})

test('移动孔位更新程序与仿真版本，改批量只改报价，旧预览不能代替出单重算', async t => {
  const request = await start(t)
  const payload = { part, simulation }
  const original = await request('preview', payload)
  const shifted = structuredClone(payload)
  shifted.simulation.geometry.holes[0].x += 1
  const moved = await request('preview', shifted)
  assert.equal(moved.programId, original.programId)
  for (const field of ['previewId', 'programVersion', 'programFingerprint', 'simulationId']) {
    assert.notEqual(moved[field], original[field], field)
  }
  await request('quote', { ...shifted, previewId: original.previewId }, 409)
  const single = await request('preview', { ...payload, part: { ...part, quantity: 1 } })
  assert.equal(single.programVersion, original.programVersion)
  assert.equal(single.programFingerprint, original.programFingerprint)
  assert.notEqual(single.previewId, original.previewId)
  close(original.time.machineMin - single.time.machineMin, original.time.cycleMin * (part.quantity - 1))
  assert.equal(original.cost.programming, single.cost.programming)
  close(original.stock.purchaseWeightKg, single.stock.purchaseWeightKg * part.quantity)
})

test('缺少几何确认、混用刀路或客户端上传仿真结果时拒绝报价', async t => {
  const request = await start(t)
  await request('geometry', { part }, 503)
  for (const bad of [
    { confirmed: false }, { confirmed: 'true' }, { paths: [] }, { removedCm3: 1 }, { passed: true },
    { rapidMmMin: 0 }, { geometry: { ...geometry, holes: geometry.holes.slice(1) } }
  ]) await request('preview', { part, simulation: { ...simulation, ...bad } }, 400)
  await request('preview', { part, simulation, toolpath: { operations: [] } }, 400)
  await request('quote', { part, simulation, cost: { total: 1 }, previewId: '0'.repeat(64) }, 400)
})
