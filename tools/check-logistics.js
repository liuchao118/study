'use strict'

// 默认使用千问识图与编程记录。仅 --live --reprogram 会重新把示例图交给千问。
const assert = require('node:assert/strict')
const {readFileSync,writeFileSync} = require('node:fs')
const {parseArgs} = require('node:util')
const {resolve} = require('node:path')
const {sample} = require('../server/workflow')
const {calculateQuote} = require('../server/pricing')
const {calibrateLogistics} = require('../server/logistics')

const read = path => JSON.parse(readFileSync(path,'utf8'))
const plan = {method:'carton',distanceKm:300,ratePerKgKm:0.01,mode:'auto'}
const record = {actualPackaging:18,actualFreight:24}
const reference = {2:[370.63,376.73],10:[1041.16,1056.32],20:[1957.96,1988.29]}

async function post(route,body) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    signal:AbortSignal.timeout(route==='program'?190000:10000)})
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,body) {
  if (route==='calibrate-logistics') return calibrateLogistics(body)
  assert.equal(route,'quote')
  return calculateQuote(body,body.toolpath)
}
// 校验同图重新编程的数值结果，排除工序名与模型说明文字。
function numerical({toolpath,part,time,cost,stock,programming,logisticsCost,inspectionCost,machineCost,wearCost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin})=>
    ({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin}))
  return {part,operations,time,cost,stock,programming,logisticsCost,inspectionCost,machineCost,wearCost}
}
function verify(q,base,calibrated) {
  const {part,logisticsCost:d,cost} = q
  assert.deepEqual(part.logistics,plan)
  assert.equal(d.method,'carton')
  assert.equal(d.source,calibrated?'actual':'budget')
  assert.equal(d.packagingSamples,Number(calibrated))
  assert.equal(d.freightSamples,Number(calibrated))
  for (const k of ['time','stock','toolpath','programming','machineCost','wearCost','inspectionCost']) {
    assert.deepEqual(q[k],base[k],'费用校准改变了 '+k)
  }

  // 300 × 200 × 140 纸箱，六种摆放方向最多 2 × 2 × 4 件，按承重最多 25 件。
  const n = part.quantity
  const count = Math.ceil(n/16)
  const area = n*2*(120*80+120*24+80*24)/1e6
  const net = n*120*80*24*0.76*2.7/1e6
  const tare = count*0.4+area*0.25
  const volume = count*300*200*140/6000000
  const chargeable = Math.ceil(Math.max(net+tare,volume)*10)/10
  assert.equal(d.piecesPerBox,16)
  assert.equal(d.boxCount,count)
  for (const [k,value] of Object.entries({areaM2:area,netKg:net,packagingKg:tare,grossKg:net+tare,
    volumetricKg:volume,billableKg:chargeable,kgKm:chargeable*300})) assert.ok(Math.abs(d[k]-value)<1e-7,k+' 复算不符')
  const packCents = Math.round((area*20+count*8)*100)
  assert.equal(d.basePackaging,packCents/100)
  const packaging = calibrated ? Math.round(packCents*1800/1376) : packCents
  const freight = calibrated ? Math.round(chargeable*300*2400/1560) : Math.round(chargeable*300)
  const {material,machining,finish,wear,inspection} = base.cost
  const subtotal = [material,machining,finish,wear,inspection].reduce((s,x)=>s+Math.round(100*x),packaging+freight)
  const markup = Math.round(subtotal*0.2)
  const total = subtotal+markup
  assert.deepEqual(cost,{material,machining,finish,wear,inspection,packaging:packaging/100,freight:freight/100,
    subtotal:subtotal/100,markup:markup/100,total:total/100,unit:Math.round(total/n)/100})
  assert.equal(cost.total,reference[n][Number(calibrated)])
  return {logisticsCost:d,cost}
}
async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/logistics-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-logistics.js --live [--reprogram] --out /tmp/logistics.json 或 --replay docs/logistics.json')
  }
  const data = read(source)
  assert.deepEqual(data.analyze.fields,sample,'示例图识图参数不符')
  const original = data.runs.find(r=>r.program?.source==='qwen' && r.check?.issues?.length===0)?.program.quote
  assert.equal(original?.toolpath?.operations.length,13)
  const {toolpath} = original
  const basePart = {...original.part,machineType:'vmc',wearRules:[],inspection:{items:['appearance','dimensions'],samplePct:20,ratePerHour:90,mode:'auto'}}
  const part = {...basePart,logistics:plan}
  const request = live ? post : local
  const before = await request('quote',{...part,toolpath})
  const {beforeQuote,quote,rules,measurement,warnings} = await request('calibrate-logistics',{
    part:before.part,toolpath,rules:[],...record
  })
  assert.deepEqual(before,beforeQuote)
  assert.deepEqual(rules,[
    {kind:'packaging',method:'carton',samples:1,actualCost:18,basePackaging:13.76},
    {kind:'freight',method:'carton',samples:1,actualCost:24,band:'regional',kgKm:1560}
  ])
  assert.deepEqual(quote.toolpath,toolpath)
  const report = {note:'千问法兰安装板示例图。包装方式、里程、单价与实付费用为演示数据，未使用真实物流账单。',plan,record,rules,measurement,warnings,batches:[]}
  for (const quantity of [2,10,20]) {
    const base = await request('quote',{...basePart,quantity,toolpath})
    const a = await request('quote',{...part,quantity,toolpath})
    const b = await request('quote',{...part,quantity,toolpath,logisticsRules:rules})
    assert.deepEqual(await request('quote',{...b.part,toolpath}),b)
    if (quantity===10) {
      assert.deepEqual(a,before)
      assert.deepEqual(b,quote)
      assert.equal(base.cost.total,1005.92)
    }
    report.batches.push({quantity,before:verify(a,base,false),after:verify(b,base,true)})
    const compare = key=>a.cost[key].toFixed(2)+' → '+b.cost[key].toFixed(2)+' 元'
    console.log(quantity+' 件，'+b.logisticsCost.boxCount+' 箱，计费重 '+b.logisticsCost.billableKg+' kg，包装费 '+
      compare('packaging')+'，运费 '+compare('freight')+'，整批未税 '+compare('total'))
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
  console.log(report.note+' 加工工时、机时费率、刀具、材料、表面处理及质检分项复核通过。')
}
main().catch(error=>{
  console.error(error instanceof assert.AssertionError ? error.message : '包装运输复核失败，请检查命令参数、源文件和本机服务')
  process.exitCode=1
})
