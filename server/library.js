'use strict'

const { createHash } = require('node:crypto')
const { invalid, numberField, round } = require('./fields')

const { checkKeys, splitSeconds, validateAuxStats, validateOverhead, overheadKey } = require('./auxiliary')
const { normalizeProgramming } = require('./programming')

const common = ['feedMmMin', 'auxSec']
const milling = [...common, 'stepdownMm', 'stepoverMm']
const finishing = [...milling, 'finishAllowanceMm']
const operations = [
  { id: 'faceRough', name: '粗铣平面', fields: milling },
  { id: 'faceFinish', name: '精铣平面', fields: finishing },
  { id: 'profileRough', name: '粗铣外轮廓', fields: milling },
  { id: 'profileFinish', name: '精铣外轮廓', fields: finishing },
  { id: 'drill', name: '钻孔', fields: common },
  { id: 'counterbore', name: '锪沉孔', fields: common },
  { id: 'bore', name: '镗孔', fields: [...common, 'stepoverMm'] },
  { id: 'chamfer', name: '倒角', fields: common },
  { id: 'mill', name: '通用铣削', fields: common }
]

// 仅用于生成演示报价的初始值，不能用于机床运行。自定义库保存各行绝对值，匹配时不再乘系数。
const factors = {
  al6061:  { feed: 1, depth: 1, step: 1, finish: 0.3 },
  al7075:  { feed: 0.85, depth: 0.9, step: 0.9, finish: 0.3 },
  steel45: { feed: 0.55, depth: 0.75, step: 0.8, finish: 0.2 },
  ss304:   { feed: 0.4, depth: 0.6, step: 0.7, finish: 0.2 },
  brass:   { feed: 0.8, depth: 0.9, step: 0.95, finish: 0.25 },
  pom:     { feed: 1.2, depth: 1.1, step: 1.05, finish: 0.3 }
}

function defaultRules() {
  const rules = []
  for (const [material, f] of Object.entries(factors)) {
    function add(operation, diameterMm, feed, auxSec, stepdown, stepover) {
      const row = { material, operation, diameterMm, feedMmMin: Math.round(feed * f.feed), auxSec }
      if (stepdown) row.stepdownMm = round(stepdown * f.depth, 3)
      if (stepover) row.stepoverMm = round(stepover * f.step, 3)
      if (operation.endsWith('Finish')) row.finishAllowanceMm = f.finish
      rules.push(row)
    }
    for (const d of [25, 40, 50, 63]) {
      add('faceRough', d, 400 + 10 * d, 12, d * 0.03, d * 0.6)
      add('faceFinish', d, 300 + 5 * d, 8, 0.4, d * 0.5)
    }
    for (const d of [6, 8, 10, 12, 16, 20]) {
      add('profileRough', d, 300 + 25 * d, 12, d * 0.75, d * 0.1)
      add('profileFinish', d, 250 + 15 * d, 9, d * 2, 0.3)
    }
    // 孔工序按该级目标孔径选取报价参数，实际尺寸始终取图纸孔径。
    for (const d of [3, 5, 6, 8, 9, 10, 12, 16, 20, 30, 42]) add('drill', d, 240 - 3 * d, 8)
    for (const d of [10, 12, 14, 16, 20, 25]) add('counterbore', d, 200 - 3 * d, 8)
    for (const d of [20, 32, 42, 54, 64, 80]) add('bore', d, 150 - d, 10, null, d < 40 ? 1 : 2)
    for (const d of [6, 10, 16]) add('chamfer', d, 250 + 10 * d, 6)
    for (const d of [6, 12, 20]) add('mill', d, 300 + 20 * d, 10)
  }
  return rules
}

const limits = {
  diameterMm: { name: '刀径或孔径', min: 0.001, max: 2000 },
  feedMmMin: { name: '进给速度', min: 1, max: 100000 },
  toolChangeSec: { name: '换刀时间', min: 0, max: 86400 },
  rapidSec: { name: '快移时间', min: 0, max: 86400 },
  auxSec: { name: '辅助时间', min: 0, max: 86400 },
  stepdownMm: { name: '每刀切深', min: 0.001, max: 2000 },
  stepoverMm: { name: '步距', min: 0.001, max: 2000 },
  finishAllowanceMm: { name: '精加工留量', min: 0.001, max: 50 }
}

function normalizeRule(row, index) {
  const label = '工艺库第 ' + (index + 1) + ' 条'
  const op = operations.find(item => item.id === row?.operation)
  if (!op) invalid(label + '工序无效')
  const { material, operation } = row
  if (typeof material !== 'string' || !Object.hasOwn(factors, material)) invalid(label + '材料无效')
  const fields = ['diameterMm', ...op.fields]
  const allowFixed = !['drill','counterbore','bore'].includes(operation)
  checkKeys(row, ['material', 'operation', 'calibration', 'toolChangeSec','rapidSec','auxCalibration', ...fields, ...(allowFixed ? ['preferred'] : [])], label)
  const rule = { material, operation }
  for (const key of fields) {
    const range = limits[key]
    const value = numberField(label + range.name, row[key], range)
    if (round(value, 6) !== value) invalid(label + range.name + '最多保留六位小数')
    rule[key] = value
  }
  if (rule.stepoverMm > rule.diameterMm) invalid(label + '步距不能超过刀径')
  if (operation === 'bore' && rule.stepoverMm > rule.diameterMm / 2) invalid(label + '镗削径向步距不能超过孔半径')
  if (Object.hasOwn(row,'preferred') && typeof row.preferred !== 'boolean') invalid(label + '固定刀径选项无效')
  if (row.preferred) rule.preferred = true
  if (row.calibration !== undefined) {
    // 只保留累计值，不能把不同长度工步的速度做等权平均。
    const c = row.calibration
    checkKeys(c, ['samples','lengthMm','cutMin'], label + '校准统计')
    const max = Number.MAX_SAFE_INTEGER
    const samples = numberField(label + '累计样本数', c.samples, {min:1, max, integer:true})
    const lengthMm = numberField(label + '累计刀路长度', c.lengthMm, {min:0.001, max})
    const cutMin = numberField(label + '累计实测切削分钟', c.cutMin, {min:1e-8, max})
    if (round(lengthMm / cutMin, 6) !== rule.feedMmMin) invalid(label + '校准统计与进给不符，请重新核对')
    rule.calibration = { samples, lengthMm, cutMin }
  }
  if (row.toolChangeSec !== undefined || row.rapidSec !== undefined || row.auxCalibration !== undefined) {
    Object.assign(rule, splitSeconds({...row,auxSec:rule.auxSec},label))
    if (row.auxCalibration !== undefined) rule.auxCalibration = validateAuxStats(rule,row.auxCalibration,label)
  }
  return rule
}

const materials = Object.keys(factors)
const operationIds = operations.map(op => op.id)
const defaults = defaultRules()

function getLibrary(input = { rules: defaults }) {
  checkKeys(input, ['rules','overheads','programming'], '工艺库')
  if (!Array.isArray(input.rules) || !input.rules.length || input.rules.length > 512) {
    invalid('工艺库应包含 1 至 512 条规则')
  }
  const rules = Array.from(input.rules, normalizeRule)
  const fixed = new Set()
  for (const rule of rules) {
    if (!rule.preferred) continue
    const key = rule.material + '/' + rule.operation
    if (fixed.has(key)) invalid('同一材料和工序只能固定一个刀径')
    fixed.add(key)
  }
  // 统一排序，界面排序、字段顺序和数字字符串均不影响版本号。
  rules.sort((a, b) => materials.indexOf(a.material) - materials.indexOf(b.material) ||
    operationIds.indexOf(a.operation) - operationIds.indexOf(b.operation) || a.diameterMm - b.diameterMm)
  for (let i = 1; i < rules.length; i++) {
    const { material, operation, diameterMm } = rules[i]
    const prev = rules[i - 1]
    if (material === prev.material && operation === prev.operation && diameterMm === prev.diameterMm) {
      invalid(`工艺库规则重复（${material} / ${operation} / Ø${diameterMm}）`)
    }
  }
  const raw = input.overheads === undefined ? [] : input.overheads
  if (!Array.isArray(raw) || raw.length > 216) invalid('装卸与调机规则列表无效')
  const overheads = Array.from(raw, item => validateOverhead(item, materials))
  overheads.sort((a,b) => overheadKey(a) < overheadKey(b) ? -1 : overheadKey(a) > overheadKey(b) ? 1 : 0)
  if (new Set(overheads.map(overheadKey)).size !== overheads.length) invalid('装卸与调机规则重复')
  const programming = normalizeProgramming(input.programming)
  const library = {rules,...(overheads.length ? {overheads} : {}),...(programming.length ? {programming} : {})}
  const data = overheads.length || programming.length ? library : rules
  const revision = createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 12)
  return { ...library, operations: structuredClone(operations), limits: structuredClone(limits), revision }
}

function matchRule(library, material, operation, requestedMm) {
  const op = operations.find(item => item.id === operation)
  if (!op) invalid('请选择有效的工艺库工序')
  if (!materials.includes(material)) invalid('请选择有效的工艺库材料')
  requestedMm = round(numberField(op.name + '匹配直径', requestedMm, limits.diameterMm), 6)
  const preferred = library.rules.find(r => r.material === material && r.operation === operation && r.preferred)
  if (preferred) requestedMm = preferred.diameterMm
  // 与几何模块精度相同，避免十进制直径等距时因浮点误差选中大刀径。
  const target = Math.round(requestedMm * 1e6)
  let rule
  let distance = Infinity
  for (const candidate of library.rules) {
    if (candidate.material !== material || candidate.operation !== operation) continue
    const delta = Math.abs(Math.round(candidate.diameterMm * 1e6) - target)
    if (delta < distance || (delta === distance && candidate.diameterMm < rule.diameterMm)) {
      rule = candidate
      distance = delta
    }
  }
  if (!rule) invalid(`工艺库缺少 ${material} 的${op.name}规则，请先添加`)
  const match = { operation, diameterMm: rule.diameterMm, mode: distance === 0 ? 'exact' : 'nearest',
    requestedMm, material, revision: library.revision }
  if (preferred) match.preferred = true
  if (rule.calibration) match.samples = rule.calibration.samples
  if (rule.auxCalibration) match.auxCalibrated = true
  return { rule, match }
}

module.exports = { getLibrary, matchRule }
