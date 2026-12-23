'use strict'

const { invalid, numberField, round, roundedProduct, roundedSum } = require('./fields')
const { checkKeys } = require('./auxiliary')
const { operationType } = require('./process')

// 演示预算，单位为一把刀（可转位刀按一套可用刃折算）。实际订单可覆盖这两项。
// 参考单价按刀径线性折算，寿命按材料折算。实测累计后不再乘这些系数。
const tools = {
  faceMill:    { name:'面铣刀', diameter:40, life:240, price:120 },
  endMill:     { name:'立铣刀', diameter:12, life:180, price:90 },
  chamfer:     { name:'倒角刀', diameter:10, life:240, price:60 },
  drill:       { name:'钻头',   diameter:10, life:150, price:45 },
  counterbore: { name:'锪孔刀', diameter:16, life:180, price:90 },
  bore:        { name:'镗刀',   diameter:54, life:240, price:108 }
}
const materialLife = {al6061:1,al7075:0.85,steel45:0.6,ss304:0.4,brass:1.1,pom:1.5}
const types = {faceRough:'faceMill',faceFinish:'faceMill',profileRough:'endMill',profileFinish:'endMill',
  mill:'endMill',chamfer:'chamfer',drill:'drill',counterbore:'counterbore',bore:'bore'}
const key = row => [row.material,row.toolType,row.diameterMm].join('/')
const identity = ['material','toolType','diameterMm']

function decimal(label,value,min,max,places) {
  const n = numberField(label,value,{min,max})
  if (round(n,places)!==n) invalid(label+'最多保留 '+places+' 位小数')
  return n
}
function toolKey({material,toolType,diameterMm}) {
  if (typeof material!=='string' || !Object.hasOwn(materialLife,material)) invalid('刀具损耗记录的材料无效')
  if (typeof toolType!=='string' || !Object.hasOwn(tools,toolType)) invalid('刀具类型无效')
  return {material,toolType,diameterMm:decimal('刀径（mm）',diameterMm,0.001,2000,6)}
}
function normalizeRule(row) {
  checkKeys(row,[...identity,'samples','cutMin','actualConsumption','actualCost'],'刀具损耗记录')
  const samples = numberField('累计实测批数',row.samples,{min:1,max:1e7,integer:true})
  const cutMin = decimal('累计切削分钟',row.cutMin,samples*1e-8,1e13,10)
  const actualConsumption = decimal('累计耗刀量',row.actualConsumption,samples/1e6,1e9,6)
  const actualCost = decimal('累计刀具费用',row.actualCost,samples/100,9e12,2)
  return {...toolKey(row),samples,cutMin,actualConsumption,actualCost}
}
function normalizeOverride(row) {
  checkKeys(row,[...identity,'lifeMin','unitPrice'],'本单刀具设置')
  return {...toolKey(row),lifeMin:decimal('刀具寿命（分钟）',row.lifeMin,0.000001,1e6,6),
    unitPrice:decimal('刀具单价',row.unitPrice,0.01,1e6,2)}
}
function normalize(rows,format=normalizeRule) {
  if (!Array.isArray(rows) || rows.length>512) invalid('刀具损耗列表应包含至多 512 条记录')
  const list = Array.from(rows,format)
  if (new Set(list.map(key)).size!==list.length) invalid('同材料、刀具类型和刀径的记录重复')
  return list
}
function wearInputs(input,part) {
  // 省略时沿用旧单或已含刀具费的机时费率。新单传入空数组即可启用默认值。
  if (input.wearRules===undefined && input.wearOverrides===undefined) return
  const rows = normalize(input.wearRules===undefined ? [] : input.wearRules)
  part.wearRules = rows.filter(r=>r.material===part.material)
  if (input.wearOverrides!==undefined) {
    const manual = normalize(input.wearOverrides,normalizeOverride)
    if (manual.some(r=>r.material!==part.material)) invalid('本单刀具设置与材料不匹配')
    if (manual.length) part.wearOverrides = manual
  }
}

// 面铣、轮廓以几何刀径为准。孔工序的就近规则仅供选取进给，仍按该级图纸孔径区分耗刀。
function groupTools(part,toolpath,time) {
  const groups = new Map()
  function add(toolType,diameter,minutes,step) {
    if (!minutes) return
    const item = {material:part.material,toolType,diameterMm:diameter ?? tools[toolType].diameter}
    const id = key(item)
    const group = groups.get(id) || {...item,toolName:tools[toolType].name,
      operationNumbers:[],cutMinPerPiece:0,estimated:false}
    if (step) group.operationNumbers.push(step)
    if (diameter===undefined) group.estimated=true
    group.cutMinPerPiece = round(group.cutMinPerPiece + minutes,10)
    groups.set(id,group)
  }
  if (toolpath) {
    toolpath.operations.forEach((op,i)=>{
      const g = op.geometry
      const type = types[op.camOperation ?? operationType(op,g?.fromDiameterMm>0)]
      const diameter = g?.toolDiameterMm ?? g?.diameterMm ?? op.match?.diameterMm ?? op.diameterMm
      add(type,diameter,op.cutMin,i+1)
    })
  } else {
    // 快速估价没有工步，只取三类净切削时间，不能用整批工时或单件节拍代替。
    add('endMill',undefined,time.roughingMin)
    add('faceMill',undefined,time.finishingMin)
    add('drill',undefined,time.drillingMin)
  }
  return [...groups.values()]
}

function rateFor(part,item) {
  const id = key(item)
  const manual = part.wearOverrides?.find(r=>key(r)===id)
  if (manual) return {lifeMin:manual.lifeMin,unitPrice:manual.unitPrice,manual:true,samples:0}
  const rule = part.wearRules.find(r=>key(r)===id)
  if (rule) {
    return {lifeMin:rule.cutMin/rule.actualConsumption,unitPrice:rule.actualCost/rule.actualConsumption,
      samples:rule.samples,rule}
  }
  const t = tools[item.toolType]
  return {lifeMin:round(t.life*materialLife[part.material],6),samples:0,
    unitPrice:Math.max(1,roundedProduct([t.price,item.diameterMm,100],t.diameter))/100}
}
function usage(cutMin,rate) {
  // 累计单价 / 累计寿命 = 累计费用 / 累计净切削分钟，不用展示时舍入的单价反推费用。
  const {rule} = rate
  const factors = [cutMin,rule ? rule.actualCost : rate.unitPrice,100]
  const divisor = rule ? rule.cutMin : rate.lifeMin
  const costCents = roundedProduct(factors,divisor)
  if (!Number.isSafeInteger(costCents)) invalid('刀具费用过大，请核对切削时间、寿命和费用')
  return {term:{factors,divisor},cost:costCents/100,consumption:round(cutMin/rate.lifeMin,10)}
}
function estimateWear(part,toolpath,time) {
  if (!part.wearRules) return
  const terms = []
  const groups = groupTools(part,toolpath,time).map(item=>{
    const cutMin = round(item.cutMinPerPiece*part.quantity,10)
    const rate = rateFor(part,item)
    const {term,cost,consumption} = usage(cutMin,rate)
    terms.push(term)
    return {...item,cutMin,lifeMin:round(rate.lifeMin,10),unitPrice:round(rate.unitPrice,10),
      consumption,cost,samples:rate.samples,...(rate.manual ? {manual:true} : {})}
  })
  const total = field => round(groups.reduce((n,g)=>n+g[field],0),10)
  return {costCents:roundedSum(terms),detail:{groups,estimated:groups.some(g=>g.estimated),
    cutMin:total('cutMin'),consumption:total('consumption')}}
}

function calibrateWear({part,toolpath,rules,toolType,diameterMm,pieces,actualConsumption,actualCost,actualCutMin}) {
  const { calculateQuote, catalog } = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  if (!beforeQuote.wearCost) invalid('请先启用单独核算刀具损耗费')
  const selected = toolKey({material:current.material,toolType,diameterMm})
  const id = key(selected)
  const group = beforeQuote.wearCost.groups.find(g=>key(g)===id)
  if (!group) invalid('所选刀具与当前报价中的刀具类型或刀径不符')
  pieces = numberField('实测件数',pieces===undefined ? current.quantity : pieces,catalog.limits.quantity)
  actualConsumption = decimal('实际刀具消耗量（把）',actualConsumption,0.000001,1e6,6)
  actualCost = decimal('实际刀具总费用（元）',actualCost,0.01,1e9,2)
  const estimatedCutMin = round(group.cutMinPerPiece*pieces,10)
  const cutMin = actualCutMin===undefined ? estimatedCutMin : decimal('实际净切削分钟',actualCutMin,0.000001,1e9,6)
  const prior = normalize(rules===undefined ? current.wearRules : rules)
  const old = prior.find(r=>key(r)===id)
  const samples = (old?.samples || 0)+1
  const updated = normalizeRule({...selected,samples,
    cutMin:round((old?.cutMin || 0)+cutMin,10),
    actualConsumption:round((old?.actualConsumption || 0)+actualConsumption,6),
    actualCost:round((old?.actualCost || 0)+actualCost,2)})
  const replace = rows => [...rows.filter(r=>key(r)!==id),updated]
  const next = replace(prior)
  if (next.length>512) invalid('刀具损耗库已达 512 种规格')
  // 仅替换所选刀的记录，历史单其他刀具、本单其他手填参数和已有刀路保持不变。
  const amended = {...current,wearRules:replace(current.wearRules),wearOverrides:current.wearOverrides?.filter(r=>key(r)!==id)}
  const quote = calculateQuote(amended,beforeQuote.toolpath)
  const expected = usage(estimatedCutMin,rateFor(current,selected))
  const measurement = {...selected,toolName:group.toolName,pieces,cutMin,estimatedCutMin,
    ...(actualCutMin!==undefined ? {actualCutMin:cutMin} : {}),actualConsumption,actualCost,
    estimatedConsumption:expected.consumption,estimatedCost:expected.cost,samples}
  const warnings = []
  if (group.estimated) warnings.push('本组含估算选刀，请核实刀径和净切削时间后再应用。')
  if (expected.cost && Math.abs(actualCost/expected.cost-1)>0.5) warnings.push('费用偏差超过 50%，请核对实测件数、折算把数和总费用。')
  if (actualCutMin!==undefined && cutMin!==estimatedCutMin) warnings.push('实测净时间只校准寿命，订单仍按原切削时间计算刀具费。')
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {wearInputs,estimateWear,calibrateWear,groupTools,toolTypesByOperation:types}
