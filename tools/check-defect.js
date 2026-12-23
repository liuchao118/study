'use strict'

// 默认使用千问识图与编程记录。仅 --live --reprogram 会重新把示例图交给千问。
const assert = require('node:assert/strict')
const {readFileSync,writeFileSync} = require('node:fs')
const {parseArgs} = require('node:util')
const {resolve} = require('node:path')
const {sample} = require('../server/workflow')
const {calculateQuote} = require('../server/pricing')
const {calibrateDefect} = require('../server/defect')

const read = path => JSON.parse(readFileSync(path,'utf8'))
const plan = {mode:'auto'}
const record = {producedCount:100,scrapCount:4,reworkCount:8,reworkMin:60,reworkCost:40,costBasis:'extra'}
const reference = {2:[375.14,381.04],10:[1063.70,1093.20],20:[2003.05,2062.03]}

async function post(route,body) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    signal:AbortSignal.timeout(route==='program'?190000:10000)})
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,body) {
  if (route==='calibrate-defect') return calibrateDefect(body)
  assert.equal(route,'quote')
  return calculateQuote(body,body.toolpath)
}
// 校验同图重新编程的数值结果，排除工序名与模型说明文字。
function numerical({toolpath,part,time,cost,stock,programming,defectCost,logisticsCost,inspectionCost,machineCost,wearCost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin})=>
    ({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin}))
  return {part,operations,time,cost,stock,programming,defectCost,logisticsCost,inspectionCost,machineCost,wearCost}
}
function verify(q,base,calibrated) {
  const {part,defectCost:d,cost} = q
  assert.deepEqual(part.defect,plan)
  assert.equal(d.source,calibrated?'actual':'budget')
  assert.equal(d.samples,Number(calibrated))
  assert.equal(d.complexity,'medium')
  assert.equal(d.operationCount,13)
  assert.deepEqual(d.operations,{faceRough:2,faceFinish:2,profileRough:1,profileFinish:1,drill:2,counterbore:1,bore:2,chamfer:2})
  for (const k of ['time','stock','toolpath','programming','machineCost','wearCost','inspectionCost','logisticsCost']) {
    assert.deepEqual(q[k],base[k],'报废返工校准改变了 '+k)
  }
  // 独立复算。样图的工序权重合计 15，材料、复杂度和精度系数均为 1。
  const n=part.quantity
  const bad=calibrated ? 4 : 0.5+0.1*15
  const repaired=calibrated ? 8 : 1+0.2*15
  const good=100-bad
  const minutes=calibrated ? 60 : repaired*(4+0.2*15)
  const extra=calibrated ? 40 : 0
  assert.deepEqual([d.firstPassPct,d.yieldPct,d.scrapPct,d.reworkPct],[good-repaired,good,bad,repaired])
  const {material,machining,finish,wear,inspection,packaging,freight}=base.cost
  const cycle=base.toolpath.operations.reduce((min,row)=>min+row.lengthMm/row.feedMmMin+row.auxSec/60,base.time.handlingMin)
  const unit=(material+wear)/n + cycle*120/60
  for (const [name,value] of Object.entries({scrapUnitCost:unit,expectedScrap:n*bad/good,expectedRework:n*repaired/good,
    scrapMin:cycle*n*bad/good,reworkMin:minutes*n/good,billableReworkMin:minutes*n/good})) {
    assert.ok(Math.abs(d[name]-value)<1e-7,name+' 复核失败')
  }
  const scrap=Math.round(100*unit*n*bad/good)
  const rework=Math.round(100*n*(minutes*120/60+extra)/good)
  const subtotal=[material,machining,finish,wear,inspection,packaging,freight].reduce((s,x)=>s+Math.round(100*x),scrap+rework)
  const markup=Math.round(subtotal*0.2)
  const total=subtotal+markup
  assert.deepEqual(cost,{material,machining,finish,wear,inspection,packaging,freight,scrap:scrap/100,rework:rework/100,
    subtotal:subtotal/100,markup:markup/100,total:total/100,unit:Math.round(total/n)/100})
  assert.equal(cost.total,reference[n][Number(calibrated)])
  return {defectCost:d,cost}
}
async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/defect-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-defect.js --live [--reprogram] --out /tmp/defect.json 或 --replay docs/defect.json')
  }
  const data = read(source)
  assert.deepEqual(data.analyze.fields,sample,'示例图识图参数不符')
  const original = data.runs.find(r=>r.program?.source==='qwen' && r.check?.issues?.length===0)?.program.quote
  assert.equal(original?.toolpath?.operations.length,13)
  const {toolpath} = original
  const basePart = {...original.part,machineType:'vmc',wearRules:[],
    inspection:{items:['appearance','dimensions'],samplePct:20,ratePerHour:90,mode:'auto'},
    logistics:{method:'carton',distanceKm:300,ratePerKgKm:0.01,mode:'auto'}}
  const part = {...basePart,defect:plan}
  const request = live ? post : local
  const before = await request('quote',{...part,toolpath})
  const {beforeQuote,quote,rules,measurement,warnings} = await request('calibrate-defect',{
    part:before.part,toolpath,rules:[],...record
  })
  assert.deepEqual(before,beforeQuote)
  assert.equal(rules.length,1)
  for(const [name,value] of Object.entries(record)) assert.equal(measurement[name],value)
  assert.equal(measurement.yieldPct,96)
  assert.equal(measurement.firstPassPct,88)
  assert.deepEqual(quote.toolpath,toolpath)
  const report = {note:'千问法兰安装板示例图。投入和损失记录为模拟数据，未使用实际生产工单。',plan,record,rules,measurement,warnings,batches:[]}
  for (const quantity of [2,10,20]) {
    const base = await request('quote',{...basePart,quantity,toolpath})
    const a = await request('quote',{...part,quantity,toolpath})
    const b = await request('quote',{...part,quantity,toolpath,defectRules:rules})
    assert.deepEqual(await request('quote',{...b.part,toolpath}),b)
    if (quantity===10) {
      assert.deepEqual(a,before)
      assert.deepEqual(b,quote)
      assert.equal(base.cost.total,1041.16)
    }
    report.batches.push({quantity,before:verify(a,base,false),after:verify(b,base,true)})
    const compare = key=>a.cost[key].toFixed(2)+' → '+b.cost[key].toFixed(2)+' 元'
    console.log(quantity+' 件，补做费 '+compare('scrap')+'，返工费 '+compare('rework')+'，整批未税 '+compare('total'))
  }
  const saved = replay && read(replay)
  if (reprogram) {
    const image = 'data:image/png;base64,'+readFileSync(resolve(__dirname,'../src/static/sample.png')).toString('base64')
    const fresh = await post('program',{part:quote.part,image})
    assert.equal(fresh.source,'qwen')
    assert.ok(fresh.quote?.toolpath,'千问未生成有效刀路')
    assert.deepEqual(calculateQuote(fresh.quote.part,fresh.quote.toolpath),fresh.quote)
    report.reprogram = {source:fresh.source,quote:numerical(fresh.quote)}
  } else if (saved?.reprogram) report.reprogram = saved.reprogram
  if (report.reprogram) {
    assert.deepEqual(report.reprogram,{source:'qwen',quote:numerical(quote)},'附图重编程数值结果与校准报价不符')
    console.log('校准后千问重新附图编程报价一致，共 13 道工步')
  }
  if (live) writeFileSync(out,JSON.stringify(report,null,2)+'\n',{mode:0o600})
  else assert.deepEqual(saved,report,'离线复算与保存记录不同')
  console.log(report.note+' 加工工时、机时费率、刀具、材料、表面处理、质检、包装与运费复核通过。')
}
main().catch(error=>{
  console.error(error instanceof assert.AssertionError ? error.message : '报废返工复核失败，请检查命令参数、源文件和本机服务')
  process.exitCode=1
})
