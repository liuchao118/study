'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateQuote } = require('../pricing')
const { calibrateFinish } = require('../finish')
const { calibrateMaterial } = require('../material')
const { calibrate } = require('../calibration')
const original = require('../../docs/material-source.json').runs[0].program.quote
const {part,toolpath} = original
const bill = {pieces:10,actualCost:115.20}
const bad = {status:400}
const first = options => calibrateFinish({part,...bill,...options})
const price = options => calculateQuote({...part,...options})

test('依外协件数判断计价方式，单价和最低收费分别校准，按原订单件数报价', () => {
  const area = first({toolpath})
  assert.deepEqual(area.beforeQuote,original)
  assert.deepEqual(area.measurement,{...bill,billedBy:'area',basis:'auto',samples:1,
    estimatedCost:86.4,areaDm2:2.88,totalAreaDm2:28.8})
  assert.deepEqual(area.quote.finishCost,{areaDm2:2.88,totalAreaDm2:28.8,pricePerDm2:4,
    minimum:60,customArea:false,billedBy:'area',areaFee:115.2,areaSamples:1,minimumSamples:0})
  assert.deepEqual(area.quote.cost,{material:220.49,machining:460.89,finish:115.2,
    subtotal:796.58,markup:159.32,total:955.9,unit:95.59})
  const minimum = calibrateFinish({part:area.quote.part,toolpath,rules:area.rules,pieces:2,actualCost:75})
  assert.deepEqual(minimum.beforeQuote,area.quote)
  assert.equal(minimum.measurement.billedBy,'minimum')
  assert.equal(minimum.measurement.totalAreaDm2,5.76)
  assert.equal(minimum.measurement.estimatedCost,60)
  assert.deepEqual(minimum.quote.cost,area.quote.cost)
  assert.deepEqual(minimum.quote.finishCost,{...area.quote.finishCost,minimum:75,minimumSamples:1})
  const more = quantity => calculateQuote({...minimum.quote.part,quantity},toolpath)
  assert.equal(more(2).cost.total,352.99)
  assert.equal(more(2).finishCost.billedBy,'minimum')
  assert.equal(more(2).cost.finish,75)
  assert.equal(more(20).cost.finish,230.4)
  assert.deepEqual(more(10),minimum.quote)
  assert.deepEqual(calculateQuote(area.quote.part,toolpath),area.quote)
  assert.deepEqual(calculateQuote(part,toolpath),original)
})

test('不同规格按处理面积加权，最低收费按送件批数平均，两类累计值互不干扰', () => {
  const a = first({part:{...part,finishAreaDm2:1.2,finishMinimum:0},pieces:1,actualCost:12})
  const b = first({part:{...part,finishAreaDm2:0.48},rules:a.rules,basis:'area',actualCost:24})
  const c = first({rules:b.rules,pieces:1,actualCost:60})
  const d = first({rules:c.rules,pieces:3,actualCost:60.01})
  assert.deepEqual(d.rules,[{material:part.material,finish:part.finish,
    area:{samples:2,totalAreaDm2:6,actualCost:36},minimum:{samples:2,actualCost:120.01}}])
  assert.equal(d.quote.finishCost.pricePerDm2,6)
  assert.equal(d.quote.finishCost.minimum,60.01)
  assert.equal(d.quote.cost.finish,172.8)
  assert.deepEqual(a.rules[0].area,{samples:1,actualCost:12,totalAreaDm2:1.2})
  assert.equal(b.quote.finishCost.minimum,60)
  assert.equal(b.quote.finishCost.areaFee,28.8)
  assert.equal(b.quote.cost.finish,60)
  assert.ok(b.warnings.length)
  assert.equal(c.quote.finishCost.minimumSamples,1)
})

test('同牌号同工艺复用价格并按各零件重算面积，不继承其他规格的手填面积', () => {
  const {rules} = first({part:{...part,finishAreaDm2:3},actualCost:120})
  const q = price({finishRules:rules,length:100,width:60,height:20,allowance:7,quantity:15})
  assert.equal(q.finishCost.areaDm2,1.84)
  assert.equal(q.finishCost.totalAreaDm2,27.6)
  assert.equal(q.finishCost.customArea,false)
  assert.equal(q.cost.finish,110.4)
  assert.equal(q.part.finishRules,undefined)
  assert.deepEqual(q.part.finishRule,rules[0])
  for (const patch of [{material:'al7075'},{finish:'polish'},{material:'steel45',finish:'black'},{finish:'none'}]) {
    assert.deepEqual(price({...patch,finishRules:rules}),price(patch))
  }
  const other = first({part:{...part,finish:'polish'},rules,actualCost:230.4})
  assert.equal(other.rules.length,2)
  assert.equal(price({finishRules:other.rules}).cost.finish,115.2)
  assert.equal(price({finish:'polish',finishRules:other.rules}).cost.finish,230.4)
})

test('可按账单指定收费依据，只替换相应的手填费率，保留当前处理面积和另一项', () => {
  const custom = {...part,finishAreaDm2:'1.5',finishPricePerDm2:'2.50',finishMinimum:'50'}
  const area = first({part:custom,basis:'area',pieces:2,actualCost:18})
  assert.equal(area.beforeQuote.cost.finish,50)
  assert.equal(area.measurement.estimatedCost,50)
  assert.equal(area.measurement.billedBy,'area')
  assert.equal(area.quote.part.finishPricePerDm2,undefined)
  assert.equal(area.quote.part.finishMinimum,50)
  assert.equal(area.quote.part.finishAreaDm2,1.5)
  assert.equal(area.quote.finishCost.pricePerDm2,6)
  assert.equal(area.quote.cost.finish,90)
  const floor = first({part:{...area.quote.part,finishPricePerDm2:7},basis:'minimum',pieces:10,actualCost:140})
  assert.equal(floor.measurement.estimatedCost,105)
  assert.equal(floor.quote.part.finishMinimum,undefined)
  assert.equal(floor.quote.part.finishPricePerDm2,7)
  assert.equal(floor.quote.finishCost.pricePerDm2,7)
  assert.equal(floor.quote.cost.finish,140)
  assert.deepEqual(floor.rules[0].area,area.rules[0].area)
  assert.equal(price({finishRules:floor.rules}).finishCost.pricePerDm2,6)
  assert.equal(price({finishRules:floor.rules,finishMinimum:0,finishPricePerDm2:0}).cost.finish,0)
})

test('相等时按整批最低收费，单价和累计面积不预先舍入，半分进一分', () => {
  const tie = first({part:{...part,finishAreaDm2:2},pieces:undefined,actualCost:70})
  assert.equal(tie.measurement.pieces,10)
  assert.equal(tie.measurement.billedBy,'minimum')
  assert.equal(tie.quote.cost.finish,70)
  assert.equal(tie.quote.finishCost.areaSamples,0)
  const p = {...part,quantity:1,finishAreaDm2:0.03,finishMinimum:0}
  assert.equal(calculateQuote({...p,finishPricePerDm2:1.5}).cost.finish,0.05)
  const fractional = first({part:p,pieces:2,actualCost:1.01})
  assert.equal(fractional.quote.cost.finish,0.51)
  assert.equal(calculateQuote({...fractional.quote.part,quantity:2}).cost.finish,1.01)
  assert.equal(calculateQuote({...fractional.quote.part,quantity:3}).cost.finish,1.52)
})

test('先校准材料和工时或先校准外协费用，最终报价相同，刀路、重量和工时保持独立', () => {
  const purchase = {pieces:5,actualWeightKg:4.2,purchaseCost:126}
  const timing = {basis:'cut',pieces:2,programmingMin:42,handlingMin:6,setupMin:32,
    measurements:[{index:0,actualMin:3,toolChangeSec:18,rapidSec:16}]}
  const timed = calibrate({part,toolpath,...timing})
  const loaded = calibrateMaterial({part:timed.quote.part,toolpath:timed.quote.toolpath,...purchase}).quote
  const all = first({part:loaded.part,toolpath:loaded.toolpath})
  assert.deepEqual(all.beforeQuote,loaded)
  for (const k of ['materialCost','stock','programming','time','toolpath']) assert.deepEqual(all.quote[k],loaded[k])
  assert.equal(all.quote.cost.material,252)
  assert.equal(all.quote.cost.finish,115.2)
  const plated = first({toolpath}).quote
  const priced = calibrateMaterial({part:plated.part,toolpath,...purchase}).quote
  const reversed = calibrate({part:priced.part,toolpath,...timing})
  assert.deepEqual(reversed.quote,all.quote)
  assert.deepEqual(reversed.library,timed.library)
})

test('无表面处理不收费用，拒绝无工艺时的校准、计价覆盖和不兼容的材料', () => {
  const none = {...part,finish:'none'}
  assert.equal(calculateQuote(none).cost.finish,0)
  assert.throws(()=>first({part:none}),bad)
  for (const patch of [{finishMinimum:0},{finishPricePerDm2:0},{finishAreaDm2:4},{finishRule:first().rules[0]}]) {
    assert.throws(()=>calculateQuote({...none,...patch}),bad)
  }
  assert.throws(()=>price({finish:'black'}),bad)
  assert.throws(()=>price({material:'steel45'}),bad)
})

test('拒绝非法金额、面积、件数、重复记录和不匹配的费率快照', () => {
  for (const actualCost of [undefined,null,false,'',0,-1,1.001,1e9+1,Infinity]) assert.throws(()=>first({actualCost}),bad)
  for (const pieces of [0,0.5,-1,10001,false,[],NaN]) assert.throws(()=>first({pieces}),bad)
  for (const basis of [null,'','amount','flat',{},false]) assert.throws(()=>first({basis}),bad)
  for (const [field,values] of Object.entries({finishAreaDm2:[0,1e-7,1000001],finishPricePerDm2:[1e-7,1000001],
    finishMinimum:[0.001,1e9+1]})) {
    for (const value of [null,'',-1,{},false,Infinity,...values]) assert.throws(()=>price({[field]:value}),bad)
  }
  const {rules,quote} = first()
  const [r] = rules
  for (const patch of [{material:'al7075'},{finish:'polish'},{finishRules:rules}]) {
    assert.throws(()=>calculateQuote({...quote.part,...patch}),bad)
  }
  for (const row of [{...r,extra:1},{...r,material:'steel45'},{...r,finish:'none'},
    {...r,area:{...r.area,totalAreaDm2:0}},{...r,area:{...r.area,actualCost:-1}},
    {...r,minimum:{samples:2,actualCost:0.01}},{...r,area:{...r.area,samples:0}},
    {material:r.material,finish:r.finish}]) assert.throws(()=>first({rules:[row]}),bad)
  for (const rules of [null,{},[r,r],Array(30).fill(r)]) assert.throws(()=>first({rules}),bad)
})
