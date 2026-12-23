'use strict'

// --live 默认只访问本机校准和报价服务。--reprogram 另将内置样图提交给千问。
// --replay 只读本地记录，重新执行两次校准和各批量报价。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')
const { calibrateFinish } = require('../server/finish')

const read = file => JSON.parse(readFileSync(file,'utf8'))
const close = (a,b,name) => assert.ok(Number.isFinite(a) && Math.abs(a-b)<1e-7,name+'复核失败')
const areaCm2 = 2 * (120*80 + 120*24 + 80*24) / 100
const areaBill = {pieces:10,actualCost:115.20,basis:'auto'}
const minimumBill = {pieces:2,actualCost:75,basis:'auto'}
const originalRates = {pricePerDm2:3,minimum:60,areaSamples:0,minimumSamples:0}
const areaRates = {...originalRates,pricePerDm2:4,areaSamples:1}
const finalRates = {...areaRates,minimum:75,minimumSamples:1}

async function post(route,data) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
    redirect:'error',signal:AbortSignal.timeout(route==='program'?190000:10000)
  })
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,data) {
  if (route==='calibrate-finish') return calibrateFinish(data)
  assert.equal(route,'quote')
  return calculateQuote(data,data.toolpath)
}

// 仅保留数值和结构化工序，排除图纸、模型自由文本、程序草稿及请求信息。
function numericalQuote({part,stock,programming,toolpath,time,finishCost,cost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,lengthMm,feedMmMin,
    toolChangeSec,rapidSec,auxSec,cutMin,totalMin}) =>
    ({kind,setup,geometry,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin,totalMin}))
  return {part,stock,programming,operations,time,finishCost,cost}
}

function verifyBill(result,before,bill,billedBy,estimatedCost) {
  const {beforeQuote,quote,rules,measurement:m} = result
  assert.deepEqual(beforeQuote,before,'预览改写了当前报价')
  assert.deepEqual(quote.toolpath,before.toolpath,'表处校准影响了刀路')
  assert.deepEqual(quote.time,before.time,'表处校准影响了工时')
  assert.deepEqual(rules,[quote.part.finishRule],'应只更新 6061 阳极氧化规则')
  assert.equal(m.billedBy,billedBy,'本批自动计费方式有误')
  assert.equal(m.samples,1,'单价与最低收费应独立累计')
  assert.equal(m.pieces,bill.pieces)
  close(m.areaDm2,areaCm2/100,'送外协单件面积')
  close(m.totalAreaDm2,areaCm2*bill.pieces/100,'送外协合计面积')
  close(m.actualCost,bill.actualCost,'实付外协费用')
  close(m.estimatedCost,estimatedCost,'送外协件数对应的原估价')
}

function totals(q,baseline,quantity,rates) {
  const {part,stock,programming,operations,time,cost,finishCost} = numericalQuote(q)
  const {finishRule,...fields} = part
  assert.deepEqual(fields,{...baseline.part,quantity},'表处校准改变了其他零件参数')
  assert.deepEqual(stock,baseline.stock,'表处校准影响了材料用量')
  assert.deepEqual(programming,baseline.programming,'表处校准影响了编程工时')
  assert.deepEqual(operations,baseline.operations,'几何、刀路、进给、切削或辅助时间发生变化')
  assert.deepEqual(time,{...baseline.time,totalMin:time.totalMin},'单件节拍或整批固定工时发生变化')
  const areaFee = areaCm2*quantity*rates.pricePerDm2 // 1 cm² × 1 元/dm² = 1 分
  const finish = Math.max(areaFee,rates.minimum*100)
  const billedBy = finish>areaFee ? 'minimum' : 'area'
  const detail = {...rates,areaDm2:areaCm2/100,totalAreaDm2:areaCm2*quantity/100,areaFee:areaFee/100,billedBy}
  if (rates.areaSamples) assert.ok(finishRule && finishCost,'缺少校准规则或计价依据')
  if (finishCost) {
    for (const [k,v] of Object.entries(detail)) {
      if (typeof v==='number') close(finishCost[k],v,k)
      else assert.equal(finishCost[k],v,'报价计费方式有误')
    }
  }
  const kg = 124*84*28*2.7/1e6
  close(stock.weightKg,kg,'理论毛重')
  const handlingMin = Math.round((0.5+0.9*2+0.04*kg)*1e4)/1e4
  const cycleMin = operations.reduce((sum,o)=>sum+o.lengthMm/o.feedMmMin+o.auxSec/60,handlingMin)
  const totalMin = 27.8+24+quantity*cycleMin
  close(time.cycleMin,cycleMin,'单件节拍')
  close(time.totalMin,totalMin,'整批工时')
  const material = Math.round(kg*28*quantity*100)
  const machining = Math.round(totalMin*120*100/60)
  const subtotal = material+machining+finish
  const markup = Math.round(subtotal*0.2)
  const total = subtotal+markup
  assert.deepEqual(cost,{material:material/100,machining:machining/100,finish:finish/100,
    subtotal:subtotal/100,markup:markup/100,total:total/100,unit:Math.round(total/quantity)/100},
  '分项费用与独立复算不符')
  return {quantity,...detail,totalMin:time.totalMin,cost}
}

async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/finish-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-finish.js --live [--reprogram] --out /tmp/finish.json 或 --replay docs/finish.json')
  }
  const run = read(source).runs?.find(r=>r.program?.source==='qwen' && r.program.quote &&
    r.check?.issues?.length===0 && !r.requestError)
  assert.ok(run,'需要通过几何和报价核验的千问样图记录')
  const original = run.program.quote
  const baseline = numericalQuote(original)
  assert.equal(baseline.operations.length,13)
  assert.deepEqual(original.part,{...sample,allowance:2,pricePerKg:28,ratePerHour:120,markupPct:20},'样图参数不符')
  const request = live ? post : local
  const first = await request('calibrate-finish',{part:original.part,toolpath:original.toolpath,rules:[],...areaBill})
  verifyBill(first,original,areaBill,'area',86.40)
  const second = await request('calibrate-finish',{part:first.quote.part,toolpath:first.quote.toolpath,
    rules:first.rules,...minimumBill})
  verifyBill(second,first.quote,minimumBill,'minimum',60)
  const after = second.quote
  const compare = async quantity => {
    async function price(q,rates) {
      const snapshot = await request('quote',{...q.part,quantity,toolpath:q.toolpath})
      if (quantity===q.part.quantity) assert.deepEqual(snapshot,q,'历史报价复算不一致')
      return totals(snapshot,baseline,quantity,rates)
    }
    return {before:await price(original,originalRates),afterArea:await price(first.quote,areaRates),
      after:await price(after,finalRates)}
  }
  const report = {
    note:'千问法兰安装板示例图。使用模拟外协费用，10 件按面积收取 115.20 元，2 件按整批最低收费收取 75 元，未使用真实账单。',
    area:{...areaBill,measurement:first.measurement},minimum:{...minimumBill,measurement:second.measurement},
    rules:second.rules,...(await compare(10)),smallBatch:await compare(2),largeBatch:await compare(20)
  }
  assert.deepEqual(report.smallBatch.before.cost,report.smallBatch.afterArea.cost,'调单价时误改了小批最低收费')
  assert.deepEqual(report.afterArea.cost,report.after.cost,'调最低收费时误改了大批单价')
  const saved = replay && read(replay)
  if (reprogram || saved?.reprogram) {
    if (reprogram) {
      const image = 'data:image/png;base64,'+readFileSync(resolve(__dirname,'../src/static/sample.png')).toString('base64')
      const fresh = await post('program',{part:after.part,image})
      assert.equal(fresh.source,'qwen')
      assert.ok(fresh.quote?.toolpath,'未生成有效刀路')
      assert.deepEqual(calculateQuote(fresh.quote.part,fresh.quote.toolpath),fresh.quote,'新刀路复算不符')
      assert.deepEqual(totals(fresh.quote,baseline,10,finalRates),report.after)
      report.reprogram = {source:fresh.source,quote:numericalQuote(fresh.quote)}
    } else report.reprogram = saved.reprogram
    assert.equal(report.reprogram.source,'qwen')
    assert.deepEqual(report.reprogram.quote,numericalQuote(after),'附图编程与原刀路校准结果不一致')
    console.log('校准后千问附图编程复核通过，共 13 道工序，未税 '+after.cost.total.toFixed(2)+' 元')
  }
  if (live) writeFileSync(out,JSON.stringify(report,null,2)+'\n',{mode:0o600})
  else assert.deepEqual(saved,report,'离线复核与记录不一致')
  console.log(report.note)
  for (const {before,after} of [report.smallBatch,report,report.largeBatch]) {
    console.log(before.quantity+' 件，表处费 '+before.cost.finish.toFixed(2)+' → '+after.cost.finish.toFixed(2)+
      ' 元，整批未税 '+before.cost.total.toFixed(2)+' → '+after.cost.total.toFixed(2)+' 元')
  }
  console.log('面积单价、整批最低收费、各批量分项费用、工时及快照复核通过')
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : '表处复核失败，请检查命令参数、源文件和本机服务')
  process.exitCode = 1
})
