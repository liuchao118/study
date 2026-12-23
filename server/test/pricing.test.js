'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { catalog, calculateQuote, validatePart, toolpathSpec, toolpathLimits } = require('../pricing')

const plate = Object.freeze({
  name: '连接板', material: 'al6061', length: 100, width: 60, height: 20,
  quantity: 10, removalPct: 25, holes: 4, setups: 2, precision: 'standard', finish: 'none'
})
const quote = overrides => calculateQuote({ ...plate, ...overrides })

test('校验将小程序表单转为数字，填齐计价参数，不信任附带的计算结果', () => {
  const input = { ...plate, name: '  连接板 ', length: '100.0', quantity: '10', cost: { total: 0 } }
  const normalized = { ...plate, ...catalog.defaults, pricePerKg: 28 }
  assert.deepEqual(validatePart(input), normalized)
  assert.deepEqual(calculateQuote(input).part, normalized)
  assert.deepEqual(validatePart(normalized), normalized)
  assert.equal(input.length, '100.0')
  for (const material of catalog.materials) {
    assert.equal(quote({ material: material.id }).part.pricePerKg, material.pricePerKg)
  }
})

test('外层余量和包络内去除量分别计入，孔体积不重复扣减', () => {
  const { stock, time, cost } = quote()
  assert.deepEqual(stock, {
    length: 104, width: 64, height: 24,
    weightKg: 0.4313088, netWeightKg: 0.243, removedCm3: 69.744
  })
  assert.deepEqual(quote({ holes: 0 }).stock, stock)
  assert.equal(time.drillingMin, 1)
  assert.equal(time.cycleMin, 8.1529)
  assert.equal(time.totalMin, 133.329)
  assert.deepEqual(cost, {
    material: 120.77, machining: 266.66, finish: 0, subtotal: 387.43,
    markup: 77.49, total: 464.92, unit: 46.49
  })
})

test('零余量、零去除、来料和零加价按输入使用', () => {
  const { stock, time, cost, warnings } = quote({
    allowance: 0, removalPct: 0, holes: 0, pricePerKg: '0', markupPct: 0
  })
  assert.equal(stock.weightKg, 0.324)
  assert.equal(stock.netWeightKg, stock.weightKg)
  assert.equal(stock.removedCm3, 0)
  assert.equal(time.roughingMin, 0)
  assert.equal(time.drillingMin, 0)
  assert.equal(cost.material, 0)
  assert.equal(cost.markup, 0)
  assert.equal(cost.total, cost.machining)
  assert.match(warnings.join(''), /材料/)
  assert.match(quote({ removalPct: 0 }).warnings.join(''), /孔/)
})

test('批量只增加循环时间，编程和调机仅计一次', () => {
  const one = quote({ quantity: 1 })
  const ten = quote()
  for (const field of ['programmingMin', 'setupMin', 'cycleMin']) {
    assert.equal(one.time[field], ten.time[field])
  }
  assert.ok(Math.abs(ten.time.totalMin - one.time.totalMin - 9 * ten.time.cycleMin) < 1e-8)
  assert.ok(ten.cost.unit < one.cost.unit)
  assert.ok(quote({ precision: 'fine' }).time.cycleMin > ten.time.cycleMin)
  assert.ok(quote({ setups: 3 }).time.setupMin > ten.time.setupMin)
  assert.ok(quote({ removalPct: 50 }).time.roughingMin > ten.time.roughingMin)
})

test('整批金额尾数恰为半分时向上取整', () => {
  // 10 × 75 × 95 mm³ × 2.7 g/cm³ × 10 件 × 28 元/kg = 53.865 元。
  assert.equal(quote({ length: 6, width: 71, height: 91 }).cost.material, 53.87)
})

test('表面处理按整批收取最低费用或按面积收费，支持费率和材料价覆盖', () => {
  const custom = quote({
    allowance: 0, pricePerKg: 25.68, ratePerHour: 180, markupPct: 10,
    precision: 'fine', finish: 'anodize'
  })
  assert.deepEqual(custom.cost, {
    material: 83.2, machining: 472.75, finish: 60, subtotal: 615.95,
    markup: 61.6, total: 677.55, unit: 67.76
  })
  // 每件 1.84 dm²，20 件已超过起收价。
  assert.equal(quote({ finish: 'anodize', quantity: 20 }).cost.finish, 110.4)
  assert.equal(quote({ finish: 'black', material: 'steel45' }).cost.finish, 40)
})

test('合计按分精确相加，材料、精度与表面处理组合符合目录', () => {
  const cents = amount => Math.round(amount * 100)
  for (const material of catalog.materials) {
    for (const finish of catalog.finishes) {
      for (const precision of catalog.precisions) {
        const fields = { material: material.id, finish: finish.id, precision: precision.id }
        if (finish.materials && !finish.materials.includes(material.id)) {
          assert.throws(() => quote(fields), { status: 400, message: /表面处理/ })
          continue
        }
        const { cost, time } = quote(fields)
        assert.equal(cents(cost.subtotal), cents(cost.material) + cents(cost.machining) + cents(cost.finish))
        assert.equal(cents(cost.total), cents(cost.subtotal) + cents(cost.markup))
        assert.equal(cents(cost.unit), Math.round(cents(cost.total) / plate.quantity))
        assert.ok(time.totalMin > 0)
      }
    }
  }
})

test('字段范围与目录一致，拒绝缺项、非法类型及越界输入', () => {
  const bad = { status: 400, message: /[一-龥]/ }
  for (const input of [null, false, [], {}, 'invalid']) {
    assert.throws(() => calculateQuote(input), bad)
  }
  for (const field of Object.keys(plate)) {
    const partial = { ...plate }
    delete partial[field]
    assert.throws(() => calculateQuote(partial), bad)
  }
  for (const [key, { min, max, integer }] of Object.entries(catalog.limits)) {
    if (key === 'name') continue
    assert.equal(quote({ [key]: min }).part[key], min)
    assert.equal(quote({ [key]: max }).part[key], max)
    const invalid = [min - 1, max + 1, null, false, {}, [], NaN, Infinity, '', '  ', '0x10', '1e2', '10元']
    if (integer) invalid.push(min + 0.5)
    for (const value of invalid) assert.throws(() => quote({ [key]: value }), bad)
  }
  for (const name of ['   ', '图\n纸', '件'.repeat(81), false]) {
    assert.throws(() => quote({ name }), bad)
  }
  for (const key of ['material', 'precision', 'finish']) {
    assert.throws(() => quote({ [key]: '__proto__' }), bad)
  }
})

const pathFor = (part = plate) => ({
  spec: toolpathSpec(part),
  operations: [
    { setup: 1, kind: 'roughing', title: '粗铣', lengthMm: 2400, feedMmMin: 1200, auxSec: 12, basis: '多层累计' },
    { setup: 1, kind: 'finishing', title: '精铣', lengthMm: 600, feedMmMin: 300, auxSec: 18, basis: '沿轮廓走刀' },
    { setup: 2, kind: 'drilling', title: '加工孔', lengthMm: 120, feedMmMin: 240, auxSec: 30, basis: '四个孔合计' }
  ]
})

test('逐道以累计长度除以进给，计入辅助秒数，替换原切削工时后按整批计价', () => {
  const path = pathFor()
  const { time, cost, stock, toolpath } = calculateQuote(plate, path)
  assert.deepEqual(stock, quote().stock)
  assert.equal(toolpath.lengthMm, 3120)
  assert.equal(toolpath.cutMin, 4.5)
  assert.equal(toolpath.auxMin, 1)
  assert.deepEqual(toolpath.operations.map(row => row.cutMin), [2, 2, 0.5])
  assert.deepEqual(toolpath.operations.map(row => row.totalMin), [2.2, 2.3, 1])
  assert.deepEqual(time, {
    programmingMin: 21.8, setupMin: 24, roughingMin: 2, finishingMin: 2, drillingMin: 0.5,
    auxMin: 1, handlingMin: 2.3173, cycleMin: 7.8173, totalMin: 123.973
  })
  assert.deepEqual(cost, {
    material: 120.77, machining: 247.95, finish: 0, subtotal: 368.72,
    markup: 73.74, total: 442.46, unit: 44.25
  })
  assert.deepEqual(path, pathFor())
  assert.deepEqual(calculateQuote(plate, toolpath).toolpath, toolpath)
  assert.equal(quote().toolpath, undefined)
})

test('外轮廓过短提示核对但不改价，校准后清除提示', () => {
  const path = pathFor()
  Object.assign(path.operations[0], { title: '粗铣外轮廓', lengthMm: 150.8 })
  Object.assign(path.operations[1], { title: '精铣外形', lengthMm: 150.8 })
  const q = calculateQuote(plate, path)
  assert.match(q.toolpath.review, /第 1、2 步.*200 mm/)
  assert.ok(q.warnings.includes(q.toolpath.review))
  assert.equal(q.toolpath.operations[0].lengthMm, 150.8)
  q.toolpath.operations[0].lengthMm = q.toolpath.operations[1].lengthMm = 320
  const updated = calculateQuote(plate, q.toolpath)
  assert.equal(updated.toolpath.review, undefined)
  assert.ok(updated.cost.total > q.cost.total)
})

test('回放千问样图工序，定位面铣和孔深疑点，重算与调速后的工时和金额可复现', () => {
  const { quote: sample } = require('../../docs/toolpath-sample.json')
  const q = calculateQuote(sample.part, sample.toolpath)
  assert.deepEqual(q.time, sample.time)
  assert.deepEqual(q.cost, sample.cost)
  assert.match(q.toolpath.review, /第 1、8 步面铣.*第 4、5、7 步.*孔深/)
  q.toolpath.operations[5].feedMmMin = 64
  const adjusted = calculateQuote(q.part, q.toolpath)
  assert.equal(adjusted.time.totalMin, 138.527389)
  assert.equal(adjusted.cost.total, 700.73)
})

test('工序编辑重新汇总，忽略客户端的小计、节拍与金额，同类别多步累加', () => {
  const path = calculateQuote(plate, pathFor()).toolpath
  Object.assign(path, { lengthMm: 0, auxMin: 0, cutMin: 0, cost: { total: -10 } })
  Object.assign(path.operations[0], {
    lengthMm: ' 1200 ', feedMmMin: '2400.0', auxSec: '0', setup: '1',
    cutMin: -1, totalMin: -1, cost: 0, detail: '额外文字'
  })
  path.operations.splice(1, 0, { ...path.operations[0], title: ' 另一次粗铣 ' })
  const updated = calculateQuote(plate, path)
  assert.deepEqual(updated.toolpath.operations[0], {
    title: '粗铣', setup: 1, kind: 'roughing', lengthMm: 1200, feedMmMin: 2400,
    auxSec: 0, basis: '多层累计', cutMin: 0.5, totalMin: 0.5
  })
  assert.equal(updated.toolpath.operations[1].title, '另一次粗铣')
  assert.equal(updated.toolpath.cost, undefined)
  assert.equal(updated.toolpath.lengthMm, 3120)
  assert.equal(updated.toolpath.cutMin, 3.5)
  assert.equal(updated.toolpath.auxMin, 0.8)
  assert.equal(updated.time.roughingMin, 1)
  assert.equal(updated.time.cycleMin, 6.6173)
  assert.equal(updated.time.programmingMin, 22.4) // 额外增加一道工序
  assert.equal(updated.time.totalMin, 112.573)
  assert.equal(updated.cost.machining, 225.15)
})

test('十进制除法按未舍入工时先算整批，精度系数不再放大刀路时间', () => {
  const part = { ...plate, quantity: 10000, precision: 'high', ratePerHour: 10000 }
  const path = pathFor(part)
  for (const row of path.operations) Object.assign(row, { lengthMm: 100, feedMmMin: 300, auxSec: 1 })
  const { time, toolpath, cost } = calculateQuote(part, path)
  assert.equal(toolpath.cutMin, 1)
  assert.equal(toolpath.auxMin, 0.05)
  assert.equal(time.cycleMin, 3.3673)
  assert.equal(time.totalMin, 33755.44)
  assert.equal(cost.machining, 5625906.67)
})

test('只允许名称、数量或商务参数变更后沿用原刀路，重算编程调机和表处费用', () => {
  const part = { ...plate, finish: 'anodize', width: '60.0' }
  const path = pathFor(part)
  const updated = { ...part, name: '新名称', quantity: 20, pricePerKg: 0, ratePerHour: 60, markupPct: 0 }
  assert.deepEqual(toolpathSpec(updated), path.spec)
  assert.equal(path.spec.allowance, 2)
  assert.equal(path.spec.width, 60)
  const { time, cost } = calculateQuote(updated, path)
  assert.equal(time.totalMin, 202.146)
  assert.equal(cost.machining, 202.15)
  assert.equal(cost.finish, 110.4)
  assert.equal(cost.total, 312.55)
  const changes = {
    material: 'al7075', length: 101, width: 61, height: 21, holes: 5, setups: 1,
    removalPct: 24, allowance: 3, precision: 'fine', finish: 'polish'
  }
  assert.deepEqual(Object.keys(path.spec).sort(), Object.keys(changes).sort())
  for (const [key, value] of Object.entries(changes)) {
    assert.throws(() => calculateQuote({ ...part, [key]: value }, path), { status: 400, message: /不匹配/ })
  }
})

test('拒绝缺失、超界、未知或无依据的工序并定位到行', () => {
  const bad = { status: 400, message: /第 2 道工序/ }
  const invalid = [null, undefined, '', ' ', {}, [], NaN, Infinity, false]
  const badFields = {
    title: ['a'.repeat(81), '标题\n换行'], basis: ['a'.repeat(301), '无\x00效'],
    setup: [0, 1.5, 3], kind: ['unknown', '__proto__', 'setup']
  }
  for (const key of ['lengthMm', 'feedMmMin', 'auxSec']) {
    const { min, max } = toolpathLimits[key]
    badFields[key] = [min - 1, max + 1, '100mm', '1e2', '0x10']
    const path = pathFor()
    for (const value of [min, max]) {
      path.operations[1][key] = value
      assert.equal(calculateQuote(plate, path).toolpath.operations[1][key], value)
    }
  }
  badFields.lengthMm.push(0)
  badFields.feedMmMin.push(0)
  for (const [key, values] of Object.entries(badFields)) {
    for (const value of [...invalid, ...values]) {
      const path = pathFor()
      path.operations[1][key] = value
      assert.throws(() => calculateQuote(plate, path), bad)
    }
  }
})

test('失效刀路不静默回退，所有装夹及适用的铣削、孔加工都必须覆盖', () => {
  const path = pathFor()
  const [rough, finish, drill] = path.operations
  const price = operations => calculateQuote(plate, { ...path, operations })
  for (const value of [null, false, {}, [], 'bad', { operations: path.operations }, { spec: path.spec }]) {
    assert.throws(() => calculateQuote(plate, value), { status: 400 })
  }
  for (const operations of [null, [], {}, new Array(2), [rough, null, drill], [...Array(40).fill(rough), drill]]) {
    assert.throws(() => price(operations), { status: 400 })
  }
  assert.equal(price([...Array(39).fill(rough), drill]).toolpath.operations.length, 40)
  assert.throws(() => price([rough, { ...drill, setup: 1 }]), /装夹/)
  assert.throws(() => price([rough, { ...finish, setup: 2 }]), /缺少孔加工/)
  assert.throws(() => price([{ ...drill, setup: 1 }, drill]), /缺少铣削/)
  const solid = { ...plate, holes: 0 }
  const solidPath = pathFor(solid)
  assert.throws(() => calculateQuote(solid, solidPath), /孔数为零/)
  solidPath.operations = [rough, { ...finish, setup: 2 }]
  assert.equal(calculateQuote(solid, solidPath).time.drillingMin, 0)
})
