'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {sample} = require('../workflow')
const {catalog,calculateQuote,toolpathSpec} = require('../pricing')
const {calibrateInspection} = require('../inspection')
const original = require('../../docs/inspection-source.json').runs[0].program.quote
const {toolpath} = original
const part = {...sample,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults}
const quote = (plan={},other={})=>calculateQuote({...part,inspection:{...part.inspection,...plan},...other})
const record = {part,toolpath,actualCount:2,actualMin:8,actualCost:16}
const measure = patch=>calibrateInspection({...record,...patch})
const bad = {status:400}

test('未设置质检沿用历史报价。启用时按项目、复杂度和精度估时，按计划件数单独计价',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  assert.deepEqual(toolpathSpec(original.part),toolpathSpec(part))
  const current = calculateQuote(part,toolpath)
  assert.deepEqual(current.part.inspection,part.inspection)
  const qc = current.inspectionCost
  assert.deepEqual(qc.items.map(i=>i.minutes),[0.5,1.5])
  assert.equal(qc.complexity,'medium')
  assert.equal(qc.complexityFactor,1.25)
  assert.equal(qc.baseMinPerPiece,2.5)
  assert.equal(qc.sampleCount,2)
  assert.equal(qc.source,'budget')
  assert.equal(current.time.inspectionMin,5)
  assert.equal(current.time.combinedMin,235.4435461934)
  assert.equal(current.time.totalMin,original.time.totalMin)
  assert.equal(current.cost.inspection,7.5)
  assert.equal(current.cost.total,1005.92)
  assert.equal(quote().cost.total,822.79)
  const simple = quote({},{removalPct:2,holes:0})
  assert.equal(simple.inspectionCost.complexity,'simple')
  assert.equal(simple.inspectionCost.minPerPiece,2)
  const fine = quote({items:['geometry','holes','roughness']},{precision:'fine',holes:18})
  assert.equal(fine.inspectionCost.complexity,'complex')
  assert.equal(fine.inspectionCost.baseMinPerPiece,12.96)
  assert.equal(fine.time.inspectionMin,25.92)
  assert.equal(fine.cost.inspection,38.88)
  assert.equal(quote({},{precision:'high'}).time.inspectionMin,9)
})

test('抽检比例向上取整，覆盖不足一件、整数边界、小数比例和全检，整批取到分',()=>{
  for (const [quantity,samplePct,expected] of [[1,0.01,1],[10000,0.01,1],[10,20.01,3],[11,20,3],
    [10000,7.07,707],[100,29,29],[25,100,25],[10000,99.99,9999]]) {
    const {inspectionCost,cost} = quote({samplePct},{quantity})
    assert.equal(inspectionCost.sampleCount,expected)
    assert.equal(cost.inspection,expected*3.75)
  }
  const half = quote({items:['dimensions'],samplePct:100,ratePerHour:1},{quantity:1,removalPct:0,holes:0})
  assert.equal(half.cost.inspection,0.03)
  const three = quote({items:['dimensions'],samplePct:100,ratePerHour:1},{quantity:3,removalPct:0,holes:0})
  assert.equal(three.cost.inspection,0.08)
})

test('校准单件质检时间和费率。加工时间、刀路、机时、材料、刀具与表面处理不变',()=>{
  const {beforeQuote:before,quote:after,measurement,rules} = measure()
  assert.deepEqual(before,calculateQuote(part,toolpath))
  assert.deepEqual(measure({actualCount:undefined}).quote,after)
  assert.equal(measurement.estimatedMin,5)
  assert.equal(measurement.estimatedCost,7.5)
  assert.equal(measurement.ratePerHour,120)
  assert.equal(after.inspectionCost.minPerPiece,4)
  assert.equal(after.time.inspectionMin,8)
  assert.equal(after.time.combinedMin,238.4435461934)
  assert.equal(after.time.totalMin,before.time.totalMin)
  for (const k of ['stock','machineCost','programming','toolpath','wearCost']) assert.deepEqual(after[k],before[k])
  assert.deepEqual(after.cost,{material:220.49,machining:460.89,finish:86.4,wear:62.99,inspection:16,
    subtotal:846.77,markup:169.35,total:1016.12,unit:101.61})
  assert.deepEqual(calculateQuote(after.part,toolpath),after)
  assert.deepEqual(calculateQuote({...part,inspectionRules:rules},toolpath),after)
  for (const [quantity,count,total] of [[2,1,359.71],[10,2,1016.12],[20,4,1907.89]]) {
    const result=calculateQuote({...after.part,quantity},toolpath)
    assert.equal(result.time.inspectionMin,4*count)
    assert.equal(result.cost.total,total)
  }
})

test('实检量与抽样量不同时按实检量比较，累计时间按件数加权，费率按分钟加权',()=>{
  const first = measure()
  const second = measure({part:first.quote.part,actualCount:3,actualMin:7,actualCost:9})
  assert.deepEqual(second.beforeQuote,first.quote)
  assert.equal(second.measurement.estimatedMin,12)
  assert.equal(second.measurement.estimatedCost,24)
  assert.match(second.warnings[0],/实检 3 件.*抽检 2 件/)
  const qc = second.quote.inspectionCost
  assert.equal(qc.samples,2)
  assert.equal(qc.minPerPiece,3)
  assert.equal(qc.ratePerHour,100)
  assert.equal(qc.sampleCount,2)
  assert.equal(second.quote.time.inspectionMin,6)
  assert.equal(second.quote.cost.inspection,10)
  assert.deepEqual(calculateQuote(first.quote.part,toolpath),first.quote)
  assert.equal(quote({samplePct:60},{inspectionRules:second.rules}).cost.inspection,30)
  const repeat = measure({part:first.quote.part,rules:first.rules,actualCount:4,actualMin:16,actualCost:32})
  assert.deepEqual(repeat.quote.cost,first.quote.cost)
})

test('项目顺序不影响匹配，精度、复杂度、项目区分，固定费率保留实测时间',()=>{
  const first=measure()
  const rows={inspectionRules:first.rules}
  const same=quote({items:['dimensions','appearance']},rows)
  assert.equal(same.inspectionCost.ratePerHour,120)
  assert.equal(same.cost.inspection,16)
  for(const q of [quote({items:['appearance']},rows),quote({},{...rows,precision:'fine'}),
    quote({},{...rows,removalPct:50})]) assert.equal(q.inspectionCost.samples,0)
  const manual=quote({mode:'manual',ratePerHour:150},rows)
  assert.equal(manual.inspectionCost.source,'manual')
  assert.equal(manual.time.inspectionMin,8)
  assert.equal(manual.cost.inspection,20)
  const second=measure({part:{...part,precision:'high'},toolpath:undefined,rules:first.rules,actualMin:10,actualCost:25})
  assert.equal(second.rules.length,2)
  assert.equal(second.quote.part.inspectionRules.length,1)
  assert.equal(second.quote.inspectionCost.ratePerHour,150)
  assert.deepEqual(quote({},{inspectionRules:second.rules}),same)
  assert.deepEqual(measure({part:manual.part,toolpath:undefined}).quote.inspectionCost,{...same.inspectionCost,samples:2})
})

test('实测费率与单件工时不提前舍入，大批量保留原始分摊比例',()=>{
  const {quote:after} = measure({actualCount:3,actualMin:7,actualCost:10})
  assert.equal(after.inspectionCost.ratePerHour,85.714286)
  assert.equal(after.cost.inspection,6.67)
  const all = quote({samplePct:100},{quantity:10000,inspectionRules:after.part.inspectionRules})
  assert.equal(all.cost.inspection,33333.33)
  const fixed = quote({samplePct:100,mode:'manual',ratePerHour:90},{quantity:10000,inspectionRules:after.part.inspectionRules})
  assert.equal(fixed.cost.inspection,35000)
})

test('快速估价与刀路复杂度不一样时自动选择相应实测记录，旧版无编程快照仍能启用',()=>{
  const plain = {...part,holes:0,removalPct:0,setups:1}
  const legacy = {spec:toolpathSpec(plain),lengthMm:10,cutMin:1,auxMin:0,
    operations:[{title:'粗铣',kind:'roughing',setup:1,basis:'实测',lengthMm:10,feedMmMin:10,auxSec:0,cutMin:1,totalMin:1}]}
  const simple=measure({part:plain,toolpath:legacy,actualMin:3,actualCost:6})
  assert.equal(simple.quote.programming,undefined)
  assert.equal(simple.quote.inspectionCost.complexity,'simple')
  const both=measure({rules:simple.rules})
  const current=calculateQuote({...both.quote.part,...plain})
  assert.equal(current.inspectionCost.minPerPiece,1.5)
  assert.equal(current.part.inspectionRules.length,2)
  assert.equal(calculateQuote({...current.part,...part},toolpath).inspectionCost.minPerPiece,4)
})

test('拒绝超量实检、无效金额或分钟、重复检测项目、无效费率与损坏的记录',()=>{
  for (const patch of [{actualCount:0},{actualCount:11},{actualCount:1.5},{actualCount:null},{actualMin:''},
    {actualMin:0},{actualMin:0.00001},{actualMin:Infinity},{actualCost:0},{actualCost:0.001},{actualCost:-2},
    {part:original.part},{actualCost:0.01,actualMin:60},{actualMin:0.01,actualCost:500},{rules:null}]) {
    assert.throws(()=>measure(patch),bad)
  }
  for(const plan of [{items:[]},{items:['holes','holes']},{items:['unknown']},{items:null},{samplePct:0},
    {samplePct:0.001},{samplePct:100.01},{ratePerHour:0},{ratePerHour:10001},{mode:'other'},{minutes:10}]){
    assert.throws(()=>quote(plan),bad)
  }
  const [r]=measure().rules
  for(const rows of [[r,r],[{...r,complexity:'other'}],[{...r,precision:'__proto__'}],[{...r,samples:3}],
    [{...r,actualCount:10001}],[{...r,actualCost:0}],null,{},[null]]) {
    assert.throws(()=>quote({},{inspectionRules:rows}),bad)
  }
  assert.throws(()=>calculateQuote({...sample,inspectionRules:[r]}),bad)
})
