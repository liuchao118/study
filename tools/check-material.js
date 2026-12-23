'use strict'

// --live 默认只调用本机材料校准和报价接口。加 --reprogram 才会附上内置图让千问再次编程。
// --replay 仅读取本地文件并重新计算，采用和在线验证相同的断言。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')
const { calibrateMaterial } = require('../server/material')

const read = file => JSON.parse(readFileSync(file,'utf8'))
const close = (a,b,label,tolerance = 1e-7) =>
  assert.ok(Number.isFinite(a) && Math.abs(a - b) < tolerance, label + '复核失败')
const input = { pieces:5, actualWeightKg:4.2, purchaseCost:126 }
const kg = 124 * 84 * 28 * 2.7 / 1e6
const paidKg = input.actualWeightKg / input.pieces
const price = input.purchaseCost / input.actualWeightKg
const loss = (paidKg / kg - 1) * 100

async function post(route,data) {
  const response = await fetch('http://127.0.0.1:8787/api/' + route,{
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
    redirect:'error', signal:AbortSignal.timeout(route === 'program' ? 190000 : 10000)
  })
  assert.ok(response.ok, route + ' 接口失败，HTTP ' + response.status)
  return response.json()
}

function local(route,data) {
  if (route === 'calibrate-material') return calibrateMaterial(data)
  assert.equal(route,'quote')
  return calculateQuote(data,data.toolpath)
}

// 校准只影响材料采购和相应加价。附图重编程时允许工步名称和说明的措辞变化。
function totals(q,original,quantity,calibrated) {
  const {part,stock,time,cost,materialCost,toolpath} = q
  assert.equal(part.quantity,quantity)
  for (const [key,value] of Object.entries({...sample,quantity,allowance:2,ratePerHour:120,markupPct:20})) {
    assert.equal(part[key],value,'样图参数不符 ' + key)
  }
  assert.deepEqual([stock.length,stock.width,stock.height],[124,84,28])
  close(stock.weightKg,kg,'单件理论毛重')
  assert.deepEqual(stock,original.stock,'采购损耗改变了毛坯或切除体积')
  const purchaseWeightKg = (calibrated ? paidKg : kg) * quantity
  const pricePerKg = calibrated ? price : 28
  const lossPct = calibrated ? loss : 0
  if (calibrated) assert.ok(part.materialRule && materialCost,'缺少材料校准快照')
  close(materialCost?.pricePerKg ?? part.pricePerKg,pricePerKg,'采购单价')
  close(materialCost?.lossPct ?? part.lossPct ?? 0,lossPct,'损耗率',0.0001)
  close(materialCost?.purchaseWeightKg ?? stock.weightKg * quantity,purchaseWeightKg,'整批采购重量')
  if (calibrated) assert.equal(materialCost.samples,1)
  assert.deepEqual(q.programming,original.programming)
  assert.equal(toolpath.operations.length,13)
  let cutMin = 0, auxSec = 0
  for (const [i,op] of toolpath.operations.entries()) {
    const prior = original.toolpath.operations[i]
    for (const key of ['kind','setup','geometry','lengthMm','feedMmMin','auxSec','rapidSec','toolChangeSec','cutMin','totalMin']) {
      assert.deepEqual(op[key],prior[key],'第 ' + (i + 1) + ' 步有变化 ' + key)
    }
    cutMin += prior.lengthMm / prior.feedMmMin
    auxSec += prior.auxSec
  }
  const handlingMin = Math.round((0.5 + 2 * 0.9 + 0.04 * kg) * 1e4) / 1e4
  const cycleMin = cutMin + auxSec / 60 + handlingMin
  const totalMin = 27.8 + 24 + quantity * cycleMin
  close(toolpath.cutMin,cutMin,'切削时间')
  close(time.cycleMin,cycleMin,'单件节拍')
  close(time.totalMin,totalMin,'整批工时')
  assert.deepEqual(time,{...original.time,totalMin:time.totalMin},'采购校准影响了工时')
  // 按实付金额和采购件数独立复算，避免重复叠加损耗或先对单价、损耗率舍入。
  const material = Math.round((calibrated ? input.purchaseCost / input.pieces : kg * 28) * quantity * 100)
  const machining = Math.round(totalMin * 120 * 100 / 60)
  const finish = 864 * quantity
  const subtotal = material + machining + finish
  const markup = Math.round(0.2 * subtotal)
  const total = subtotal + markup
  assert.deepEqual(cost,{material:material/100,machining:machining/100,finish:finish/100,
    subtotal:subtotal/100,markup:markup/100,total:total/100,unit:Math.round(total/quantity)/100},
  '分项金额与独立核算不符')
  return {quantity,weightKg:stock.weightKg,purchaseWeightKg:materialCost?.purchaseWeightKg ?? stock.weightKg * quantity,
    pricePerKg,lossPct:materialCost?.lossPct ?? 0,cutMin:toolpath.cutMin,...time,cost}
}

async function main() {
  const {values:{live,reprogram,source,out,replay}} = parseArgs({options:{
    live:{type:'boolean'},reprogram:{type:'boolean'},source:{type:'string',default:resolve(__dirname,'../docs/material-source.json')},
    out:{type:'string'},replay:{type:'string'}
  }})
  if (live ? replay || !out?.endsWith('.json') || resolve(source) === resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-material.js --live [--reprogram] --out /tmp/material.json 或 --replay docs/material.json')
  }
  const run = read(source).runs?.find(r=>r.program?.source === 'qwen' && r.program.quote &&
    r.check?.issues?.length === 0 && !r.requestError)
  assert.ok(run,'需要已通过几何及报价核验的千问样图记录')
  const before = run.program.quote
  const request = live ? post : local
  const result = await request('calibrate-material',{part:before.part,toolpath:before.toolpath,rules:[],...input})
  const {quote:after,rules,measurement} = result
  assert.deepEqual(result.beforeQuote,before,'校准预览改写了原单')
  assert.deepEqual(after.toolpath,before.toolpath,'校准改变了原始刀路')
  assert.deepEqual(rules,[after.part.materialRule],'应仅保存本次校准的材料和毛坯规格')
  for (const [k,v] of Object.entries(input)) assert.equal(measurement[k],v)
  close(measurement.pricePerKg,price,'校准预览单价')
  close(measurement.lossPct,loss,'校准预览损耗率',0.0001)
  async function verifyQuantity(q,calibrated) {
    const snapshot = await request('quote',{...q.part,toolpath:q.toolpath})
    assert.deepEqual(snapshot,q,'原单快照复算不一致')
    const doubled = await request('quote',{...q.part,quantity:20,toolpath:q.toolpath})
    return [totals(snapshot,before,10,calibrated),totals(doubled,before,20,calibrated)]
  }
  const [old10,old20] = await verifyQuantity(before,false)
  const [new10,new20] = await verifyQuantity(after,true)
  const report = {
    note:'千问法兰安装板示例图。模拟采购 5 件合计 4.2 kg、126 元，重量已含损耗，未使用真实采购记录。',
    ...input,measurement,rules,before:old10,after:new10,quantityCheck:{before:old20,after:new20}
  }
  const saved = replay && read(replay)
  if (reprogram || saved?.reprogram) {
    const fresh = reprogram ? await post('program',{part:after.part,
      image:'data:image/png;base64,' + readFileSync(resolve(__dirname,'../src/static/sample.png')).toString('base64')
    }) : saved.reprogram
    assert.equal(fresh.source,'qwen')
    assert.ok(fresh.quote?.toolpath,'未生成可计价的刀路')
    const q = fresh.quote
    assert.deepEqual(q.part,after.part)
    assert.deepEqual(q.materialCost,after.materialCost)
    assert.deepEqual(totals(q,before,10,true),new10)
    assert.deepEqual(calculateQuote(q.part,q.toolpath),q)
    report.reprogram = {source:fresh.source,quote:q}
    console.log('校准后千问附图编程复核通过，共 13 道工序，未税 ' + q.cost.total.toFixed(2) + ' 元')
  }
  if (live) writeFileSync(out,JSON.stringify(report,null,2) + '\n',{mode:0o600})
  else assert.deepEqual(saved,report,'离线复核与保存的报告不符')
  console.log(report.note)
  for (const [old,next] of [[old10,new10],[old20,new20]]) {
    console.log(old.quantity + ' 件，材料费 ' + old.cost.material.toFixed(2) + ' → ' + next.cost.material.toFixed(2) +
      ' 元，未税 ' + old.cost.total.toFixed(2) + ' → ' + next.cost.total.toFixed(2) + ' 元')
  }
  console.log('采购单价、损耗、重量、分项费用、工时及原单与新单快照复核通过')
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : '材料校准复核失败，请检查参数、源文件和本机服务')
  process.exitCode = 1
})
