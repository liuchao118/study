'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calibrate } = require('../calibration')
const { getLibrary } = require('../library')
const { applyLibrary } = require('../process')
const { calculateQuote } = require('../pricing')
const sample = require('../../docs/library-tests.json').runs[0].program.quote

function input(options = {}) {
  const { part, toolpath } = structuredClone(sample)
  return { part, toolpath, basis:'cut', measurements:[{ index:0, actualMin:1.50 }], ...options }
}

function faceRule(result) {
  return result.library.rules.find(r => r.material === 'al6061' && r.operation === 'faceRough' && r.diameterMm === 40)
}

test('两次装夹的同径粗面铣合并，按累计长度与净切削时间反算进给，不污染其他刀径、工序和材料', () => {
  const original = getLibrary()
  const payload = input({ measurements:[{ index:0, actualMin:1.50 }, { index:10, actualMin:1.58 }] })
  const snapshot = structuredClone(payload)
  const result = calibrate(payload)
  assert.equal(result.groups.length, 1)
  const [group] = result.groups
  assert.deepEqual(group.indices, [0,10])
  assert.equal(group.estimatedMin, 2.46)
  assert.equal(group.actualMin, 3.08)
  assert.equal(group.deviationPct, 25.2033)
  assert.ok(Math.abs(group.adjustedMin - 3.08) < 1e-8)
  assert.equal(group.oldFeedMmMin, 800)
  assert.equal(group.newFeedMmMin, 638.961039)
  assert.deepEqual(faceRule(result).calibration, { samples:2, lengthMm:1968, cutMin:3.08 })
  assert.deepEqual(result.beforeQuote, sample)
  assert.equal(result.beforeRevision, original.revision)
  assert.notEqual(result.revision, original.revision)
  assert.equal(result.revision, getLibrary(result.library).revision)
  const expected = structuredClone(original.rules)
  const index = result.library.rules.indexOf(faceRule(result))
  expected[index].feedMmMin = 638.961039
  expected[index].calibration = { samples:2, lengthMm:1968, cutMin:3.08 }
  assert.deepEqual(result.library.rules, expected)
  for (const i of [0,10]) {
    const step = result.quote.toolpath.operations[i]
    assert.equal(step.feedMmMin, 638.961039)
    assert.equal(step.match.samples, 2)
    assert.equal(step.match.revision, result.revision)
    assert.deepEqual(step.geometry, sample.toolpath.operations[i].geometry)
  }
  assert.ok(Math.abs(result.quote.time.totalMin - sample.time.totalMin - 6.2) < 1e-6)
  assert.equal(result.quote.cost.material, sample.cost.material)
  assert.equal(result.quote.cost.finish, sample.cost.finish)
  assert.deepEqual(payload, snapshot)
  assert.deepEqual(getLibrary(), original)
  assert.deepEqual(calibrate(payload), result)
})

test('多件工步总时间扣除每件辅助，净切削不再扣除，报价件数独立于实测件数', () => {
  const total = calibrate(input({ pieces:4, basis:'total', measurements:[{ index:0, actualMin:6.8, toolChangeSec:24, rapidSec:24 }] }))
  const cut = calibrate(input({ pieces:4, basis:'cut', measurements:[{ index:0, actualMin:6, toolChangeSec:24, rapidSec:24 }] }))
  assert.deepEqual(total.library, cut.library)
  assert.deepEqual(total.quote, cut.quote)
  assert.equal(total.groups[0].estimatedMin, 4.92)
  assert.equal(cut.groups[0].estimatedMin, 4.92)
  assert.equal(total.groups[0].adjustedMin, 6)
  assert.equal(cut.groups[0].adjustedMin, 6)
  assert.equal(cut.quote.part.quantity, 10)
  assert.equal(cut.quote.toolpath.operations[10].feedMmMin, 656)
  assert.equal(cut.quote.toolpath.auxMin, sample.toolpath.auxMin)
  assert.ok(Math.abs(cut.quote.time.totalMin - sample.time.totalMin - 5.4) < 1e-8)
})

test('不同批次按行程和工时累计，重复同一速度只增加统计量，旧刀路与新库混用会被拒绝', () => {
  const first = calibrate(input())
  const next = calibrate({ ...first.quote, library:first.library, pieces:3, basis:'cut',
    measurements:[{ index:10, actualMin:3.6 }] })
  assert.equal(next.groups[0].oldFeedMmMin, 656)
  assert.equal(next.groups[0].estimatedMin, 4.5)
  assert.equal(next.groups[0].deviationPct, -20)
  assert.equal(faceRule(next).feedMmMin, 771.764706)
  assert.deepEqual(faceRule(next).calibration, { samples:2, lengthMm:3936, cutMin:5.1 })
  const repeat = calibrate({ ...first.quote, library:first.library, basis:'cut', measurements:input().measurements })
  assert.equal(repeat.groups[0].deviationPct, 0)
  assert.equal(repeat.groups[0].newFeedMmMin, 656)
  assert.equal(repeat.groups[0].samples, 2)
  assert.deepEqual(repeat.quote.time, first.quote.time)
  assert.deepEqual(repeat.quote.cost, first.quote.cost)
  assert.throws(() => calibrate(input({library:first.library})), { status:400, message:/参数库/ })
  assert.throws(() => calibrate(input({toolpath:first.quote.toolpath})), { status:400, message:/参数库/ })
  const forged = structuredClone(first)
  faceRule(forged).calibration.cutMin *= 2
  assert.throws(() => getLibrary(forged.library), { status:400, message:/校准统计/ })
})

test('不同孔径和工序的正负偏差互不抵消，按工步单独提示大偏差', () => {
  const { groups, warnings, quote } = calibrate(input({ basis:'cut', measurements:[
    { index:5, actualMin:0.8 }, { index:7, actualMin:0.16 }, { index:3, actualMin:0.75 }
  ] }))
  assert.equal(groups.length, 3)
  const drilling = groups.filter(g => g.operation === 'drill')
  assert.deepEqual(drilling.map(g => [g.diameterMm, g.newFeedMmMin]), [[9,120],[42,150]])
  assert.ok(drilling[0].deviationPct > 50 && drilling[1].deviationPct < 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /第 6 步/)
  assert.equal(quote.toolpath.operations[2].feedMmMin, 600)
  assert.equal(quote.toolpath.operations[3].feedMmMin, 556.129781)
})

test('未关联规则的手改工步保留手工值，禁止作为校准样本，伪造工时、金额和几何总长无法改变结果', () => {
  const request = input()
  const manual = request.toolpath.operations[10]
  delete manual.match
  manual.feedMmMin = 500
  const result = calibrate(request)
  assert.equal(result.quote.toolpath.operations[10].feedMmMin, 500)
  assert.equal(result.quote.toolpath.operations[10].match, undefined)
  assert.equal(result.quote.toolpath.operations[0].feedMmMin, 656)
  Object.assign(request.toolpath.operations[0], { lengthMm:99999, totalMin:1, cutMin:2 })
  Object.assign(request.measurements[0], { material:'brass', operation:'drill', diameterMm:9, estimatedMin:0 })
  assert.deepEqual(calibrate({ ...request, cost:{ total:0 } }), result)
  request.measurements.push({ index:10, actualMin:1.8 })
  assert.throws(() => calibrate(request), { status:400, message:/未关联/ })
})

test('就近引用的孔径不能回写相邻规格，手改进给后仍携带旧匹配信息会被拒绝', () => {
  const request = input({ measurements:[{ index:5, actualMin:0.7 }] })
  request.toolpath.operations[5].geometry.diameterMm = 9.5
  request.toolpath.operations = applyLibrary(request.part, request.toolpath.operations, getLibrary())
  const { toolpath } = calculateQuote(request.part, request.toolpath)
  assert.equal(toolpath.operations[5].match.mode, 'nearest')
  assert.throws(() => calibrate({ ...request, toolpath }), { status:400, message:/同径/ })
  const stale = input()
  stale.toolpath.operations[0].feedMmMin = 600
  assert.throws(() => calibrate(stale), { status:400, message:/参数库/ })
})

test('无刀路、无效口径与件数、重复或非法工步、异常工时均无法提交', () => {
  for (const extra of [
    { toolpath:undefined }, { basis:'all' }, { pieces:0 }, { pieces:1.5 }, { pieces:10001 },
    { basis:'total',measurements:[{index:0,actualMin:1.7}] },
    ...[0.2,0.19,0.20001].map(actualMin => ({basis:'total',measurements:[{index:0,actualMin,toolChangeSec:6,rapidSec:6}]})),
    { measurements:[] }, { measurements:null }, { measurements:[null] },
    { measurements:[{ index:0, actualMin:1 },{ index:0, actualMin:1 }] },
    ...[-1,0.5,13].map(index => ({ measurements:[{index, actualMin:1}] })),
    ...[0,-1,Infinity,NaN,null,'15 秒',0.00001,9999].map(actualMin => ({ measurements:[{index:0,actualMin}] }))
  ]) assert.throws(() => calibrate(input(extra)), {status:400})
})
