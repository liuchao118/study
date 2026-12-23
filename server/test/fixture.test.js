'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {catalog,calculateQuote,toolpathSpec} = require('../pricing')
const {calibrateFixture} = require('../fixture')
const {calibrateRecovery} = require('../recovery')
const original = require('../../docs/fixture-source.json').runs[0].program.quote
const {toolpath} = original
const legacy = {...original.part,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults,
  logistics:catalog.logistics.defaults,defect:catalog.defect.defaults,recovery:catalog.recovery.defaults}
const part = {...legacy,fixture:catalog.fixture.defaults}
const record = {part,toolpath,actualCost:900,actualUses:1800}
const measure = patch=>calibrateFixture({...record,...patch})
const fast = patch=>calculateQuote({...part,...patch})
const bad = {status:400}

test('未启用时保持原价，按交付件数和每件装夹次数分摊，不重复收取装夹调机费',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  const old=calculateQuote(legacy,toolpath)
  const q=calculateQuote(part,toolpath)
  assert.equal(old.cost.total,1031.95)
  assert.equal(old.fixtureCost,undefined)
  assert.equal(old.cost.fixture,undefined)
  assert.deepEqual(toolpathSpec(legacy),toolpathSpec(part))
  assert.deepEqual(q.time,old.time)
  assert.deepEqual(q.cost,{...old.cost,fixture:5,subtotal:864.96,markup:172.99,total:1037.95,unit:103.8})
  const d=q.fixtureCost
  assert.deepEqual([d.source,d.type,d.complexity,d.uses,d.makingCost,d.lifeUses,d.costPerUse,d.costPerPiece],
    ['budget','vise','medium',20,750,3000,0.25,0.5])
  assert.equal(fast().cost.total,849.49)
  assert.equal(fast({quantity:20,setups:3}).cost.fixture,15)
  assert.equal(fast({quantity:1,setups:1}).cost.fixture,0.25)
})

test('按夹具类型、复杂度推荐制作成本，手填值不加系数，寿命不足整批时按次数分摊',()=>{
  const simple=fast({holes:0,removalPct:0})
  assert.equal(simple.fixtureCost.complexity,'simple')
  assert.equal(simple.cost.fixture,4)
  const complex=fast({holes:14})
  assert.equal(complex.fixtureCost.complexity,'complex')
  assert.equal(complex.fixtureCost.makingCost,960)
  assert.equal(complex.cost.fixture,6.4)
  for (const [type,expected] of [['vise',5],['softJaw',15],['modular',7.5],['dedicated',50]]) {
    assert.equal(fast({fixture:{type}}).cost.fixture,expected)
  }
  const manual=fast({fixture:{type:'dedicated',makingCost:75,lifeUses:8}})
  assert.equal(manual.fixtureCost.makingCost,75)
  assert.equal(manual.cost.fixture,187.5)
  assert.equal(fast({fixture:{makingCost:75,lifeUses:20}}).cost.fixture,75)
  assert.equal(fast({fixture:{makingCost:0}}).cost.fixture,0)
  assert.equal(fast({fixture:{lifeUses:1000}}).cost.fixture,15)
})

test('样图实测累计费用除以总次数，校准仅改变夹具费和加价，旧单与新单各自复算',()=>{
  const {beforeQuote:before,quote,measurement,rules}=measure()
  assert.deepEqual(before,calculateQuote(part,toolpath))
  assert.equal(measurement.estimatedCost,450)
  assert.equal(measurement.costPerUse,0.5)
  assert.deepEqual(quote.cost,{...before.cost,fixture:10,subtotal:869.96,markup:173.99,total:1043.95,unit:104.4})
  assert.equal(quote.fixtureCost.source,'actual')
  assert.equal(quote.fixtureCost.samples,1)
  assert.equal(quote.fixtureCost.costPerPiece,1)
  for (const k of ['time','stock','toolpath','programming','machineCost','wearCost','inspectionCost','logisticsCost','defectCost','recoveryCost']) {
    assert.deepEqual(quote[k],before[k])
  }
  assert.deepEqual(calculateQuote(quote.part,toolpath),quote)
  assert.deepEqual(calculateQuote({...part,fixtureRules:rules},toolpath),quote)
  assert.deepEqual(calculateQuote(before.part,toolpath),before)
  assert.equal(calculateQuote({...quote.part,quantity:20},toolpath).cost.total,1963.55)
  assert.equal(calculateQuote({...quote.part,quantity:2},toolpath).cost.total,371.2)
})

test('多周期按次数加权，预算模式保留实测记录，实际费用为零仍计入次数',()=>{
  const first=measure()
  const second=measure({part:first.quote.part,actualCost:60,actualUses:600})
  const d=second.quote.fixtureCost
  assert.deepEqual([d.samples,d.actualCost,d.actualUses,d.costPerUse],[2,960,2400,0.4])
  assert.equal(second.measurement.estimatedCost,300)
  assert.equal(second.quote.cost.fixture,8)
  const budget=fast({fixture:{mode:'budget',makingCost:100,lifeUses:1000},fixtureRules:second.rules})
  assert.equal(budget.fixtureCost.source,'budget')
  assert.equal(budget.fixtureCost.samples,2)
  assert.equal(budget.cost.fixture,2)
  const third=measure({part:budget.part,actualCost:0,actualUses:600})
  assert.equal(third.quote.part.fixture.mode,'auto')
  assert.equal(third.quote.fixtureCost.costPerUse,0.32)
  assert.equal(third.quote.cost.fixture,6.4)
  assert.equal(third.warnings.length,1)
  const free=measure({actualCost:0})
  assert.equal(free.quote.cost.fixture,0)
  assert.equal(free.quote.cost.total,1031.95)
})

test('实测按复杂度、夹具类型和装夹次数隔离，允许同一组跨快速估价和刀路复用',()=>{
  const {rules}=measure()
  for (const patch of [{holes:16},{setups:1},{fixture:{type:'softJaw'}}]) {
    const q=fast({...patch,fixtureRules:rules})
    assert.equal(q.fixtureCost.source,'budget')
    assert.equal(q.fixtureCost.samples,0)
  }
  const simple=measure({rules,part:{...part,removalPct:0,holes:0},toolpath:undefined,actualCost:20,actualUses:200})
  assert.equal(simple.quote.part.fixtureRules.length,2)
  assert.equal(simple.quote.cost.fixture,2)
  const medium=calculateQuote({...part,fixtureRules:simple.rules},toolpath)
  assert.equal(medium.cost.fixture,10)
  assert.equal(calculateQuote(medium.part).cost.fixture,10)
  const unrelated=measure({rules:simple.rules,part:{...part,fixture:{type:'dedicated'}}})
  assert.equal(unrelated.rules.length,3)
  assert.equal(unrelated.quote.part.fixtureRules.length,1)
  assert.equal(unrelated.quote.fixtureCost.samples,1)
})

test('旧刀路不含编程快照时可校准，工时原样保留，单次费用避免提前舍入',()=>{
  const plain={...original.part,holes:0,removalPct:0,setups:1}
  const path={spec:toolpathSpec(plain),lengthMm:10,cutMin:1,auxMin:0,
    operations:[{title:'粗铣',kind:'roughing',setup:1,basis:'实测',lengthMm:10,feedMmMin:10,auxSec:0,cutMin:1,totalMin:1}]}
  const old=calculateQuote(plain,path)
  const a=measure({part:{...plain,fixture:{makingCost:1,lifeUses:3}},toolpath:path,actualCost:2,actualUses:3})
  assert.equal(a.quote.programming,undefined)
  assert.equal(a.quote.fixtureCost.complexity,'simple')
  assert.equal(a.beforeQuote.cost.fixture,3.33)
  assert.equal(a.quote.cost.fixture,6.67)
  assert.deepEqual(a.quote.time,old.time)
  assert.equal(fast({quantity:1,setups:1,fixture:{makingCost:0.01,lifeUses:2}}).cost.fixture,0.01)
  assert.equal(fast({quantity:10000,setups:12,fixture:{makingCost:0.01,lifeUses:200000}}).cost.fixture,0.01)
})

test('废料回收与夹具分摊校准次序不影响最终成本',()=>{
  const receipt={toolpath,producedCount:100,scrapCount:4,actualWeightKg:25,actualAmount:300}
  const first=calibrateRecovery({...receipt,part})
  const a=measure({part:first.quote.part})
  const b=calibrateRecovery({...receipt,part:measure().quote.part})
  assert.deepEqual(a.quote,b.quote)
  assert.equal(first.quote.cost.total,1034.02)
  assert.equal(a.quote.cost.recovery,29.74)
  assert.equal(a.quote.cost.total,1040.02)
})

test('拒绝无效金额、零寿命、分数次数、未知类型、冲突或损坏的实测记录',()=>{
  for (const patch of [{part:legacy},{actualUses:0},{actualUses:0.01},{actualUses:1e9},{actualUses:null},
    {actualCost:-1},{actualCost:0.001},{actualCost:null},{actualCost:Infinity},{rules:null}]) {
    assert.throws(()=>measure(patch),bad)
  }
  for (const fixture of [null,{type:'other'},{mode:'other'},{lifeUses:0},{lifeUses:1.5},{lifeUses:1e9},
    {makingCost:-1},{makingCost:0.001},{makingCost:null},{costPerUse:0.1}]) assert.throws(()=>fast({fixture}),bad)
  const {rules:[r]}=measure()
  for (const fixtureRules of [[r,r],[{...r,complexity:'__proto__'}],[{...r,actualUses:0}],[{...r,samples:0}],
    [{...r,type:'other'}],[{...r,actualCost:-1}],[{...r,setups:0}],[{...r,price:0}]]) {
    assert.throws(()=>fast({fixtureRules}),bad)
  }
  assert.throws(()=>fast({fixture:undefined,fixtureRules:[r]}),bad)
  assert.throws(()=>fast({fixture:{makingCost:1e9,lifeUses:1},quantity:10000,setups:12}),bad)
})
