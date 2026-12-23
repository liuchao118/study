'use strict'

const {invalid,numberField,round,roundedProduct} = require('./fields')
const {checkKeys} = require('./auxiliary')

// 分牌号的演示预算，回收率按理论可回收重量计，回收价为未税元/kg。
const byMaterial = {
  al6061:{ratePct:80,pricePerKg:10},al7075:{ratePct:80,pricePerKg:12},
  steel45:{ratePct:85,pricePerKg:1.5},ss304:{ratePct:85,pricePerKg:6},
  brass:{ratePct:90,pricePerKg:35},pom:{ratePct:0,pricePerKg:0}
}
const recovery = {defaults:{mode:'auto'},byMaterial}
const integer = (label,n,min,max)=>numberField(label,n,{min,max,integer:true})
function decimal(label,value,max,places) {
  const v = numberField(label,value,{min:0,max})
  if (round(v,places)!==v) invalid(label+'最多保留 '+places+' 位小数')
  return v
}

function measured(row,theoreticalKg) {
  if (!theoreticalKg) invalid('本批理论废料为零，无法校准回收率，请核对零件、余量和报废数')
  const actualWeightKg = decimal('实际回收重量（kg）',row.actualWeightKg,9e10,6)
  const actualAmount = decimal('实际回收金额（元）',row.actualAmount,9e13,2)
  if (actualWeightKg>theoreticalKg) invalid('回收重量超过理论废料重量，请核对件数、净重和 kg 单位')
  if (!actualWeightKg && actualAmount) invalid('回收重量为 0 时，回收金额必须为 0')
  if (actualAmount>round(actualWeightKg*10000,2)) invalid('回收单价超过 10000 元/kg，请核对重量和金额')
  return {actualWeightKg,actualAmount}
}
function validateRule(row) {
  checkKeys(row,['material','samples','theoreticalKg','actualWeightKg','actualAmount'],'废料回收记录')
  const {material} = row
  if (typeof material!=='string' || !Object.hasOwn(byMaterial,material)) invalid('废料回收记录中的材料无效')
  const samples = integer('回收批数',row.samples,1,1e6)
  const theoreticalKg = decimal('累计理论废料重量',row.theoreticalKg,9e10,8)
  return {material,samples,theoreticalKg,...measured(row,theoreticalKg)}
}
function normalize(rows) {
  if (!Array.isArray(rows) || rows.length>Object.keys(byMaterial).length) invalid('废料回收记录列表无效')
  const clean = Array.from(rows,validateRule)
  if (new Set(clean.map(r=>r.material)).size!==clean.length) invalid('同一材料的废料回收记录重复')
  return clean
}
function recoveryInputs(input,part) {
  const {recovery:plan,recoveryRule,recoveryRules} = input
  if (plan===undefined) {
    if (recoveryRule!==undefined || recoveryRules!==undefined) invalid('请先启用废料回收抵扣')
    return
  }
  checkKeys(plan,['mode','ratePct','pricePerKg'],'废料回收设置')
  const {mode='auto',ratePct,pricePerKg} = {...byMaterial[part.material],...plan}
  if (!['auto','budget'].includes(mode)) invalid('废料回收计价方式无效')
  part.recovery = {mode,ratePct:decimal('废料回收率（%）',ratePct,100,4),
    pricePerKg:decimal('废料回收单价（元/kg）',pricePerKg,10000,4)}
  if (recoveryRule!==undefined) {
    if (recoveryRules!==undefined) invalid('废料回收快照与记录不能同时提交')
    const rule = validateRule(recoveryRule)
    if (rule.material!==part.material) invalid('回收记录与当前材料不符')
    part.recoveryRule = rule
  } else if (recoveryRules!==undefined) {
    const rule = normalize(recoveryRules).find(row=>row.material===part.material)
    if (rule) part.recoveryRule = rule
  }
}

// 只给合格件另算切屑。报废件整块毛坯已含该件切屑，也不把采购损耗当作厂内废料。
function waste(stock,good,scrap) {
  const {weightKg:blankKg,netWeightKg:finishedKg} = stock
  const chipKg = round(round(blankKg-finishedKg,8)*good,8)
  const scrapKg = round(blankKg*scrap,8)
  return {blankKg,finishedKg,chipKg,scrapKg,theoreticalKg:round(chipKg+scrapKg,8)}
}
function rates(row) {
  return {ratePct:round(100*row.actualWeightKg/row.theoreticalKg,8),
    pricePerKg:row.actualWeightKg ? round(row.actualAmount/row.actualWeightKg,8) : 0}
}
function estimateRecovery(part,material,stock,losses,materialCents) {
  if (!part.recovery) return
  const rule = part.recoveryRule
  const actual = part.recovery.mode==='auto' && rule
  const expectedScrap = losses?.detail.expectedScrap ?? 0
  const mass = waste(stock,part.quantity,expectedScrap)
  const {theoreticalKg} = mass
  const {ratePct,pricePerKg} = actual ? rates(rule) : part.recovery
  // 合并同牌号历史时约去实收重量，直接按累计金额/累计理论重量计算，避免两次舍入。
  const recoveredKg = round(actual ? theoreticalKg*rule.actualWeightKg/rule.theoreticalKg : theoreticalKg*ratePct/100,8)
  const revenueCents = actual ? roundedProduct([theoreticalKg,rule.actualAmount,100],rule.theoreticalKg)
    : roundedProduct([theoreticalKg,ratePct,pricePerKg],1)
  if (!Number.isSafeInteger(revenueCents)) invalid('回收金额过大，请核对报废数量和回收单价')
  const creditCents = Math.min(revenueCents,materialCents)
  const capped = creditCents<revenueCents
  const detail = {material:part.material,materialName:material.name,source:actual?'actual':'budget',samples:rule?.samples || 0,
    ...mass,expectedScrap,ratePct,pricePerKg,recoveredKg,revenue:revenueCents/100,credit:creditCents/100,
    grossMaterial:materialCents/100,netMaterial:(materialCents-creditCents)/100,capped}
  return {creditCents,detail}
}

function calibrateRecovery({part,toolpath,rules,producedCount,scrapCount,actualWeightKg,actualAmount}) {
  const {calculateQuote} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const {part:current,stock,recoveryCost:d} = beforeQuote
  if (!d) invalid('请先启用废料回收抵扣')
  const {material,materialName} = d
  const prior = normalize(rules===undefined ? (current.recoveryRule ? [current.recoveryRule] : []) : rules)
  const last = prior.find(row=>row.material===material)
  producedCount = integer('本批实际投入件数',producedCount,1,1e6)
  scrapCount = integer('本批最终报废件数',scrapCount,0,producedCount)
  const {theoreticalKg} = waste(stock,producedCount-scrapCount,scrapCount)
  const batch = {theoreticalKg,...measured({actualWeightKg,actualAmount},theoreticalKg)}
  const sum = (k,places)=>round((last?.[k] || 0)+batch[k],places)
  const updated = validateRule({material,samples:(last?.samples || 0)+1,theoreticalKg:sum('theoreticalKg',8),
    actualWeightKg:sum('actualWeightKg',6),actualAmount:sum('actualAmount',2)})
  const next = [...prior.filter(row=>row!==last),updated]
  const quote = calculateQuote({...current,recovery:{...current.recovery,mode:'auto'},recoveryRule:updated},beforeQuote.toolpath)
  const measurement = {material,materialName,producedCount,scrapCount,...batch,...rates(batch)}
  const warnings = []
  if (!batch.actualWeightKg) warnings.push('本批没有回收，仍会将理论废料重量纳入累计回收率。')
  else if (!batch.actualAmount) warnings.push('本批回收金额为零，将降低累计回收单价。')
  else if (measurement.pricePerKg>(beforeQuote.materialCost?.pricePerKg ?? current.pricePerKg)) {
    warnings.push('本批回收单价高于采购单价，请核对净重和未税金额。')
  }
  if (quote.recoveryCost.capped) warnings.push('回收收益超过材料费，本单最多抵扣至材料费为零。')
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {recovery,recoveryInputs,estimateRecovery,calibrateRecovery}
