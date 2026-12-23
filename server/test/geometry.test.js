'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateQuote, toolpathSpec } = require('../pricing')
const { sample } = require('../workflow')

// 孔径、孔深和孔数取自法兰板示例图。刀具、进给等是便于独立手算的测试数据。
function hole(title, group, diameterMm, depthMm, count, feedMmMin, radialStepMm) {
  const geometry = {
    mode: 'hole', group, diameterMm, depthMm, through: depthMm === sample.height, count,
    method: radialStepMm ? 'boring' : 'axial'
  }
  if (radialStepMm) geometry.radialStepMm = radialStepMm
  return { title, setup: 1, kind: 'drilling', feedMmMin, auxSec: 8, geometry }
}

function pathFor(part = sample) {
  return {
    spec: toolpathSpec(part),
    operations: [
      { title: '粗铣顶面', setup: 1, kind: 'roughing', feedMmMin: 984, auxSec: 12,
        geometry: { mode: 'face', toolDiameterMm: 40, stepoverMm: 22, direction: 'length', layers: 2 } },
      hole('中心通孔', 'A', 42, 24, 1, 120),
      hole('中心第一台阶', 'A', 54, 6, 1, 90, 2),
      hole('中心第二台阶', 'A', 64, 2, 1, 60, 2),
      hole('四角通孔', 'B', 9, 24, 4, 120),
      hole('四角沉孔', 'B', 16, 9, 4, 120),
      { title: '精铣底面', setup: 2, kind: 'finishing', feedMmMin: 496, auxSec: 8,
        geometry: { mode: 'face', toolDiameterMm: 40, stepoverMm: 30, direction: 'width', layers: 1 } }
    ]
  }
}

test('面铣按毛坯覆盖宽度、进出刀和层数计时，沿宽走刀时交换长宽', () => {
  const { operations } = calculateQuote(sample, pathFor()).toolpath
  const face = ({ geometry: g, lengthMm }) => [g.passesPerLayer, g.passes, g.passLengthMm, lengthMm]
  assert.deepEqual(face(operations[0]), [3, 6, 164, 984])
  assert.deepEqual(face(operations[6]), [4, 4, 124, 496])
  assert.ok(operations.every(row => row.basis.length > 0))
})

test('刀具覆盖全宽只需一道，十进制步距刚好覆盖时不多算，稍有余宽则补一道', () => {
  const top = (toolDiameterMm, stepoverMm) => {
    const path = pathFor()
    Object.assign(path.operations[0].geometry, { toolDiameterMm, stepoverMm, layers: 1 })
    return calculateQuote(sample, path).toolpath.operations[0]
  }
  assert.equal(top(100, 65).lengthMm, 224)
  assert.equal(top(63.8, 10.1).geometry.passes, 3)
  assert.equal(top(63.8, 10.09).geometry.passes, 4)
})

test('分组追踪前级孔径，逐级按入口面绝对深度、每孔次数、孔位数和进给独立计时', () => {
  const path = pathFor()
  path.operations[1].geometry.depthMm = 42 // 通孔误传孔径时只认成品厚度
  const { toolpath, time, cost } = calculateQuote(sample, path)
  const rows = toolpath.operations.slice(1, 6)
  assert.deepEqual(rows.map(row => row.geometry.fromDiameterMm), [0, 42, 54, 0, 9])
  assert.deepEqual(rows.map(row => row.geometry.depthMm), [24, 6, 2, 24, 9])
  assert.deepEqual(rows.map(row => row.geometry.passes), [1, 3, 3, 1, 1])
  assert.deepEqual(rows.map(row => row.lengthMm), [24, 18, 6, 96, 36])
  assert.deepEqual(rows.map(row => row.cutMin), [0.2, 0.2, 0.1, 0.8, 0.3])
  assert.equal(toolpath.lengthMm, 1660)
  assert.equal(time.drillingMin, 1.6)
  assert.equal(toolpath.cutMin, 3.6)
  assert.equal(time.auxMin, 1)
  assert.equal(time.programmingMin, 24.2) // 中等复杂度，7 道工序，2 次装夹
  assert.equal(time.totalMin, 117.515)
  assert.equal(cost.machining, 235.03)
  assert.equal(cost.total, 650.30)
})

test('复算忽略旧依据、长度和走刀次数，修改中间孔径同时影响本级和后一级', () => {
  const original = calculateQuote(sample, pathFor())
  assert.deepEqual(calculateQuote(sample, original.toolpath), original)
  const changed = structuredClone(original.toolpath)
  for (const row of changed.operations) {
    Object.assign(row, { lengthMm: 1, basis: '旧值', cutMin: 1 })
    row.geometry.passes = 99
  }
  changed.operations[0].geometry.stepoverMm = 11
  changed.operations[2].geometry.diameterMm = 58
  const { toolpath, cost } = calculateQuote(sample, changed)
  assert.deepEqual(toolpath.operations.map(row => row.lengthMm), [1640, 24, 24, 4, 96, 36, 496])
  assert.equal(toolpath.operations[3].geometry.fromDiameterMm, 58)
  assert.ok(toolpath.operations.every(row => row.basis !== '旧值'))
  assert.ok(cost.total > original.cost.total)
})

test('错误几何不能沿用旧刀路出价，包括漏铣、孔径倒序、孔深超界和同组孔数冲突', () => {
  const saved = calculateQuote(sample, pathFor()).toolpath
  for (const [index, change] of [
    [0, { toolDiameterMm: 0 }], [0, { stepoverMm: 0 }], [0, { stepoverMm: 41 }],
    [0, { layers: 1.5 }], [0, { layers: 0 }], [0, { direction: 'diagonal' }],
    [1, { diameterMm: 0 }], [1, { count: 0 }], [1, { method: 'boring', radialStepMm: 2 }],
    [2, { diameterMm: 42 }], [2, { through: 'false' }], [3, { diameterMm: 81 }],
    [2, { radialStepMm: 0 }], [2, { radialStepMm: undefined }], [2, { depthMm: 25 }],
    [3, { diameterMm: 52 }], [3, { depthMm: 7 }], [5, { depthMm: 0 }],
    [5, { count: 3 }], [5, { count: 1.5 }], [5, { method: 'unknown' }]
  ]) {
    const path = structuredClone(saved)
    Object.assign(path.operations[index].geometry, change)
    assert.throws(() => calculateQuote(sample, path), { status: 400 }, '第 ' + (index + 1) + ' 步 ' + Object.keys(change))
  }
})

test('更改余量与成品厚度后重建工序，通孔随厚度更新，台阶保留图纸深度，孔位按组核对', () => {
  const part = { ...sample, allowance: 0, height: 28 }
  const path = pathFor(part)
  const { operations } = calculateQuote(part, path).toolpath
  assert.deepEqual(operations.map(row => row.lengthMm), [960, 28, 18, 6, 112, 36, 480])
  for (const count of [3, 5]) {
    path.operations[4].geometry.count = count
    path.operations[5].geometry.count = count
    assert.throws(() => calculateQuote(part, path), { status: 400 })
  }
})

test('结构化计时兼容手填轮廓，批量变化时只按件增加节拍', () => {
  const path = pathFor()
  path.operations.push({ title: '外轮廓', setup: 2, kind: 'finishing', feedMmMin: 400,
    lengthMm: 400, auxSec: 0, basis: '手工核对行程' })
  const ten = calculateQuote(sample, path)
  const one = calculateQuote({ ...sample, quantity: 1 }, ten.toolpath)
  assert.equal(ten.toolpath.operations.at(-1).cutMin, 1)
  assert.equal(ten.time.totalMin, 128.115)
  assert.equal(ten.cost.total, 675.74)
  assert.equal(one.time.totalMin, 56.7315)
  assert.deepEqual(one.toolpath, ten.toolpath)
})
