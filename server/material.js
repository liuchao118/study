'use strict'

const { invalid, numberField, round, roundedProduct } = require('./fields')
const { checkKeys } = require('./auxiliary')

const axes = ['length','width','height']
const key = row => [row.material,...axes.map(k=>row[k])].join('/')
function blank(part) {
  const scope = {material:part.material}
  for (const k of axes) scope[k] = round(part[k]+2*part.allowance,6)
  return scope
}

function decimal(label, value, min, max, places) {
  const n = numberField(label,value,{min,max})
  if (round(n,places) !== n) invalid(label + '最多保留 ' + places + ' 位小数')
  return n
}

function validateRule(row, materials) {
  checkKeys(row,['material',...axes,'samples','pieces','actualWeightKg','purchaseCost'],'材料采购记录')
  if (!materials.some(m=>m.id === row.material)) invalid('采购记录的材料牌号无效')
  const scope = {material:row.material}
  for (const k of axes) scope[k] = decimal('毛坯尺寸',row[k],1,2100,6)
  const samples = numberField('累计采购批数',row.samples,{min:1,max:1e7,integer:true})
  const pieces = numberField('累计采购件数',row.pieces,{min:samples,max:samples*10000,integer:true})
  const actualWeightKg = decimal('累计采购重量',row.actualWeightKg,samples/1e6,9e9,6)
  const purchaseCost = decimal('累计采购成本',row.purchaseCost,0,9e13,2)
  if (purchaseCost > round(actualWeightKg*10000,2)) invalid('采购单价超出范围，请核对重量单位和总价')
  return {...scope,samples,pieces,actualWeightKg,purchaseCost}
}

function normalizeRules(rows, materials) {
  if (!Array.isArray(rows) || rows.length > 512) invalid('材料采购记录应为不超过 512 条的数组')
  const clean = Array.from(rows,row=>validateRule(row,materials))
  if (new Set(clean.map(key)).size !== clean.length) invalid('相同材料与毛坯规格的采购记录重复')
  return clean
}

// 报价快照只带命中的一条累计记录。规格包括三个方向，区分板厚和轧制方向。
function materialInputs(input,part,materials) {
  const lossPct = input.lossPct === undefined ? 0 : decimal('材料损耗率',input.lossPct,0,100,4)
  if (lossPct) part.lossPct = lossPct
  if (input.materialRule !== undefined && input.materialRules !== undefined) invalid('材料快照和材料规则不能同时提交')
  if (input.materialRule !== undefined) {
    const rule = validateRule(input.materialRule,materials)
    if (key(rule)!==key(blank(part))) invalid('材料采购记录与当前牌号或毛坯规格不符')
    part.materialRule = rule
  } else if (input.materialRules !== undefined) {
    const id = key(blank(part))
    const rule = normalizeRules(input.materialRules,materials).find(item=>key(item)===id)
    if (rule) part.materialRule = rule
  }
}

// 损耗按理论毛坯重量的附加百分比计算。实购重量含锯缝与边料，不能再乘一次损耗。
function estimateMaterial(part,stock,density) {
  const {materialRule:rule,quantity} = part
  const weight = stock.length * stock.width * stock.height * density / 1e6
  const theoreticalWeightKg = round(weight * quantity,10)
  if (!rule) {
    const lossPct = part.lossPct || 0
    const costCents = roundedProduct([stock.length,stock.width,stock.height,density,quantity,
      part.pricePerKg,round(100+lossPct,4)],1e6)
    return {costCents,detail:{theoreticalWeightKg,purchaseWeightKg:round(weight*quantity*(1+lossPct/100),10),
      pricePerKg:part.pricePerKg,lossPct,weightFactor:1,samples:0}}
  }
  const ratio = rule.actualWeightKg / (weight * rule.pieces)
  // (累计采购重量 / 件数) × (累计采购成本 / 重量)。先约去重量，最后才舍入到分。
  const costCents = roundedProduct([rule.purchaseCost,quantity,100],rule.pieces)
  return {costCents,detail:{theoreticalWeightKg,purchaseWeightKg:round(rule.actualWeightKg * quantity / rule.pieces,10),
    pricePerKg:round(rule.purchaseCost/rule.actualWeightKg,10),lossPct:round(Math.max(0,ratio-1)*100,8),
    weightFactor:round(Math.min(1,ratio),10),samples:rule.samples}}
}

function calibrateMaterial({part,toolpath,rules,pieces,actualWeightKg,purchaseCost}) {
  const {calculateQuote,catalog} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  const scope = blank(current)
  const prior = normalizeRules(rules === undefined ? (current.materialRule ? [current.materialRule] : []) : rules,catalog.materials)
  const last = prior.find(r=>key(r)===key(scope))
  pieces = numberField('本次采购件数',pieces,catalog.limits.quantity)
  actualWeightKg = decimal('实际采购重量（kg）',actualWeightKg,0.000001,9e9,6)
  purchaseCost = decimal('本次采购总成本（元）',purchaseCost,0,9e13,2)
  if (purchaseCost > round(actualWeightKg*10000,2)) invalid('采购单价超出范围，请核对重量单位和总价')
  const updated = validateRule({...scope,samples:(last?.samples||0)+1,pieces:(last?.pieces||0)+pieces,
    actualWeightKg:round((last?.actualWeightKg||0)+actualWeightKg,6),
    purchaseCost:round((last?.purchaseCost||0)+purchaseCost,2)},catalog.materials)
  const next = [...prior.filter(row=>row!==last),updated]
  if (next.length>512) invalid('材料采购记录已达 512 种规格')
  const quote = calculateQuote({...current,materialRule:updated},beforeQuote.toolpath)
  // 比较口径为本次采购件数，订单总价仍按原报价数量。
  const density = catalog.materials.find(m=>m.id===scope.material).density
  const theory = scope.length*scope.width*scope.height*density*pieces/1e6
  const comparison = estimateMaterial({...current,quantity:pieces},beforeQuote.stock,density)
  const estimatedWeightKg = comparison.detail.purchaseWeightKg
  const estimatedCost = comparison.costCents/100
  const measurement = {pieces,actualWeightKg,purchaseCost,estimatedWeightKg,estimatedCost,
    pricePerKg:round(purchaseCost/actualWeightKg,10),lossPct:round(Math.max(0,actualWeightKg/theory-1)*100,8),
    samples:updated.samples}
  const warnings = []
  if (actualWeightKg < theory - 0.0000005) warnings.push('采购重量低于理论毛坯重量。请核对件数和规格，系统按实购重量修正，损耗率最低为 0%。')
  if (actualWeightKg > theory*1.5) warnings.push('本次采购损耗超过 50%，请核对 kg 单位、采购件数和整批用量。')
  if (!purchaseCost) warnings.push('本次采购成本为零。请确认需要把这批来料计入平均单价。')
  else if (estimatedCost && Math.abs(purchaseCost/estimatedCost-1)>0.5) warnings.push('采购成本偏差超过 50%，请核对总价与计量单位。')
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {materialInputs,estimateMaterial,calibrateMaterial}
