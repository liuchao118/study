'use strict'

const { invalid, numberField, round, roundedProduct } = require('./fields')
const { checkKeys } = require('./auxiliary')

const key = row => row.material + '/' + row.finish
function decimal(label,value,min,max,places) {
  const n = numberField(label,value,{min,max})
  if (round(n,places) !== n) invalid(label + '最多保留 ' + places + ' 位小数')
  return n
}

// 两种结算方式独立累计，起步价不参与按面积的单价计算。
function normalizeRule(row,catalog) {
  checkKeys(row,['material','finish','area','minimum'],'表面处理校准记录')
  const {material,finish} = row
  const option = catalog.finishes.find(f=>f.id===finish)
  if (!catalog.materials.some(m=>m.id===material) || !option || finish==='none' ||
      (option.materials && !option.materials.includes(material))) invalid('表面处理记录与材料或工艺不符')
  const result = {material,finish}
  for (const kind of ['area','minimum']) {
    const stats = row[kind]
    if (stats === undefined) continue
    checkKeys(stats,kind==='area' ? ['samples','actualCost','totalAreaDm2'] : ['samples','actualCost'],'外协累计数据')
    const samples = numberField('外协累计批数',stats.samples,{min:1,max:10000000,integer:true})
    const actualCost = decimal('外协累计费用',stats.actualCost,samples/100,9e12,2)
    result[kind] = {samples,actualCost}
    if (kind==='area') {
      result.area.totalAreaDm2 = decimal('累计处理面积',stats.totalAreaDm2,samples/1e6,1e12,10)
    }
  }
  if (!result.area && !result.minimum) invalid('表面处理记录缺少外协费用')
  return result
}

function normalizeRules(rows,catalog) {
  if (!Array.isArray(rows) || rows.length > catalog.materials.length * catalog.finishes.length) invalid('表面处理记录列表无效')
  const rules = Array.from(rows,row=>normalizeRule(row,catalog))
  if (new Set(rules.map(key)).size !== rules.length) invalid('表面处理记录的材料与工艺重复')
  return rules
}

function finishInputs(input,part,catalog) {
  const {finishRule,finishRules,finishAreaDm2,finishPricePerDm2,finishMinimum} = input
  if (finishRule!==undefined && finishRules!==undefined) invalid('表面处理快照和记录列表不能同时提交')
  if (part.finish==='none' && [finishRule,finishAreaDm2,finishPricePerDm2,finishMinimum].some(v=>v!==undefined)) {
    invalid('无表面处理时不能指定外协费用或计费面积')
  }
  if (finishRule!==undefined) {
    const rule = normalizeRule(finishRule,catalog)
    if (key(rule)!==key(part)) invalid('外协记录与当前材料或表面处理工艺不符')
    part.finishRule = rule
  } else if (finishRules!==undefined) {
    const match = normalizeRules(finishRules,catalog).find(rule=>key(rule)===key(part))
    if (match) part.finishRule = match
  }
  if (finishAreaDm2!==undefined) part.finishAreaDm2 = decimal('单件处理面积（dm²）',finishAreaDm2,0.000001,1000000,6)
  if (finishPricePerDm2!==undefined) part.finishPricePerDm2 = decimal('表面处理单价',finishPricePerDm2,0,1000000,6)
  if (finishMinimum!==undefined) part.finishMinimum = decimal('表面处理最低收费',finishMinimum,0,1e9,2)
}

function estimateFinish(part,finish,pieces=part.quantity) {
  const {length:l,width:w,height:h,finishRule:rule} = part
  const customArea = part.finishAreaDm2 !== undefined
  const areaDm2 = part.finishAreaDm2 ?? round(2*(l*w+w*h+l*h)/10000,10)
  const totalAreaDm2 = round(areaDm2*pieces,10)
  const area = part.finishPricePerDm2===undefined && rule?.area
  const floor = part.finishMinimum===undefined && rule?.minimum
  const price = part.finishPricePerDm2 ?? finish.pricePerDm2
  const areaCents = area ? roundedProduct([areaDm2,pieces,area.actualCost,100],area.totalAreaDm2)
    : roundedProduct([areaDm2,pieces,price,100],1)
  const minCents = floor ? roundedProduct([floor.actualCost,100],floor.samples)
    : roundedProduct([part.finishMinimum ?? finish.minimum,100],1)
  if (![areaCents,minCents].every(Number.isSafeInteger)) invalid('表面处理费用过大，请核对单价和面积')
  const detail = {areaDm2,totalAreaDm2,customArea,
    pricePerDm2:area ? round(area.actualCost/area.totalAreaDm2,10) : price,
    minimum:minCents/100,areaFee:areaCents/100,
    billedBy:areaCents<=minCents && minCents>0 ? 'minimum' : 'area',
    areaSamples:area?.samples || 0,minimumSamples:floor?.samples || 0}
  return {costCents:Math.max(areaCents,minCents),detail}
}

function calibrateFinish({part,toolpath,rules,pieces,actualCost,basis='auto'}) {
  const {calculateQuote,catalog} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  const {material,finish} = current
  if (finish==='none') invalid('请先选择表面处理工艺')
  pieces = numberField('送外协件数',pieces===undefined ? current.quantity : pieces,catalog.limits.quantity)
  actualCost = decimal('实际外协总费用（元）',actualCost,0.01,1e9,2)
  if (!['auto','area','minimum'].includes(basis)) invalid('请选择有效的外协计费方式')
  const prior = normalizeRules(rules===undefined ? (current.finishRule ? [current.finishRule] : []) : rules,catalog)
  const old = prior.find(row=>key(row)===key(current))
  // 按发票对应的送件数量判断是否触发最低收费。不能用当前报价的订单数量代替。
  const option = catalog.finishes.find(f=>f.id===finish)
  const {costCents,detail} = estimateFinish(current,option,pieces)
  const billedBy = basis==='auto' ? detail.billedBy : basis
  const previous = old?.[billedBy]
  const samples = (previous?.samples || 0)+1
  const stats = {samples,actualCost:round((previous?.actualCost || 0)+actualCost,2)}
  if (billedBy==='area') stats.totalAreaDm2 = round((previous?.totalAreaDm2 || 0)+detail.totalAreaDm2,10)
  const updated = normalizeRule({...old,material,finish,[billedBy]:stats},catalog)
  const next = [...prior.filter(row=>row!==old),updated]
  const amended = {...current,finishRule:updated}
  // 校准替换对应项的本单手填值，另一项和单件计费面积保留。
  delete amended[billedBy==='area' ? 'finishPricePerDm2' : 'finishMinimum']
  const quote = calculateQuote(amended,beforeQuote.toolpath)
  const measurement = {pieces,actualCost,basis,billedBy,samples,estimatedCost:costCents/100,
    areaDm2:detail.areaDm2,totalAreaDm2:detail.totalAreaDm2}
  const warnings = []
  if (basis==='auto') warnings.push('已按本次送件数量和原费率判断计费方式。请核对外协账单，必要时手动选择。')
  if (estimateFinish(amended,option,pieces).detail.billedBy!==billedBy) {
    warnings.push('本次校准后，按送件数量重算会采用另一种计费方式。请核对单价、最低收费和账单依据。')
  }
  if (costCents && Math.abs(actualCost*100/costCents-1)>0.5) warnings.push('外协费偏差超过 50%，请核对件数、面积单位及含税情况。')
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {finishInputs,estimateFinish,calibrateFinish}
