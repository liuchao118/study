'use strict'

const {invalid,numberField,round,roundedProduct} = require('./fields')
const {checkKeys} = require('./auxiliary')
const {estimateProgramming} = require('./programming')

// 单套制作或购置费（元）与总可用装夹次数均为演示预算。
const fixture = {
  defaults:{type:'vise',mode:'auto'},
  types:[
    {id:'vise',name:'通用虎钳',baseCost:600,lifeUses:3000},
    {id:'softJaw',name:'专用软爪',baseCost:240,lifeUses:400},
    {id:'modular',name:'组合夹具',baseCost:1800,lifeUses:6000},
    {id:'dedicated',name:'专用夹具',baseCost:3000,lifeUses:1500}
  ],
  factors:{simple:1,medium:1.25,complex:1.6}
}
const key = r=>[r.type,r.complexity,r.setups].join('/')
const integer = (label,value,min,max)=>numberField(label,value,{min,max,integer:true})
function amount(label,value,max=1e9) {
  const n = numberField(label,value,{min:0,max})
  if (round(n,2)!==n) invalid(label+'最多保留 2 位小数')
  return n
}
function fixtureType(id) {
  const type = fixture.types.find(row=>row.id===id)
  if (!type) invalid('请选择有效的夹具类型')
  return type
}
function validateRule(row) {
  checkKeys(row,['type','complexity','setups','samples','actualCost','actualUses'],'工装夹具校准记录')
  const type = fixtureType(row.type).id
  const {complexity} = row
  if (typeof complexity!=='string' || !Object.hasOwn(fixture.factors,complexity)) invalid('夹具记录的零件复杂度无效')
  const setups = integer('每件装夹次数',row.setups,1,12)
  const samples = integer('夹具实测记录数',row.samples,1,1e6)
  const actualUses = integer('累计实际使用次数',row.actualUses,samples,1e8*samples)
  const actualCost = amount('累计夹具费用',row.actualCost,Math.min(1e9*samples,9e12))
  return {type,complexity,setups,samples,actualCost,actualUses}
}
function normalize(rows) {
  const max = fixture.types.length*Object.keys(fixture.factors).length*12
  if (!Array.isArray(rows) || rows.length>max) invalid('工装夹具校准记录列表无效')
  const clean = Array.from(rows,validateRule)
  if (new Set(clean.map(key)).size!==clean.length) invalid('相同夹具类型、零件复杂度和装夹次数的记录重复')
  return clean
}
function fixtureInputs(input,part) {
  if (input.fixture===undefined) {
    if (input.fixtureRules!==undefined) invalid('请先开启工装夹具计费')
    return
  }
  checkKeys(input.fixture,['type','mode','makingCost','lifeUses'],'工装夹具设置')
  const {type,mode,makingCost,lifeUses} = {...fixture.defaults,...input.fixture}
  fixtureType(type)
  if (!['auto','budget'].includes(mode)) invalid('工装夹具计费方式无效')
  const plan = {type,mode}
  if (makingCost!==undefined) plan.makingCost = amount('夹具制作成本',makingCost)
  if (lifeUses!==undefined) plan.lifeUses = integer('夹具使用寿命',lifeUses,1,1e8)
  part.fixture = plan
  // 刀路中的孔组与圆角可能改变复杂度，保留同类型和装夹次数下的三档实测快照。
  if (input.fixtureRules!==undefined) {
    const rows = normalize(input.fixtureRules).filter(r=>r.type===type && r.setups===part.setups)
      .sort((a,b)=>a.complexity.localeCompare(b.complexity,'en'))
    if (rows.length) part.fixtureRules = rows
  }
}

// 用费用和次数的原始比值整批取分，不用展示的单次费或单件费乘数量。
function charge(cost,uses,count) {
  const cents = roundedProduct([cost,count,100],uses)
  if (!Number.isSafeInteger(cents)) invalid('夹具费用过大，请核对金额和使用次数')
  return cents
}
function estimateFixture(part,toolpath,programming) {
  const plan = part.fixture
  if (!plan) return
  const {complexity,complexityName} = programming || estimateProgramming(part,toolpath)
  const {type} = plan
  const {setups,quantity} = part
  const spec = fixtureType(type)
  const complexityFactor = fixture.factors[complexity]
  const recommendedCost = round(spec.baseCost*complexityFactor,2)
  const makingCost = plan.makingCost ?? recommendedCost
  const lifeUses = plan.lifeUses ?? spec.lifeUses
  const rule = part.fixtureRules?.find(r=>r.complexity===complexity)
  const actual = plan.mode==='auto' && rule
  const cost = actual ? rule.actualCost : makingCost
  const count = actual ? rule.actualUses : lifeUses
  const uses = setups*quantity
  const costCents = charge(cost,count,uses)
  const detail = {type,typeName:spec.name,complexity,complexityName,complexityFactor,setups,
    source:actual?'actual':'budget',recommendedCost,recommendedLifeUses:spec.lifeUses,makingCost,lifeUses,
    uses,costPerUse:round(cost/count,10),costPerPiece:round(cost*setups/count,10),
    samples:rule?.samples || 0,actualCost:rule?.actualCost || 0,actualUses:rule?.actualUses || 0}
  return {costCents,detail}
}
function calibrateFixture({part,toolpath,rules,actualCost,actualUses}) {
  const {calculateQuote} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const {part:current,fixtureCost:d} = beforeQuote
  if (!d) invalid('请先开启工装夹具计费')
  const {type,typeName,complexity,complexityName,setups} = d
  actualCost = amount('实际工装夹具费用',actualCost)
  actualUses = integer('实际使用次数',actualUses,1,1e8)
  const prior = normalize(rules===undefined ? current.fixtureRules || [] : rules)
  const prev = prior.find(row=>key(row)===key(d))
  const updated = validateRule({type,complexity,setups,samples:(prev?.samples || 0)+1,
    actualCost:round((prev?.actualCost || 0)+actualCost,2),actualUses:(prev?.actualUses || 0)+actualUses})
  const next = [...prior.filter(row=>row!==prev),updated]
  const quote = calculateQuote({...current,fixture:{...current.fixture,mode:'auto'},fixtureRules:next},beforeQuote.toolpath)
  const estimatedCost = d.source==='actual' ? charge(d.actualCost,d.actualUses,actualUses)/100
    : charge(d.makingCost,d.lifeUses,actualUses)/100
  const measurement = {type,typeName,complexity,complexityName,setups,actualCost,actualUses,
    costPerUse:round(actualCost/actualUses,10),estimatedCost}
  const warnings = []
  if (!actualCost) warnings.push('本次费用为零，使用次数仍计入累计分摊，请确认。')
  else if (!estimatedCost || Math.abs(actualCost/estimatedCost-1)>0.5) {
    warnings.push('实测费用与原估算差异较大，请核对费用和使用次数是否来自同一周期。')
  }
  return {beforeQuote,quote,rules:next,measurement,warnings}
}

module.exports = {fixture,fixtureInputs,estimateFixture,calibrateFixture}
