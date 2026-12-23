'use strict'

// 实时模式只访问本机服务。额外指定 --reprogram 时，服务会把项目示例图再次交给千问。
const assert = require('node:assert/strict')
const {readFileSync,writeFileSync} = require('node:fs')
const {parseArgs} = require('node:util')
const {resolve} = require('node:path')
const {sample} = require('../server/workflow')
const {catalog,calculateQuote} = require('../server/pricing')
const {calibrateRecovery} = require('../server/recovery')
const {calibrateDefect} = require('../server/defect')
const read = path=>JSON.parse(readFileSync(path,'utf8'))
const record = {producedCount:100,scrapCount:4,actualWeightKg:25,actualAmount:300}
const production = {producedCount:100,scrapCount:4,reworkCount:8,reworkMin:60,reworkCost:40,costBasis:'extra'}
const reference = {2:[375.14,368.80,368],10:[1063.70,1031.95,1028.02],20:[2003.05,1939.55,1931.66]}

async function post(route,body) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    signal:AbortSignal.timeout(route==='program'?190000:10000)})
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,body) {
  if (route==='calibrate-recovery') return calibrateRecovery(body)
  if (route==='calibrate-defect') return calibrateDefect(body)
  assert.equal(route,'quote')
  return calculateQuote(body,body.toolpath)
}
function numerical({toolpath,part,time,cost,stock,programming,defectCost,logisticsCost,inspectionCost,machineCost,wearCost,recoveryCost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin})=>
    ({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin}))
  return {part,operations,time,cost,stock,programming,defectCost,logisticsCost,inspectionCost,machineCost,wearCost,recoveryCost}
}
function verify(q,base,actual) {
  const {part,cost,recoveryCost:d} = q
  assert.equal(d.source,actual?'actual':'budget')
  for (const k of ['time','stock','toolpath','programming','machineCost','wearCost','inspectionCost','logisticsCost','defectCost']) {
    assert.deepEqual(q[k],base[k],'回收校准改变了 '+k)
  }
  const n=part.quantity
  // 独立按总投料重量减交付净重核对。实际回收记录与预计损失的分母分开。
  const blank=124*84*28*2.7/1e6, finished=120*80*24*0.76*2.7/1e6
  const theoreticalKg=n*(blank*100/base.defectCost.yieldPct-finished)
  const rate=actual ? 25/(100*blank-96*finished) : 0.8
  const pricePerKg=actual ? 300/25 : 10
  const recoveredKg=rate*theoreticalKg
  for (const [k,v] of Object.entries({blankKg:blank,finishedKg:finished,theoreticalKg,ratePct:rate*100,pricePerKg,recoveredKg})) {
    assert.ok(Math.abs(d[k]-v)<1e-7,k+' 不符')
  }
  const credit=Math.round(recoveredKg*pricePerKg*100)
  const material=Math.round(base.cost.material*100)-credit
  const subtotal=Math.round(base.cost.subtotal*100)-credit
  const markup=Math.round(subtotal*0.2)
  const total=subtotal+markup
  assert.deepEqual(cost,{...base.cost,material:material/100,recovery:credit/100,subtotal:subtotal/100,
    markup:markup/100,total:total/100,unit:Math.round(total/n)/100})
  assert.equal(d.credit,cost.recovery)
  assert.equal(d.netMaterial,cost.material)
  return {recoveryCost:d,cost}
}
async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/recovery-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-recovery.js --live [--reprogram] --out /tmp/recovery.json 或 --replay docs/recovery.json')
  }
  const data=read(source)
  assert.deepEqual(data.analyze.fields,sample)
  const original=data.runs.find(r=>r.program?.source==='qwen' && r.check?.issues?.length===0)?.program.quote
  assert.equal(original?.toolpath?.operations.length,13)
  const {toolpath}=original
  const basePart={...original.part,machineType:'vmc',wearRules:[],inspection:catalog.inspection.defaults,
    logistics:catalog.logistics.defaults,defect:catalog.defect.defaults}
  const part={...basePart,recovery:catalog.recovery.defaults}
  const request=live ? post : local
  const before=await request('quote',{...part,toolpath})
  const {beforeQuote,quote,rules,measurement,warnings}=await request('calibrate-recovery',{
    part:before.part,toolpath,rules:[],...record
  })
  assert.deepEqual(beforeQuote,before)
  assert.equal(rules.length,1)
  assert.equal(measurement.theoreticalKg,33.3580032)
  assert.equal(quote.defectCost.scrapPct,2)
  const report={note:'千问法兰安装板示例图。回收重量、金额和生产记录均为模拟数据。',record,rules,measurement,warnings,batches:[]}
  for (const quantity of [2,10,20]) {
    const base=await request('quote',{...basePart,quantity,toolpath})
    const a=await request('quote',{...part,quantity,toolpath})
    const b=await request('quote',{...part,quantity,toolpath,recoveryRules:rules})
    assert.deepEqual(await request('quote',{...b.part,toolpath}),b)
    if (quantity===10) {
      assert.deepEqual(a,before)
      assert.deepEqual(b,quote)
    }
    assert.deepEqual([base.cost.total,a.cost.total,b.cost.total],reference[quantity])
    report.batches.push({quantity,noRecovery:base.cost,before:verify(a,base,false),after:verify(b,base,true)})
    const compare=k=>a.cost[k].toFixed(2)+' → '+b.cost[k].toFixed(2)+' 元'
    console.log(quantity+' 件，回收抵扣 '+compare('recovery')+'，净材料费 '+compare('material')+'，整批未税 '+compare('total'))
  }
  const defect=async p=>(await request('calibrate-defect',{part:p,toolpath,...production})).quote
  const base=await defect(basePart)
  const a=await defect(part)
  const b=await defect(quote.part)
  const reverse=await request('calibrate-recovery',{part:a.part,toolpath,...record})
  assert.deepEqual(reverse.quote,b)
  assert.deepEqual([base.cost.total,a.cost.total,b.cost.total],[1093.2,1059.84,1055.70])
  report.combined={production,noRecovery:base.cost,before:verify(a,base,false),after:verify(b,base,true)}
  console.log('另行校准报废率至 4% 后两种录入顺序一致，10 件抵扣 31.25 元，未税 1055.70 元')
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
  console.error(error instanceof assert.AssertionError ? error.message : '回收校准复核失败，请检查参数、源文件和本机服务')
  process.exitCode=1
})
