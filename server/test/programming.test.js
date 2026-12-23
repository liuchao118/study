'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { getLibrary } = require('../library')
const { matchedToolpath } = require('../process')
const { calculateQuote } = require('../pricing')
const { calibrate } = require('../calibration')
const original = require('../../docs/programming-source.json').runs[0].program.quote
const {part,toolpath} = original
const match = (library,p = part,ops = toolpath.operations) => calculateQuote(p, matchedToolpath(p,ops,getLibrary(library)))
const learn = (measurement,prior) => calibrate({part,toolpath:prior?.quote.toolpath || toolpath,library:prior?.library,...measurement})

test('快速估价标记暂估工序数，刀路改用逐行工序数，复杂度、装夹次数和精度分别生效', () => {
  assert.deepEqual(match(),original)
  assert.equal(calculateQuote(part).programming.estimatedCount,true)
  assert.equal(original.programming.estimatedCount,false)
  assert.equal(original.programming.complexity,'medium')
  assert.equal(original.time.programmingMin,27.8)
  assert.equal(match(undefined,{...part,precision:'fine'}).time.programmingMin,37.53)
  assert.equal(match(undefined,{...part,precision:'high'}).time.programmingMin,50.04)
  assert.equal(match(undefined,{...part,removalPct:45}).time.programmingMin,35.8)
  assert.equal(match(undefined,part,toolpath.operations.slice(0,-1)).time.programmingMin,27.2)
  const once = toolpath.operations.map(op => ({...op,setup:1}))
  assert.equal(match(undefined,{...part,setups:1},once).time.programmingMin,23.8)
  const simple = {...part,holes:0,removalPct:5}
  const face = toolpath.operations.filter(op => op.geometry.mode==='face')
  const q = match(undefined,simple,face)
  assert.equal(q.programming.complexity,'simple')
  assert.equal(q.time.programmingMin,16.4)
  assert.equal(match(undefined,simple,toolpath.operations.filter(op=>op.kind !== 'drilling')).programming.complexity,'medium')
})

test('单独录入编程只累计批次，不重复乘订单数或实测件数，不动程序以外的任何费用基准', () => {
  const first = learn({programmingMin:42,pieces:10000})
  const {time,cost} = first.quote
  assert.deepEqual(first.beforeQuote,original)
  assert.deepEqual(first.library.rules,getLibrary().rules)
  assert.equal(first.library.overheads,undefined)
  assert.deepEqual(time,{...original.time,programmingMin:42,totalMin:244.6435461934})
  assert.equal(cost.material,original.cost.material)
  assert.equal(cost.finish,original.cost.finish)
  assert.equal(cost.total,955.42)
  assert.equal(first.programming.samples,1)
  assert.ok(first.warnings.some(w=>w.includes('编程')))
  for (const quantity of [1,10,20,10000]) {
    const priced = calculateQuote({...part,quantity},first.quote.toolpath)
    assert.equal(priced.time.programmingMin,42)
    assert.ok(Math.abs(priced.time.totalMin-calculateQuote({...part,quantity},toolpath).time.totalMin-14.2)<1e-8)
  }
  const second = learn({programmingMin:'36.0',pieces:1},first)
  assert.deepEqual(second.library.programming[0],{complexity:'medium',operationCount:13,setups:2,
    precision:'standard',samples:2,baseMin:55.6,actualMin:78})
  assert.equal(second.programming.estimated,42)
  assert.equal(second.programming.adjusted,39)
  assert.deepEqual(match(second.library),second.quote)
  assert.deepEqual(calculateQuote(part,first.quote.toolpath),first.quote)
  assert.deepEqual(calculateQuote(part,toolpath),original)
})

test('只有复杂度、工序数、装夹和精度都匹配时继承编程校准，跨订单和材料可复用', () => {
  const {library} = learn({programmingMin:42})
  assert.equal(match(library,{...part,name:'新批次',material:'al7075',quantity:8}).time.programmingMin,42)
  assert.equal(match(library,{...part,precision:'fine'}).programming.samples,0)
  assert.equal(match(library,{...part,removalPct:50}).programming.samples,0)
  assert.equal(match(library,part,toolpath.operations.slice(0,-1)).programming.samples,0)
  assert.equal(match(library,{...part,setups:1},toolpath.operations.map(op=>({...op,setup:1}))).programming.samples,0)
  const next = match(library,{...part,precision:'fine'})
  const saved = calibrate({part:next.part,toolpath:next.toolpath,library,programmingMin:48})
  assert.equal(saved.library.programming.length,2)
  assert.equal(match(saved.library).time.programmingMin,42)
  assert.equal(match(saved.library,next.part).time.programmingMin,48)
  assert.equal(getLibrary({...saved.library,programming:[...saved.library.programming].reverse()}).revision,saved.revision)
})

test('编程、切削和四项辅助可同时校准，单独校准其中一项不改其他累计量', () => {
  const data = {basis:'cut',pieces:2,handlingMin:6,setupMin:32,measurements:[{index:0,actualMin:3,toolChangeSec:18,rapidSec:16}]}
  const all = learn({...data,programmingMin:42})
  const first = learn({programmingMin:42})
  const separate = learn(data,first)
  assert.deepEqual(all.quote,separate.quote)
  assert.deepEqual(all.library,separate.library)
  assert.equal(all.auxiliary.length,4)
  assert.equal(all.groups.length,1)
  assert.equal(all.quote.time.programmingMin,42)
  assert.equal(separate.programming,undefined)
  const next = learn({programmingMin:36},all)
  assert.deepEqual(next.library.rules,all.library.rules)
  assert.deepEqual(next.library.overheads,all.library.overheads)
  assert.equal(next.quote.time.programmingMin,39)
  assert.equal(next.quote.time.cycleMin,all.quote.time.cycleMin)
})

test('拒绝负数、非法统计、错误版本及与当前报价不符的编程校准，累计小数精度稳定', () => {
  const bad = {status:400}
  for (const programmingMin of [0,-3,10081,0.00001,null,NaN,'','1e3',[],false]) {
    assert.throws(()=>learn({programmingMin}),bad)
  }
  let min
  for(let i=0;i<3;i++) min=learn({programmingMin:0.0001},min)
  assert.equal(min.quote.time.programmingMin,0.0001)
  const {library,quote} = learn({programmingMin:42})
  const [rule] = library.programming
  for (const patch of [{samples:0},{operationCount:12},{setups:0},{baseMin:55.6},{actualMin:0},
    {complexity:'__proto__'},{precision:'low'},{factor:1}]) {
    assert.throws(()=>getLibrary({...library,programming:[{...rule,...patch}]}),bad)
  }
  for(const programming of [[rule,rule],{},null,Array(513).fill(rule)]) {
    assert.throws(()=>getLibrary({...library,programming}),bad)
  }
  assert.throws(()=>calibrate({part,toolpath,library,programmingMin:42}),/按库重算/)
  assert.throws(()=>calculateQuote(part,{...quote.toolpath,programming:{version:2}}),bad)
  assert.throws(()=>calculateQuote(part,{...quote.toolpath,programming:{version:1,rule:{...rule,precision:'fine',baseMin:37.53}}}),bad)
})
