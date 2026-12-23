'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {catalog,calculateQuote,toolpathSpec} = require('../pricing')
const {calibrateDefect} = require('../defect')
const original = require('../../docs/defect-source.json').runs[0].program.quote
const {toolpath} = original
const legacy = {...original.part,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults,logistics:catalog.logistics.defaults}
const part = {...legacy,defect:catalog.defect.defaults}
const record = {producedCount:100,scrapCount:4,reworkCount:8,reworkMin:60,reworkCost:40,costBasis:'extra'}
const measure = fields=>calibrateDefect({part,toolpath,...record,...fields})
const fast = patch=>calculateQuote({...part,...patch})
const bad = {status:400}

test('未单列报废与返工的旧单沿用原价，快速估价与刀路报价按各自工序计价',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  const previous = calculateQuote(legacy,toolpath)
  assert.equal(previous.cost.total,1041.16)
  assert.equal(previous.defectCost,undefined)
  assert.deepEqual(toolpathSpec(legacy),toolpathSpec(part))
  const before = calculateQuote(part,toolpath)
  const d = before.defectCost
  assert.equal(d.source,'budget')
  assert.equal(d.operationCount,13)
  assert.equal(d.complexity,'medium')
  assert.deepEqual(d.operations,{faceRough:2,faceFinish:2,profileRough:1,profileFinish:1,drill:2,counterbore:1,bore:2,chamfer:2})
  assert.deepEqual([d.scrapPct,d.reworkPct,d.firstPassPct,d.yieldPct],[2,4,94,98])
  assert.equal(before.cost.scrap,13.08)
  assert.equal(before.cost.rework,5.71)
  assert.equal(before.cost.total,1063.7)
  assert.equal(fast().cost.total,875.12)
  assert.equal(fast().defectCost.estimated,true)
  assert.deepEqual(before.time,previous.time)
  for(const change of [{material:'ss304',finish:'none'},{precision:'fine'},{removalPct:50},{setups:3}]) {
    assert.ok(fast(change).defectCost.scrapPct>fast().defectCost.scrapPct)
  }
})

test('样图投入 100 件报废 4 件、返工合格 8 件，按 96 件产出分摊，两项不重复计价',()=>{
  const {beforeQuote:before,quote,measurement,rules} = measure()
  const d=quote.defectCost
  assert.deepEqual(before,calculateQuote(part,toolpath))
  assert.deepEqual([d.firstPassPct,d.yieldPct,d.scrapPct,d.reworkPct],[88,96,4,8])
  assert.equal(measurement.yieldPct,96)
  assert.equal(d.expectedScrap,0.4166666667)
  assert.equal(d.expectedRework,0.8333333333)
  assert.equal(d.scrapMin,7.4434810914)
  assert.equal(d.reworkMin,6.25)
  assert.equal(d.reworkMachineCost,12.5)
  assert.equal(d.reworkOtherCost,4.17)
  assert.equal(d.scrapMaterial,9.19)
  assert.equal(d.scrapMachining,14.89)
  assert.equal(d.scrapWear,2.62)
  assert.deepEqual(quote.cost,{material:220.49,machining:460.89,finish:86.40,wear:62.99,inspection:7.50,packaging:13.76,
    freight:15.60,scrap:26.70,rework:16.67,subtotal:911,markup:182.20,total:1093.20,unit:109.32})
  assert.equal(quote.part.quantity,10)
  for(const k of ['programming','machineCost','time','stock','toolpath','wearCost','inspectionCost','logisticsCost']) {
    assert.deepEqual(quote[k],before[k])
  }
  assert.deepEqual(calculateQuote(quote.part,toolpath),quote)
  assert.deepEqual(calculateQuote({...part,defectRules:rules},toolpath),quote)
  for (const [quantity,scrap,rework,total] of [[2,5.34,3.33,381.04],[10,26.70,16.67,1093.20],[20,53.40,33.33,2062.03]]) {
    const result=calculateQuote({...quote.part,quantity},toolpath)
    assert.deepEqual([result.cost.scrap,result.cost.rework,result.cost.total],[scrap,rework,total])
  }
})

test('累计按投入与良品数加权，含工时账单仅保留工时记录，调整机时费只影响另计工时',()=>{
  const one=measure()
  const two=measure({part:one.quote.part,producedCount:50,scrapCount:5,reworkCount:1,reworkMin:30,reworkCost:56,costBasis:'total'})
  assert.deepEqual(two.beforeQuote,one.quote)
  const d=two.quote.defectCost
  assert.deepEqual([d.samples,d.producedCount,d.scrapCount,d.reworkCount],[2,150,9,9])
  assert.deepEqual([d.yieldPct,d.firstPassPct,d.scrapPct,d.reworkPct],[94,88,6,6])
  assert.ok(Math.abs(d.reworkMin-10*90/141)<1e-8)
  assert.ok(Math.abs(d.billableReworkMin-10*60/141)<1e-8)
  assert.equal(two.quote.cost.rework,15.32)
  const adjusted=calculateQuote({...two.quote.part,machineMode:'manual',ratePerHour:135},toolpath)
  assert.equal(adjusted.cost.rework,16.38)
  assert.equal(adjusted.defectCost.scrapPct,6)
  assert.deepEqual(calculateQuote(one.quote.part,toolpath),one.quote)
  const fixed=measure({costBasis:'total'})
  assert.equal(fixed.quote.cost.rework,4.17)
  assert.equal(fixed.quote.defectCost.reworkMin,6.25)
  assert.equal(fixed.quote.defectCost.billableReworkMin,0)
  assert.equal(calculateQuote({...fixed.quote.part,machineMode:'manual',ratePerHour:200},toolpath).cost.rework,4.17)
  assert.deepEqual(measure({part:one.quote.part,rules:one.rules}).quote.cost,one.quote.cost)
})

test('编程和调机、外协、质检与运费不分摊给补做，材料、刀损和单件生产节拍参与分摊',()=>{
  const {quote}=measure()
  const noShipping={...quote.part,logistics:undefined,inspection:undefined}
  const q=calculateQuote(noShipping,toolpath)
  assert.equal(q.cost.scrap,quote.cost.scrap)
  const cheaper=calculateQuote({...noShipping,pricePerKg:14},toolpath)
  assert.ok(cheaper.cost.scrap<q.cost.scrap)
  const off=calculateQuote({...noShipping,wearRules:undefined},toolpath)
  assert.equal(off.defectCost.scrapWear,0)
  assert.equal(off.cost.scrap,24.07)
  const prog={...toolpath,programming:{version:1,rule:{complexity:'medium',precision:'standard',setups:2,
    operationCount:13,samples:1,baseMin:27.8,actualMin:60}}}
  const revised=calculateQuote(quote.part,prog)
  assert.ok(revised.cost.machining>quote.cost.machining)
  assert.equal(revised.cost.scrap,quote.cost.scrap)
  assert.equal(revised.cost.rework,quote.cost.rework)
})

test('按材料、精度、复杂度、装夹次数和工序组合匹配，快估不误用刀路实绩',()=>{
  const pathResult=measure()
  const fastResult=measure({toolpath:undefined,rules:pathResult.rules,scrapCount:2})
  assert.equal(fastResult.rules.length,2)
  assert.equal(fastResult.quote.defectCost.scrapPct,2)
  assert.equal(fast(pathResult.quote.part).defectCost.source,'budget')
  assert.equal(calculateQuote(fastResult.quote.part,toolpath).defectCost.scrapPct,4)
  for(const change of [{material:'al7075'},{precision:'fine'},{holes:14},{setups:1},{holes:0}]) {
    assert.equal(fast({...fastResult.quote.part,...change}).defectCost.samples,0)
  }
  const without=calculateQuote({...part,defectRules:pathResult.rules,defect:{mode:'budget'}},toolpath)
  assert.deepEqual(without.cost,pathResult.beforeQuote.cost)
  assert.equal(without.defectCost.samples,1)
  assert.equal(calculateQuote({...without.part,defect:{mode:'auto'}},toolpath).cost.total,1093.2)
  const steps=Array.from({length:13},(_,i)=>({kind:i===1?'drilling':'roughing',setup:i%2+1,title:'手填',basis:'实测',lengthMm:25,feedMmMin:100,auxSec:1}))
  const other=calculateQuote(pathResult.quote.part,{spec:toolpath.spec,operations:steps})
  assert.equal(other.defectCost.operationCount,13)
  assert.equal(other.defectCost.source,'budget')
  assert.equal(other.defectCost.samples,0)
})

test('全良品清零、全报废暂用基准，后续有合格产出时合并全部历史，避免除零',()=>{
  const good={part,toolpath,producedCount:20,scrapCount:0,reworkCount:0}
  const perfect=calibrateDefect(good)
  assert.equal(perfect.quote.cost.scrap,0)
  assert.equal(perfect.quote.cost.rework,0)
  assert.equal(perfect.quote.cost.total,1041.16)
  const all=calibrateDefect({...good,scrapCount:20})
  assert.equal(all.measurement.yieldPct,0)
  assert.equal(all.quote.defectCost.source,'budget')
  assert.equal(all.quote.defectCost.samples,1)
  assert.deepEqual(all.quote.cost,all.beforeQuote.cost)
  assert.match(all.warnings[0],/全部报废/)
  const later=calibrateDefect({...good,rules:all.rules})
  assert.equal(later.quote.defectCost.yieldPct,50)
  assert.equal(later.quote.defectCost.expectedScrap,10)
  assert.equal(later.quote.cost.rework,0)
  assert.equal(later.quote.cost.scrap,640.77)
})

test('返工不增加预计报废量，交付量不变，费用半分按整批取整',()=>{
  const r=measure({producedCount:20,scrapCount:0,reworkCount:20,reworkMin:0,reworkCost:0.01,costBasis:'total'})
  assert.equal(r.quote.defectCost.firstPassPct,0)
  assert.equal(r.quote.defectCost.yieldPct,100)
  assert.equal(r.quote.defectCost.expectedRework,10)
  assert.equal(r.quote.cost.rework,0.01)
  assert.equal(r.quote.cost.scrap,0)
})

test('拒绝件数冲突、无效费用或分钟、无效模式与损坏的历史统计',()=>{
  for(const patch of [{producedCount:0},{producedCount:1.5},{producedCount:1e6+1},{scrapCount:-1},{scrapCount:93},
    {reworkCount:0},{reworkCount:1.5},{reworkCount:null},{reworkMin:-1},{reworkMin:0.00001},{reworkMin:undefined},
    {reworkCost:0.001},{reworkCost:null},{reworkCost:undefined,costBasis:'total'},{costBasis:'invalid'},{part:legacy}]) {
    assert.throws(()=>measure(patch),bad)
  }
  const [r]=measure().rules
  for(const rows of [null,{},[r,r],[null],[{...r,operations:{}}],[{...r,operations:{drill:41}}],[{...r,material:'other'}],
    [{...r,operations:{estimatedMill:2,drill:1}}],[{...r,operations:{other:1}}],[{...r,billableReworkMin:r.reworkMin+1}],
    [{...r,precision:'__proto__'}],[{...r,complexity:'prototype'}],[{...r,scrapCount:95}],[{...r,samples:0}]]) {
    assert.throws(()=>measure({rules:rows}),bad)
  }
  assert.throws(()=>fast({defect:{mode:'unknown'}}),bad)
  assert.throws(()=>fast({defect:{scrapPct:10}}),bad)
  assert.throws(()=>calculateQuote({...legacy,defectRules:[r]}),bad)
})
