'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateQuote } = require('../pricing')
const { calibrateMaterial } = require('../material')
const { calibrate } = require('../calibration')
const original = require('../../docs/programming-source.json').runs[0].program.quote
const { part, toolpath } = original
const purchase = {pieces:5,actualWeightKg:4.2,purchaseCost:126}
const first = (options = {}) => calibrateMaterial({part,...purchase,...options})
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, a + ' ≠ ' + b)

test('手填采购单价和损耗率只调整备料，毛坯重量、切除量和刀路工时保持不变', () => {
  const q = calculateQuote({...part,lossPct:'5'},toolpath)
  assert.deepEqual(q.stock,original.stock)
  assert.deepEqual(q.time,original.time)
  assert.deepEqual(q.materialCost,{theoreticalWeightKg:7.874496,purchaseWeightKg:8.2682208,
    pricePerKg:28,lossPct:5,weightFactor:1,samples:0})
  assert.equal(q.cost.material,231.51)
  assert.equal(calculateQuote({...part,lossPct:5,pricePerKg:30}).cost.material,248.05)
  assert.deepEqual(calculateQuote({...part,lossPct:0},toolpath),original)
  // 0.27 kg × 10 件 × 1 元/kg × 1.05 = 2.835 元。整批恰为半分要向上舍入。
  const half = calculateQuote({...part,length:100,width:100,height:10,allowance:0,pricePerKg:1,lossPct:5})
  assert.equal(half.cost.material,2.84)
})

test('5 件采购与 10 件报价分别计算，校准后不再叠加默认损耗率或原单价', () => {
  const {beforeQuote,quote,rules,measurement} = first({toolpath})
  assert.deepEqual(beforeQuote,original)
  assert.deepEqual(measurement,{...purchase,estimatedWeightKg:3.937248,estimatedCost:110.24,
    pricePerKg:30,lossPct:6.67349377,samples:1})
  assert.deepEqual(rules,[{material:'al6061',length:124,width:84,height:28,samples:1,...purchase}])
  assert.deepEqual(quote.materialCost,{theoreticalWeightKg:7.874496,purchaseWeightKg:8.4,
    pricePerKg:30,lossPct:6.67349377,weightFactor:1,samples:1})
  assert.deepEqual(quote.cost,{material:252,machining:460.89,finish:86.4,subtotal:799.29,
    markup:159.86,total:959.15,unit:95.92})
  const quick = first({part:{...part,lossPct:15,pricePerKg:33}})
  assert.equal(quick.quote.cost.material,252)
  assert.deepEqual(quick.quote.materialCost,quote.materialCost)
  assert.deepEqual(quick.quote.time,quick.beforeQuote.time)
  const more = calculateQuote({...quote.part,quantity:20},quote.toolpath)
  assert.equal(more.materialCost.purchaseWeightKg,16.8)
  assert.equal(more.cost.material,504)
  assert.equal(more.time.programmingMin,original.time.programmingMin)
  assert.deepEqual(calculateQuote(quote.part,quote.toolpath),quote)
  assert.deepEqual(calculateQuote(part,toolpath),original)
})

test('按牌号和毛坯三个方向精确匹配，允许成品尺寸和余量不同但毛坯相同', () => {
  const {rules} = first()
  const matched = patch => calculateQuote({...part,...patch,materialRules:rules})
  const same = matched({name:'另一张图',length:122,width:82,height:26,allowance:1,holes:1,precision:'fine'})
  assert.deepEqual(same.part.materialRule,rules[0])
  assert.equal(same.part.materialRules,undefined)
  assert.equal(same.cost.material,252)
  for (const different of [{material:'al7075'},{length:121},{width:81},{height:25},
    {length:80,width:120},{allowance:2.01}]) {
    assert.deepEqual(matched(different),calculateQuote({...part,...different}))
  }
  const next = first({part:{...part,height:25},rules,purchaseCost:151})
  assert.equal(next.rules.length,2)
  assert.deepEqual(rules,[same.part.materialRule])
  assert.equal(calculateQuote({...part,materialRules:next.rules}).cost.material,252)
  assert.equal(calculateQuote({...part,height:25,materialRules:next.rules}).cost.material,302)
})

test('多批按累计公斤数、件数和采购金额加权，半分只按整批舍入，旧单独立复算', () => {
  const prior = first()
  const extra = {pieces:3,actualWeightKg:2.7,purchaseCost:94.5}
  const second = calibrateMaterial({part:prior.quote.part,rules:prior.rules,...extra})
  assert.deepEqual(second,calibrateMaterial({part:prior.quote.part,...extra}))
  assert.equal(second.measurement.estimatedWeightKg,2.52)
  assert.equal(second.measurement.estimatedCost,75.6)
  assert.equal(second.measurement.pricePerKg,35)
  assert.deepEqual(second.rules,[{...prior.rules[0],pieces:8,samples:2,actualWeightKg:6.9,purchaseCost:220.5}])
  const {quote} = second
  close(quote.materialCost.pricePerKg,220.5/6.9)
  close(quote.materialCost.lossPct,(6.9/(0.7874496*8)-1)*100)
  assert.equal(quote.materialCost.purchaseWeightKg,8.625)
  assert.equal(quote.cost.material,275.63) // 220.50 ÷ 8 × 10 = 275.625
  assert.equal(calculateQuote({...quote.part,quantity:8}).cost.material,220.5)
  assert.deepEqual(first({part:first(extra).quote.part}).quote,quote)
  assert.deepEqual(calculateQuote(prior.quote.part),prior.quote)
})

test('采购重量低于理论重量时以实际重量计费，损耗率不为负，零价和大额损耗均有提示', () => {
  const low = first({actualWeightKg:3.9,purchaseCost:109.2})
  assert.equal(low.quote.materialCost.lossPct,0)
  assert.equal(low.measurement.lossPct,0)
  close(low.quote.materialCost.weightFactor,3.9/(5*0.7874496))
  assert.equal(low.quote.materialCost.purchaseWeightKg,7.8)
  assert.equal(low.quote.cost.material,218.4)
  assert.match(low.warnings.join(''),/低于理论/)
  assert.match(first({actualWeightKg:6}).warnings.join(''),/损耗/)
  const free = first({purchaseCost:0})
  assert.equal(free.quote.cost.material,0)
  assert.match(free.warnings.join(''),/成本为零/)
})

test('采购校准与编程、进给和辅助计时校准互相独立，交换先后顺序得到同一报价', () => {
  const timing = {basis:'cut',pieces:2,handlingMin:6,setupMin:32,programmingMin:42,
    measurements:[{index:0,actualMin:3,toolChangeSec:18,rapidSec:16}]}
  const timed = calibrate({part,toolpath,...timing})
  const both = first({part:timed.quote.part,toolpath:timed.quote.toolpath})
  assert.deepEqual(both.beforeQuote,timed.quote)
  for (const field of ['stock','programming','time','toolpath']) assert.deepEqual(both.quote[field],timed.quote[field])
  const purchased = first({toolpath})
  const reversed = calibrate({part:purchased.quote.part,toolpath:purchased.quote.toolpath,...timing})
  assert.deepEqual(reversed.library,timed.library)
  assert.deepEqual(reversed.quote,both.quote)
})

test('校验采购数据单位、范围及累计快照，拒绝重复规格和过期快照', () => {
  const bad = {status:400}
  for (const lossPct of [null,false,'',-1,100.01,2.00001]) {
    assert.throws(()=>calculateQuote({...part,lossPct}),bad)
  }
  for (const [field,values] of Object.entries({
    pieces:[0,0.1,10001],actualWeightKg:[0,-1,0.1234567],purchaseCost:[-1,1.111,42000.01]
  })) {
    for (const n of [undefined,null,false,NaN,Infinity,{},[],'',...values]) assert.throws(()=>first({[field]:n}),bad)
  }
  const {rules,quote} = first()
  const [rule] = rules
  for (const patch of [{material:'unknown'},{samples:0},{samples:2,pieces:1},{pieces:1.5},{length:0},
    {width:2101},{height:1.0000001},{actualWeightKg:0},{purchaseCost:-1},{lossPct:1}]) {
    assert.throws(()=>calculateQuote({...part,materialRules:[{...rule,...patch}]}),bad)
  }
  for (const rows of [null,{},[rule,rule],Array(513).fill(rule)]) assert.throws(()=>first({rules:rows}),bad)
  for (const patch of [{material:'al7075'},{height:25},{materialRules:rules}]) {
    assert.throws(()=>calculateQuote({...quote.part,...patch}),bad)
  }
})
