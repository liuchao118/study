'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateQuote, toolpathSpec } = require('../pricing')
const { sample } = require('../workflow')

// 保留样板外形，去掉孔系，只核算外轮廓及上下边。进给、刀径等为测试值。
const plate = { ...sample, holes: 0, allowance: 2 }
const perimeter = 379.398224 // 2 × (96 + 56) + 24π
const pathFor = (part = plate) => {
  const profile = { mode: 'profile', radiusMm: 12, finishAllowanceMm: 0.4 }
  const chamfer = { mode: 'chamfer', radiusMm: 12, chamferMm: 1 }
  return {
    spec: toolpathSpec(part),
    operations: [
      { title: '粗铣外轮廓', setup: 1, kind: 'roughing', feedMmMin: 600, auxSec: 12,
        geometry: { ...profile, toolDiameterMm: 12, stepdownMm: 10, stepoverMm: 0.7 } },
      { title: '精铣外轮廓', setup: 1, kind: 'finishing', feedMmMin: 400, auxSec: 9,
        geometry: { ...profile, toolDiameterMm: 10, stepdownMm: 16, stepoverMm: 0.25 } },
      { title: '上边倒角', setup: 1, kind: 'finishing', feedMmMin: 360, auxSec: 6,
        geometry: { ...chamfer, edge: 'top' } },
      { title: '下边倒角', setup: 2, kind: 'finishing', feedMmMin: 300, auxSec: 3,
        geometry: { ...chamfer, edge: 'bottom' } }
    ]
  }
}

test('粗精余量分配、轴向层数、侧向末刀及每圈刀心偏置分别计入刀路', () => {
  const q = calculateQuote(plate, pathFor())
  const [rough, finish] = q.toolpath.operations
  const counts = ({ geometry: g }) => [g.radialStockMm, g.layers, g.passesPerLayer, g.passes, g.perimeterMm]
  assert.deepEqual(counts(rough), [1.6, 3, 3, 9, perimeter])
  assert.deepEqual(counts(finish), [0.4, 2, 2, 4, perimeter])
  // 粗每层剩余 1.3、0.6、0.4，三层 3 × (912 + 112.6π)。
  // 精每层剩余 0.15、0，两层 2 × (608 + 68.3π)。不能先将各圈取整。
  assert.equal(rough.lengthMm, 3797.229998)
  assert.equal(finish.lengthMm, 1645.141556)
  assert.equal(q.time.roughingMin, 6.3287166633)
  assert.equal(q.time.auxMin, 0.5)
  assert.equal(q.time.programmingMin, 22.4) // 中等复杂度，4 道工序，2 次装夹
  assert.equal(q.time.totalMin, 202.3161525556)
  assert.equal(q.cost.machining, 404.63)
  assert.equal(q.cost.total, 853.82)
})

test('切深和侧步恰好整除时不多计，余下不足一刀仍算完整一圈', () => {
  function counts(height, allowance) {
    const part = { ...plate, height, allowance }
    const path = pathFor(part)
    for (const row of path.operations.slice(0, 2)) row.geometry.finishAllowanceMm = 0.1
    Object.assign(path.operations[0].geometry, { stepdownMm: 0.7, stepoverMm: 0.3 })
    const { geometry: g } = calculateQuote(part, path).toolpath.operations[0]
    return [g.layers, g.passesPerLayer, g.passes]
  }
  assert.deepEqual(counts(4.2, 2.2), [6, 7, 42])
  assert.deepEqual(counts(4.201, 2.201), [7, 8, 56])
})

test('上下边按实际边长各计一次，可单独校准、清空或仅加工下边', () => {
  const original = calculateQuote(plate, pathFor())
  const [top, bottom] = original.toolpath.operations.slice(2)
  for (const row of [top, bottom]) {
    assert.equal(row.geometry.passes, 1)
    assert.equal(row.lengthMm, perimeter)
  }
  assert.equal(top.cutMin, 1.0538839556)
  assert.equal(bottom.cutMin, 1.2646607467)
  const path = structuredClone(original.toolpath)
  path.operations[2].geometry.edgeLengthMm = '215.75'
  const calibrated = calculateQuote(plate, path)
  assert.deepEqual(calibrated.toolpath.operations.slice(2).map(op => op.lengthMm), [215.75, perimeter])
  assert.ok(calibrated.cost.total < original.cost.total)
  calibrated.toolpath.operations[2].geometry.edgeLengthMm = ''
  assert.deepEqual(calculateQuote(plate, calibrated.toolpath).cost, original.cost)
  path.operations.splice(2, 1)
  const lowerOnly = calculateQuote(plate, path)
  assert.equal(lowerOnly.toolpath.operations.length, 3)
  assert.equal(lowerOnly.toolpath.operations[2].lengthMm, perimeter)
  assert.equal(lowerOnly.time.auxMin, 0.4)
})

test('修改刀径、切深或圆角后由后端重新推导长度，忽略客户端旧值', () => {
  const original = calculateQuote(plate, pathFor())
  assert.deepEqual(calculateQuote(plate, original.toolpath), original)
  const path = structuredClone(original.toolpath)
  for (const row of path.operations) {
    Object.assign(row, { lengthMm: 1, basis: '陈旧值', cutMin: 0 })
    Object.assign(row.geometry, { passes: 999, perimeterMm: 5 })
  }
  path.operations[0].geometry.toolDiameterMm = 16
  const changed = calculateQuote(plate, path)
  const [rough, ...others] = changed.toolpath.operations
  assert.equal(rough.geometry.passes, 9)
  assert.ok(Math.abs(rough.lengthMm - original.toolpath.operations[0].lengthMm - 36 * Math.PI) < 1e-6)
  assert.deepEqual(others, original.toolpath.operations.slice(1))
  path.operations[0].geometry.stepdownMm = 4
  const moreLayers = calculateQuote(plate, path)
  assert.equal(moreLayers.toolpath.operations[0].geometry.passes, 18)
  assert.ok(moreLayers.cost.total > changed.cost.total)
  for (const op of path.operations) op.geometry.radiusMm = 0
  const square = calculateQuote(plate, path)
  assert.ok(square.toolpath.operations.every(op => op.geometry.perimeterMm === 400))
  assert.deepEqual(square.toolpath.operations.slice(2).map(op => op.lengthMm), [400, 400])
})

test('拒绝错误余量、刀具参数、倒角边长、冲突外形及重复工步', () => {
  const saved = calculateQuote(plate, pathFor()).toolpath
  for (const [i, change] of [
    [0, { toolDiameterMm: 0 }], [0, { stepdownMm: 0 }], [0, { stepoverMm: 0 }],
    [1, { stepoverMm: 11 }], [1, { stepdownMm: '6 mm' }], [0, { radiusMm: 41 }],
    [0, { finishAllowanceMm: -1 }], [1, { finishAllowanceMm: 2.1 }],
    [1, { finishAllowanceMm: 0.3 }], [3, { radiusMm: 10 }],
    [2, { edge: 'side' }], [2, { chamferMm: -1 }], [3, { edgeLengthMm: -1 }],
    [2, { edgeLengthMm: 0 }], [3, { edgeLengthMm: 'C1' }]
  ]) {
    const path = structuredClone(saved)
    Object.assign(path.operations[i].geometry, change)
    assert.throws(() => calculateQuote(plate, path), { status: 400 }, JSON.stringify(change))
  }
  for (const op of saved.operations) {
    const path = { ...saved, operations: [...saved.operations, op] }
    assert.throws(() => calculateQuote(plate, path), { status: 400 }, op.title)
  }
})

test('旧版只有刀路长度的外轮廓、倒角记录仍沿用历史计时口径', () => {
  const path = pathFor()
  path.operations = path.operations.map(({ geometry, ...row }) =>
    ({ ...row, lengthMm: 360, basis: '历史实测行程' }))
  const q = calculateQuote(plate, path)
  assert.equal(q.toolpath.lengthMm, 1440)
  assert.equal(q.toolpath.cutMin, 3.7)
  assert.ok(q.toolpath.operations.every(op => !op.geometry))
  assert.deepEqual(calculateQuote(plate, q.toolpath), q)
})

test('实测的高占比工步提示核对切深，工时和报价仍按原参数复算', () => {
  const initial = require('../../docs/profile-first.json').program.quote
  const replay = calculateQuote(initial.part,initial.toolpath)
  assert.match(replay.toolpath.review,/精铣.*80%.*48 层/)
  assert.deepEqual(replay.cost,initial.cost)
  const revised = require('../../docs/profile-sample.json').program.quote
  assert.deepEqual(calculateQuote(revised.part,revised.toolpath),revised)
  const change = structuredClone(revised.toolpath)
  change.operations[3].geometry.stepdownMm = 12
  const calibrated = calculateQuote(revised.part,change)
  assert.equal(calibrated.toolpath.operations[3].geometry.passes,2)
  assert.equal(calibrated.cost.total,776.02)
})

test('外轮廓不重复扣料，缺阶段、倒序以及上下边倒角重叠都会报错', () => {
  const path = pathFor()
  const [rough,finish,top,bottom] = path.operations
  for (const operations of [[rough,top,bottom],[finish,top,bottom],[finish,rough,top,bottom]]) {
    assert.throws(()=>calculateQuote(plate,{...path,operations}), {status:400})
  }
  top.geometry.chamferMm=14
  bottom.geometry.chamferMm=12
  assert.throws(()=>calculateQuote(plate,path),/倒角宽度/)
})
