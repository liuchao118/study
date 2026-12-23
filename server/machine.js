'use strict'

const { invalid, numberField, round, roundedProduct } = require('./fields')
const { checkKeys } = require('./auxiliary')

// 同一核算期的演示预算。机型仅选择成本模型，不改变三轴工艺、刀路或已计算的工时。
const machines = [
  {id:'vmc',name:'立式加工中心',budget:{depreciation:6000,labor:9000,electricity:3000,maintenance:1200,effectiveHours:160}},
  {id:'hmc',name:'卧式加工中心',budget:{depreciation:9600,labor:10000,electricity:4400,maintenance:1600,effectiveHours:160}},
  {id:'gantry',name:'龙门加工中心',budget:{depreciation:16000,labor:11200,electricity:5600,maintenance:2400,effectiveHours:160}}
]
const names = {depreciation:'设备折旧',labor:'人工成本',electricity:'电费',maintenance:'维护费用',unallocated:'未拆分费用'}
const fields = ['depreciation','labor','electricity','maintenance']
const totals = [...fields,'unallocated']
const rateLimits = {min:1,max:10000}
function machine(id) {
  const row = machines.find(m=>m.id===id)
  if (!row) invalid('请选择有效的机床类型')
  return row
}
function decimal(label,value,min,max,places) {
  const n = numberField(label,value,{min,max})
  if (round(n,places)!==n) invalid(label+'最多保留 '+places+' 位小数')
  return n
}
const hours = (label,value,max=1e6) => decimal(label,value,0.0001,max,4)
const amount = (label,value,max=1e9) => decimal(label,value,0,max,2)
function expenses(values,keys=fields,max=1e9) {
  return Object.fromEntries(keys.map(k=>[k,amount(names[k],values[k],max)]))
}
function sum(values) {
  return Object.values(values).reduce((cents,n)=>cents+Math.round(n*100),0)/100
}
function rate(cost,h) {
  const raw = cost/h
  if (raw<rateLimits.min || raw>rateLimits.max) invalid('机时费率应在 1 至 10000 元/小时，请核对同期费用和有效工时')
  return round(raw,6)
}
function budgetFor(value) {
  checkKeys(value,[...fields,'effectiveHours'],'机床预算')
  const costs = expenses(value)
  const effectiveHours = hours('预算有效工时',value.effectiveHours)
  const budgetCost = amount('预算总费用',sum(costs))
  return {budget:{...costs,effectiveHours},budgetCost,budgetRate:rate(budgetCost,effectiveHours)}
}

function normalizeRule(row) {
  checkKeys(row,['machineType','samples','actualHours','effectiveHours','actualCost','actualCosts'],'机时费率记录')
  const machineType = machine(row.machineType).id
  const samples = numberField('累计核算期数',row.samples,{min:1,max:1e6,integer:true})
  const actualHours = hours('累计运行工时',row.actualHours,1e10)
  const effectiveHours = hours('累计有效工时',row.effectiveHours,actualHours)
  const actualCost = amount('累计机床费用',row.actualCost,1e12)
  rate(actualCost,effectiveHours)
  if (effectiveHours<samples/10000 || actualCost<samples/100) invalid('机床累计数据与核算期数不符')
  checkKeys(row.actualCosts,totals,'累计费用明细')
  const actualCosts = expenses(row.actualCosts,totals,1e12)
  if (sum(actualCosts)!==actualCost) invalid('机床累计费用与明细不符')
  return {machineType,samples,actualHours,effectiveHours,actualCost,actualCosts}
}
function normalizeRules(rows) {
  if (!Array.isArray(rows) || rows.length>machines.length) invalid('机床校准记录列表无效')
  const rules = Array.from(rows,normalizeRule)
  if (new Set(rules.map(r=>r.machineType)).size!==rules.length) invalid('机床类型重复')
  return rules
}
function machineInputs(input,part) {
  const {machineType,machineBudget,machineMode='auto',machineRule,machineRules} = input
  if (machineType===undefined) {
    if ([machineBudget,input.machineMode,machineRule,machineRules].some(v=>v!==undefined)) invalid('机时费率设置缺少机床类型')
    return // 旧单只保存过固定费率，避免用当前预算覆盖。
  }
  const model = machine(machineType)
  if (!['auto','budget','manual'].includes(machineMode)) invalid('机时费率模式无效')
  if (machineMode==='manual' && input.ratePerHour===undefined) invalid('手动模式请填写机时费率')
  if (machineRule!==undefined && machineRules!==undefined) invalid('机时费率快照和记录列表不能同时提交')
  const {budget,budgetRate} = budgetFor(machineBudget===undefined ? model.budget : machineBudget)
  const rule = machineRule!==undefined ? normalizeRule(machineRule) :
    (machineRules===undefined ? undefined : normalizeRules(machineRules).find(r=>r.machineType===machineType))
  if (rule && rule.machineType!==machineType) invalid('机时费率记录与当前机床类型不符')
  Object.assign(part,{machineType,machineMode,machineBudget:budget})
  if (rule) part.machineRule = rule
  if (machineMode!=='manual') {
    part.ratePerHour = rule && machineMode==='auto' ? rate(rule.actualCost,rule.effectiveHours) : budgetRate
  }
}

// 用原始金额和有效小时直接计算加工费，避免将展示费率提前舍入后乘批量。
function machiningCents(minutes,cost,effectiveHours) {
  return roundedProduct([minutes,cost,100,10000],Math.round(effectiveHours*10000)*60)
}
function estimateMachine(part,minutes) {
  const {machineType,machineBudget,machineMode,machineRule:rule,ratePerHour} = part
  if (!machineType) return {costCents:roundedProduct([minutes,ratePerHour,100],60)}
  const {budget,budgetCost,budgetRate} = budgetFor(machineBudget)
  const source = machineMode==='manual' ? 'manual' : machineMode==='auto' && rule ? 'actual' : 'budget'
  const detail = {machineType,machineName:machine(machineType).name,source,budget,budgetCost,budgetRate,
    ratePerHour,samples:0,...rule}
  const costCents = source==='actual' ? machiningCents(minutes,rule.actualCost,rule.effectiveHours) :
    source==='budget' ? machiningCents(minutes,budgetCost,budget.effectiveHours) : roundedProduct([minutes,ratePerHour,100],60)
  return {costCents,detail}
}

function calibrateMachine({part,toolpath,rules,actualHours,effectiveHours,actualCost,actualCosts}) {
  const {calculateQuote} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  const {machineType,machineRule} = current
  const model = machine(machineType)
  actualHours = hours('实际运行工时',actualHours)
  effectiveHours = effectiveHours===undefined ? actualHours : hours('实际有效工时',effectiveHours,actualHours)
  if ((actualCosts===undefined)===(actualCost===undefined)) invalid('请填写实际总费用或四项费用明细，二者选其一')
  if (actualCosts!==undefined) {
    checkKeys(actualCosts,fields,'实测费用明细')
    actualCosts = expenses(actualCosts)
    actualCost = sum(actualCosts)
  }
  actualCost = amount('实际总费用',actualCost)
  const ratePerHour = rate(actualCost,effectiveHours)
  const prior = normalizeRules(rules===undefined ? (machineRule ? [machineRule] : []) : rules)
  const prev = prior.find(r=>r.machineType===machineType)
  const samples = (prev?.samples || 0)+1
  // 只有总额时记作未拆分，不能猜测各项占比，也不能把预算再算一遍。
  const itemized = actualCosts || {unallocated:actualCost}
  const updated = normalizeRule({machineType,samples,
    actualHours:round((prev?.actualHours || 0)+actualHours,4),
    effectiveHours:round((prev?.effectiveHours || 0)+effectiveHours,4),
    actualCost:round((prev?.actualCost || 0)+actualCost,2),
    actualCosts:Object.fromEntries(totals.map(k=>[k,round((prev?.actualCosts[k] || 0)+(itemized[k] || 0),2)]))})
  const next = [...prior.filter(r=>r!==prev),updated]
  const quote = calculateQuote({...current,machineMode:'auto',machineRule:updated},beforeQuote.toolpath)
  const old = beforeQuote.machineCost
  const estimatedCost = (old.source==='manual' ? roundedProduct([effectiveHours,old.ratePerHour,100],1) :
    old.source==='actual' ? roundedProduct([effectiveHours,old.actualCost,100],old.effectiveHours) :
      roundedProduct([effectiveHours,old.budgetCost,100],old.budget.effectiveHours))/100
  const measurement = {machineType,machineName:model.name,actualHours,effectiveHours,actualCost,
    ...(actualCosts ? {actualCosts} : {}),estimatedCost,ratePerHour,samples}
  const warnings = []
  if (Math.abs(ratePerHour/current.ratePerHour-1)>0.5) warnings.push('本期费率与原费率相差超过 50%，请确认费用和工时属于同一核算期。')
  if (effectiveHours<actualHours/2) warnings.push('有效工时不足运行工时的一半，请核对停机和待料时间。')
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {machines,rateLimits,machineInputs,estimateMachine,calibrateMachine}
