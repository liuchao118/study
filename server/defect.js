'use strict'

const {invalid,numberField,round,roundedProduct,roundedSum} = require('./fields')
const {checkKeys} = require('./auxiliary')
const {precisions,estimateProgramming} = require('./programming')
const {operationType} = require('./process')

// 演示用的工序权重。快估和真实刀路分别累计，避免把尚未识别的特征当成已知工序。
const operationWeights = {
  faceRough:1,faceFinish:1,profileRough:1,profileFinish:1.5,drill:1,counterbore:1.5,bore:2,
  chamfer:0.5,millRough:1,millFinish:1.5,estimatedMill:1,estimatedHole:1.5
}
const labels = {faceRough:'粗面铣',faceFinish:'精面铣',profileRough:'粗轮廓',profileFinish:'精轮廓',
  drill:'钻孔',counterbore:'锪沉孔',bore:'镗孔',chamfer:'倒角',millRough:'粗铣',millFinish:'精铣',
  estimatedMill:'铣削',estimatedHole:'孔加工'}
const materialFactors = {al6061:1,al7075:1.1,steel45:1.15,ss304:1.4,brass:0.9,pom:1.2}
const complexityFactors = {simple:0.75,medium:1,complex:1.5}
const defect = {defaults:{mode:'auto'},materialFactors,complexityFactors,operationWeights}
const names = Object.keys(operationWeights)
function profile(part,path,pg) {
  const counts = {}
  if (!path) {
    counts.estimatedMill = pg.operationCount-Number(part.holes>0)
    if (part.holes) counts.estimatedHole=1
  } else {
    for (const row of path.operations) {
      const type = row.camOperation ?? operationType(row,!!row.geometry?.fromDiameterMm)
      const op = type==='mill' ? (row.kind==='roughing' ? 'millRough' : 'millFinish') : type
      counts[op] = (counts[op] || 0)+1
    }
  }
  const operations = Object.fromEntries(names.filter(n=>counts[n]).map(n=>[n,counts[n]]))
  return {material:part.material,precision:part.precision,complexity:pg.complexity,setups:part.setups,operations}
}
const key = row=>[row.material,row.precision,row.complexity,row.setups,...names.map(n=>row.operations[n] || 0)].join('/')
const integer = (label,n,min,max)=>numberField(label,n,{min,max,integer:true})
function decimal(label,value,max,places) {
  const n = numberField(label,value,{min:0,max})
  if (round(n,places)!==n) invalid(label+'最多保留 '+places+' 位小数')
  return n
}
function counts(row,samples) {
  const producedCount = integer('投入件数',row.producedCount,samples,Math.min(1e9,1e6*samples))
  const scrapCount = integer('报废件数',row.scrapCount,0,producedCount)
  const reworkCount = integer('返工合格件数',row.reworkCount,0,producedCount)
  if (scrapCount+reworkCount>producedCount) invalid('报废与返工合格件数之和不能超过投入件数，请勿重复计算')
  const reworkMin = decimal('返工总分钟',row.reworkMin,Math.min(1e10,1e7*samples),4)
  const reworkCost = decimal('返工费用',row.reworkCost,Math.min(1e12,1e9*samples),2)
  if (!reworkCount && (reworkMin || reworkCost)) invalid('返工合格件数为 0 时，返工工时和费用应为 0')
  return {producedCount,scrapCount,reworkCount,reworkMin,reworkCost}
}
function validateRule(row) {
  checkKeys(row,['material','precision','complexity','setups','operations','samples','producedCount',
    'scrapCount','reworkCount','reworkMin','billableReworkMin','reworkCost'],'报废返工记录')
  const {material,precision,complexity} = row
  if (typeof material!=='string' || !Object.hasOwn(materialFactors,material) ||
      typeof complexity!=='string' || !Object.hasOwn(complexityFactors,complexity) ||
      !precisions.some(p=>p.id===precision)) invalid('报废返工记录中的材料、精度或复杂度无效')
  const setups = integer('装夹次数',row.setups,1,12)
  checkKeys(row.operations,names,'加工工序组合')
  const operations = {}
  for (const n of names) if (Object.hasOwn(row.operations,n)) operations[n]=integer(labels[n]+'工步数',row.operations[n],1,40)
  const total = Object.values(operations).reduce((a,b)=>a+b,0)
  const estimated = (operations.estimatedMill || 0)+(operations.estimatedHole || 0)
  if (total<setups || total>40 || (estimated && (estimated!==total || !operations.estimatedMill || operations.estimatedHole>1))) {
    invalid('报废返工记录的工序组合无效')
  }
  const samples = integer('实测批数',row.samples,1,1e6)
  const stats = counts(row,samples)
  const billableReworkMin = decimal('另计机时的返工分钟',row.billableReworkMin,stats.reworkMin,4)
  return {material,precision,complexity,setups,operations,samples,...stats,billableReworkMin}
}
function normalize(rows) {
  if (!Array.isArray(rows) || rows.length>256) invalid('报废返工校准记录列表无效，最多 256 条')
  const result = Array.from(rows,validateRule)
  if (new Set(result.map(key)).size!==result.length) invalid('报废返工校准记录重复')
  return result
}
function defectInputs(input,part) {
  if (input.defect===undefined) {
    if (input.defectRules!==undefined) invalid('请先启用报废与返工计费')
    return
  }
  checkKeys(input.defect,['mode'],'报废与返工设置')
  const {mode='auto'} = input.defect
  if (!['auto','budget'].includes(mode)) invalid('报废与返工计价方式无效')
  part.defect = {mode}
  if (input.defectRules!==undefined) {
    const rows = normalize(input.defectRules).filter(r=>r.material===part.material && r.precision===part.precision && r.setups===part.setups)
    if (rows.length) part.defectRules = rows
  }
}

function rates({producedCount:n,scrapCount:s,reworkCount:r}) {
  return {yieldPct:round(100*(n-s)/n,6),firstPassPct:round(100*(n-s-r)/n,6),
    scrapPct:round(100*s/n,6),reworkPct:round(100*r/n,6)}
}
function baseline(scope,precisionFactor) {
  const {operations,material,complexity} = scope
  const load = Object.entries(operations).reduce((n,[type,count])=>n+operationWeights[type]*count,0)
  const factor = materialFactors[material]*complexityFactors[complexity]*precisionFactor
  // 用百万件等效比例保存四位小数百分数。基准只在缺少可用历史时启用，不计入实际批次。
  const producedCount = 1e6
  const scrapCount = Math.round((0.5+load*0.1)*factor*10000)
  const reworkCount = Math.round((1+load*0.2)*factor*10000)
  const minPerRework = round((4+load*0.2)*factor,4)
  const reworkMin = round(reworkCount*minPerRework,4)
  return {producedCount,scrapCount,reworkCount,reworkMin,billableReworkMin:reworkMin,reworkCost:0}
}

function estimateDefect(part,material,path,programming,time,materialCents,wearCents=0) {
  if (!part.defect) return
  const pg = programming || estimateProgramming(part,path)
  const scope = profile(part,path,pg)
  const id = key(scope)
  const rule = part.defectRules?.find(r=>key(r)===id)
  // 交付数量指合格件。报废件与返工后合格件互斥，返工合格件仍计入最终产出。
  const actual = part.defect.mode==='auto' && rule && rule.producedCount>rule.scrapCount
  const stats = actual ? rule : baseline(scope,pg.precisionFactor)
  const good = stats.producedCount-stats.scrapCount
  const n = part.quantity
  const expectedScrap = n*stats.scrapCount/good
  const expectedRework = n*stats.reworkCount/good
  // 仅补做毛坯、生产节拍和刀具损耗。按整批实际材料和刀具费用分摊，避免重复收取采购损耗。
  const scrapUnitCost = (materialCents+wearCents)/(100*n)+time.cycleMin*part.ratePerHour/60
  const materialTerm = {factors:[materialCents,stats.scrapCount],divisor:good}
  const wearTerm = {factors:[wearCents,stats.scrapCount],divisor:good}
  const machineTerm = {factors:[time.cycleMin,n,stats.scrapCount,part.ratePerHour,100],divisor:60*good}
  const scrapCents = roundedSum([materialTerm,wearTerm,machineTerm])
  // 展示分项用累计值之差分配尾分，分项相加与整批金额一致。
  const materialShare = roundedProduct(materialTerm.factors,good)
  const stockAndWear = roundedSum([materialTerm,wearTerm])
  const other = {factors:[stats.reworkCost,n,100],divisor:good}
  const labor = {factors:[stats.billableReworkMin,n,part.ratePerHour,100],divisor:60*good}
  const reworkCents = roundedSum([other,labor])
  const otherShare = roundedProduct(other.factors,good)
  const operationSummary = Object.entries(scope.operations).map(([op,count])=>labels[op]+'×'+count).join('、')
  const detail = {...scope,ruleKey:id,materialName:material.name,complexityName:pg.complexityName,precisionName:pg.precisionName,
    estimated:!path,operationCount:pg.operationCount,operationSummary,source:actual?'actual':'budget',
    samples:rule?.samples || 0,producedCount:rule?.producedCount || 0,scrapCount:rule?.scrapCount || 0,
    reworkCount:rule?.reworkCount || 0,...rates(stats),expectedScrap:round(expectedScrap,10),expectedRework:round(expectedRework,10),
    scrapUnitCost:round(scrapUnitCost,10),scrapMin:round(expectedScrap*time.cycleMin,10),
    scrapMaterial:materialShare/100,scrapWear:(stockAndWear-materialShare)/100,scrapMachining:(scrapCents-stockAndWear)/100,
    reworkMin:round(stats.reworkMin*n/good,10),billableReworkMin:round(stats.billableReworkMin*n/good,10),
    reworkMachineCost:(reworkCents-otherShare)/100,reworkOtherCost:otherShare/100}
  const warnings = []
  if (rule && rule.producedCount===rule.scrapCount) warnings.push('该工序组合尚无合格产出，记录已纳入统计，暂按基准估算，需人工复核。')
  else if (actual && detail.yieldPct<80) warnings.push('历史最终良品率低于 80%，请复核投入数量、报废数量与补做成本。')
  return {scrapCents,reworkCents,detail,warnings}
}

function calibrateDefect({part,toolpath,rules,producedCount,scrapCount,reworkCount,reworkMin,reworkCost,costBasis='extra'}) {
  const {calculateQuote} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  const d = beforeQuote.defectCost
  if (!d) invalid('请先启用报废与返工计费')
  if (costBasis!=='extra' && costBasis!=='total') invalid('请选择额外费用或已含工时的总费用')
  reworkCount = integer('返工合格件数',reworkCount,0,1e6)
  if (reworkMin===undefined && !reworkCount) reworkMin=0
  if (reworkCost===undefined && (costBasis==='extra' || !reworkCount)) reworkCost=0
  const stats = counts({producedCount,scrapCount,reworkCount,reworkMin,reworkCost},1)
  const {material,complexity,precision,setups,operations,materialName,complexityName,precisionName,operationSummary,estimated} = d
  const scope = {material,complexity,precision,setups,operations}
  const prior = normalize(rules===undefined ? current.defectRules || [] : rules)
  const prev = prior.find(r=>key(r)===d.ruleKey)
  const total = (field,value,places)=>round((prev?.[field] || 0)+value,places)
  const updated = validateRule({...scope,samples:(prev?.samples || 0)+1,
    producedCount:total('producedCount',stats.producedCount,0),scrapCount:total('scrapCount',stats.scrapCount,0),
    reworkCount:total('reworkCount',stats.reworkCount,0),reworkMin:total('reworkMin',stats.reworkMin,4),
    billableReworkMin:total('billableReworkMin',costBasis==='extra' ? stats.reworkMin : 0,4),
    reworkCost:total('reworkCost',stats.reworkCost,2)})
  const next = normalize([...prior.filter(r=>r!==prev),updated])
  const quote = calculateQuote({...current,defect:{mode:'auto'},defectRules:next},beforeQuote.toolpath)
  const measurement = {...scope,materialName,complexityName,precisionName,operationSummary,estimated,
    ...stats,costBasis,...rates(stats)}
  const warnings = []
  if (!measurement.yieldPct) warnings.push('本批全部报废，请核对投入与报废数。若累计无合格产出，暂按基准估算。')
  else if (measurement.yieldPct<80) warnings.push('本批最终良品率低于 80%，请核对是否为同一批投入和报废数量。')
  if (stats.reworkCount && !stats.reworkCost && (costBasis==='total' || !stats.reworkMin)) {
    warnings.push('本批返工计费金额为 0 元，请确认返工工时和费用。')
  }
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {defect,defectInputs,estimateDefect,calibrateDefect}
