'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { calibrate } = require('../calibration')
const { getLibrary } = require('../library')
const { matchedToolpath } = require('../process')
const { calculateQuote } = require('../pricing')
const original = require('../../docs/calibration-source.json').runs[0].program.quote
function match(library, part = original.part) {
  return calculateQuote(part,matchedToolpath(part,original.toolpath.operations,getLibrary(library)))
}
const baseline = match()
const face = result => result.library.rules.find(r => r.material==='al6061' && r.operation==='faceRough' && r.diameterMm===40)
const learn = (params,prior) => calibrate({...prior?.quote || baseline,library:prior?.library,...params})

test('旧单辅助总秒数平分，不重复收费，换刀快移分项可独立指定和归零', () => {
  assert.deepEqual(baseline.cost,original.cost)
  assert.equal(baseline.time.auxMin,1.95)
  assert.equal(baseline.time.toolChangeMin,0.975)
  assert.equal(baseline.time.rapidMin,0.975)
  assert.deepEqual(calculateQuote(original.part,original.toolpath),original)
  const onlyChange = learn({measurements:[{index:0,toolChangeSec:0}]})
  assert.deepEqual(onlyChange.groups,[])
  assert.equal(onlyChange.auxiliary.length,1)
  assert.equal(face(onlyChange).rapidSec,6)
  assert.equal(face(onlyChange).toolChangeSec,0)
  assert.equal(face(onlyChange).auxSec,6)
  assert.equal(face(onlyChange).calibration,undefined)
  assert.equal(onlyChange.quote.time.rapidMin,baseline.time.rapidMin)
  assert.equal(onlyChange.quote.toolpath.cutMin,baseline.toolpath.cutMin)
  assert.equal(onlyChange.quote.toolpath.operations[10].auxSec,6)
  const second = learn({pieces:3,measurements:[{index:10,rapidSec:30},{index:0,toolChangeSec:32}]},onlyChange)
  assert.deepEqual(face(second).auxCalibration,{
    toolChange:{samples:2,pieces:4,seconds:32},rapid:{samples:1,pieces:3,seconds:30}
  })
  assert.equal(face(second).auxSec,18)
  assert.equal(second.auxiliary.find(x=>x.kind==='toolChange').deviationPct,null)
  assert.deepEqual(match(second.library),second.quote)
})

test('总时扣的是同一工步实测辅助，绝不回退至预估值，净切削无重复扣除', () => {
  const aux={index:0,toolChangeSec:25,rapidSec:35}
  const total=learn({basis:'total',pieces:2,measurements:[{...aux,actualMin:3.46}]})
  const separate=learn({basis:'cut',pieces:2,measurements:[{...aux,actualMin:2.46}]})
  assert.deepEqual(total.quote,separate.quote)
  assert.equal(total.groups[0].actualMin,2.46)
  assert.equal(total.groups[0].deviationPct,0)
  assert.equal(face(total).feedMmMin,800)
  assert.equal(face(total).auxSec,30)
  const next=learn({measurements:[{index:0,toolChangeSec:0,rapidSec:0}]},total)
  assert.deepEqual(face(next).calibration,face(total).calibration)
  for (const measurements of [
    [{index:0,actualMin:2}], [{index:0,actualMin:2,toolChangeSec:6},{index:10,rapidSec:9}],
    [{...aux,actualMin:1}], [{index:0,rapidSec:-1}], [{index:0,toolChangeSec:null}],
    [{index:0,toolChangeSec:4},{index:0,rapidSec:8}], [{index:0,rapidSec:86400,toolChangeSec:3}]
  ]) assert.throws(()=>learn({basis:'total',measurements}),{status:400})
})

test('装卸按件、调机按批独立累计，跨批以原始公式为基准，换材料、装夹次数和精度不串用', () => {
  const a=learn({handlingMin:6,pieces:2,setupMin:32})
  assert.deepEqual(a.library.rules,getLibrary().rules)
  assert.equal(a.quote.time.setupMin,32)
  assert.equal(a.quote.time.handlingMin,3)
  assert.equal(a.quote.time.programmingMin,baseline.time.programmingMin)
  const b=learn({handlingMin:3,pieces:1},a)
  assert.deepEqual(b.quote.time,a.quote.time)
  assert.equal(b.library.overheads[0].handling.samples,2)
  assert.equal(b.library.overheads[0].setup.samples,1)
  const c=learn({pieces:10,setupMin:16,handlingMin:17},b)
  assert.equal(c.quote.time.handlingMin,2)
  assert.equal(c.quote.time.setupMin,24)
  const more = calculateQuote({...a.quote.part,quantity:20},a.quote.toolpath)
  assert.equal(more.time.setupMin,32)
  assert.ok(Math.abs(more.time.totalMin-a.quote.time.totalMin-10*a.quote.time.cycleMin)<1e-7)
  const lib = getLibrary(c.library)
  for (const diff of [{setups:3},{precision:'fine'},{material:'al7075'}]) {
    const part = {...original.part,...diff}
    assert.equal(matchedToolpath(part,original.toolpath.operations,lib).overhead,undefined)
  }
  const zero=learn({handlingMin:0,setupMin:0})
  assert.equal(zero.quote.time.handlingMin,0)
  assert.equal(zero.quote.time.setupMin,0)
  assert.deepEqual(match(a.library),a.quote)
})

test('不允许伪造分项小计、累计统计或旧库版本，空记录不能写入', () => {
  const prior=learn({measurements:[{index:0,toolChangeSec:7}],setupMin:20})
  const bad = structuredClone(prior)
  face(bad).auxCalibration.toolChange.seconds=10
  assert.throws(()=>getLibrary(bad.library),/辅助统计/)
  const path = structuredClone(prior.quote.toolpath)
  path.operations[0].rapidSec=20
  assert.throws(()=>calculateQuote(prior.quote.part,path),/之和/)
  assert.throws(()=>learn({library:prior.library,handlingMin:3}),/参数库|规则/)
  for(const badData of [{},{handlingMin:-1},{setupMin:null},{handlingMin:'5分钟'},{measurements:[{index:0}]}]){
    assert.throws(()=>learn(badData),{status:400})
  }
  const overheads=prior.library.overheads
  assert.throws(()=>getLibrary({...prior.library,overheads:[...overheads,...overheads]}),/重复/)
})
