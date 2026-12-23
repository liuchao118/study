'use strict'

// 默认不发请求。一次识图后，每轮独立请求千问编程，再由报价接口复算。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { parseArgs, isDeepStrictEqual } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')

function redact(key, value) {
  if (/image|base64|authorization|api.?key|token|secret|password/i.test(key)) return undefined
  if (typeof value === 'string' && /data:image|Bearer\s|sk-[\w-]{8,}|[A-Za-z0-9+/]{300,}/i.test(value)) return '[已移除]'
  return value
}
const read = file => JSON.parse(readFileSync(file, 'utf8'), redact)
const message = error => redact('', error.message).slice(0, 280)
const close = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-6, a + ' ≠ ' + b)
const ceil = n => Math.ceil(n - 1e-10)

async function post(target, route, body) {
  const start = Date.now()
  try {
    const response = await fetch('http://127.0.0.1:8787/api/' + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(190000)
    })
    const text = await response.text()
    try {
      target[route] = JSON.parse(text, redact)
    } catch {
      target[route] = { error: '响应不是有效 JSON' }
      throw new Error('HTTP ' + response.status + ' 响应不是有效 JSON')
    }
    if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + target[route]?.error)
  } catch (error) {
    target.requestError = route + ' ' + message(error)
  } finally {
    target.ms[route] = Date.now() - start
  }
}

function verifyGeometry(rows) {
  assert.equal(rows.length, 13, '工步数 ' + rows.length + '，样图应为 13 步')
  const byMode = mode => rows.filter(op => op.geometry?.mode === mode)
  const faces = byMode('face')
  assert.deepEqual(faces.map(op => op.setup + op.kind).sort(),
    ['1finishing', '1roughing', '2finishing', '2roughing'], '两次装夹各计粗精面铣')
  for (const { geometry: g, lengthMm } of faces) {
    assert.ok(['length', 'width'].includes(g.direction))
    const [along, cross] = g.direction === 'length' ? [124, 84] : [84, 124]
    const passes = 1 + ceil(Math.max(0, cross - g.toolDiameterMm) / g.stepoverMm)
    assert.equal(g.passesPerLayer, passes)
    assert.equal(g.passes, passes * g.layers)
    close(lengthMm, (along + g.toolDiameterMm) * passes * g.layers)
  }

  const perimeter = 2 * (120 + 80 - 4 * 12) + 2 * Math.PI * 12
  const profiles = byMode('profile')
  assert.deepEqual(profiles.map(op => op.kind), ['roughing', 'finishing'], '应有粗精外轮廓')
  const finish = profiles[0].geometry.finishAllowanceMm
  assert.ok(finish > 0 && finish < 2)
  for (const { kind, geometry: g, lengthMm } of profiles) {
    assert.equal(g.radiusMm, 12)
    assert.equal(g.finishAllowanceMm, finish)
    const [from, to] = kind === 'roughing' ? [2, finish] : [finish, 0]
    const layers = ceil(24 / g.stepdownMm)
    const passes = ceil((from - to) / g.stepoverMm)
    assert.equal(g.layers, layers)
    assert.equal(g.passesPerLayer, passes)
    assert.equal(g.passes, passes * layers)
    let layer = 0
    for (let j = 1; j <= passes; j++) {
      const remaining = Math.max(to, from - j * g.stepoverMm)
      layer += perimeter + 2 * Math.PI * (g.toolDiameterMm / 2 + remaining)
    }
    close(lengthMm, layers * layer)
  }
  const edges = byMode('chamfer')
  assert.deepEqual(edges.map(op => op.geometry.edge).sort(), ['bottom', 'top'], '应计上下两条外缘')
  for (const { geometry: g, lengthMm } of edges) {
    assert.equal(g.radiusMm, 12)
    assert.equal(g.chamferMm, 1)
    assert.equal(g.passes, 1)
    close(lengthMm, perimeter)
  }

  // 可先报中心孔或先报四角孔，孔组名称由模型给出，同轴各级只扩掉剩余材料。
  const holes = new Map()
  for (const { geometry: g, lengthMm } of byMode('hole')) {
    if (!holes.has(g.group)) holes.set(g.group, [])
    const group = holes.get(g.group)
    const from = group.at(-1)?.[0] || 0
    assert.equal(g.fromDiameterMm, from)
    assert.ok(['axial', 'boring'].includes(g.method))
    const passes = g.method === 'axial' ? 1 : ceil((g.diameterMm - from) / (2 * g.radialStepMm))
    assert.equal(g.passes, passes)
    close(lengthMm, g.depthMm * g.count * passes)
    group.push([g.diameterMm, g.depthMm, g.count, g.through])
  }
  assert.deepEqual([...holes.values()].sort((a, b) => a[0][0] - b[0][0]), [
    [[9, 24, 4, true], [16, 9, 4, false]],
    [[42, 24, 1, true], [54, 6, 1, false], [64, 2, 1, false]]
  ])
}

// 固定样图的独立核算，按分计价，不使用返回的总工时或小计推算。
function verifyQuote({ part, stock, toolpath, time, cost }) {
  assert.deepEqual(part, { ...sample, allowance: 2, pricePerKg: 28, ratePerHour: 120, markupPct: 20 })
  assert.deepEqual([stock.length, stock.width, stock.height], [124, 84, 28])
  const kg = 124 * 84 * 28 * 2.7 / 1e6
  const handling = Math.round((0.5 + 0.9 * 2 + 0.04 * kg) * 1e4) / 1e4
  let cut = 0, aux = 0
  for (const op of toolpath.operations) {
    const minutes = op.lengthMm / op.feedMmMin
    close(op.cutMin, minutes)
    close(op.totalMin, minutes + op.auxSec / 60)
    cut += minutes
    aux += op.auxSec / 60
  }
  close(toolpath.cutMin, cut)
  close(toolpath.auxMin, aux)
  close(time.handlingMin, handling)
  close(time.programmingMin, 27.8)
  close(time.setupMin, 24)
  const cycle = cut + aux + handling
  const totalMin = Number((27.8 + 24 + 10 * cycle).toFixed(10))
  close(time.cycleMin, cycle)
  close(time.totalMin, totalMin)
  const material = Math.round(kg * 28 * 10 * 100)
  const machining = Math.round(totalMin * 200)
  const finish = 8640 // 阳极氧化 2.88 dm² × 3 元 × 10 件
  const subtotal = material + machining + finish
  const markup = Math.round(subtotal * 0.2)
  const total = subtotal + markup
  assert.deepEqual(cost, { material: material / 100, machining: machining / 100, finish: finish / 100,
    subtotal: subtotal / 100, markup: markup / 100, total: total / 100, unit: Math.round(total / 10) / 100 })
}

function matched(row) {
  const { match: m, geometry: g, kind } = row || {}
  if (!m?.revision || !g || m.material !== sample.material || !(m.diameterMm > 0) || !(m.requestedMm > 0)) return false
  if (m.mode !== (m.requestedMm === m.diameterMm ? 'exact' : 'nearest')) return false
  if (g.mode === 'hole') {
    const operation = g.method === 'boring' ? 'bore' : g.fromDiameterMm ? 'counterbore' : 'drill'
    return m.operation === operation && m.requestedMm === g.diameterMm
  }
  if (g.mode === 'chamfer') return m.operation === 'chamfer'
  const operation = g.mode + (kind === 'roughing' ? 'Rough' : 'Finish')
  return m.operation === operation && m.diameterMm === g.toolDiameterMm
}

async function checkRun(run, live) {
  const issues = []
  const { program } = run
  const quote = program?.quote
  const rows = quote?.toolpath?.operations
  if (run.requestError) issues.push(run.requestError)
  if (program?.source !== 'qwen') issues.push('未取得千问编程结果')
  if (program?.timingIssue || !Array.isArray(rows)) {
    issues.push(program?.timingIssue || '未生成刀路报价')
    return { issues }
  }
  const unmatched = [], nearest = []
  rows.forEach((row, i) => {
    if (row?.match?.mode === 'nearest') nearest.push(i + 1)
    if (!matched(row)) unmatched.push(i + 1)
  })
  if (unmatched.length) issues.push('参数未命中或不符，工步 ' + unmatched.join('、'))
  if (new Set(rows.map(row => row?.match?.revision).filter(Boolean)).size > 1) issues.push('单次报价混用了多个工艺库版本')
  try { verifyGeometry(rows) } catch (error) { issues.push('几何差异 ' + message(error)) }
  try { verifyQuote(quote) } catch (error) { issues.push('独立核算 ' + message(error)) }
  if (live) {
    await post(run, 'quote', { ...quote.part, toolpath: quote.toolpath })
    if (run.requestError) issues.push(run.requestError)
  }
  try {
    const result = live ? run.quote : calculateQuote(quote.part, quote.toolpath)
    for (const key of ['time', 'cost']) {
      if (!isDeepStrictEqual(result?.[key], quote[key])) issues.push('复算不符 ' + key)
      if (!live && run.quote && !isDeepStrictEqual(run.quote[key], quote[key])) issues.push('原接口复算不符 ' + key)
    }
  } catch (error) { issues.push('复算失败 ' + message(error)) }
  return { issues, unmatched, nearest, total: quote.cost?.total, totalMin: quote.time?.totalMin }
}

function stats(values) {
  if (!values.length) return null
  const min = Math.min(...values), max = Math.max(...values)
  const mean = values.reduce((sum, n) => sum + n, 0) / values.length
  const variance = values.reduce((sum, n) => sum + (n - mean) ** 2, 0) / values.length
  const round = n => Number(n.toFixed(10))
  return { min, max, mean: round(mean), range: round(max - min), cvPct: mean ? round(Math.sqrt(variance) / mean * 100) : null }
}

function summarize(record) {
  const valid = record.runs.filter(run => !run.check.issues.length)
  const quoted = record.runs.filter(({ check }) => Number.isFinite(check.total) && Number.isFinite(check.totalMin))
  const metrics = rows => ({
    total: stats(rows.map(r => r.check.total)), totalMin: stats(rows.map(r => r.check.totalMin))
  })
  return { requested: record.requested, attempted: record.runs.length, success: valid.length,
    failed: record.runs.length - valid.length, ...metrics(valid), quoted: quoted.length,
    ...(quoted.length !== valid.length ? { allQuotes: metrics(quoted) } : {}) }
}

async function main() {
  const { values: { live, replay, runs, out, 'reuse-analysis': reuse } } = parseArgs({ options: {
    live: { type: 'boolean' }, replay: { type: 'string' }, out: { type: 'string' },
    runs: { type: 'string' }, 'reuse-analysis': { type: 'string' }
  } })
  const count = Number(runs ?? 5)
  if (!!live === (replay !== undefined) || (live && !out?.endsWith('.json')) || (!live && (reuse || runs || out)) ||
    !Number.isInteger(count) || count < 1 || count > 10 || (reuse && path.resolve(reuse) === path.resolve(out))) {
    throw new Error('用法 node tools/check-stability.js --live [--runs 5] [--reuse-analysis docs/profile-sample.json] --out /tmp/result.json 或 --replay /tmp/result.json')
  }
  const saved = replay && read(replay)
  const record = { requested: live ? count : saved.requested ?? saved.runs.length, ms: {}, runs: [] }
  function save() {
    record.summary = summarize(record)
    if (live) writeFileSync(out, JSON.stringify(record, redact, 2) + '\n', { mode: 0o600 })
  }
  const image = live && 'data:image/png;base64,' + readFileSync(path.join(__dirname, '../src/static/sample.png')).toString('base64')
  if (reuse || replay) {
    const prior = saved || read(reuse)
    record.analyze = prior.analyze ?? { fields: prior.fields }
    if (reuse) record.reusedAnalysis = true
    if (prior.requestError) record.requestError = prior.requestError
  } else await post(record, 'analyze', { image })
  if (!isDeepStrictEqual(record.analyze?.fields, sample)) {
    const fields = record.analyze?.fields ?? {}
    const diff = [...new Set([...Object.keys(sample), ...Object.keys(fields)])].filter(k => sample[k] !== fields[k])
    record.analysisIssue = '样图识别字段不符 ' + diff.join('、')
  }
  save()
  if (record.requestError || record.analysisIssue) throw new Error(record.requestError || record.analysisIssue)
  for (let i = 0; i < (live ? count : saved.runs.length); i++) {
    const run = live ? { ms: {} } : saved.runs[i]
    if (live) await post(run, 'program', { part: record.analyze.fields, image })
    run.check = await checkRun(run, live)
    record.runs.push(run)
    save()
    const { issues, total, totalMin, nearest } = run.check
    console.log(i + 1, issues.length ? issues.join(' / ').replace(/\s+/g, ' ') :
      totalMin.toFixed(4) + ' min，' + total.toFixed(2) + ' 元，邻近刀径 ' + nearest.length + ' 步')
  }
  console.log(JSON.stringify(record.summary))
  if (!record.runs.length || record.summary.success !== record.requested || record.summary.failed) process.exitCode = 1
}

main().catch(error => {
  console.error(message(error))
  process.exitCode = 1
})
