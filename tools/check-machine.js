'use strict'

// --live 调用本机报价和机时校准接口。只有另传 --reprogram 时才会把示例图交给千问。
// --replay 离线复算三种批量，并核对记录中保存的重编程结果。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')
const { calibrateMachine } = require('../server/machine')

const read = path => JSON.parse(readFileSync(path,'utf8'))
const near = (a,b,label) => assert.ok(Number.isFinite(a) && Math.abs(a-b)<1e-7,label+'复核失败')
const budget = {depreciation:6000,labor:9000,electricity:3000,maintenance:1200,effectiveHours:160}
const record = {actualHours:180,effectiveHours:160,
  actualCosts:{depreciation:7200,labor:9600,electricity:3600,maintenance:1200}}
const rule = {machineType:'vmc',samples:1,actualHours:180,effectiveHours:160,
  actualCost:21600,actualCosts:{...record.actualCosts,unallocated:0}}
const reference = {
  2:[175.06,196.94,350.11,376.37],
  10:[460.89,518.50,996.92,1066.06],
  20:[818.17,920.45,1869.49,1992.23]
}

async function post(route,data) {
  const response = await fetch('http://127.0.0.1:8787/api/'+route,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
    redirect:'error',signal:AbortSignal.timeout(route==='program'?190000:10000)
  })
  assert.ok(response.ok,route+' 接口失败，HTTP '+response.status)
  return response.json()
}
function local(route,data) {
  if (route==='calibrate-machine') return calibrateMachine(data)
  assert.equal(route,'quote')
  return calculateQuote(data,data.toolpath)
}

// 重编程只核对计价依据、选刀和几何工步。图纸、伪 NC 和模型的描述文字无需写入报告。
function numericalQuote({part,stock,programming,toolpath,time,machineCost,wearCost,cost}) {
  const operations = toolpath.operations.map(({kind,setup,geometry,match,lengthMm,feedMmMin,
    toolChangeSec,rapidSec,auxSec,cutMin,totalMin}) =>
    ({kind,setup,geometry,match,lengthMm,feedMmMin,toolChangeSec,rapidSec,auxSec,cutMin,totalMin}))
  return {part,stock,programming,operations,time,machineCost,wearCost,cost}
}

function totals(q,baseline,quantity,calibrated) {
  const {part,stock,programming,operations,time,cost,machineCost:m,wearCost} = numericalQuote(q)
  const rate = calibrated ? 135 : 120
  assert.deepEqual(part,{...baseline.part,quantity,wearRules:[],machineType:'vmc',machineMode:'auto',
    machineBudget:budget,ratePerHour:rate,...(calibrated?{machineRule:rule}:{})},'零件参数或机床快照不符')
  assert.equal(m.machineType,'vmc')
  assert.equal(m.source,calibrated?'actual':'budget')
  assert.deepEqual(m.budget,budget)
  assert.equal(m.budgetCost,19200)
  assert.equal(m.budgetRate,120)
  assert.equal(m.samples,calibrated?1:0)
  assert.equal(m.ratePerHour,rate)
  if (calibrated) {
    for (const [key,value] of Object.entries(rule)) assert.deepEqual(m[key],value,'实测明细不符 '+key)
    assert.equal(m.actualCost/m.effectiveHours,rate)
  }
  assert.deepEqual(stock,baseline.stock,'机时校准改变了毛坯用量')
  assert.deepEqual(programming,baseline.programming,'机时校准改变了编程工时')
  assert.deepEqual(operations,baseline.operations,'刀路、选刀、进给或辅助时间改变')
  assert.deepEqual(time,{...baseline.time,totalMin:time.totalMin},'固定工时或单件工时改变')

  // 用工步长度、进给、辅助秒数及原始尺寸独立核算各项费用，最后按整批取到分。
  const kg = 124*84*28*2.7/1e6
  const handlingMin = Math.round((0.5+0.9*2+0.04*kg)*1e4)/1e4
  const cycleMin = operations.reduce((sum,o)=>sum+o.lengthMm/o.feedMmMin+o.auxSec/60,handlingMin)
  const minutes = 27.8+24+quantity*cycleMin
  near(time.totalMin,minutes,'整批计价工时')
  const machining = Math.round(minutes*rate*100/60)
  const material = Math.round(kg*28*quantity*100)
  const finish = Math.max(288*3*quantity,6000)
  assert.equal(wearCost.groups.length,8)
  const steps = wearCost.groups.flatMap(g=>g.operationNumbers).sort((a,b)=>a-b)
  assert.deepEqual(steps,operations.map((_,i)=>i+1),'各组刀具应完整且不重复覆盖全部工步')
  const wear = Math.round(100*wearCost.groups.reduce((sum,g)=>{
    const cutMin = quantity*g.operationNumbers.reduce((n,i)=>{
      const op = operations[i-1]
      return n+op.lengthMm/op.feedMmMin
    },0)
    near(g.cutMin,cutMin,'刀具净切削时间')
    near(g.consumption,cutMin/g.lifeMin,'刀具折算用量')
    return sum+cutMin/g.lifeMin*g.unitPrice
  },0))
  const subtotal = material+machining+finish+wear
  const markup = Math.round(subtotal*0.2)
  const total = subtotal+markup
  assert.deepEqual(cost,{material:material/100,machining:machining/100,finish:finish/100,wear:wear/100,
    subtotal:subtotal/100,markup:markup/100,total:total/100,unit:Math.round(total/quantity)/100},
  '整批分项、未税价或单件均价与独立复算不符')
  return {quantity,totalMin:time.totalMin,machineCost:m,cost}
}

async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/machine-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source)===resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-machine.js --live [--reprogram] --out /tmp/machine.json 或 --replay docs/machine.json')
  }
  const sourceData = read(source)
  const run = sourceData.runs?.find(r=>r.program?.source==='qwen' && r.program.quote &&
    r.check?.issues?.length===0 && !r.requestError)
  assert.ok(run,'需要通过几何与报价核验的千问样图记录')
  assert.deepEqual(sourceData.analyze.fields,sample,'千问识图参数不符')
  const original = run.program.quote
  const baseline = numericalQuote(original)
  assert.equal(baseline.operations.length,13)
  assert.deepEqual(original.part,{...sample,allowance:2,pricePerKg:28,ratePerHour:120,markupPct:20},'样图参数不符')
  const request = live ? post : local
  const before = await request('quote',{...original.part,machineType:'vmc',wearRules:[],toolpath:original.toolpath})
  const {beforeQuote,quote:after,rules,measurement} = await request('calibrate-machine',{
    part:before.part,toolpath:before.toolpath,rules:[],...record
  })
  assert.deepEqual(beforeQuote,before,'预览改写了原报价')
  assert.deepEqual(rules,[rule],'只应生成一条立式加工中心的记录')
  assert.deepEqual(after.toolpath,original.toolpath,'机时校准改变了原刀路')
  assert.deepEqual(after.time,original.time,'机时校准改变了原工时')
  for (const [k,v] of Object.entries(record)) assert.deepEqual(measurement[k],v)
  assert.equal(measurement.estimatedCost,19200)
  assert.equal(measurement.actualCost,21600)
  assert.equal(measurement.ratePerHour,135)
  async function compare(quantity) {
    const snapshot = q=>request('quote',{...q.part,quantity,toolpath:q.toolpath})
    const a = await snapshot(before)
    const b = await snapshot(after)
    if (quantity===original.part.quantity) {
      assert.deepEqual(a,before,'校准前报价复算不一致')
      assert.deepEqual(b,after,'校准后报价复算不一致')
    }
    assert.deepEqual(a.wearCost,b.wearCost,'校准改变了刀具消耗或计价参数')
    assert.deepEqual(a.time,b.time,'校准改变了整批加工工时')
    assert.deepEqual([a.cost.machining,b.cost.machining,a.cost.total,b.cost.total],reference[quantity])
    return {before:totals(a,baseline,quantity,false),after:totals(b,baseline,quantity,true)}
  }
  const report = {
    note:'千问法兰安装板示例图。立式加工中心模拟运行 180 小时，有效 160 小时，四项费用共 21600 元。未使用真实工厂账单。',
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
    console.log(before.quantity+' 件，加工费 '+before.cost.machining.toFixed(2)+' → '+after.cost.machining.toFixed(2)+
      ' 元，整批未税 '+before.cost.total.toFixed(2)+' → '+after.cost.total.toFixed(2)+' 元')
  }
  console.log('机时费率 120 → 135 元/小时，工艺、工时、材料、刀具、表面处理及分项报价复核通过')
}

main().catch(error=>{
  console.error(error instanceof assert.AssertionError ? error.message : '机时复核失败，请检查命令参数、源文件和本机服务')
  process.exitCode = 1
})
