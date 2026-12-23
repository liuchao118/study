'use strict'

const { invalid, numberField, round } = require('./fields')
const { checkKeys } = require('./auxiliary')

const precisions = [
  { id:'standard', name:'标准', factor:1 },
  { id:'fine', name:'精密', factor:1.35 },
  { id:'high', name:'高精密', factor:1.8 }
]

// 三轴板件的初始报价假设。只使用工件和几何特征，不受模型措辞、刀具或切削参数影响。
const levels = {
  simple:  { name:'简单', minutes:6, extra:0 },
  medium:  { name:'中等', minutes:12, extra:6 },
  complex: { name:'复杂', minutes:20, extra:12 }
}
function complexityOf(part, operations = []) {
  const groups = new Map()
  let rounded = false
  for (const {geometry:g} of operations) {
    if (g?.mode === 'hole') groups.set(g.group, (groups.get(g.group) || 0) + 1)
    if ((g?.mode === 'profile' || g?.mode === 'chamfer') && g.radiusMm > 0) rounded = true
  }
  const stages = Math.max(0,...groups.values())
  if (part.removalPct >= 45 || part.holes >= 12 || groups.size >= 4 || stages >= 4) return 'complex'
  if (part.removalPct >= 15 || part.holes >= 4 || groups.size >= 2 || stages >= 2 || rounded) return 'medium'
  return 'simple'
}

function scope(part, operations) {
  const complexity = complexityOf(part, operations)
  const { setups, precision } = part
  // 快速估价暂按每次装夹两道面铣、两道外形、有孔加一道和复杂度附加工序估计。
  const operationCount = operations ? operations.length :
    Math.min(40, 2 * setups + 2 + Number(part.holes > 0) + levels[complexity].extra)
  return {complexity, operationCount, setups, precision}
}
const key = row => [row.complexity,row.operationCount,row.setups,row.precision].join('/')
const precisionFor = row => precisions.find(p => p.id === row.precision)
const baseline = row => round((levels[row.complexity].minutes + 0.6 * row.operationCount + 4 * row.setups) *
  precisionFor(row).factor, 4)

function validateRule(rule) {
  checkKeys(rule,['complexity','operationCount','setups','precision','samples','baseMin','actualMin'],'编程工时规则')
  const {complexity,precision} = rule
  if (typeof complexity !== 'string' || !Object.hasOwn(levels,complexity) || !precisionFor(rule)) invalid('编程复杂度或精度无效')
  const setups = numberField('编程装夹次数',rule.setups,{min:1,max:12,integer:true})
  const operationCount = numberField('编程工序数量',rule.operationCount,{min:setups,max:40,integer:true})
  const info = {complexity,operationCount,setups,precision}
  const samples = numberField('编程实测批数',rule.samples,{min:1,max:10000000,integer:true})
  const baseMin = numberField('累计编程基准分钟',rule.baseMin,{min:0.0001,max:Number.MAX_SAFE_INTEGER})
  const actualMin = numberField('累计编程实测分钟',rule.actualMin,{min:samples/10000,max:10080*samples})
  if (baseMin !== round(baseline(info)*samples,4) || round(actualMin,4) !== actualMin) invalid('编程校准统计与规则不符')
  return {...info,samples,baseMin,actualMin}
}

function normalizeProgramming(input = []) {
  if (!Array.isArray(input) || input.length > 512) invalid('编程工时规则列表无效，最多 512 条')
  const rows = Array.from(input,validateRule).sort((a,b) => key(a).localeCompare(key(b),'en'))
  if (new Set(rows.map(key)).size !== rows.length) invalid('编程工时规则重复')
  return rows
}

// 刀路只保存命中的统计，保证旧单、更改数量和费率复算时沿用该批编程工时。
function snapshot(part, operations, library) {
  const id = key(scope(part,operations))
  const rule = library.programming?.find(item => key(item) === id)
  return {version:1,...(rule ? {rule} : {})}
}
function checkSnapshot(value,part,operations) {
  checkKeys(value,['version','rule'],'编程工时快照')
  if (value.version !== 1) invalid('编程工时版本无效，请先按库重算')
  if (value.rule === undefined) return {version:1}
  const rule = validateRule(value.rule)
  if (key(rule) !== key(scope(part,operations))) invalid('编程校准规则与当前复杂度、工序数、装夹或精度不符')
  return {version:1,rule}
}
function estimateProgramming(part, toolpath) {
  const info = scope(part,toolpath?.operations)
  const precision = precisionFor(info)
  const rule = toolpath?.programming?.rule
  const baseMin = baseline(info)
  const factor = rule ? rule.actualMin / rule.baseMin : 1
  return {...info,complexityName:levels[info.complexity].name,precisionName:precision.name,
    precisionFactor:precision.factor,estimatedCount:!toolpath,baseMin,
    factor:round(factor,10),samples:rule?.samples || 0,minutes:round(baseMin * factor,10)}
}

function learnProgramming(rows = [], info, input) {
  const actual = numberField('整批编程分钟',input,{min:0.0001,max:10080})
  if (round(actual,4) !== actual) invalid('编程分钟最多保留四位小数')
  const {complexity,operationCount,setups,precision} = info
  const previous = rows.find(row => key(row) === key(info))
  const samples = (previous?.samples || 0) + 1
  // 每次录入代表一批，分母始终取未校准的基准时间，和实测、订单件数无关。
  const updated = {complexity,operationCount,setups,precision,samples,
    baseMin:round(info.baseMin * samples,4),actualMin:round((previous?.actualMin || 0) + actual,4)}
  return [...rows.filter(row => row !== previous),updated]
}

module.exports = { precisions, complexityOf, normalizeProgramming, snapshot, checkSnapshot, estimateProgramming, learnProgramming }
