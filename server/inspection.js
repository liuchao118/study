'use strict'

const { invalid, numberField, round, roundedProduct } = require('./fields')
const { checkKeys } = require('./auxiliary')
const { precisions, complexityOf } = require('./programming')

// 演示节拍为简单件、标准精度下每件的分钟数，抽样计划由用户按检验要求确认。
const inspection = {
  items:[
    {id:'appearance',name:'外观',minutes:0.5},
    {id:'dimensions',name:'尺寸',minutes:1.5},
    {id:'holes',name:'孔径与孔位',minutes:2},
    {id:'geometry',name:'形位公差',minutes:3},
    {id:'roughness',name:'粗糙度',minutes:1}
  ],
  defaults:{items:['appearance','dimensions'],samplePct:20,ratePerHour:90,mode:'auto'}
}
const factors = {simple:1,medium:1.25,complex:1.6}
const key = row => [row.complexity,row.precision,...row.items].join('/')
const decimal = (label,value,min,max,places) => {
  const n = numberField(label,value,{min,max})
  if (round(n,places)!==n) invalid(label+'最多保留 '+places+' 位小数')
  return n
}
function itemIds(items) {
  if (!Array.isArray(items) || !items.length || items.length>inspection.items.length) invalid('请选择有效的检测项目')
  const ids = inspection.items.filter(i=>items.includes(i.id)).map(i=>i.id)
  if (ids.length!==items.length) invalid('检测项目无效或重复')
  return ids
}
function hourly(cost,minutes) {
  const value = cost*60/minutes
  if (value < 1-1e-8 || value > 10000+1e-8) invalid('实测检测费率应在 1 至 10000 元/小时，请核对质检分钟和费用')
  return round(value,6)
}
function validateRule(row) {
  checkKeys(row,['complexity','precision','items','samples','actualCount','actualMin','actualCost'],'质检校准记录')
  const {complexity,precision} = row
  if (typeof complexity!=='string' || !Object.hasOwn(factors,complexity) || !precisions.some(p=>p.id===precision)) {
    invalid('质检复杂度或精度等级无效')
  }
  const items = itemIds(row.items)
  const samples = numberField('质检批数',row.samples,{min:1,max:1e6,integer:true})
  const actualCount = numberField('累计实检件数',row.actualCount,{min:samples,max:10000*samples,integer:true})
  const actualMin = decimal('累计质检分钟',row.actualMin,samples/10000,Math.min(1e10,samples*1e6),4)
  const actualCost = decimal('累计质检费用',row.actualCost,samples/100,Math.min(1e12,samples*1e9),2)
  hourly(actualCost,actualMin)
  return {complexity,precision,items,samples,actualCount,actualMin,actualCost}
}
function normalize(rows) {
  // 每个项目组合在同一精度、复杂度下只有一条累计记录。
  const max = Object.keys(factors).length*precisions.length*(2**inspection.items.length-1)
  if (!Array.isArray(rows) || rows.length>max) invalid('质检校准记录列表无效')
  const result = Array.from(rows,validateRule)
  if (new Set(result.map(key)).size!==result.length) invalid('质检校准记录重复')
  return result
}
function inspectionInputs(input,part) {
  if (input.inspection===undefined) {
    if (input.inspectionRules!==undefined) invalid('请先设置质检方案')
    return // 兼容旧报价和未单列质检费的订单。
  }
  checkKeys(input.inspection,['items','samplePct','ratePerHour','mode'],'质检方案')
  const plan = {...inspection.defaults,...input.inspection}
  const items = itemIds(plan.items)
  const samplePct = decimal('抽检比例（%）',plan.samplePct,0.01,100,2)
  const ratePerHour = decimal('检测费率（元/小时）',plan.ratePerHour,1,10000,2)
  if (!['auto','manual'].includes(plan.mode)) invalid('检测费率模式无效')
  part.inspection = {items,samplePct,ratePerHour,mode:plan.mode}
  // 生成刀路后，孔组或圆角有可能改变复杂度。最多保留本方案的三个复杂度快照。
  const rules = normalize(input.inspectionRules===undefined ? [] : input.inspectionRules)
    .filter(row=>row.precision===part.precision && row.items.join('/')===items.join('/'))
    .sort((a,b)=>a.complexity.localeCompare(b.complexity,'en'))
  if (rules.length) part.inspectionRules = rules
}

// 金额按整批算到分。自动校准下，累计费用 / 累计分钟 × 累计分钟 / 实检件数
// 可直接约掉分钟，避免四舍五入单件时间、小时费率后出现二次偏差。
function charge(basis,count) {
  const {rule,baseMinPerPiece,ratePerHour,source} = basis
  const minutes = round(rule ? rule.actualMin*count/rule.actualCount : baseMinPerPiece*count,10)
  const costCents = source==='actual' ? roundedProduct([rule.actualCost,count,100],rule.actualCount)
    : roundedProduct([rule ? rule.actualMin : baseMinPerPiece,count,ratePerHour,100],60*(rule?.actualCount || 1))
  return {minutes,costCents}
}
function inspectionBasis(part,complexity) {
  const plan = part.inspection
  const items = inspection.items.filter(item=>plan.items.includes(item.id))
  const precision = precisions.find(p=>p.id===part.precision)
  const complexityFactor = factors[complexity]
  const baseMinPerPiece = round(items.reduce((n,i)=>n+i.minutes,0)*complexityFactor*precision.factor,6)
  const rule = part.inspectionRules?.find(row=>row.complexity===complexity)
  const source = plan.mode==='manual' ? 'manual' : rule ? 'actual' : 'budget'
  const ratePerHour = source==='actual' ? hourly(rule.actualCost,rule.actualMin) : plan.ratePerHour
  return {rule,source,items,ratePerHour,baseMinPerPiece,complexityFactor,precisionFactor:precision.factor}
}
function estimateInspection(part,path,programming) {
  if (!part.inspection) return
  const complexity = programming?.complexity || complexityOf(part,path?.operations)
  const {samplePct} = part.inspection
  // 先换算为百分之一百分点，避免浮点误差将刚好整件的抽样量多进一件。
  const sampleCount = Math.ceil(part.quantity*Math.round(samplePct*100)/10000)
  const basis = inspectionBasis(part,complexity)
  const {rule,...details} = basis
  const {minutes,costCents} = charge(basis,sampleCount)
  const minPerPiece = rule ? round(rule.actualMin/rule.actualCount,10) : basis.baseMinPerPiece
  const complexityName = programming?.complexityName || {simple:'简单',medium:'中等',complex:'复杂'}[complexity]
  const precisionName = precisions.find(p=>p.id===part.precision).name
  return {costCents,detail:{...details,complexity,complexityName,precision:part.precision,precisionName,
    samplePct,sampleCount,minPerPiece,minutes,samples:rule?.samples || 0}}
}
function calibrateInspection({part,toolpath,rules,actualCount,actualMin,actualCost}) {
  const {calculateQuote} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  const detail = beforeQuote.inspectionCost
  if (!detail) invalid('请先开启质检计费')
  if (actualCount===undefined) actualCount=detail.sampleCount
  actualCount = numberField('实检件数',actualCount,{min:1,max:current.quantity,integer:true})
  actualMin = decimal('整批实际质检分钟',actualMin,0.0001,1e6,4)
  actualCost = decimal('整批实际质检费用',actualCost,0.01,1e9,2)
  const ratePerHour = hourly(actualCost,actualMin)
  const scope = {complexity:detail.complexity,precision:current.precision,items:current.inspection.items}
  const prior = normalize(rules===undefined ? current.inspectionRules || [] : rules)
  const prev = prior.find(row=>key(row)===key(scope))
  const active = validateRule({...scope,samples:(prev?.samples || 0)+1,
    actualCount:(prev?.actualCount || 0)+actualCount,
    actualMin:round((prev?.actualMin || 0)+actualMin,4),
    actualCost:round((prev?.actualCost || 0)+actualCost,2)})
  const next = [...prior.filter(row=>row!==prev),active]
  const quote = calculateQuote({...current,inspection:{...current.inspection,mode:'auto'},inspectionRules:next},beforeQuote.toolpath)
  // 录入的件数与计划不同时，按实检数量作同口径对比。重新报价仍用原计划抽检比例。
  const estimated = charge(inspectionBasis(current,detail.complexity),actualCount)
  const measurement = {...scope,actualCount,actualMin,actualCost,ratePerHour,
    estimatedMin:estimated.minutes,estimatedCost:estimated.costCents/100}
  const warnings = []
  if (actualCount!==detail.sampleCount) warnings.push('本次实检 '+actualCount+' 件，重算报价仍按计划抽检 '+detail.sampleCount+' 件。')
  if (Math.abs(actualMin/estimated.minutes-1)>0.5 || Math.abs(ratePerHour/detail.ratePerHour-1)>0.5) {
    warnings.push('实测工时或费率变化超过 50%，请核对检测项目、实检件数和费用单位。')
  }
  return {beforeQuote,quote,rules:next,measurement,warnings}
}
module.exports = {inspection,inspectionInputs,estimateInspection,calibrateInspection}
