'use strict'

// 仅 --live 发送项目自带样图。--replay 在本地执行报价公式，无需启动服务。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')

const { values: { live, replay, out, 'reuse-analysis': reuse } } = parseArgs({ options: {
  live: { type: 'boolean' }, replay: { type: 'string' }, out: { type: 'string' },
  'reuse-analysis': { type: 'string' }
} })
const record = { ms: {}, adjusted: {} }
function redact(key, value) {
  if (/image|base64|authorization|api.?key|token|secret|password/i.test(key)) return undefined
  if (typeof value === 'string' && /data:image|Bearer\s|sk-[\w-]{8,}|[A-Za-z0-9+/]{300,}/i.test(value)) return '[已移除]'
  return value
}
function save() {
  if (out) writeFileSync(out, JSON.stringify(record, redact, 2) + '\n', { mode: 0o600 })
}

async function post(route, data, name = route) {
  assert.ok(live)
  const start = Date.now()
  const response = await fetch('http://127.0.0.1:8787/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    redirect: 'error', signal: AbortSignal.timeout(190000)
  })
  const result = JSON.parse(await response.text(), redact)
  record.ms[name] = Date.now() - start
  if (route !== 'quote') record[route] = result
  else if (!response.ok) record.failedQuote = { name, status: response.status, error: result.error }
  save() // 在做任何断言前留下本次接口结果，便于复查缺项或格式错误。
  if (!response.ok) throw new Error(route + ' HTTP ' + response.status + ' ' + result.error)
  return result
}

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' ≠ ' + expected)

// 从样图尺寸逐圈复算刀心长度，不使用后端给出的层数、径向圈数或周长。
function verifyProfile({ part, toolpath }) {
  const perimeter = 2 * (120 + 80 - 4 * 12) + 2 * Math.PI * 12
  assert.equal(part.allowance, 2)
  const profiles = toolpath.operations.filter(op => op.geometry?.mode === 'profile')
  assert.deepEqual(profiles.map(op => op.kind), ['roughing', 'finishing'], '应依次覆盖粗铣与精铣外轮廓')
  const finish = profiles[0].geometry.finishAllowanceMm
  assert.ok(finish > 0 && finish < part.allowance)
  for (const op of profiles) {
    const g = op.geometry
    assert.equal(g.radiusMm, 12)
    assert.equal(g.finishAllowanceMm, finish)
    close(g.perimeterMm, perimeter)
    const rough = op.kind === 'roughing'
    const from = rough ? part.allowance : finish
    const to = rough ? finish : 0
    close(g.radialStockMm, from - to)
    assert.ok(g.stepoverMm > 0 && g.stepoverMm <= g.toolDiameterMm && g.stepdownMm > 0)
    const layers = Math.ceil(24 / g.stepdownMm - 1e-10)
    const sidePasses = Math.ceil((from - to) / g.stepoverMm - 1e-10)
    assert.equal(g.layers, layers)
    assert.equal(g.passesPerLayer, sidePasses)
    assert.equal(g.passes, layers * sidePasses)
    let perLayer = 0
    for (let j = 1; j <= sidePasses; j++) {
      const remaining = Math.max(to, from - g.stepoverMm * j)
      perLayer += perimeter + 2 * Math.PI * (g.toolDiameterMm / 2 + remaining)
    }
    close(op.lengthMm, perLayer * layers)
  }
  const edges = toolpath.operations.filter(op => op.geometry?.mode === 'chamfer')
  assert.deepEqual(edges.map(op => op.geometry.edge).sort(), ['bottom', 'top'], '应分别计入上下两条外缘')
  for (const { geometry: g, lengthMm } of edges) {
    assert.equal(g.radiusMm, 12)
    assert.equal(g.chamferMm, 1)
    assert.equal(g.passes, 1)
    close(g.perimeterMm, perimeter)
    close(lengthMm, g.edgeLengthMm ?? perimeter)
  }
}

function verify({ part, stock, toolpath, time, cost }) {
  assert.deepEqual([stock.length, stock.width], [124, 84])
  const holes = new Map()
  const faces = new Set()
  let cycle = time.handlingMin
  for (const op of toolpath.operations) {
    const g = op.geometry
    if (g?.mode === 'face') {
      faces.add(op.setup)
      assert.ok(['length', 'width'].includes(g.direction))
      const cross = g.direction === 'length' ? stock.width : stock.length
      const passes = 1 + Math.ceil(Math.max(0, cross - g.toolDiameterMm) / g.stepoverMm - 1e-10)
      assert.equal(g.passesPerLayer, passes)
      assert.equal(g.passes, passes * g.layers)
      close(g.passLengthMm, stock[g.direction] + g.toolDiameterMm)
      close(op.lengthMm, g.passes * g.passLengthMm)
    } else if (g?.mode === 'hole') {
      if (!holes.has(g.group)) holes.set(g.group, [])
      const group = holes.get(g.group)
      const from = group.at(-1)?.[0] || 0
      assert.equal(g.fromDiameterMm, from)
      group.push([g.diameterMm, g.depthMm, g.count, g.through])
      assert.ok(['boring', 'axial'].includes(g.method))
      const passes = g.method === 'axial' ? 1 : Math.ceil((g.diameterMm - from) / (2 * g.radialStepMm) - 1e-10)
      assert.equal(g.passes, passes)
      close(op.lengthMm, passes * g.count * g.depthMm)
    }
    close(op.cutMin, op.lengthMm / op.feedMmMin)
    cycle += op.lengthMm / op.feedMmMin + op.auxSec / 60
  }
  assert.equal(faces.size, 2, '应覆盖正反两次面铣装夹')
  assert.deepEqual([...holes.values()].sort((a, b) => a[0][0] - b[0][0]), [
    [[9, 24, 4, true], [16, 9, 4, false]],
    [[42, 24, 1, true], [54, 6, 1, false], [64, 2, 1, false]]
  ])
  close(time.cycleMin, cycle)
  close(time.totalMin, time.programmingMin + time.setupMin + cycle * part.quantity)
  close(cost.machining, Math.round(time.totalMin / 60 * part.ratePerHour * 100) / 100)
  close(cost.total, cost.material + cost.machining + cost.finish + cost.markup)
}

async function main() {
  if (!!live === !!replay || (live && !out) || (reuse && !live) || (out && !out.endsWith('.json'))) {
    throw new Error('用法 node tools/check-sample.js --live [--reuse-analysis docs/geometry-sample.json] --out /tmp/quote.json 或 --replay /tmp/quote.json')
  }
  if (live) {
    const image = 'data:image/png;base64,' + readFileSync(path.join(__dirname, '../src/static/sample.png')).toString('base64')
    if (reuse) {
      const { analyze } = JSON.parse(readFileSync(reuse, 'utf8'), redact)
      assert.deepEqual(analyze?.fields, sample, '仅可复用相同样图的 11 项识图字段')
      record.analyze = { fields: analyze.fields }
      record.reusedAnalysis = true
      save()
    } else {
      await post('analyze', { image })
    }
    assert.deepEqual(record.analyze.fields, sample, '识图结果与示例图 11 项字段不一致')
    await post('program', { part: record.analyze.fields, image })
  } else {
    const saved = JSON.parse(readFileSync(replay, 'utf8'), redact)
    Object.assign(record, { analyze: saved.analyze, program: saved.program, ms: saved.ms || {} })
    if (saved.reusedAnalysis) record.reusedAnalysis = true
    assert.deepEqual(record.analyze.fields, sample)
  }
  const { source, quote, timingIssue } = record.program
  assert.equal(source, 'qwen')
  assert.ok(quote?.toolpath, timingIssue || '缺少刀路报价')
  const { part, toolpath } = quote
  for (const [key, value] of Object.entries(sample)) assert.equal(part[key], value)
  const price = (path, name) => live ? post('quote', { ...part, toolpath: path }, name) : calculateQuote(part, path)
  const original = await price(toolpath, 'quote')
  assert.deepEqual(original.cost, quote.cost)
  assert.deepEqual(original.time, quote.time)
  // 老版 geometry-sample.json 中外轮廓只有累计长度，仍可离线复算原有字段。
  const checkProfile = live || record.reusedAnalysis ||
    toolpath.operations.some(op => ['profile', 'chamfer'].includes(op.geometry?.mode))
  function check(q) {
    verify(q)
    if (checkProfile) verifyProfile(q)
  }
  check(original)
  if (checkProfile) {
    for (const op of original.toolpath.operations.filter(o => o.geometry?.mode === 'chamfer')) {
      close(op.lengthMm, op.geometry.perimeterMm)
    }
  }
  console.log(checkProfile ? '两面、5 级孔、粗精外轮廓及上下边倒角复算通过' : '11 项字段、两面与 5 级孔加工复算通过',
    original.time.totalMin, 'min', original.cost.total, '元')

  const rough = op => op.geometry?.mode === 'profile' && op.kind === 'roughing'
  const tests = [
    ['face', 'stepoverMm', op => op.geometry?.mode === 'face' && op.geometry.passesPerLayer > 1,
      g => (g.direction === 'length' ? 84 : 124) - g.toolDiameterMm],
    ['boring', 'radialStepMm', op => op.geometry?.method === 'boring',
      g => (g.diameterMm - g.fromDiameterMm) / 2]
  ]
  if (checkProfile) tests.push(
    ['stepdown', 'stepdownMm', rough, () => part.height],
    ['stepover', 'stepoverMm', rough, g => g.radialStockMm],
    ['topEdge', 'edgeLengthMm', op => op.geometry?.mode === 'chamfer' && op.geometry.edge === 'top']
  )
  for (const [name, key, match, span] of tests) {
    const copy = structuredClone(toolpath)
    const i = copy.operations.findIndex(match)
    if (name === 'face' && i < 0) {
      console.log('面铣刀径已覆盖全宽，跳过横向步距变化检查')
      continue
    }
    assert.ok(i >= 0, '没有可调整步距的工步 ' + name)
    const g = copy.operations[i].geometry
    const before = g[key] ?? g.perimeterMm
    // 仅将上边试调为 300 mm，检验手动边长不会覆盖下边。
    g[key] = name === 'topEdge' ? 300 : Math.min(before / 2, span(g) / 2)
    const updated = await price(copy, name)
    check(updated)
    const lengths = q => q.toolpath.operations.map(op => op.lengthMm).filter((_, j) => j !== i)
    assert.deepEqual(lengths(updated), lengths(original))
    const { passes } = updated.toolpath.operations[i].geometry
    const { totalMin } = updated.time
    const { total } = updated.cost
    record.adjusted[name] = { step: i + 1, key, before, after: g[key], passes, totalMin, total }
    save()
    console.log(name, record.adjusted[name])
    if (name === 'topEdge') {
      close(updated.toolpath.operations[i].lengthMm, 300)
      assert.ok(totalMin < quote.time.totalMin && total < quote.cost.total)
    } else assert.ok(passes > g.passes && totalMin > quote.time.totalMin && total > quote.cost.total)
  }
}

main().catch(error => {
  console.error(redact('', error.message))
  process.exitCode = 1
})
