'use strict'

// 用已核验的千问样图刀路和模拟工时检查四类辅助时间。--live 只访问三个本机计算接口。
// --replay 从原始刀路重新匹配、校准并与报告比对，不需要联网或读取密钥。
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
const close = (a,b,label) => assert.ok(Number.isFinite(a) && Math.abs(a-b) < 1e-7, label + '复核失败')
const sum = (items, fn) => items.reduce((total,item) => total + fn(item), 0)

async function post(route, data) {
  const response = await fetch('http://127.0.0.1:8787/api/' + route, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
    redirect:'error', signal:AbortSignal.timeout(10000)
  })
  assert.ok(response.ok, route + ' 接口失败，HTTP ' + response.status)
  return response.json()
}

function local(route, data) {
  if (route === 'calibrate') return calibrate(data)
  const { part, toolpath, library } = data
  if (route === 'rematch') return calculateQuote(part, matchedToolpath(part, toolpath.operations, getLibrary(library)))
  assert.equal(route, 'quote')
  return calculateQuote(data, toolpath)
}

function inputFor({ part, toolpath }) {
  assert.deepEqual(part, { ...sample, allowance:2, pricePerKg:28, ratePerHour:120, markupPct:20 }, '零件与样图不符')
  const rows = toolpath.operations
  assert.equal(rows.length, 13, '样图应包含 13 道工步')
  assert.ok(rows.every(op => op.match?.mode === 'exact' && op.match.material === sample.material), '工步未命中默认库')
  function measure(operation, diameterMm, setup, toolChangeSec, rapidSec) {
    const indices = rows.map((_,i) => i).filter(i => rows[i].match.operation === operation &&
      rows[i].match.diameterMm === diameterMm && rows[i].setup === setup)
    assert.equal(indices.length, 1, '样图工步识别不唯一')
    return { index:indices[0], toolChangeSec, rapidSec }
  }
  // 工步秒数和装卸分钟数均为 2 件的合计，装夹调机为整批合计。没有录入切削时间。
  return { part, toolpath, pieces:2, basis:'cut', handlingMin:6, setupMin:32, measurements:[
    measure('faceRough',40,1,18,16), measure('faceRough',40,2,22,20), measure('profileRough',12,1,16,24)
  ] }
}

// 只按工件、原始刀路和模拟记录计算预期值。独立检查每一道工步、装卸件数、调机批次和分项金额。
function totals(quote, baseline, measured, quantity) {
  const { part, toolpath, time, cost } = quote
  assert.equal(part.quantity, quantity)
  const rows = toolpath.operations
  assert.equal(rows.length, baseline.length)
  for (const [i,op] of rows.entries()) {
    const old = baseline[i]
    assert.deepEqual(op.geometry, old.geometry, '校准改变了刀路几何')
    assert.equal(op.lengthMm, old.lengthMm, '校准改变了刀路长度')
    assert.equal(op.feedMmMin, old.feedMmMin, '辅助工时被计入进给')
    const cut = old.lengthMm / old.feedMmMin
    close(op.cutMin, cut, '工步切削时间')
    // 顶面与底面汇总后除以两道工步 × 两件。其余保留默认库换刀、快移各半的拆分。
    const [tool, rapid] = measured && op.match.operation === 'faceRough' ? [(18+22)/4, (16+20)/4] :
      measured && op.match.operation === 'profileRough' ? [16/2, 24/2] : [old.auxSec/2, old.auxSec/2]
    close(op.toolChangeSec, tool, '换刀秒数')
    close(op.rapidSec, rapid, '快移秒数')
    close(op.auxSec, tool + rapid, '工步辅助合计')
    close(op.totalMin, cut + (tool + rapid) / 60, '工步合计')
  }
  const toolChangeMin = (measured ? 68.5 : 58.5) / 60
  const rapidMin = (measured ? 70.5 : 58.5) / 60
  const cutMin = sum(baseline, row => row.lengthMm / row.feedMmMin)
  const auxMin = toolChangeMin + rapidMin
  const kg = 124 * 84 * 28 * 2.7 / 1e6
  const handlingMin = measured ? 6/2 : Math.round((0.5 + 0.9 * 2 + 0.04 * kg) * 1e4) / 1e4
  const setupMin = measured ? 32 : 12*2
  const programmingMin = 27.8
  const cycleMin = cutMin + auxMin + handlingMin
  const totalMin = programmingMin + setupMin + quantity * cycleMin
  close(toolpath.cutMin, cutMin, '单件切削')
  close(toolpath.auxMin, auxMin, '单件工步辅助')
  const expected = { toolChangeMin, rapidMin, auxMin, handlingMin, setupMin, programmingMin, cycleMin, totalMin }
  for (const [field,value] of Object.entries(expected)) close(time[field], value, field)
  const material = Math.round(kg * 28 * quantity * 100)
  const machining = Math.round(totalMin * 120 * 100 / 60)
  const finish = 864 * quantity
  const subtotal = material + machining + finish
  const markup = Math.round(0.2 * subtotal)
  const total = subtotal + markup
  const fees = { material:material/100, machining:machining/100, finish:finish/100,
    subtotal:subtotal/100, markup:markup/100, total:total/100, unit:Math.round(total/quantity)/100 }
  assert.deepEqual(cost, fees, '分项费用或报价与独立计算不符')
  return { quantity, cutMin:toolpath.cutMin, ...Object.fromEntries(Object.keys(expected).map(k => [k,time[k]])), cost:fees }
}

function verifyGroups(input, result) {
  assert.deepEqual(result.groups, [], '仅录入辅助时间时不应校准进给')
  const original = getLibrary()
  const adjusted = getLibrary(result.library)
  assert.equal(result.beforeRevision, original.revision)
  assert.equal(result.revision, adjusted.revision)
  assert.notEqual(original.revision, adjusted.revision)
  assert.equal(adjusted.rules.length, original.rules.length)
  for (const [i,rule] of original.rules.entries()) {
    const next = adjusted.rules[i]
    if (rule.material === sample.material && ((rule.operation === 'faceRough' && rule.diameterMm === 40) ||
        (rule.operation === 'profileRough' && rule.diameterMm === 12))) {
      for (const key of ['material','operation','diameterMm','feedMmMin','calibration','stepdownMm','stepoverMm']) {
        assert.deepEqual(next[key], rule[key], key + ' 不应变化')
      }
      const samples = rule.operation === 'faceRough' ? 2 : 1
      for (const kind of ['toolChange','rapid']) {
        const pieces = samples * input.pieces
        assert.deepEqual(next.auxCalibration[kind], {samples,pieces,seconds:pieces * next[kind+'Sec']},
          '换刀与快移的累计件数、秒数不符')
      }
    } else assert.deepEqual(next, rule, '未实测的规则不应变化')
  }
  assert.equal(adjusted.overheads?.length, 1, '应仅更新本工件对应的装卸与调机规则')
  const [overhead] = adjusted.overheads
  for (const field of ['material','precision','setups']) assert.equal(overhead[field], input.part[field])
  assert.deepEqual(overhead.handling, {samples:1, baseMin:4.663, actualMin:6}, '装卸基准累计不符')
  assert.deepEqual(overhead.setup, {samples:1, baseMin:24, actualMin:32}, '装夹调机基准累计不符')
  const indices = input.measurements.map(m => m.index)
  const expected = [
    ['toolChange','faceRough',40,indices.slice(0,2),24,40],
    ['rapid','faceRough',40,indices.slice(0,2),24,36],
    ['toolChange','profileRough',12,indices.slice(2),12,16],
    ['rapid','profileRough',12,indices.slice(2),12,24],
    ['handling',null,null,[],2.3315*2,6],
    ['setup',null,null,[],24,32]
  ]
  assert.equal(result.auxiliary.length, expected.length, '辅助分组数量不符')
  return expected.map(([kind,operation,diameterMm,steps,estimated,actual]) => {
    const row = result.auxiliary.find(a => a.kind === kind && (!operation ||
      (a.operation === operation && a.diameterMm === diameterMm)))
    assert.ok(row, '缺少辅助分组 ' + kind)
    assert.deepEqual([...row.indices].sort((a,b) => a-b), [...steps].sort((a,b) => a-b))
    close(row.estimated, estimated, '辅助原预估')
    close(row.actual, actual, '模拟录入')
    close(row.adjusted, actual, '校准后辅助工时')
    assert.equal(row.samples, steps.length || 1, '累计样本数不符')
    assert.ok(Math.abs(row.deviationPct - (actual / estimated - 1) * 100) < 0.0001, '偏差比例不符')
    assert.equal(row.unit, operation ? '秒' : '分钟')
    return { kind, operation, diameterMm, indices:steps, unit:row.unit, estimated, actual,
      adjusted:row.adjusted, deviationPct:row.deviationPct, samples:row.samples }
  })
}

async function main() {
  const { values:{ live, source, out, replay } } = parseArgs({ options:{
    live:{ type:'boolean' }, source:{ type:'string', default:resolve(__dirname,'../docs/calibration-source.json') },
    out:{ type:'string' }, replay:{ type:'string' }
  } })
  if (live ? replay || !out?.endsWith('.json') || resolve(source) === resolve(out) : !replay || out) {
    assert.fail('用法 node tools/check-auxiliary.js --live --source docs/calibration-source.json --out /tmp/aux.json 或 --replay /tmp/aux.json')
  }
  const run = read(source).runs?.find(r => r.program?.source === 'qwen' && r.program.quote &&
    r.check?.issues?.length === 0 && !r.requestError)
  assert.ok(run, '需要已通过几何及报价核验的千问记录')
  const { part, toolpath } = run.program.quote
  const request = live ? post : local
  const before = await request('rematch', { part, toolpath })
  const input = inputFor(before)
  const result = await request('calibrate', input)
  assert.deepEqual(result.beforeQuote, before, '预览不应改写原单')
  const auxiliary = verifyGroups(input, result)
  const rematched = await request('rematch', { part, toolpath, library:result.library })
  assert.deepEqual(rematched, result.quote, '新库重新匹配与预览不符')
  const repriced = await request('quote', { ...part, toolpath:before.toolpath })
  assert.deepEqual(repriced, before, '原单快照复算改变')
  const double = await request('quote', { ...part, quantity:20, toolpath:result.quote.toolpath })
  const baseline = toolpath.operations
  const report = {
    note:'法兰安装板千问样图。辅助时间均为模拟值，未进行机床实测。换刀、快移及装卸按 2 件合计，装夹调机按整批一次。',
    material:sample.material, pieces:input.pieces, basis:input.basis, measurements:input.measurements,
    handlingMin:input.handlingMin, setupMin:input.setupMin, auxiliary,
    before:{ revision:result.beforeRevision, ...totals(before,baseline,false,10) },
    after:{ revision:result.revision, ...totals(result.quote,baseline,true,10) },
    quantityCheck:totals(double,baseline,true,20)
  }
  if (live) writeFileSync(out, JSON.stringify(report,null,2) + '\n', {mode:0o600})
  else assert.deepEqual(read(replay), report, '离线核算与验证记录不符')
  console.log(report.note)
  for (const [title,q] of [['原报价',report.before],['校准后',report.after],['批量复算',report.quantityCheck]]) {
    console.log(title, q.quantity + ' 件，单件 ' + q.cycleMin.toFixed(4) + ' 分钟，整批 ' +
      q.totalMin.toFixed(4) + ' 分钟，未税 ' + q.cost.total.toFixed(2) + ' 元')
  }
  console.log('四类辅助时间、逐步进给与切削、费用、新库重算、原始快照与批量复核通过')
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : '辅助工时验证失败，请检查命令参数、源文件和本机服务')
  process.exitCode = 1
})
