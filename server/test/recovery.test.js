'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {catalog,calculateQuote,toolpathSpec} = require('../pricing')
const {calibrateDefect} = require('../defect')
const {calibrateMaterial} = require('../material')
const {calibrateRecovery} = require('../recovery')
const original = require('../../docs/recovery-source.json').runs[0].program.quote
const {toolpath} = original
const legacy = {...original.part,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults,
  logistics:catalog.logistics.defaults,defect:catalog.defect.defaults}
const part = {...legacy,recovery:{}}
const batch = {producedCount:100,scrapCount:4,actualWeightKg:25,actualAmount:300}
const measure = patch=>calibrateRecovery({part,toolpath,...batch,...patch})
const bad = {status:400}

test('旧单不抵扣，启用后合格件计切屑、报废件按整块毛坯计一次，抵扣后再加价',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  const base = calculateQuote(legacy,toolpath)
  const quote = calculateQuote(part,toolpath)
  assert.equal(base.cost.total,1063.7)
  assert.equal(base.cost.recovery,undefined)
  assert.equal(base.recoveryCost,undefined)
  assert.deepEqual(toolpathSpec(legacy),toolpathSpec(part))
  const d=quote.recoveryCost
  assert.equal(d.source,'budget')
  assert.deepEqual([d.ratePct,d.pricePerKg,d.grossMaterial,d.credit,d.netMaterial],[80,10,220.49,26.46,194.03])
  assert.deepEqual([d.chipKg,d.scrapKg,d.theoreticalKg,d.recoveredKg],[3.146688,0.160704,3.307392,2.6459136])
  assert.equal(d.expectedScrap,base.defectCost.expectedScrap)
  assert.deepEqual(quote.defectCost,base.defectCost)
  assert.deepEqual(quote.cost,{...base.cost,recovery:26.46,material:194.03,subtotal:859.96,markup:171.99,total:1031.95,unit:103.2})
  const fast=calculateQuote(part)
  assert.equal(fast.cost.total,843.49)
  assert.equal(fast.cost.recovery,26.36)
})

test('回收凭证按实际投入和最终报废件核算，不写入生产良品率，复用历史及批量变更结果一致',()=>{
  const {beforeQuote,quote,rules,measurement}=measure()
  assert.deepEqual(beforeQuote,calculateQuote(part,toolpath))
  assert.deepEqual(measurement,{...batch,material:'al6061',materialName:'6061 铝合金',theoreticalKg:33.3580032,
    pricePerKg:12,ratePct:74.94453385})
  const d=quote.recoveryCost
  assert.equal(d.source,'actual')
  assert.equal(d.recoveredKg,2.47870952)
  assert.equal(d.credit,29.74)
  assert.equal(quote.cost.total,1028.02)
  assert.equal(quote.cost.material,190.75)
  for (const k of ['stock','toolpath','time','programming','machineCost','wearCost','inspectionCost','logisticsCost','defectCost']) {
    assert.deepEqual(quote[k],beforeQuote[k])
  }
  assert.deepEqual(calculateQuote(quote.part,toolpath),quote)
  assert.deepEqual(calculateQuote({...part,recoveryRules:rules},toolpath),quote)
  const more=calculateQuote({...quote.part,quantity:20},toolpath)
  assert.equal(more.cost.recovery,59.49)
  assert.equal(more.cost.total,1931.66)
  assert.equal(calculateQuote(quote.part).recoveryCost.ratePct,d.ratePct)
})

test('同材料跨规格按重量加权累计，预算覆盖不丢失历史，不同材料不串用',()=>{
  const first=measure()
  const larger={...first.quote.part,length:240}
  const b=measure({part:larger,toolpath:undefined,producedCount:50,scrapCount:0,actualWeightKg:10,actualAmount:85})
  const r=b.quote.recoveryCost
  const theoreticalKg=first.measurement.theoreticalKg+50*(r.blankKg-r.finishedKg)
  assert.equal(r.samples,2)
  assert.equal(r.pricePerKg,11)
  assert.ok(Math.abs(r.ratePct-3500/theoreticalKg)<1e-7)
  assert.equal(r.credit,Math.round(r.theoreticalKg*38500/theoreticalKg)/100)
  const budget=calculateQuote({...part,recovery:{mode:'budget',ratePct:50,pricePerKg:4},recoveryRules:b.rules})
  assert.equal(budget.recoveryCost.source,'budget')
  assert.equal(budget.recoveryCost.samples,2)
  assert.equal(budget.cost.recovery,6.59)
  assert.equal(calculateQuote({...budget.part,recovery:{}}).recoveryCost.pricePerKg,11)
  for (const {id} of catalog.materials) {
    const q=calculateQuote({...part,material:id,finish:'none',recoveryRules:b.rules})
    assert.equal(q.recoveryCost.source,id==='al6061'?'actual':'budget')
    if (id!=='al6061') assert.equal(q.recoveryCost.pricePerKg,catalog.recovery.byMaterial[id].pricePerKg)
  }
  const steel=measure({part:{...part,material:'steel45',finish:'none'},toolpath:undefined,rules:b.rules})
  assert.equal(steel.rules.length,2)
  assert.equal(steel.quote.recoveryCost.samples,1)
  assert.deepEqual(steel.rules[0],b.rules[0])
})

test('既有报废校准改变预计补做件数，与回收校准可交换顺序，采购损耗和返工不额外产废',()=>{
  const production={producedCount:100,scrapCount:4,reworkCount:8,reworkMin:60,reworkCost:40,toolpath}
  const first=calibrateDefect({...production,part}).quote
  const a=measure({part:first.part}).quote
  const b=calibrateDefect({...production,part:measure().quote.part}).quote
  assert.deepEqual(a,b)
  assert.equal(first.cost.total,1059.84)
  assert.equal(a.cost.total,1055.7)
  assert.equal(a.cost.recovery,31.25)
  assert.equal(a.recoveryCost.theoreticalKg,3.474792)
  assert.equal(a.cost.scrap,26.7)
  assert.equal(a.cost.rework,16.67)
  const noRework=calibrateDefect({...production,part,reworkCount:0,reworkMin:0,reworkCost:0}).quote
  assert.deepEqual(noRework.recoveryCost,first.recoveryCost)
  assert.equal(calculateQuote({...b.part,lossPct:40},toolpath).cost.recovery,31.25)
  const noScrap=calculateQuote({...part,defect:undefined})
  assert.equal(noScrap.recoveryCost.scrapKg,0)
  assert.equal(noScrap.recoveryCost.theoreticalKg,3.146688)
})

test('采购校准始终比较毛额，与回收校准顺序无关，实购损耗不进入回收重量',()=>{
  const purchase={pieces:5,actualWeightKg:4.2,purchaseCost:126,toolpath}
  const a=calibrateMaterial({...purchase,part:measure().quote.part})
  const b=calibrateMaterial({...purchase,part})
  assert.equal(a.measurement.estimatedCost,110.24)
  assert.deepEqual(a.measurement,b.measurement)
  assert.deepEqual(a.quote,measure({part:b.quote.part}).quote)
  assert.equal(a.quote.recoveryCost.grossMaterial,252)
  assert.equal(a.quote.cost.material,222.26)
  assert.equal(a.quote.cost.recovery,29.74)
})

test('零回收、零收入、无废料、全部报废，以及接近零的成品尺寸',()=>{
  const empty=measure({actualWeightKg:0,actualAmount:0})
  assert.equal(empty.quote.cost.total,1063.7)
  assert.equal(empty.quote.recoveryCost.ratePct,0)
  assert.equal(empty.quote.recoveryCost.pricePerKg,0)
  assert.equal(empty.warnings.length,1)
  const next=measure({rules:empty.rules})
  assert.equal(next.quote.recoveryCost.pricePerKg,12)
  assert.equal(next.quote.recoveryCost.credit,14.87)
  const free=measure({actualAmount:0})
  assert.equal(free.quote.recoveryCost.pricePerKg,0)
  assert.equal(free.quote.cost.recovery,0)
  const slab={...part,defect:undefined,allowance:0,removalPct:0,holes:0}
  assert.equal(calculateQuote(slab).cost.recovery,0)
  assert.throws(()=>measure({part:slab,toolpath:undefined,scrapCount:0,actualAmount:0,actualWeightKg:0}),bad)
  const scrapped=measure({part:slab,toolpath:undefined,scrapCount:100})
  assert.equal(scrapped.measurement.theoreticalKg,62.208)
  assert.equal(scrapped.quote.cost.recovery,0)
  const tiny=calculateQuote({...slab,length:1,width:1,height:1,removalPct:95})
  assert.equal(tiny.cost.recovery,0)
  assert.ok(tiny.recoveryCost.theoreticalKg>0)
})

test('即使回收价超过采购价，也只能抵至材料费为零，不抵减加工、补做和其他费用',()=>{
  const q=calculateQuote({...part,recovery:{ratePct:100,pricePerKg:100}},toolpath)
  assert.equal(q.cost.material,0)
  assert.equal(q.cost.recovery,220.49)
  assert.equal(q.cost.scrap,13.08)
  assert.equal(q.recoveryCost.revenue,330.74)
  assert.equal(q.recoveryCost.capped,true)
  assert.match(q.warnings.join(''),/封顶/)
  const free=measure({part:{...part,pricePerKg:0}})
  assert.equal(free.quote.cost.recovery,0)
  assert.equal(free.quote.cost.material,0)
  assert.equal(free.quote.cost.total,free.beforeQuote.cost.total)
  assert.equal(free.quote.recoveryCost.revenue,29.74)
  assert.ok(free.warnings.length>0)
})

test('拦截重量、金额、数量或精度矛盾，禁止伪造与当前材料冲突的快照',()=>{
  for (const patch of [{part:legacy},{producedCount:0},{scrapCount:101},{scrapCount:-1},{scrapCount:1.5},
    {actualWeightKg:34},{actualWeightKg:0},{actualWeightKg:0.0000001},{actualWeightKg:0.01},{actualWeightKg:NaN},
    {actualAmount:null},{actualAmount:-1},{actualAmount:0.005},{actualAmount:Infinity},{rules:{}},{rules:[null]}]) {
    assert.throws(()=>measure(patch),bad)
  }
  const {rules}=measure()
  for (const patch of [{recovery:null},{recovery:{ratePct:101}},{recovery:{pricePerKg:-1}},
    {recovery:{ratePct:0.00001}},{recovery:{credit:1}},{recovery:{mode:'invalid'}},
    {recoveryRules:[...rules,...rules]},{recovery:undefined,recoveryRules:rules},
    {recoveryRule:rules[0],recoveryRules:rules},{recoveryRule:{...rules[0],material:'brass'}},
    {recoveryRule:{...rules[0],actualWeightKg:99}},{recoveryRule:{...rules[0],samples:0}},
    {recoveryRule:{...rules[0],theoreticalKg:0}},{recoveryRule:{...rules[0],pricePerKg:100}}]) {
    assert.throws(()=>calculateQuote({...part,...patch}),bad)
  }
})
