'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateQuote, toolpathSpec } = require('../pricing')
const { calibrateWear } = require('../wear')
const original = require('../../docs/finish-source.json').runs[0].program.quote
const {toolpath} = original
const part = {...original.part,wearRules:[]}
const face = {toolType:'faceMill',diameterMm:40}
const entry = {part,toolpath,...face,pieces:5,actualConsumption:0.25,actualCost:30}
const measure = options => calibrateWear({...entry,...options})
const price = (patch,path=toolpath) => calculateQuote({...part,...patch},path)
const group = (q,type='faceMill',diameter=40) =>
  q.wearCost.groups.find(g=>g.toolType===type && g.diameterMm===diameter)
const near = (a,b) => assert.ok(Math.abs(a-b)<0.000001,`${a} 与 ${b} 不符`)
const cents = n => Math.round(n*100)
const bad = {status:400}

test('旧单复算保持原价，样图 13 道工序按刀具类型和刀径合并为 8 组并计入加价基数',()=>{
  assert.deepEqual(calculateQuote(original.part,toolpath),original)
  const q=price()
  const expected=[
    ['faceMill',40,[1,2,11,12]],['endMill',12,[3,4]],['chamfer',10,[5,13]],
    ['drill',9,[6]],['counterbore',16,[7]],['drill',42,[8]],['bore',54,[9]],['bore',64,[10]]
  ]
  assert.equal(q.wearCost.groups.length,expected.length)
  let total=0,used=0
  for (const [type,diameter,steps] of expected) {
    const g=group(q,type,diameter)
    assert.equal(g.material,part.material)
    assert.deepEqual(g.operationNumbers,steps)
    const minutes=steps.reduce((sum,i)=>{
      const op=toolpath.operations[i-1]
      return sum+op.lengthMm/op.feedMmMin
    },0)
    near(g.cutMinPerPiece,minutes)
    near(g.cutMin,minutes*part.quantity)
    assert.ok(g.lifeMin>0 && g.unitPrice>0)
    const amount=minutes*part.quantity/g.lifeMin
    near(g.consumption,amount)
    used+=amount
    total+=amount*g.unitPrice
  }
  near(q.wearCost.consumption,used)
  near(q.wearCost.cutMin,toolpath.cutMin*part.quantity)
  assert.equal(q.cost.wear,cents(total)/100)
  assert.equal(price({quantity:20}).cost.wear,cents(total*2)/100)
  const subtotal=cents(original.cost.subtotal)+cents(total)
  const markup=Math.round(subtotal*part.markupPct/100)
  assert.equal(q.cost.subtotal,subtotal/100)
  assert.equal(q.cost.markup,markup/100)
  assert.equal(q.cost.total,(subtotal+markup)/100)
})

test('刀耗只用复算的净切削时间，忽略传入的小计、换刀和快移，进给变更后重新计量',()=>{
  const q=price()
  const edited=structuredClone(toolpath)
  edited.cutMin=999
  Object.assign(edited.operations[0],{auxSec:90,rapidSec:60,toolChangeSec:30,cutMin:900,totalMin:990})
  const slowerMoves=price({},edited)
  assert.ok(slowerMoves.time.totalMin>q.time.totalMin)
  assert.deepEqual(slowerMoves.wearCost,q.wearCost)
  assert.equal(slowerMoves.cost.wear,q.cost.wear)
  edited.operations[0].feedMmMin/=2
  const slowerCut=price({},edited)
  near(group(slowerCut).cutMin,group(q).cutMin+1.23*part.quantity)
  assert.deepEqual(group(slowerCut,'endMill',12),group(q,'endMill',12))
})

test('只录入五件的刀耗时按该刀的五件切削时间校准，仍按订单十件报价',()=>{
  const {beforeQuote,quote,rules,measurement:m}=measure()
  assert.deepEqual(beforeQuote,price())
  assert.equal(m.pieces,5)
  near(m.cutMin,25.42)
  near(m.estimatedConsumption,25.42/group(beforeQuote).lifeMin)
  assert.equal(m.estimatedCost,cents(25.42*group(beforeQuote).unitPrice/group(beforeQuote).lifeMin)/100)
  assert.deepEqual(rules,[{material:part.material,...face,samples:1,cutMin:25.42,actualConsumption:0.25,actualCost:30}])
  const g=group(quote)
  near(g.lifeMin,101.68)
  near(g.unitPrice,120)
  near(g.consumption,0.5)
  assert.equal(g.cost,60)
  assert.equal(group(price({wearRules:rules,quantity:20})).cost,120)
  assert.deepEqual(price({wearRules:rules}),quote)
  for (const key of ['time','stock','toolpath','programming']) assert.deepEqual(quote[key],beforeQuote[key])
  for (const key of ['material','finish','machining']) assert.equal(quote.cost[key],beforeQuote.cost[key])
  assert.deepEqual(group(quote,'drill',9),group(beforeQuote,'drill',9))
})

test('不同批次按累计净切削时间、用量及成本校准，手填实测分钟不改订单工时和旧报价',()=>{
  const first=measure()
  const second=measure({part:first.quote.part,rules:first.rules,pieces:8,actualCutMin:105.75,
    actualConsumption:0.75,actualCost:112.5})
  assert.deepEqual(second.beforeQuote,first.quote)
  assert.deepEqual(second.rules,[{material:part.material,...face,samples:2,cutMin:131.17,
    actualConsumption:1,actualCost:142.5}])
  const g=group(second.quote)
  assert.equal(g.samples,2)
  near(g.lifeMin,131.17)
  near(g.unitPrice,142.5)
  near(g.cutMin,50.84)
  near(g.consumption,50.84/131.17)
  assert.equal(g.cost,cents(50.84*142.5/131.17)/100)
  assert.deepEqual(second.quote.time,original.time)
  assert.deepEqual(second.quote.toolpath,toolpath)
  assert.deepEqual(price({wearRules:first.rules}),first.quote)
  assert.deepEqual(calculateQuote(second.quote.part,toolpath),second.quote)
})

test('同牌号同刀跨尺寸复用，隔离不同材料、不同刀径和同直径的钻头',()=>{
  const {rules}=measure()
  const different=patch=>price({...patch,wearRules:rules},{...toolpath,spec:toolpathSpec({...part,...patch})})
  const larger=different({length:150})
  near(group(larger).lifeMin,101.68)
  assert.ok(group(larger).cutMin>50.84)
  assert.equal(group(different({material:'al7075'})).samples,0)
  const path=structuredClone(toolpath)
  const drill=path.operations[7]
  drill.geometry.diameterMm=40
  Object.assign(drill.match,{diameterMm:40,requestedMm:40})
  path.operations[0].geometry.toolDiameterMm=50
  const mixed=price({wearRules:rules},path)
  assert.equal(group(mixed,'faceMill',50).samples,0)
  assert.equal(group(mixed,'drill',40).samples,0)
  assert.equal(group(mixed).samples,1)
  assert.deepEqual(group(mixed).operationNumbers,[2,11,12])
})

test('本单寿命和单价优先，录入后仅替换所选刀的手填值',()=>{
  const {rules}=measure()
  const other={material:part.material,toolType:'drill',diameterMm:9,lifeMin:100,unitPrice:25}
  const wearOverrides=[{material:part.material,...face,lifeMin:80,unitPrice:100},other]
  const p={...part,wearRules:rules,wearOverrides}
  const {beforeQuote,quote}=measure({part:p,rules,actualCutMin:30})
  assert.equal(group(beforeQuote).lifeMin,80)
  assert.equal(group(beforeQuote).unitPrice,100)
  assert.equal(group(beforeQuote).cost,63.55)
  assert.deepEqual(quote.part.wearOverrides,[other])
  assert.equal(group(quote).samples,2)
  near(group(quote).lifeMin,110.84)
  near(group(quote).unitPrice,120)
  assert.deepEqual(group(quote,'drill',9),group(beforeQuote,'drill',9))
})

test('两把刀各切削一分钟、各耗半分，整批合计一分',()=>{
  const p={...part,quantity:1,setups:1,holes:0,wearOverrides:[40,50].map(diameterMm=>({
    material:part.material,toolType:'faceMill',diameterMm,lifeMin:200,unitPrice:1
  }))}
  const operations=[40,50].map((toolDiameterMm,i)=>({
    title:'面铣',setup:1,kind:'roughing',feedMmMin:i ? 348 : 492,auxSec:0,
    geometry:{mode:'face',toolDiameterMm,stepoverMm:i ? 50 : 24,direction:'length',layers:1}
  }))
  const path={spec:toolpathSpec(p),operations}
  const q=calculateQuote(p,path)
  near(q.wearCost.cutMin,2)
  assert.equal(q.cost.wear,0.01)
  assert.equal(calculateQuote({...p,quantity:3},path).cost.wear,0.03)
})

test('快速估价标注估算选刀，只累计粗铣、精铣及孔加工时间，省略实测件数时使用订单数量',()=>{
  const q=calculateQuote(part)
  const t=q.time
  assert.equal(q.wearCost.estimated,true)
  near(q.wearCost.cutMin,(t.roughingMin+t.finishingMin+t.drillingMin)*part.quantity)
  const g=q.wearCost.groups[0]
  const result=measure({toolpath:undefined,pieces:undefined,toolType:g.toolType,diameterMm:g.diameterMm})
  assert.equal(result.measurement.pieces,part.quantity)
  near(result.measurement.cutMin,g.cutMin)
  assert.deepEqual(result.quote.time,t)
})

test('拒绝无效消耗、费用、分钟、件数、未用刀具和重复或无效规则',()=>{
  for (const value of [null,false,'',0,-1,Infinity]) {
    for (const key of ['actualConsumption','actualCost','actualCutMin','pieces','diameterMm']) {
      assert.throws(()=>measure({[key]:value}),bad)
    }
  }
  for (const patch of [{actualConsumption:undefined},{actualCost:undefined},{actualConsumption:0.0000001},
    {actualCost:0.001},{actualCutMin:1.1234567},{pieces:1.2},{pieces:10001},{toolType:'unknown'},
    {toolType:'drill'},{diameterMm:41}]) assert.throws(()=>measure(patch),bad)
  const [r]=measure().rules
  for (const rules of [null,{},[r,r],[{...r,samples:0}],[{...r,cutMin:0}],[{...r,actualConsumption:0}],
    [{...r,actualCost:-1}],[{...r,material:'none'}],[{...r,toolType:'unknown'}]]) {
    assert.throws(()=>measure({rules}),bad)
    assert.throws(()=>price({wearRules:rules}),bad)
  }
  const manual={material:part.material,...face,lifeMin:80,unitPrice:120}
  for (const wearOverrides of [[manual,manual],[{...manual,lifeMin:0}],[{...manual,unitPrice:-1}]]) {
    assert.throws(()=>price({wearOverrides}),bad)
  }
})
