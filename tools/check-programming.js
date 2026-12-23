'use strict'

// --live 默认只访问本机计算接口。另加 --reprogram 才将示例图交给千问再次编程。
// --replay 只读本地报价记录和复核结果。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { getLibrary } = require('../server/library')
const { matchedToolpath } = require('../server/process')
const { calculateQuote } = require('../server/pricing')
const { calibrate } = require('../server/calibration')

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const close = (a,b,label,tolerance = 1e-7) =>
  assert.ok(Number.isFinite(a) && Math.abs(a - b) < tolerance, label + '复核失败')
const scope = { complexity:'medium', operationCount:13, setups:2, precision:'standard' }
const baseMin = 27.8
const actualMin = 42

async function post(route, data) {
  const response = await fetch('http://127.0.0.1:8787/api/' + route, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
    redirect:'error', signal:AbortSignal.timeout(route === 'program' ? 190000 : 10000)
  })
  assert.ok(response.ok, route + ' 接口失败，HTTP ' + response.status)
  return response.json()
}

function local(route, data) {
  if (route === 'calibrate') return calibrate(data)
  const { part, toolpath, library } = data
  if (route === 'rematch') {
    const checked = calculateQuote(part, toolpath)
    return calculateQuote(checked.part, matchedToolpath(checked.part, checked.toolpath.operations, getLibrary(library)))
  }
  assert.equal(route, 'quote')
  return calculateQuote(data, toolpath)
}

function verifyCalibration(result) {
  const original = getLibrary()
  const updated = getLibrary(result.library)
  assert.equal(result.beforeRevision, original.revision)
  assert.equal(result.revision, updated.revision)
  assert.notEqual(updated.revision, original.revision)
  assert.deepEqual(updated.rules, original.rules, '编程时间不应更改刀具或进给规则')
  assert.deepEqual(updated.overheads, original.overheads, '编程时间不应更改装卸或调机规则')
  assert.deepEqual(updated.programming, [{ ...scope, samples:1, actualMin, baseMin }], '应只累计一个批次的编程时间')
  assert.deepEqual(result.groups, [])
  assert.deepEqual(result.auxiliary, [])
  const preview = result.programming
  close(preview.estimated, baseMin, '原预估')
  close(preview.actual, actualMin, '编程录入')
  close(preview.adjusted, actualMin, '预览结果')
  close(preview.deviationPct, (actualMin / baseMin - 1) * 100, '编程偏差百分比', 0.0001)
  assert.equal(preview.samples, 1)
}

// 从原图刀路逐步复算，不用已舍入的单件节拍、均价或合计反推费用。
function totals(quote, baseline, quantity, calibrated) {
  const { part, programming, toolpath, time, cost } = quote
  assert.equal(part.quantity, quantity)
  for (const [key,value] of Object.entries(scope)) assert.equal(programming[key], value, '编程分组不符 ' + key)
  assert.equal(programming.estimatedCount, false, '刀路报价应采用实际工步数量')
  assert.equal(programming.samples, calibrated ? 1 : 0)
  const programmingMin = calibrated ? actualMin : baseMin
  close(programming.baseMin, baseMin, '编程基准')
  close(programming.factor, programmingMin / baseMin, '校准系数', 0.0001)
  assert.equal(toolpath.operations.length, scope.operationCount)
  let cutMin = 0, changeSec = 0, rapidSec = 0
  for (const [i,op] of toolpath.operations.entries()) {
    const old = baseline[i]
    for (const key of ['kind','setup','geometry','lengthMm','feedMmMin','auxSec']) {
      assert.deepEqual(op[key], old[key], '编程校准改变了第 ' + (i+1) + ' 步的 ' + key)
    }
    const cut = old.lengthMm / old.feedMmMin
    const change = old.toolChangeSec ?? old.auxSec / 2
    const rapid = old.rapidSec ?? old.auxSec - change
    close(op.cutMin, cut, '切削时间')
    close(op.toolChangeSec, change, '换刀时间')
    close(op.rapidSec, rapid, '快移时间')
    close(op.totalMin, cut + (change + rapid) / 60, '工步总时间')
    cutMin += cut
    changeSec += change
    rapidSec += rapid
  }
  const kg = 124 * 84 * 28 * 2.7 / 1e6
  const handlingMin = Math.round((0.5 + 0.9 * scope.setups + 0.04 * kg) * 1e4) / 1e4
  const setupMin = 12 * scope.setups
  const auxMin = (changeSec + rapidSec) / 60
  const cycleMin = cutMin + auxMin + handlingMin
  const totalMin = programmingMin + setupMin + quantity * cycleMin
  close(toolpath.cutMin, cutMin, '单件切削')
  close(toolpath.auxMin, auxMin, '单件辅助')
  const expected = { programmingMin, setupMin, handlingMin, toolChangeMin:changeSec/60, rapidMin:rapidSec/60,
    auxMin, cycleMin, totalMin }
  for (const [key,value] of Object.entries(expected)) close(time[key], value, key)
  const material = Math.round(kg * 28 * quantity * 100)
  const machining = Math.round(totalMin * 120 * 100 / 60)
  const finish = 864 * quantity
  const subtotal = material + machining + finish
  const markup = Math.round(0.2 * subtotal)
  const total = subtotal + markup
  assert.deepEqual(cost, { material:material/100, machining:machining/100, finish:finish/100,
    subtotal:subtotal/100, markup:markup/100, total:total/100, unit:Math.round(total/quantity)/100 },
  '整批费用与独立核算不符')
  return { quantity, cutMin:toolpath.cutMin, ...time, cost }
}

async function main() {
  const { values:{ live, source, out, replay, reprogram } } = parseArgs({ options:{
    live:{ type:'boolean' }, reprogram:{type:'boolean'}, source:{ type:'string', default:resolve(__dirname,'../docs/programming-source.json') },
    out:{ type:'string' }, replay:{ type:'string' }
  } })
  if (live ? replay || !out?.endsWith('.json') || resolve(source) === resolve(out) : !replay || out || reprogram) {
    assert.fail('用法 node tools/check-programming.js --live --out /tmp/programming.json 或 --replay /tmp/programming.json')
  }
  const run = read(source).runs?.find(r => r.program?.source === 'qwen' && r.program.quote &&
    r.check?.issues?.length === 0 && !r.requestError)
  assert.ok(run, '需要已通过几何及报价核验的千问记录')
  const { part, toolpath } = run.program.quote
  assert.deepEqual(part, { ...sample, allowance:2, pricePerKg:28, ratePerHour:120, markupPct:20 }, '零件与样图不符')
  assert.equal(toolpath.operations.length, scope.operationCount)
  const request = live ? post : local
  const before = await request('rematch', { part, toolpath })
  const input = { pieces:2, basis:'cut', measurements:[], programmingMin:actualMin }
  const result = await request('calibrate', { ...input, part, toolpath:before.toolpath })
  assert.deepEqual(result.beforeQuote, before, '预览改写了原报价')
  verifyCalibration(result)
  const after = await request('rematch', { part, toolpath, library:result.library })
  assert.deepEqual(after, result.quote, '按新库重算与预览不符')
  async function verifyQuantity(quote, calibrated) {
    const snapshot = await request('quote', { ...part, toolpath:quote.toolpath })
    assert.deepEqual(snapshot, quote, '快照复算与原报价不符')
    const doubled = await request('quote', { ...part, quantity:20, toolpath:quote.toolpath })
    assert.deepEqual(doubled.programming, quote.programming, '件数改变了编程估算')
    return [totals(snapshot,toolpath.operations,10,calibrated), totals(doubled,toolpath.operations,20,calibrated)]
  }
  const [old10,old20] = await verifyQuantity(before,false)
  const [new10,new20] = await verifyQuantity(after,true)
  for (const [old,next] of [[old10,new10],[old20,new20]]) {
    close(next.totalMin - old.totalMin, actualMin - baseMin, '整批时间增量')
    close(next.cost.machining - old.cost.machining, (actualMin - baseMin) * 120 / 60, '加工费增量')
  }
  const report = {
    note:'千问法兰安装板示例图。模拟编程时间 42 分钟，整批一次，未使用车间实测值。实测件数设为 2，未录入切削或辅助时间。',
    ...input, programming:result.programming,
    before:{ revision:result.beforeRevision, ...old10 },
    after:{ revision:result.revision, ...new10 },
    quantityCheck:{ before:old20, after:new20 }
  }
  const saved = replay && read(replay)
  if (reprogram || saved?.reprogram) {
    const fresh = reprogram ? await post('program', {part,library:result.library,
      image:'data:image/png;base64,' + readFileSync(resolve(__dirname,'../src/static/sample.png')).toString('base64')
    }) : saved.reprogram
    assert.equal(fresh.source,'qwen')
    assert.ok(fresh.quote?.toolpath,'未生成可计价的刀路')
    const q = fresh.quote
    assert.deepEqual(q.part,after.part)
    assert.deepEqual(q.programming,after.programming)
    assert.deepEqual(q.toolpath.programming,after.toolpath.programming)
    assert.ok(q.toolpath.operations.every(op => op.match?.revision === result.revision))
    assert.deepEqual(totals(q,toolpath.operations,10,true),new10)
    assert.deepEqual(calculateQuote(part,q.toolpath),q)
    report.reprogram = {source:fresh.source,quote:q}
    console.log('校准后千问附图编程复核通过，共 ' + q.toolpath.operations.length + ' 道工序，未税 ' + q.cost.total + ' 元')
  }
  if (live) writeFileSync(out, JSON.stringify(report,null,2) + '\n', {mode:0o600})
  else assert.deepEqual(saved, report, '离线复核与保存的报告不符')
  console.log(report.note)
  for (const [old,next] of [[old10,new10],[old20,new20]]) {
    console.log(old.quantity + ' 件，整批 ' + old.totalMin.toFixed(4) + ' → ' + next.totalMin.toFixed(4) +
      ' 分钟，未税 ' + old.cost.total.toFixed(2) + ' → ' + next.cost.total.toFixed(2) + ' 元')
  }
  console.log('编程分组、按批计时、原单与新单快照、刀路、进给、辅助时间及分项金额复核通过')
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : '编程时间复核失败，请检查参数、源文件和本机服务')
  process.exitCode = 1
})
