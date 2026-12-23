'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { catalog } = require('../pricing')
const { getLibrary, matchRule } = require('../library')

const drill = { material: 'al6061', operation: 'drill', diameterMm: 9, feedMmMin: 120, auxSec: 0 }

test('默认库覆盖目录中的六种材料和样板工序，元数据与每行所需参数一致', () => {
  const library = getLibrary()
  const { operations, rules } = library
  assert.ok(Buffer.byteLength(JSON.stringify(library)) < 90000)
  assert.deepEqual([...new Set(rules.map(row => row.material))], catalog.materials.map(m => m.id))
  const sample = {
    faceRough: [40], faceFinish: [40], profileRough: [12], profileFinish: [12],
    drill: [9, 42], counterbore: [16], bore: [54, 64], chamfer: [10], mill: [12]
  }
  assert.deepEqual(operations.map(op => op.id), Object.keys(sample))
  for (const { id: material } of catalog.materials) {
    for (const { id: operation, fields } of operations) {
      for (const diameterMm of sample[operation]) {
        const { rule, match } = matchRule(library, material, operation, diameterMm)
        assert.deepEqual(Object.keys(rule), ['material', 'operation', 'diameterMm', ...fields])
        assert.deepEqual(match, {
          material, operation, diameterMm, requestedMm: diameterMm, mode: 'exact', revision: library.revision
        })
      }
    }
  }
  const face = material => matchRule(library, material, 'faceRough', 40).rule
  for (const key of ['feedMmMin', 'stepoverMm', 'stepdownMm']) {
    assert.notEqual(face('ss304')[key], face('al6061')[key])
  }
})

test('重排和数值字符串不改变版本，改值、增删刀径会改变版本且不会修改默认库', () => {
  const original = getLibrary()
  const { rules, operations } = getLibrary()
  rules.reverse()
  rules[0].diameterMm = rules[0].diameterMm.toFixed(2)
  assert.deepEqual(getLibrary({ rules }), original)
  operations[0].fields.length = 0
  rules[0].feedMmMin += 1
  assert.notEqual(getLibrary({ rules }).revision, original.revision)
  assert.deepEqual(getLibrary(), original)
  const one = getLibrary({ rules: [drill] })
  const two = getLibrary({ rules: [drill, { ...drill, diameterMm: 9.5, feedMmMin: 100 }] })
  assert.notEqual(one.revision, two.revision)
  assert.equal(matchRule(two, 'al6061', 'drill', 9.5).rule.feedMmMin, 100)
  assert.equal(matchRule(one, 'al6061', 'drill', 9.5).rule.feedMmMin, 120)
})

test('仅同材料同工序内找最近直径，十进制等距优先小直径并保留请求值', () => {
  const library = getLibrary({ rules: [
    { ...drill, diameterMm: 9.3 }, { ...drill, diameterMm: 9.1 },
    { ...drill, diameterMm: 9.2, material: 'brass' }, { ...drill, diameterMm: 9.2, operation: 'counterbore' }
  ] })
  const nearest = mm => matchRule(library, 'al6061', 'drill', mm).match
  assert.deepEqual(nearest('9.2'), { material: 'al6061', operation: 'drill', diameterMm: 9.1,
    requestedMm: 9.2, mode: 'nearest', revision: library.revision })
  assert.equal(nearest(9.200001).diameterMm, 9.3)
  assert.equal(nearest(9.3).mode, 'exact')
  assert.throws(() => matchRule(library, 'steel45', 'drill', 9), { status: 400, message: /缺少.*钻孔/ })
  assert.throws(() => matchRule(library, 'brass', 'mill', 9), { status: 400, message: /缺少.*铣削/ })
  assert.throws(() => nearest(0), { status: 400 })
})

test('拒绝非法配置、未知参数、重复刀径和超范围数值', () => {
  for (const input of [null, [], {}, { rules: {} }, { rules: [] }, { rules: [null] },
    { rules: [drill], revision: 'fake' }, { rules: Array(513).fill(drill) }]) {
    assert.throws(() => getLibrary(input), { status: 400 })
  }
  assert.throws(() => getLibrary({ rules: [drill, { ...drill, diameterMm: '9.0' }] }),
    { status: 400, message: /重复/ })
  for (const update of [
    { material: 'constructor' }, { material: ['al6061'] }, { operation: '__proto__' },
    { diameterMm: 0 }, { diameterMm: 0.1234567 }, { diameterMm: 2001 }, { stepdownMm: 2 },
    { auxSec: -1 }, { auxSec: true }, { feedMmMin: 0 }, { feedMmMin: Infinity }, { feedMmMin: '150mm' },
    { operation: 'faceRough', stepoverMm: 2 }, { operation: 'profileRough', stepdownMm: 1, stepoverMm: 10 },
    { operation: 'faceFinish', stepoverMm: 2, stepdownMm: 1 },
    { operation: 'profileFinish', stepoverMm: 2, stepdownMm: 1, finishAllowanceMm: -0.3 },
    { operation: 'bore', stepoverMm: 5 }
  ]) {
    assert.throws(() => getLibrary({ rules: [{ ...drill, ...update }] }), { status: 400 })
  }
})

test('指定刀径限本材料及本工序，孔加工无法强制更换图纸直径', () => {
  const { rules } = getLibrary()
  const select = (operation, diameterMm) => rules.find(r => r.material === 'al6061' &&
    r.operation === operation && r.diameterMm === diameterMm)
  select('faceRough', 25).preferred = true
  const lib = getLibrary({rules})
  assert.equal(matchRule(lib, 'al6061', 'faceRough', 40).match.preferred, true)
  assert.equal(matchRule(lib, 'al6061', 'faceRough', 40).rule.diameterMm, 25)
  assert.equal(matchRule(lib, 'al6061', 'faceFinish', 40).rule.diameterMm, 40)
  assert.equal(matchRule(lib, 'ss304', 'faceRough', 40).rule.diameterMm, 40)
  select('faceRough', 40).preferred = true
  assert.throws(() => getLibrary({ rules }), /只能固定一个/)
  assert.throws(() => getLibrary({ rules:[{...drill, preferred:true}] }), /不支持/)
})
