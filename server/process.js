'use strict'

const { invalid, round } = require('./fields')
const { matchRule } = require('./library')
const { splitSeconds, overheadKey } = require('./auxiliary')
const { snapshot } = require('./programming')

// 按零件尺寸确定预算选刀目标。只有工艺库内同材料、同工序的刀具参与比较。
// 孔始终保留图纸标注的公称直径，最近规格只提供估算参数。
function operationType(row, hasPilot) {
  const mode = row.geometry?.mode
  if (mode === 'hole') return row.geometry.method === 'boring' ? 'bore' : hasPilot ? 'counterbore' : 'drill'
  if (mode === 'chamfer') return 'chamfer'
  if (mode === 'face' || mode === 'profile') return mode + (row.kind === 'roughing' ? 'Rough' : 'Finish')
  return row.kind === 'drilling' ? 'drill' : 'mill'
}

const units = mm => Math.round(mm * 1e6)
function applyLibrary(part, operations, library) {
  const groups = new Set()
  const choices = new Map()
  const targets = { face: Math.min(part.length, part.width) / 2, profile: part.height / 2, chamfer: 10 }
  function select(type, diameter) {
    const key = type + '/' + diameter
    if (!choices.has(key)) choices.set(key, matchRule(library, part.material, type, diameter))
    return choices.get(key)
  }
  const stages = new Set(operations.map(op => operationType(op, false)))
  // 粗精加工共用同一条留量线。薄余量不足时两阶段均摊，避免粗铣重复去料。
  const allowance = units(part.allowance)
  function finishStock(mode) {
    if (!allowance || !stages.has(mode + 'Finish')) return 0
    if (!stages.has(mode + 'Rough')) return allowance
    const { rule } = select(mode + 'Finish', targets[mode])
    if (allowance < 2) invalid('毛坯余量过小，无法划分粗精加工，请核对单边余量')
    const finish = units(rule.finishAllowanceMm)
    return finish < allowance ? finish : Math.floor(allowance / 2)
  }

  return operations.map(row => {
    const g = row.geometry ? { ...row.geometry } : null
    const type = operationType(row, groups.has(g?.group))
    const target = g?.mode === 'hole' ? g.diameterMm : targets[g?.mode] ?? (type === 'drill' ? 10 : 12)
    const { rule, match } = select(type, target)
    const step = { ...row, feedMmMin:rule.feedMmMin, auxSec:rule.auxSec, ...splitSeconds(rule), match:{ ...match } }
    if (!g) return step
    if (g.mode === 'face' || g.mode === 'profile') {
      const finish = finishStock(g.mode)
      g.toolDiameterMm = rule.diameterMm
      g.stepoverMm = rule.stepoverMm
      if (g.mode === 'face') {
        const stock = row.kind === 'roughing' ? allowance - finish : finish
        g.layers = Math.max(1, Math.ceil(stock / units(rule.stepdownMm)))
        g.direction = part.length >= part.width ? 'length' : 'width'
        step.match.stepdownMm = rule.stepdownMm
        step.match.stockMm = stock / 1e6
      } else {
        g.stepdownMm = rule.stepdownMm
        g.finishAllowanceMm = finish / 1e6
      }
    } else if (g.mode === 'hole') {
      groups.add(g.group)
      if (type === 'bore') {
        if (rule.stepoverMm > g.diameterMm / 2) invalid('镗削参考步距超过实际孔半径，请补充相应孔径的规则')
        g.radialStepMm = rule.stepoverMm
      }
    }
    step.geometry = g
    return step
  })
}

function matchedToolpath(part, operations, library) {
  const { toolpathSpec } = require('./pricing')
  const overhead = library.overheads?.find(rule => overheadKey(rule) === overheadKey(part))
  return { spec:toolpathSpec(part), operations:applyLibrary(part,operations,library),
    programming:snapshot(part,operations,library), ...(overhead ? {overhead} : {}) }
}

// 原单复算只展示已存的匹配记录，计费始终以本次校验过的刀路、进给和辅助时间为准。
function matchSnapshot(value, part, kind, geometry) {
  if (!value || value.material !== part.material || typeof value.revision !== 'string' ||
    !/^[a-f0-9]{12}$/.test(value.revision)) return
  const { material, operation, diameterMm, requestedMm, mode, revision, stepdownMm, stockMm } = value
  if (operation !== operationType({ kind, geometry }, geometry?.fromDiameterMm > 0) ||
    ![diameterMm, requestedMm].every(n => Number.isFinite(n) && n >= 0.001 && n <= 2000) ||
    mode !== (requestedMm === diameterMm ? 'exact' : 'nearest') ||
    (geometry?.toolDiameterMm && geometry.toolDiameterMm !== diameterMm) ||
    (geometry?.mode === 'hole' && geometry.diameterMm !== requestedMm)) return
  const result = { operation, diameterMm, mode, requestedMm, material, revision }
  if (value.auxCalibrated === true) result.auxCalibrated = true
  if (Number.isSafeInteger(value.samples) && value.samples > 0) result.samples = value.samples
  if (value.preferred === true && mode === 'exact' && kind !== 'drilling') result.preferred = true
  if (geometry?.mode === 'face') {
    if (!Number.isFinite(stepdownMm) || stepdownMm < 0.001 || stepdownMm > 2000 ||
        !Number.isFinite(stockMm) || stockMm < 0 || stockMm > round(part.allowance, 6) ||
        geometry.layers !== Math.max(1, Math.ceil(units(stockMm) / units(stepdownMm)))) return
    Object.assign(result, { stepdownMm, stockMm })
  }
  return result
}

module.exports = { applyLibrary, matchSnapshot, matchedToolpath, operationType }
