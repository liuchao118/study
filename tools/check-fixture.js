'use strict'

// 实时模式只访问本机服务。额外指定 --reprogram 时，服务会把项目示例图再次交给千问。
const assert = require('node:assert/strict')
const {readFileSync,writeFileSync} = require('node:fs')
const {parseArgs} = require('node:util')
const {resolve} = require('node:path')
const {sample} = require('../server/workflow')
const {catalog,calculateQuote} = require('../server/pricing')
const {calibrateRecovery} = require('../server/recovery')
const {calibrateFixture} = require('../server/fixture')
const read = path=>JSON.parse(readFileSync(path,'utf8'))
const record = {actualCost:900,actualUses:1800}
const recovery = {producedCount:100,scrapCount:4,actualWeightKg:25,actualAmount:300}
const reference = {2:[368.80,370,371.20],10:[1031.95,1037.95,1043.95],20:[1939.55,1951.55,1963.55]}

async function post(route,body) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    signal:AbortSignal.timeout(route==='program'?190000:10000)})
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,body) {
  if (route==='calibrate-recovery') return calibrateRecovery(body)
  if (route==='calibrate-fixture') return calibrateFixture(body)
  assert.equal(route,'quote')
  return calculateQuote(body,body.toolpath)
}
function numerical({toolpath,part,time,cost,stock,programming,defectCost,logisticsCost,inspectionCost,machineCost,wearCost,recoveryCost,fixtureCost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin})=>
    ({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin}))
  return {part,operations,time,cost,stock,programming,defectCost,logisticsCost,inspectionCost,machineCost,wearCost,recoveryCost,fixtureCost}
}
function verify(q,base,actual) {
  const {part,cost,fixtureCost:d}=q
  assert.equal(d.source,actual?'actual':'budget')
  for (const k of ['time','stock','toolpath','programming','machineCost','wearCost','inspectionCost','logisticsCost','defectCost','recoveryCost']) {
    assert.deepEqual(q[k],base[k],'夹具校准改变了 '+k)
  }
  const n=part.quantity
  const rate=actual ? 900/1800 : 600*1.25/3000
  const uses=2*n
  assert.deepEqual([d.type,d.complexity,d.setups,d.makingCost,d.lifeUses],['vise','medium',2,750,3000])
  assert.deepEqual([d.uses,d.costPerUse,d.costPerPiece],[uses,rate,2*rate])
  const cents=Math.round(100*rate*uses)
  const subtotal=Math.round(base.cost.subtotal*100)+cents
  const markup=Math.round(subtotal*0.2)
  const total=subtotal+markup
  assert.deepEqual(cost,{...base.cost,fixture:cents/100,subtotal:subtotal/100,markup:markup/100,
    total:total/100,unit:Math.round(total/n)/100})
  return {fixtureCost:d,cost}
}
async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/fixture-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-fixture.js --live [--reprogram] --out /tmp/fixture.json 或 --replay docs/fixture.json')
  }
  const data=read(source)
  assert.deepEqual(data.analyze.fields,sample)
  const original=data.runs.find(r=>r.program?.source==='qwen' && r.check?.issues?.length===0)?.program.quote
  assert.equal(original?.toolpath?.operations.length,13)
  const {toolpath}=original
  const basePart={...original.part,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults,
    logistics:catalog.logistics.defaults,defect:catalog.defect.defaults,recovery:catalog.recovery.defaults}
  const part={...basePart,fixture:catalog.fixture.defaults}
  const request=live ? post : local
  const before=await request('quote',{...part,toolpath})
  const {beforeQuote,quote,rules,measurement,warnings}=await request('calibrate-fixture',{
    part:before.part,toolpath,rules:[],...record
  })
  assert.deepEqual(beforeQuote,before)
  assert.equal(rules.length,1)
  assert.equal(measurement.estimatedCost,450)
  assert.equal(measurement.costPerUse,0.5)
  const report={note:'千问法兰安装板示例图。夹具费用、使用次数和回收凭证均为模拟数据。',record,rules,measurement,warnings,batches:[]}
  for (const quantity of [2,10,20]) {
    const base=await request('quote',{...basePart,quantity,toolpath})
    const a=await request('quote',{...part,quantity,toolpath})
    const b=await request('quote',{...part,quantity,toolpath,fixtureRules:rules})
    assert.deepEqual(await request('quote',{...b.part,toolpath}),b)
    if (quantity===10) {
      assert.deepEqual(a,before)
      assert.deepEqual(b,quote)
    }
    assert.deepEqual([base.cost.total,a.cost.total,b.cost.total],reference[quantity])
    report.batches.push({quantity,noFixture:base.cost,before:verify(a,base,false),after:verify(b,base,true)})
    const compare=k=>a.cost[k].toFixed(2)+' → '+b.cost[k].toFixed(2)+' 元'
    console.log(quantity+' 件，工装夹具费 '+compare('fixture')+'，整批未税 '+compare('total'))
  }
  const reuse=async p=>(await request('calibrate-recovery',{part:p,toolpath,...recovery})).quote
  const base=await reuse(basePart)
  const a=await reuse(part)
  const b=await reuse(quote.part)
  const reverse=await request('calibrate-fixture',{part:a.part,toolpath,...record})
  assert.deepEqual(reverse.quote,b)
  assert.deepEqual([base.cost.total,a.cost.total,b.cost.total],[1028.02,1034.02,1040.02])
  report.combined={recovery,noFixture:base.cost,before:verify(a,base,false),after:verify(b,base,true)}
  console.log('与上次废料回收凭证交叉复算，两种录入顺序一致，10 件未税 1040.02 元')
  const saved=replay && read(replay)
  if (reprogram) {
    const image='data:image/png;base64,'+readFileSync(resolve(__dirname,'../src/static/sample.png')).toString('base64')
    const fresh=await post('program',{part:quote.part,image})
    assert.equal(fresh.source,'qwen')
    assert.ok(fresh.quote?.toolpath,'千问未生成有效刀路')
    assert.deepEqual(calculateQuote(fresh.quote.part,fresh.quote.toolpath),fresh.quote)
    report.reprogram={source:fresh.source,quote:numerical(fresh.quote)}
  } else if (saved?.reprogram) report.reprogram=saved.reprogram
  if (report.reprogram) {
    assert.deepEqual(report.reprogram,{source:'qwen',quote:numerical(quote)},'附图重编程数值与复算不同')
    console.log('校准后附图重编程与保存的刀路报价相符')
  }
  if (live) writeFileSync(out,JSON.stringify(report,null,2)+'\n',{mode:0o600})
  else assert.deepEqual(saved,report,'离线复算与保存记录不同')
  console.log(report.note)
}
main().catch(error=>{
  console.error(error instanceof assert.AssertionError ? error.message : '夹具校准复核失败，请检查参数、源文件和本机服务')
  process.exitCode=1
})
