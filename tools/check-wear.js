'use strict'

// --live 只提交给本机报价服务。加 --reprogram 后另将内置示例图交给千问编程。
// --replay 离线核对报价、模拟消耗记录及已保存的附图编程结果。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')
const { calibrateWear } = require('../server/wear')

const read = file => JSON.parse(readFileSync(file,'utf8'))
const near = (a,b,label) => assert.ok(Number.isFinite(a) && Math.abs(a-b)<1e-7,label+'复核失败')
const record = {toolType:'faceMill',diameterMm:40,pieces:10,actualConsumption:0.3,actualCost:42}
const rule = {material:'al6061',toolType:'faceMill',diameterMm:40,samples:1,
  cutMin:50.84,actualConsumption:0.3,actualCost:42}
// 本张图的刀具、刀径、工步、初始寿命和单价，独立于后端的选刀与核算函数。
const cuttingTools = [
  ['faceMill',40,[1,2,11,12],240,120],['endMill',12,[3,4],180,90],
  ['chamfer',10,[5,13],240,60],['drill',9,[6],150,40.5],
  ['counterbore',16,[7],180,90],['drill',42,[8],150,189],
  ['bore',54,[9],240,108],['bore',64,[10],240,128]
]

async function post(route,data) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
    redirect:'error',signal:AbortSignal.timeout(route==='program'?190000:10000)
  })
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,data) {
  if (route==='calibrate-wear') return calibrateWear(data)
  assert.equal(route,'quote')
  return calculateQuote(data,data.toolpath)
}

// 不保存图纸、模型自由文本或程序草稿。重编程按结构化工序、净切削和各组费用比较。
function numericalQuote({part,stock,programming,toolpath,time,wearCost,cost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,lengthMm,feedMmMin,
    toolChangeSec,rapidSec,auxSec,cutMin,totalMin}) =>
    ({kind,setup,geometry,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin,totalMin}))
  return {part,stock,programming,operations,time,wearCost,cost}
}

function checkTools(detail,operations,quantity,calibrated) {
  assert.equal(detail.estimated,false)
  assert.equal(detail.groups.length,cuttingTools.length)
  let usage=0, amount=0, totalMin=0
  for (const [type,diameter,steps,life,price] of cuttingTools) {
    const g = detail.groups.find(r=>r.toolType===type && r.diameterMm===diameter)
    assert.ok(g,'未命中 '+type+' Ø'+diameter)
    assert.equal(g.material,'al6061')
    assert.deepEqual(g.operationNumbers,steps,'同规格刀具分组错误')
    const changed = calibrated && type==='faceMill'
    assert.equal(g.samples,changed?1:0)
    const lifeMin = changed ? rule.cutMin/record.actualConsumption : life
    const unitPrice = changed ? record.actualCost/record.actualConsumption : price
    const perPiece = steps.reduce((sum,i)=>{
      const op = operations[i-1]
      return sum+op.lengthMm/op.feedMmMin
    },0)
    const cutMin = perPiece*quantity
    const consumption = cutMin/lifeMin
    near(g.cutMinPerPiece,perPiece,'单件净切削时间')
    near(g.cutMin,cutMin,'批次净切削时间')
    near(g.lifeMin,lifeMin,'刀具寿命')
    near(g.unitPrice,unitPrice,'刀具单价')
    near(g.consumption,consumption,'折算消耗量')
    assert.equal(g.cost,Math.round(consumption*unitPrice*100)/100,'分组费用有误')
    totalMin+=cutMin
    usage+=consumption
    amount+=consumption*unitPrice
  }
  near(detail.cutMin,totalMin,'整批净切削时间')
  near(detail.consumption,usage,'整批刀具消耗量')
  return Math.round(amount*100)
}

function totals(q,baseline,quantity,calibrated) {
  const {part,stock,programming,operations,time,cost,wearCost} = numericalQuote(q)
  assert.deepEqual(part,{...baseline.part,quantity,wearRules:calibrated?[rule]:[]},'刀具规则或零件参数不符')
  assert.deepEqual(stock,baseline.stock,'校准影响了材料用量')
  assert.deepEqual(programming,baseline.programming,'校准影响了编程工时')
  assert.deepEqual(operations,baseline.operations,'刀路、进给、切削或辅助时间发生变化')
  assert.deepEqual(time,{...baseline.time,totalMin:time.totalMin},'各项固定时间或单件节拍改变')
  const kg = 124*84*28*2.7/1e6
  const handlingMin = Math.round((0.5+0.9*2+0.04*kg)*1e4)/1e4
  const cycleMin = operations.reduce((sum,o)=>sum+o.lengthMm/o.feedMmMin+o.auxSec/60,handlingMin)
  const totalMin = 27.8+24+quantity*cycleMin
  near(time.totalMin,totalMin,'整批工时')
  const wear = checkTools(wearCost,operations,quantity,calibrated)
  const material = Math.round(kg*28*quantity*100)
  const machining = Math.round(totalMin*120*100/60)
  const finish = Math.max(288*3*quantity,6000)
  const subtotal = material+machining+finish+wear
  const markup = Math.round(subtotal*0.2)
  const total = subtotal+markup
  assert.deepEqual(cost,{material:material/100,machining:machining/100,finish:finish/100,wear:wear/100,
    subtotal:subtotal/100,markup:markup/100,total:total/100,unit:Math.round(total/quantity)/100},
  '分项费用、整批未税报价或单价与独立复算不符')
  return {quantity,totalMin:time.totalMin,wearCost,cost}
}

async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/wear-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-wear.js --live [--reprogram] --out /tmp/wear.json 或 --replay docs/wear.json')
  }
  const run = read(source).runs?.find(r=>r.program?.source==='qwen' && r.program.quote &&
    r.check?.issues?.length===0 && !r.requestError)
  assert.ok(run,'需要通过几何与报价核验的千问样图记录')
  const original = run.program.quote
  const baseline = numericalQuote(original)
  assert.equal(baseline.operations.length,13)
  assert.deepEqual(original.part,{...sample,allowance:2,pricePerKg:28,ratePerHour:120,markupPct:20},'样图参数不符')
  const request = live ? post : local
  const before = await request('quote',{...original.part,wearRules:[],toolpath:original.toolpath})
  const {beforeQuote,quote:after,rules,measurement} = await request('calibrate-wear',{
    part:before.part,toolpath:before.toolpath,rules:[],...record
  })
  assert.deepEqual(beforeQuote,before,'预览改写了原报价')
  assert.deepEqual(rules,[rule],'仅应更新 6061 面铣刀 Ø40 的实测规则')
  assert.deepEqual(after.toolpath,original.toolpath,'刀耗校准改变了原刀路')
  assert.deepEqual(after.time,original.time,'刀耗校准改变了原工时')
  for (const [key,value] of Object.entries(record)) assert.equal(measurement[key],value)
  assert.equal(measurement.actualCutMin,undefined)
  near(measurement.cutMin,50.84,'实测件数对应的切削分钟')
  near(measurement.estimatedConsumption,50.84/240,'面铣刀原估算消耗量')
  assert.equal(measurement.estimatedCost,25.42)
  assert.deepEqual([before.cost.wear,after.cost.wear,before.cost.total,after.cost.total],[62.99,79.57,996.92,1016.82])
  async function compare(quantity) {
    async function price(q,calibrated) {
      const snapshot = await request('quote',{...q.part,quantity,toolpath:q.toolpath})
      if (quantity===q.part.quantity) assert.deepEqual(snapshot,q,'历史报价复算不一致')
      return totals(snapshot,baseline,quantity,calibrated)
    }
    return {before:await price(before,false),after:await price(after,true)}
  }
  const report = {
    note:'千问法兰安装板示例图。模拟 10 件使用 Ø40 面铣刀 0.3 把，共 42 元。净切削时间按刀路计算，未使用真实刀耗记录。',
    record,measurement,rules,...(await compare(10)),smallBatch:await compare(2),largeBatch:await compare(20)
  }
  const saved = replay && read(replay)
  if (reprogram || saved?.reprogram) {
    if (reprogram) {
      const image = 'data:image/png;base64,'+readFileSync(resolve(__dirname,'../src/static/sample.png')).toString('base64')
      const fresh = await post('program',{part:after.part,image})
      assert.equal(fresh.source,'qwen')
      assert.ok(fresh.quote?.toolpath,'未生成有效刀路')
      assert.deepEqual(calculateQuote(fresh.quote.part,fresh.quote.toolpath),fresh.quote,'新刀路复算不符')
      assert.deepEqual(totals(fresh.quote,baseline,10,true),report.after)
      report.reprogram = {source:fresh.source,quote:numericalQuote(fresh.quote)}
    } else report.reprogram = saved.reprogram
    assert.equal(report.reprogram.source,'qwen')
    assert.deepEqual(report.reprogram.quote,numericalQuote(after),'千问重新附图编程与原刀路校准结果不一致')
    console.log('校准后千问附图编程复核通过，共 13 道工序，未税 '+after.cost.total.toFixed(2)+' 元')
  }
  if (live) writeFileSync(out,JSON.stringify(report,null,2)+'\n',{mode:0o600})
  else assert.deepEqual(saved,report,'离线复核与记录不一致')
  console.log(report.note)
  for (const {before,after} of [report.smallBatch,report,report.largeBatch]) {
    console.log(before.quantity+' 件，刀具费 '+before.cost.wear.toFixed(2)+' → '+after.cost.wear.toFixed(2)+
      ' 元，整批未税 '+before.cost.total.toFixed(2)+' → '+after.cost.total.toFixed(2)+' 元')
  }
  console.log('8 组刀具、净切削时间、寿命、单价、消耗量、分项报价及快照复核通过')
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : '刀具损耗复核失败，请检查命令参数、源文件和本机服务')
  process.exitCode = 1
})
