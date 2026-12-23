'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {catalog,calculateQuote,toolpathSpec} = require('../pricing')
const {calibrateLogistics} = require('../logistics')
const original = require('../../docs/logistics-source.json').runs[0].program.quote
const {toolpath}=original
const base = {...original.part,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults}
const part = {...base,logistics:catalog.logistics.defaults}
const make = (plan={},fields={})=>({...part,...fields,logistics:{...part.logistics,...plan}})
const quick = (plan,fields)=>calculateQuote(make(plan,fields))
const measure = (input={})=>calibrateLogistics({part,toolpath,...input})
const invoice = {actualPackaging:18,actualFreight:24}
const bad={status:400}

test('旧报价原价复算，包装运输启用后按成品重量而非采购毛重单独计价',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  const earlier = calculateQuote(base,toolpath)
  assert.equal(earlier.cost.total,1005.92)
  assert.equal(earlier.logisticsCost,undefined)
  assert.deepEqual(toolpathSpec(part),toolpathSpec(base))
  const q=calculateQuote(part,toolpath)
  assert.equal(quick().cost.total,858.02)
  assert.deepEqual(q.logisticsCost,{
    method:'carton',methodName:'纸箱',sizeMm:[300,200,140],oversized:false,piecesPerBox:16,boxCount:1,
    netKg:4.727808,packagingKg:0.472,grossKg:5.199808,volumetricKg:1.4,billableKg:5.2,
    boxPrice:8,areaM2:0.288,areaPrice:20,basePackaging:13.76,distanceKm:300,distanceBand:'超过 100 至 500 km',
    kgKm:1560,source:'budget',ratePerKgKm:0.01,packagingFactor:1,packagingSamples:0,freightSamples:0
  })
  assert.deepEqual(q.cost,{material:220.49,machining:460.89,finish:86.4,wear:62.99,inspection:7.5,
    packaging:13.76,freight:15.6,markup:173.53,subtotal:867.63,total:1041.16,unit:104.12})
  assert.deepEqual(quick({},{lossPct:40,allowance:8}).logisticsCost,q.logisticsCost)
})

test('六种摆放方向、净重限额、整箱边界、轻货体积重及非标单件箱',()=>{
  const expected=quick().logisticsCost
  for(const [length,width,height] of [[120,24,80],[80,120,24],[80,24,120],[24,80,120],[24,120,80]]) {
    assert.deepEqual(quick({},{length,width,height}).logisticsCost,expected)
  }
  assert.equal(quick({},{quantity:16}).logisticsCost.boxCount,1)
  assert.equal(quick({},{quantity:17}).logisticsCost.boxCount,2)
  const light=quick({},{quantity:1}).logisticsCost
  assert.ok(light.grossKg<light.volumetricKg)
  assert.equal(light.billableKg,1.4)
  const steel=quick({},{material:'ss304',finish:'none'}).logisticsCost
  assert.equal(steel.piecesPerBox,8)
  assert.equal(steel.boxCount,2)
  assert.equal(steel.billableKg,14.8)
  const large=quick({},{length:450})
  assert.equal(large.logisticsCost.oversized,true)
  assert.equal(large.logisticsCost.boxCount,10)
  assert.ok(large.logisticsCost.boxPrice>8)
  assert.match(large.warnings.join(''),/定制箱/)
  assert.equal(quick({method:'crate'},{length:450}).logisticsCost.oversized,false)
  assert.ok(quick({method:'foam'}).cost.packaging>quick().cost.packaging)
})

test('样图用实付两项校准，仅改变包装、运费、成本加价和总价，按新批量分箱',()=>{
  const {beforeQuote,quote,rules,measurement}=measure(invoice)
  assert.deepEqual(beforeQuote,calculateQuote(part,toolpath))
  assert.equal(measurement.actualPackaging,18)
  assert.equal(measurement.actualFreight,24)
  assert.equal(quote.logisticsCost.packagingFactor,1.3081395349)
  assert.equal(quote.logisticsCost.ratePerKgKm,0.0153846154)
  for(const k of ['time','stock','toolpath','programming','machineCost','wearCost','inspectionCost']) assert.deepEqual(quote[k],beforeQuote[k])
  assert.deepEqual(quote.cost,{material:220.49,machining:460.89,finish:86.4,wear:62.99,inspection:7.5,
    packaging:18,freight:24,subtotal:880.27,markup:176.05,total:1056.32,unit:105.63})
  assert.deepEqual(calculateQuote(quote.part,toolpath),quote)
  assert.deepEqual(calculateQuote({...part,logisticsRules:rules},toolpath),quote)
  for (const [quantity,billable,pack,fee,total] of [[2,1.4,11.97,6.46,376.73],[10,5.2,18,24,1056.32],[20,10.4,36,48,1988.29]]) {
    const q=calculateQuote({...quote.part,quantity},toolpath)
    assert.equal(q.logisticsCost.billableKg,billable)
    assert.deepEqual([q.cost.packaging,q.cost.freight,q.cost.total],[pack,fee,total])
  }
})

test('包装按累计基准费用加权，运费按公斤公里加权，跨批次不重复乘系数',()=>{
  const first=measure(invoice)
  const second=measure({part:{...first.quote.part,quantity:20},rules:first.rules,actualPackaging:24,actualFreight:36})
  const {quote,rules}=second
  assert.equal(quote.cost.packaging,28)
  assert.equal(quote.cost.freight,40)
  assert.equal(quote.logisticsCost.packagingSamples,2)
  assert.equal(quote.logisticsCost.freightSamples,2)
  assert.equal(rules[0].basePackaging,41.28)
  assert.equal(rules[1].kgKm,4680)
  assert.equal(quick({distanceKm:450},{logisticsRules:rules}).cost.freight,30)
  assert.deepEqual(calculateQuote(first.quote.part,toolpath),first.quote)
  const again=measure({part:first.quote.part,...invoice})
  assert.deepEqual(again.quote.cost,first.quote.cost)
})

test('里程边界、包装方式及自提各自匹配，同里程段按实际公里数计价',()=>{
  const {rules}=measure(invoice)
  for(const [distanceKm,source] of [[0,'pickup'],[0.01,'budget'],[100,'budget'],[100.01,'actual'],[500,'actual'],[500.01,'budget']]){
    const q=quick({distanceKm},{logisticsRules:rules})
    assert.equal(q.logisticsCost.source,source)
    assert.equal(q.cost.packaging,18)
    if(!distanceKm) {
      assert.equal(q.cost.freight,0)
      assert.equal(q.part.logisticsRules.length,1)
      assert.throws(()=>measure({part:q.part,actualFreight:1}),bad)
      assert.equal(measure({part:q.part,actualPackaging:12}).quote.cost.freight,0)
    }
  }
  const other=quick({method:'foam'},{logisticsRules:rules})
  assert.equal(other.logisticsCost.packagingSamples,0)
  assert.equal(other.logisticsCost.freightSamples,0)
  const fixed=quick({mode:'manual',ratePerKgKm:0.02},{logisticsRules:rules})
  assert.equal(fixed.cost.freight,31.2)
  assert.equal(fixed.cost.packaging,18)
  const pack=measure({part:fixed.part,actualPackaging:12})
  assert.equal(pack.quote.cost.freight,31.2)
  assert.equal(pack.quote.logisticsCost.source,'manual')
  assert.equal(measure({part:fixed.part,actualFreight:16}).quote.logisticsCost.source,'actual')
})

test('从旧单补录单项时，保留另一项原报价快照以及本机的最新累计值',()=>{
  const first=measure(invoice)
  const second=measure({part:first.quote.part,actualPackaging:12,actualFreight:16})
  const pack=measure({part:first.quote.part,rules:second.rules,actualPackaging:30})
  assert.equal(pack.quote.cost.packaging,20)
  assert.equal(pack.quote.cost.freight,24)
  assert.equal(pack.quote.logisticsCost.freightSamples,1)
  assert.equal(quick({},{logisticsRules:pack.rules}).cost.freight,20)
  const fee=measure({part:first.quote.part,rules:second.rules,actualFreight:14})
  assert.equal(fee.quote.cost.freight,18)
  assert.equal(fee.quote.cost.packaging,18)
  assert.equal(quick({},{logisticsRules:fee.rules}).cost.packaging,15)
  const complimentary=measure({actualFreight:0,actualPackaging:0})
  assert.equal(complimentary.quote.cost.freight,0)
  assert.equal(complimentary.quote.cost.packaging,0)
  assert.equal(complimentary.warnings.length,2)
})

test('保留运费原始分摊精度，整批费用半分进位到分',()=>{
  const tiny=quick({distanceKm:1,ratePerKgKm:0.0125},{quantity:1})
  assert.equal(tiny.cost.freight,0.02)
  const half=quick({distanceKm:1,ratePerKgKm:0.025},{quantity:1})
  assert.equal(half.cost.freight,0.04)
  const {rules}=measure({actualFreight:0.01})
  const full=quick({distanceKm:499.99},{quantity:10000,logisticsRules:rules})
  assert.equal(full.cost.freight,Math.round(full.logisticsCost.kgKm/1560)/100)
})

test('拒绝无效费用、里程、单价、注入计费重、重复或不完整的历史记录',()=>{
  for (const patch of [{},{actualPackaging:-1},{actualPackaging:' '},{actualPackaging:1.111},{actualFreight:null},
    {actualFreight:Infinity},{actualFreight:1e10},{actualFreight:1.001},{part:base,actualPackaging:1}]) {
    assert.throws(()=>measure(patch),bad)
  }
  for(const plan of [{method:'other'},{distanceKm:-2},{distanceKm:1.001},{distanceKm:50001},{ratePerKgKm:0},
    {ratePerKgKm:1e-7},{ratePerKgKm:101},{mode:'wrong'},{billableKg:3}]) assert.throws(()=>quick(plan),bad)
  const [pack,fee]=measure(invoice).rules
  for(const rows of [null,{},[null],[pack,pack],[fee,fee],[{...fee,method:'bad'}],[{...fee,kind:'other'}],
    [{...fee,band:'other'}],[{...fee,kgKm:0}],[{...pack,basePackaging:0}],[{...pack,actualCost:-1}],[{...fee,samples:0}]]) {
    assert.throws(()=>measure({rules:rows,actualFreight:22}),bad)
  }
  assert.throws(()=>calculateQuote({...base,logisticsRules:[pack]}),bad)
})
