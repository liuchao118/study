'use strict'

// 只读取项目内千问样图报价。--live 仅测试三个本地计算接口，不上传图纸或调用千问。
// 工时输入全部为模拟值，不代表机床实测。--replay 从同一份报价离线复核结果。
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { sample } = require('../server/workflow')
const { calculateQuote } = require('../server/pricing')
const { getLibrary } = require('../server/library')
const { applyLibrary } = require('../server/process')

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const key = rule => [rule.material, rule.operation, rule.diameterMm].join('/')
const close = (a, b, label) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-7, label + '复核失败')
const sum = (rows, fn) => rows.reduce((total, row) => total + fn(row), 0)

async function post(route, data) {
  const res = await fetch('http://127.0.0.1:8787/api/' + route, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
    redirect:'error', signal:AbortSignal.timeout(10000)
  })
  assert.ok(res.ok, route + ' 接口失败，HTTP ' + res.status)
  return res.json()
}

function measurementsFor(quote) {
  assert.deepEqual(quote.part, { ...sample, allowance:2, pricePerKg:28, ratePerHour:120, markupPct:20 },
    '样图尺寸、材料、批量或费率不符')
  const rows = quote.toolpath.operations
  assert.equal(rows.length, 13, '样图应有 13 道工步')
  assert.ok(rows.every(r => r.match?.material === sample.material && r.match.mode === 'exact'),
    '样图必须全部精确命中工艺参数库')
  // 两面分开模拟测时，各占一条记录，校准时必须汇入同一刀径与工序。
  const examples = [
    ['faceRough', 40, [1.70, 1.78]],
    ['profileRough', 12, [5.20]],
    ['drill', 9, [0.70]]
  ]
  return examples.flatMap(([operation, diameterMm, minutes]) => {
    const indices = rows.map((_, i) => i).filter(i => rows[i].match.operation === operation &&
      rows[i].match.diameterMm === diameterMm).sort((i, j) => rows[i].setup - rows[j].setup)
    assert.equal(indices.length, minutes.length, operation + ' 工步未匹配样图')
    return indices.map((index, i) => ({ index, actualMin:minutes[i] }))
  })
}

// 独立核算单件时间与整批费用，逐项按分舍入。
function totals({ toolpath, time, cost }) {
  const cycle = 2.3315 + sum(toolpath.operations, r => r.lengthMm / r.feedMmMin + r.auxSec / 60)
  const minutes = 27.8 + 24 + 10 * cycle
  close(time.cycleMin, cycle, '单件节拍')
  close(time.totalMin, minutes, '整批工时')
  const machining = Math.round(minutes * 120 * 100 / 60)
  const material = Math.round(124 * 84 * 28 * 2.7 / 1e6 * 28 * 10 * 100)
  const finish = 8640
  const subtotal = machining + material + finish
  const markup = Math.round(subtotal * 0.2)
  const total = subtotal + markup
  assert.deepEqual(cost, { material:material/100, machining:machining/100, finish:finish/100,
    subtotal:subtotal/100, markup:markup/100, total:total/100, unit:Math.round(total/10)/100 }, '费用复核失败')
  return { cycleMin:time.cycleMin, totalMin:time.totalMin, cost }
}

function verify(input, result) {
  const original = getLibrary()
  const adjusted = getLibrary({ rules:result.library.rules })
  assert.equal(result.beforeRevision, original.revision, '样图应使用默认库')
  assert.equal(result.revision, adjusted.revision, '校准后版本与规则不符')
  assert.notEqual(adjusted.revision, original.revision, '工艺库未更改')
  const rows = input.toolpath.operations
  const expected = new Map()
  for (const m of input.measurements) {
    const id = key(rows[m.index].match)
    if (!expected.has(id)) expected.set(id, [])
    expected.get(id).push(m)
  }
  assert.equal(expected.size, 3, '4 条记录应汇总成 3 个规格')
  assert.equal(result.groups.length, expected.size, '校准分组数量不符')
  assert.equal(adjusted.rules.length, original.rules.length, '校准不能增删刀径')
  const groups = []
  for (const [i, rule] of original.rules.entries()) {
    const next = adjusted.rules[i]
    const records = expected.get(key(rule))
    if (!records) {
      assert.deepEqual(next, rule, '无关工艺参数被更改')
      continue
    }
    const indices = records.map(m => m.index).sort((a,b) => a-b)
    const steps = indices.map(index => rows[index])
    const lengthMm = sum(steps, step => step.lengthMm)
    const auxMin = sum(steps, step => step.auxSec / 60)
    const actualMin = sum(records, m => m.actualMin)
    const estimatedMin = lengthMm / rule.feedMmMin + auxMin
    const cutMin = actualMin - auxMin
    const feedMmMin = Number((lengthMm / cutMin).toFixed(6))
    const { calibration, ...params } = next
    assert.deepEqual(params, { ...rule, feedMmMin }, '等效进给或其他参数不符')
    assert.equal(calibration.samples, records.length, '累计工步样本数不符')
    close(calibration.lengthMm, lengthMm, '累计行程')
    close(calibration.cutMin, cutMin, '扣除辅助时间后的切削分钟')
    const group = result.groups.find(g => key(g) === key(rule))
    assert.ok(group, '未找到对应材料、刀径和工序的校准组')
    assert.deepEqual(group.indices, indices, '分组工步序号不符')
    assert.equal(group.samples, records.length, '分组样本数不符')
    assert.equal(group.oldFeedMmMin, rule.feedMmMin, '校准前进给不符')
    assert.equal(group.newFeedMmMin, feedMmMin, '校准后进给不符')
    // 新接口的进给组只比较净切削时间，历史报告仍按含辅助时间显示。
    close(group.estimatedMin, estimatedMin - auxMin, '原预估切削时间')
    close(group.actualMin, cutMin, '模拟切削工时')
    close(group.adjustedMin, lengthMm / feedMmMin, '校准后切削工时')
    close(group.deviationPct, Number((100 * (cutMin / (estimatedMin - auxMin) - 1)).toFixed(4)), '净工时偏差')
    const name = original.operations.find(op => op.id === rule.operation).name
    groups.push({ material:rule.material, operation:rule.operation, name, diameterMm:rule.diameterMm, indices,
      samples:records.length, estimatedMin:Number(estimatedMin.toFixed(10)), actualMin,
      adjustedMin:Number((lengthMm / feedMmMin + auxMin).toFixed(10)),
      deviationPct:Number((100 * (actualMin / estimatedMin - 1)).toFixed(4)),
      oldFeedMmMin:rule.feedMmMin, newFeedMmMin:feedMmMin })
  }
  assert.equal(groups.length, expected.size, '校准组与工艺规则不符')
  return groups
}

async function main() {
  const { values:{ live, source, out, replay } } = parseArgs({ options:{
    live:{ type:'boolean' }, source:{ type:'string', default:resolve(__dirname, '../docs/library-tests.json') },
    out:{ type:'string' }, replay:{ type:'string' }
  } })
  if (live ? replay || !out?.endsWith('.json') || resolve(source) === resolve(out) : !replay || out) {
    assert.fail('用法 node tools/check-calibration.js --live --source docs/library-tests.json --out /tmp/calibration.json 或 --replay /tmp/calibration.json')
  }
  const run = read(source).runs?.find(r => r.program?.source === 'qwen' && r.program.quote &&
    r.check?.issues?.length === 0 && !r.requestError)
  assert.ok(run, '未找到通过几何和报价验证的千问样图记录')
  const before = run.program.quote
  const { part, toolpath } = structuredClone(before)
  const input = { part, toolpath, pieces:1, basis:'total', measurements:measurementsFor(before) }
  // 仅回放这份旧版固定样例。直接提供原四步模拟的净切削分钟，既不更新辅助规则，也不推断实测分项。
  const net = [1.50,1.58,5,34/60]
  const payload = {...input,basis:'cut',measurements:input.measurements.map(({index},i)=>({index,actualMin:net[i]}))}
  const result = live ? await post('calibrate', payload) : require('../server/calibration').calibrate(payload)
  const groups = verify(input, result)
  const rematched = live ? await post('rematch', { part, toolpath, library:result.library }) :
    calculateQuote(part, { spec:toolpath.spec, operations:applyLibrary(part, toolpath.operations, getLibrary(result.library)) })
  assert.deepEqual(rematched, result.quote, '重新匹配得到的整单与校准预览不同')
  const restored = live ? await post('quote', { ...part, toolpath }) : calculateQuote(part, toolpath)
  assert.deepEqual(restored, before, '原刀路快照复算结果改变')
  // 报告白名单仅保留模拟工时、数值和固定目录字段，不转存原图、模型文本或整套参数库。
  const report = { note:'千问内置法兰板样图报价。工时输入均为模拟数据，包含快移换刀，未经机床实测。',
    pieces:input.pieces, basis:input.basis, quantity:part.quantity, measurements:input.measurements, groups,
    before:{ revision:result.beforeRevision, ...totals(before) },
    after:{ revision:result.revision, ...totals(result.quote) } }
  if (live) writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { mode:0o600 })
  else assert.deepEqual(read(replay), report, '离线复算与记录不符')
  console.log(report.note)
  for (const g of groups) console.log(g.name + ' Ø' + g.diameterMm, g.oldFeedMmMin, '→', g.newFeedMmMin, 'mm/min')
  for (const [label, r] of [['校准前', report.before], ['校准后', report.after]]) {
    console.log(label, '单件', r.cycleMin.toFixed(4), '分钟，整批', r.totalMin.toFixed(4), '分钟，未税', r.cost.total.toFixed(2), '元')
  }
  console.log('分组、等效进给、费用、按库重算和原始快照复核通过')
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : '校准验证失败，请检查命令参数、输入文件和本地服务')
  process.exitCode = 1
})
