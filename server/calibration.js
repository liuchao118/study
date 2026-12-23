'use strict'

const { isDeepStrictEqual } = require('node:util')
const { invalid, numberField, round } = require('./fields')
const { calculateQuote, baselineOverheads, toolpathLimits, catalog } = require('./pricing')
const { getLibrary } = require('./library')
const { matchedToolpath } = require('./process')
const { splitSeconds, overheadKey } = require('./auxiliary')
const { learnProgramming, estimateProgramming } = require('./programming')

const ruleKey = r => [r.material, r.operation, r.diameterMm].join('/')
const names = {toolChange:'换刀', rapid:'快移', handling:'装卸', setup:'装夹调机'}
const eachStep = ['toolChange','rapid']
const delta = (actual, estimate) => estimate ? round((actual - estimate) / estimate * 100,4) : actual ? null : 0
const minutes = n => round(n,10)

function verifySnapshot(before, library) {
  const {part, toolpath} = before
  const matched = matchedToolpath(part,toolpath.operations,library)
  if (!isDeepStrictEqual(toolpath.overhead,matched.overhead)) invalid('装卸与调机规则已变更，请先按库重算当前报价')
  if (!isDeepStrictEqual(toolpath.programming?.rule,matched.programming.rule) ||
      (!before.programming && estimateProgramming(part,toolpath).minutes !== before.time.programmingMin)) {
    invalid('编程工时规则已变更，请先按库重算当前报价')
  }
  for (const [i,row] of toolpath.operations.entries()) {
    // 老快照只有辅助总数，核验时补出暂估分项，不改写原单。
    if (row.match && !isDeepStrictEqual({...row,...splitSeconds(row)},matched.operations[i])) {
      invalid('第 ' + (i + 1) + ' 步与当前参数库不一致，请先按库重算当前报价')
    }
  }
}

function collect(operations, measurements, pieces, basis, warnings) {
  const seen = new Set()
  const totals = new Map()
  for (const m of measurements) {
    const index = numberField('工步序号',m?.index,{min:0,max:operations.length-1,integer:true})
    const label = '第 ' + (index+1) + ' 步'
    if (seen.has(index)) invalid(label + '重复录入')
    seen.add(index)
    const row = operations[index]
    if (!row.match) invalid(label + '未关联工艺规则，请先按库重算当前报价')
    if (row.kind === 'drilling' && (!row.geometry || row.match.mode !== 'exact')) {
      invalid(label + '需要明确的孔径和同径规则，请核对孔表并补充规则后重算')
    }
    const key = ruleKey(row.match)
    const group = totals.get(key) || {}
    totals.set(key,group)
    const observed = {}
    for (const kind of eachStep) {
      const input = m[kind+'Sec']
      if (input === undefined) continue
      const seconds = numberField(label + names[kind] + '合计秒数',input,{min:0,max:86400*pieces})
      if (round(seconds,6) !== seconds) invalid(label + '秒数最多保留六位小数')
      observed[kind] = seconds
      const item = group[kind] ||= {indices:[],seconds:0}
      item.indices.push(index)
      item.seconds += seconds
    }
    if (m.actualMin === undefined) {
      if (!Object.keys(observed).length) invalid(label + '未填写实测时间')
      continue
    }
    const actual = numberField(label + '实测分钟数',m.actualMin,{min:0.000001,max:1e9})
    // 总工时只能扣本次同一工步的实测值，不能扣历史平均值或借用同组其他工步的测量。
    if (basis === 'total' && eachStep.some(kind => observed[kind] === undefined)) {
      invalid(label + '含辅助总时间需同时填写实测换刀和快移秒数，未发生请填 0')
    }
    const cut = basis === 'cut' ? actual : (actual * 60 - observed.toolChange - observed.rapid) / 60
    if (cut <= 0) invalid(label + '实测总分钟必须大于实测换刀和快移时间之和')
    const length = row.lengthMm * pieces
    const speed = round(length / cut,6)
    if (speed < toolpathLimits.feedMmMin.min || speed > toolpathLimits.feedMmMin.max) {
      invalid(label + '反算进给超出参数库范围，请核对件数、分钟单位和计时口径')
    }
    const expected = length / row.feedMmMin
    if (Math.abs(cut / expected - 1) > 0.5) warnings.push(label + '的切削时间偏差超过 50%，请核对件数、单位和异常停机。')
    const item = group.cut ||= {indices:[],length:0,actual:0,expected:0}
    item.indices.push(index)
    item.length += length
    item.actual += cut
    item.expected += expected
  }
  return totals
}

function updateRule(rule, group, pieces, name, groups, auxiliary) {
  if (!group) return rule
  const next = {...rule}
  const id = {material:rule.material,operation:rule.operation,diameterMm:rule.diameterMm}
  if (group.cut) {
    const g = group.cut
    const prior = rule.calibration || {samples:0,lengthMm:0,cutMin:0}
    const calibration = {
      samples:prior.samples + g.indices.length, lengthMm:round(prior.lengthMm + g.length,6),
      cutMin:round(prior.cutMin + g.actual,12)
    }
    next.calibration = calibration
    next.feedMmMin = round(calibration.lengthMm / calibration.cutMin,6)
    groups.push({...id,name,indices:g.indices,estimatedMin:minutes(g.expected),actualMin:minutes(g.actual),
      deviationPct:delta(g.actual,g.expected),adjustedMin:minutes(g.length / next.feedMmMin),
      oldFeedMmMin:rule.feedMmMin,newFeedMmMin:next.feedMmMin,samples:calibration.samples})
  }
  if (group.toolChange || group.rapid) {
    Object.assign(next,splitSeconds(rule))
    next.auxCalibration = {...rule.auxCalibration}
    for (const kind of eachStep) {
      const g = group[kind]
      if (!g) continue
      // 顶面和底面等多个工步可共享同一条规则，分母为这些工步各自实测件数之和。
      const count = pieces * g.indices.length
      const field = kind+'Sec'
      const prev = next.auxCalibration[kind] || {samples:0,pieces:0,seconds:0}
      const estimated = round(next[field]*count,6)
      const actual = round(g.seconds,6)
      const stats = {samples:prev.samples+g.indices.length,pieces:prev.pieces+count,seconds:round(prev.seconds+actual,6)}
      next.auxCalibration[kind] = stats
      next[field] = round(stats.seconds / stats.pieces,6)
      auxiliary.push({...id,kind,name:names[kind],operationName:name,unit:'秒',indices:g.indices,
        estimated,actual,adjusted:round(next[field]*count,6),deviationPct:delta(actual,estimated),samples:stats.samples})
    }
    next.auxSec = round(next.toolChangeSec + next.rapidSec,6)
  }
  return next
}

function updateOverheads(before, library, inputs, pieces, auxiliary) {
  const {part,time} = before
  const {material,setups,precision} = part
  const current = library.overheads || []
  const entry = current.find(o => overheadKey(o) === overheadKey(part))
  if (inputs.handling === undefined && inputs.setup === undefined) return current
  const changed = entry ? {...entry} : {material,setups,precision}
  // 读取原始公式的分钟数，不将上次校准后的偏差再次乘入。调机涵盖本批全部装夹。
  const base = baselineOverheads(part)
  for (const kind of ['handling','setup']) {
    if (inputs[kind] === undefined) continue
    const count = kind === 'handling' ? pieces : 1
    const actual = numberField(names[kind] + '实测分钟数',inputs[kind],{min:0,max:1440*count})
    const prev = changed[kind] || {samples:0,baseMin:0,actualMin:0}
    const benchmark = base[kind+'Min'] * count
    const estimated = minutes(time[kind+'Min'] * count)
    const stats = {samples:prev.samples+1,baseMin:minutes(prev.baseMin+benchmark),actualMin:minutes(prev.actualMin+actual)}
    changed[kind] = stats
    auxiliary.push({kind,name:names[kind],unit:'分钟',material,setups,precision,indices:[],estimated,actual,
      adjusted:minutes(benchmark * stats.actualMin / stats.baseMin),deviationPct:delta(actual,estimated),samples:stats.samples})
  }
  return [...current.filter(o => o !== entry),changed]
}

// 仅生成预览。确认后由设备将规则、工时记录和撤销快照一并保存。
function calibrate({part,toolpath,library,measurements=[],basis='total',pieces=1,handlingMin,setupMin,programmingMin}) {
  const beforeQuote = calculateQuote(part,toolpath)
  if (!beforeQuote.toolpath) invalid('请先生成刀路报价，再录入实测工时')
  if (!['total','cut'].includes(basis)) invalid('计时口径应为工步总时间或净切削时间')
  pieces = numberField('实测件数',pieces,catalog.limits.quantity)
  const {operations} = beforeQuote.toolpath
  if (!Array.isArray(measurements) || measurements.length > operations.length ||
      (!measurements.length && handlingMin === undefined && setupMin === undefined && programmingMin === undefined)) invalid('请至少录入一项有效工时')
  const original = getLibrary(library)
  verifySnapshot(beforeQuote,original)
  const warnings = [], groups = [], auxiliary = []
  const totals = collect(operations,measurements,pieces,basis,warnings)
  const rules = original.rules.map(rule => updateRule(rule,totals.get(ruleKey(rule)),pieces,
    original.operations.find(op => op.id === rule.operation).name,groups,auxiliary))
  const overheads = updateOverheads(beforeQuote,original,{handling:handlingMin,setup:setupMin},pieces,auxiliary)
  const programming = programmingMin === undefined ? original.programming :
    learnProgramming(original.programming, beforeQuote.programming || estimateProgramming(beforeQuote.part,beforeQuote.toolpath), programmingMin)
  for (const item of auxiliary) {
    if (item.deviationPct === null || Math.abs(item.deviationPct) > 50) {
      warnings.push((item.operationName || '') + item.name + '变化较大，请核对实测合计、单位及件数。')
    }
  }
  const next = getLibrary({rules,overheads,programming})
  const path = matchedToolpath(beforeQuote.part,operations,next)
  path.operations = path.operations.map((step,i) => operations[i].match ? step : operations[i])
  const quote = calculateQuote(beforeQuote.part,path)
  const result = {beforeQuote,quote,groups,auxiliary,warnings,beforeRevision:original.revision,revision:next.revision,
    library:{rules:next.rules,...(next.overheads ? {overheads:next.overheads} : {}),
      ...(next.programming ? {programming:next.programming} : {})}}
  if (programmingMin !== undefined) {
    const estimated = beforeQuote.time.programmingMin
    const actual = Number(programmingMin)
    const deviationPct = delta(actual,estimated)
    if (Math.abs(deviationPct) > 50) warnings.push('编程时间偏差超过 50%，请核对是否只录入本批编程分钟，排除调机和停机。')
    result.programming = {...quote.programming,estimated,actual,adjusted:quote.time.programmingMin,deviationPct}
  }
  return result
}

module.exports = { calibrate }
