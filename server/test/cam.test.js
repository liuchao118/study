'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { previewCam } = require('../cam')
const { createCamStore } = require('../cam-store')
const { createServer } = require('../index')
const { catalog } = require('../pricing')
const { sample } = require('../workflow')
const cam = require('../../docs/cam-sample.json')
const source = require('../../docs/cam-source.json')
const { toolpath } = source.runs[0].program.quote
const part = {...sample,wearRules:[],machineType:'vmc',inspection:catalog.inspection.defaults,
  logistics:catalog.logistics.defaults,defect:catalog.defect.defaults,recovery:catalog.recovery.defaults,
  fixture:catalog.fixture.defaults}

test('示例图的千问刀路、教学报告和旧版记录分别核算，相同总工时不重复收费',()=>{
  assert.deepEqual(source.analyze.fields,sample)
  const p = previewCam({part,cam})
  const q = previewCam({part,toolpath})
  const old = previewCam({part,cam:require('../../文档/法兰安装板-结构化编程结果示例.json')})
  assert.equal(p.source,'sample')
  assert.equal(p.programVersion,'R01')
  assert.equal(p.tools.length,8)
  assert.equal(p.operations.length,13)
  assert.equal(p.time.cycleMin,17.8643546193)
  assert.equal(p.time.machineMin,202.6435461934)
  assert.equal(p.time.firstArticleMin,8)
  assert.equal(p.time.programmingMin,27.8)
  assert.equal(p.time.inspectionMin,5)
  assert.equal(p.stock.weightKg,0.7874496)
  assert.equal(p.stock.netWeightKg,0.4727808)
  assert.equal(p.stock.grossMaterial,220.49)
  assert.equal(p.stock.recovery,26.46)
  assert.equal(p.cost.material,194.03)
  assert.equal(p.cost.programming,55.6)
  assert.equal(p.cost.machining,405.29)
  assert.equal(p.cost.total,1037.95)
  assert.ok(!('comparison' in p) && !('comparison' in q))
  for (const v of [q,old]) {
    assert.equal(v.source,'estimate')
    assert.equal(v.simulationId,null)
    assert.match(v.programVersion,/^EST-/)
    assert.equal(v.time.flipMin,null)
    assert.equal(v.time.firstArticleMin,null)
    assert.deepEqual(v.cost,p.cost)
    assert.ok(Math.abs(v.time.machineMin-p.time.machineMin)<1e-7)
  }
})

test('只改批量、报价参数不改变程序指纹，编程与调试只计一次',()=>{
  const p = previewCam({part,cam})
  for (const [quantity,total] of [[2,370],[20,1951.55]]) {
    const v = previewCam({part:{...part,quantity},cam})
    assert.equal(v.programFingerprint,p.programFingerprint)
    assert.notEqual(v.previewId,p.previewId)
    assert.equal(v.time.cycleMin,p.time.cycleMin)
    assert.ok(Math.abs(v.time.machineMin-(p.time.cycleMin*quantity+24))<1e-8)
    assert.equal(v.cost.programmingPerPiece,5560/quantity/100)
    assert.equal(v.cost.total,total)
  }
  const v=previewCam({part:{...part,lossPct:50},cam,options:{utilizationPct:80,extraLoss:12.5,programmingRate:180}})
  assert.equal(v.programFingerprint,p.programFingerprint)
  assert.notEqual(v.previewId,p.previewId)
  assert.equal(v.cost.programming,83.4)
  assert.equal(v.cost.machining,p.cost.machining)
  assert.equal(v.stock.purchaseWeightKg,9.84312)
  assert.equal(v.stock.grossMaterial,288.11)
  assert.equal(v.stock.recovery,p.stock.recovery)
  assert.equal(v.cost.material,261.65)
  assert.equal(previewCam({part,cam,options:{programmingRate:0}}).cost.programming,0)
})

test('外部导入混合定进给和仿真净分钟，非等余量按真实毛坯计费，刀号独立',()=>{
  const c=structuredClone(cam)
  c.source='cam'
  c.stock.sizeMm=[125,84,28]
  c.stock.removedCm3PerPiece=118.896
  c.toolGroups.push({...c.toolGroups[0],groupId:9,toolNumber:'T09'})
  const op = c.operations[0]
  op.toolGroupId=9
  delete op.lengthMm
  delete op.feedMmMin
  op.cutMin=2.23
  op.toolChangeSec+=12
  op.rapidSec+=18
  const q=previewCam({part,cam:c})
  assert.equal(q.source,'cam')
  assert.equal(q.stock.weightKg,0.7938)
  assert.equal(q.stock.grossMaterial,222.26)
  assert.equal(q.stock.netWeightKg,0.4727808)
  assert.equal(q.cost.machining,435.29)
  assert.equal(q.time.machineMin,217.6435461934)
  assert.equal(q.time.rapidMin,1.275)
  assert.equal(q.time.toolChangeMin,1.175)
  assert.equal(q.tools.length,9)
  assert.ok(!('comparison' in q))
  assert.match(q.warnings.join(''),/毛坯/)
})

test('实购记录不叠加损耗，规格冲突拒绝，按旧损耗率时兼容采购重量',()=>{
  const p={...part,lossPct:10}
  const before=previewCam({part:p,cam})
  assert.equal(before.stock.purchaseWeightKg,8.6619456)
  assert.equal(before.stock.utilizationPct,90.90909091)
  p.materialRule={material:part.material,length:124,width:84,height:28,samples:1,pieces:5,actualWeightKg:4.2,purchaseCost:126}
  const v=previewCam({part:p,cam})
  assert.equal(v.stock.purchaseWeightKg,8.4)
  assert.equal(v.stock.grossMaterial,252)
  assert.equal(v.stock.utilizationPct,null)
  for(const options of [{utilizationPct:80},{extraLoss:3}]) assert.throws(()=>previewCam({part:p,cam,options}),/实购/)
  const c=structuredClone(cam)
  c.stock.sizeMm[0]++
  assert.throws(()=>previewCam({part:p,cam:c}),/实购规格/)
})

test('不允许快估出单、混入前端价格或非法选项，预计算的刀路时间由服务器复算',()=>{
  for(const data of [{},{toolpath:null},{cam,toolpath},{cam,cost:{total:1}},
    ...[{extraLoss:-1},{utilizationPct:0},{utilizationPct:101},{programmingRate:0.001},{machining:1}].map(options=>({cam,options}))]){
    assert.throws(()=>previewCam({part,...data}),e=>e.status===400)
  }
  const fake=structuredClone(toolpath)
  fake.operations[0].cutMin=1
  fake.operations[0].totalMin=1
  fake.cutMin=1
  assert.deepEqual(previewCam({part,toolpath:fake}),previewCam({part,toolpath}))
  fake.operations[0].feedMmMin/=2
  assert.notEqual(previewCam({part,toolpath:fake}).programVersion,previewCam({part,toolpath}).programVersion)
})

test('HTTP 出单先预览再复算，拒绝过期预览和程序覆盖，调价后旧单与打印内容不变',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cnc-cam-http-'))
  const server=createServer({qwen:{enabled:false},camStore:createCamStore(dir)})
  t.after(async()=>{server.close();server.closeAllConnections();await fs.rm(dir,{recursive:true,force:true})})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/api/cam/'
  async function send(route,body,status=200) {
    const res=await fetch(url+route,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
    const data=await res.json()
    assert.equal(res.status,status,data.error)
    return data
  }
  const report=await send('sample')
  assert.deepEqual(report,cam)
  report.source='cam'
  const job={part,cam:report}
  const p=await send('preview',job)
  await send('quote',job,409)
  await send('quote',{...job,previewId:p.previewId,options:{extraLoss:2}},409)
  const issue=()=>send('quote',{...job,previewId:p.previewId})
  const q=await issue()
  assert.deepEqual(await issue(),q)
  const other={...job,options:{programmingRate:180}}
  const revised=await send('quote',{...other,previewId:(await send('preview',other)).previewId})
  assert.notEqual(revised.id,q.id)
  assert.equal(revised.programFingerprint,q.programFingerprint)
  assert.notEqual(revised.cost.total,q.cost.total)
  report.operations[0].lengthMm+=100
  const save=async(status)=>send('quote',{...job,previewId:(await send('preview',job)).previewId},status)
  await save(409)
  report.identity.programVersion='R02'
  assert.notEqual((await save(200)).id,q.id)
  assert.deepEqual(await send('quotes/'+q.id),q)
  await send('quotes/CQ-000000000000000000000000',undefined,404)
  const response=await fetch(url+'quotes/'+q.id+'/print')
  assert.match(response.headers.get('content-type'),/text\/html/)
  const html=await response.text()
  assert.ok(html.includes(q.id) && html.includes('R01') && html.includes('1,037.95'))
  assert.doesNotMatch(html,/R02|成本|加价|费率/)
})
