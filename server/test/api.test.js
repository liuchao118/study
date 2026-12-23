'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('../index')
const { createQwen } = require('../qwen')
const { catalog, preparePart, toolpathSpec } = require('../pricing')
const { sample } = require('../workflow')

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const recognized = { fields: { length: 115, holes: 4 }, notes: ['请核对孔数。'] }
const draft = {
  operations: [{ title: '建立基准', detail: '确认定位面。' }],
  code: '(工艺草稿)\n(N10 SETUP <基准>)',
  warnings: ['禁止直接上机。']
}

// 每项测试单独监听回环地址的随机端口，配额独立，也不会读取真实千问密钥。
async function start(t, qwen = createQwen({ apiKey: '' }), aiCallsPerMinute) {
  const server = createServer({ qwen, aiCallsPerMinute })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  return async (route, data, status = 200, type = 'application/json; charset=utf-8') => {
    const response = await fetch(base + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': type },
      body: typeof data === 'string' ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(5000)
    })
    const body = await response.json()
    assert.equal(response.status, status, route + ' ' + JSON.stringify(body))
    assert.match(response.headers.get('content-type'), /^application\/json/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    if (status >= 400) {
      assert.deepEqual(Object.keys(body), ['error'])
      assert.ok(typeof body.error === 'string' && body.error.length)
    }
    return body
  }
}

test('健康检查和零件准备不计算时间和费用，取得刀路后再计算整批成本', async t => {
  const api = await start(t)
  assert.deepEqual(await api('health?test=1'), { ok: true, aiEnabled: false })
  const config = await api('config')
  assert.deepEqual(config, { catalog, sample, aiEnabled: false })
  const prepared = await api('part', { ...config.sample, length:'120', cost:{total:1}, time:{totalMin:1} })
  assert.deepEqual(Object.keys(prepared),['part','stock'])
  assert.equal(prepared.part.length,120)
  assert.equal(prepared.stock.removedCm3,116.544)
  assert.equal(prepared.stock.weightKg,0.7874496)
  assert.equal(prepared.part.cost,undefined)
  assert.equal(prepared.part.time,undefined)
  const toolpath = {spec:toolpathSpec(sample),operations:steps}
  await api('part',{...sample,toolpath},400)
  const result = await api('quote', {...prepared.part,toolpath})
  assert.deepEqual(result.stock,prepared.stock)
  assert.equal(result.stock.length, sample.length + 2 * catalog.defaults.allowance)
  assert.ok(result.stock.weightKg > result.stock.netWeightKg)
  assert.ok(result.time.totalMin > sample.quantity * result.time.cycleMin)
  const { material, machining, finish, markup, total, unit } = result.cost
  assert.equal(total, Number((material + machining + finish + markup).toFixed(2)))
  assert.equal(unit, Number((total / sample.quantity).toFixed(2)))
})

test('无刀路时校准、重匹配和报价接口均拒绝，不能凭参数或客户端汇总出单',async t=>{
  const api=await start(t)
  for (const toolpath of [undefined,null,{}, {operations:[]}, {spec:toolpathSpec(sample),operations:[{}]}]) {
    const payload={part:sample,toolpath}
    await api('quote',{...sample,toolpath,cost:{total:1}},400)
    await api('cam/preview',payload,400)
    await api('cam/quote',{...payload,previewId:'stale'},400)
    for (const route of ['rematch','calibrate','calibrate-material','calibrate-finish','calibrate-wear',
      'calibrate-machine','calibrate-inspection','calibrate-logistics','calibrate-defect','calibrate-recovery','calibrate-fixture']) {
      const response=await api(route,payload,400)
      if (!toolpath) assert.match(response.error,/刀路/)
    }
  }
})

test('无效请求和超大请求不会到达模型', async t => {
  const qwen = { enabled: true, analyze: t.mock.fn(), program: t.mock.fn() }
  const api = await start(t, qwen)
  await api('missing', undefined, 404)
  await api('quote', sample, 415, 'text/plain')
  await api('quote', { ...sample, name: 'x'.repeat(16 * 1024) }, 413)
  await api('analyze', '{', 400)
  for (const invalid of [null, [], { ...sample, length: -1 }, { ...sample, quantity: 0.5 }]) {
    await api('part', invalid, 400)
    await api('quote', invalid, 400)
  }
  await api('program', { part: { ...sample, material: 'unknown' }, image }, 400)
  assert.equal(qwen.analyze.mock.callCount(), 0)
  assert.equal(qwen.program.mock.callCount(), 0)
})

test('离线识图明确报错，工艺模板跟随毛坯、孔数和表面处理', async t => {
  const api = await start(t)
  await api('analyze', { image }, 503)
  const local = await api('program', { part: sample, image })
  assert.equal(local.source, 'local')
  assert.equal(local.quote,undefined)
  const stock = preparePart(sample).stock
  assert.ok(local.operations[0].detail.includes([stock.length, stock.width, stock.height].join(' × ')))
  assert.ok(local.operations.some(op => op.detail.includes(sample.holes + ' 个孔')))
  assert.ok(local.operations.at(-1).detail.includes('阳极氧化'))
  assert.ok(local.warnings.some(note => note.includes('未读取图纸')))
  assert.match(local.code, /禁止直接上机/)
  assert.match(local.code, /HOLE/)
  for (const line of local.code.split('\n')) assert.match(line, /^\([^()]+\)$/)
  const plain = await api('program', { part: { ...sample, holes: 0, finish: 'none' } })
  assert.doesNotMatch(plain.code, /HOLE/)
  assert.doesNotMatch(JSON.stringify(plain.operations), /孔系|阳极氧化/)
})

test('图纸上传后只准备零件与毛坯，附图与纯参数编程都使用服务端结果', async t => {
  const qwen = {
    enabled: true,
    analyze: t.mock.fn(async () => recognized),
    program: t.mock.fn(async () => draft)
  }
  const api = await start(t, qwen)
  assert.equal((await api('config')).aiEnabled, true)
  const analysis = await api('analyze', { image })
  assert.deepEqual(analysis, recognized)
  assert.deepEqual(qwen.analyze.mock.calls[0].arguments, [image, catalog])
  const part = { ...sample, ...analysis.fields, length: '116', extra: '忽略' }
  const expected = await api('part',part)
  assert.deepEqual(Object.keys(expected),['part','stock'])
  for (const [i, drawing] of [image, undefined].entries()) {
    const result = await api('program', { part, image: drawing, quote: { stock: { length: 0 } } })
    assert.equal(result.source, 'qwen')
    assert.deepEqual(result.operations, draft.operations)
    assert.ok(result.timingIssue)
    assert.equal(result.quote, undefined)
    assert.deepEqual(qwen.program.mock.calls[i].arguments, [expected.part, expected, catalog, drawing])
  }
})

const steps = [
  { title: '粗铣外形', setup: 1, kind: 'roughing', lengthMm: 3600, feedMmMin: 900, auxSec: 15, basis: '周长与层数估算' },
  { title: '加工孔组', setup: 1, kind: 'drilling', lengthMm: 200, feedMmMin: 100, auxSec: 30, basis: '孔组累计进退刀' },
  { title: '精铣底面', setup: 2, kind: 'finishing', lengthMm: 600, feedMmMin: 400, auxSec: 15, basis: '底面往复覆盖' }
]
test('一次编程即返回计价结果，复用工步调整件数、费率和进给时不重复请求千问', async t => {
  const program = t.mock.fn(async () => ({ ...draft, operations: steps, cost: 0, time: 0 }))
  const api = await start(t, { enabled: true, program })
  const result = await api('program', { part: sample, image })
  const { quote } = result
  assert.equal(result.source, 'qwen')
  assert.equal(quote.toolpath.lengthMm, 4400)
  assert.equal(quote.toolpath.cutMin, 7.5)
  assert.equal(quote.toolpath.auxMin, 1)
  const base = preparePart(sample)
  assert.equal(quote.programming.operationCount,3)
  assert.equal(quote.time.programmingMin,21.8)
  const expected = 21.8 + 24 + sample.quantity * (8.5 + 2.3315)
  assert.ok(Math.abs(quote.time.totalMin - expected) < 1e-6)
  assert.equal(quote.cost.machining, Math.round(expected * 120 / 60 * 100) / 100)
  assert.deepEqual(quote.stock,base.stock)
  assert.equal(quote.cost.material,220.49)
  assert.equal(quote.cost.finish,86.4)
  assert.deepEqual(await api('quote', { ...sample, toolpath: quote.toolpath }), quote)

  const adjusted = structuredClone(quote.toolpath)
  adjusted.cutMin = 100
  adjusted.operations[0].totalMin = 500
  adjusted.operations[0].feedMmMin = 1800
  const reprice = await api('quote', { ...sample, quantity: 5, ratePerHour: 180, toolpath: adjusted })
  assert.equal(reprice.toolpath.cutMin, 5.5)
  assert.equal(reprice.toolpath.operations[0].totalMin, 2.25)
  assert.equal(reprice.cost.machining, Math.round(reprice.time.totalMin * 3 * 100) / 100)
  await api('quote', { ...sample, height: 30, toolpath: adjusted }, 400)
  adjusted.operations[0].feedMmMin = 0
  await api('quote', { ...sample, toolpath: adjusted }, 400)
  assert.equal(program.mock.callCount(), 1)
})

test('无效工步保留草稿和错误信息，补齐后可按原规格重算', async t => {
  const incomplete = structuredClone(steps)
  delete incomplete[2].feedMmMin
  const api = await start(t, { enabled: true, program: async () => ({ ...draft, operations: incomplete }) })
  const result = await api('program', { part: sample })
  assert.ok(result.timingIssue)
  assert.equal(result.quote, undefined)
  assert.equal(result.code, draft.code)
  result.operations[2].feedMmMin = '400'
  const repaired = await api('quote', { ...sample, toolpath: { spec: result.spec, operations: result.operations } })
  assert.equal(repaired.toolpath.cutMin, 7.5)
})

test('保留模型超时状态，屏蔽未处理的异常，不冒充本地结果', async t => {
  const api = await start(t, {
    enabled: true,
    analyze: async () => { throw Object.assign(new Error('千问响应超时'), { status: 504 }) },
    program: async () => { throw new Error('private-debug-info') }
  })
  assert.equal((await api('analyze', { image }, 504)).error, '千问响应超时')
  assert.doesNotMatch((await api('program', { part: sample }, 500)).error, /private-debug-info/)
})

test('读图与编程共享分钟限额，报价独立可用', async t => {
  const qwen = { enabled: true, analyze: async () => recognized, program: t.mock.fn() }
  const api = await start(t, qwen, 1)
  await api('analyze', { image })
  await api('program', { part: sample }, 429)
  assert.equal(qwen.program.mock.callCount(), 0)
  await api('quote',{...sample,toolpath:{spec:toolpathSpec(sample),operations:steps}})
})

test('三个模型请求进行中时拒绝第四个，结束后释放并发名额', { timeout: 8000 }, async t => {
  const ready = Promise.withResolvers()
  const pending = Promise.withResolvers()
  let active = 0
  const api = await start(t, {
    enabled: true,
    async analyze() {
      if (++active === 3) ready.resolve()
      await pending.promise
      return recognized
    },
    program: async () => draft
  })
  const batch = Promise.all(Array.from({ length: 3 }, () => api('analyze', { image })))
  try {
    await Promise.race([ready.promise, batch])
    await api('program', { part: sample }, 429)
  } finally {
    pending.resolve()
    await batch
  }
  await api('program', { part: sample })
})

// 模型桩返回图纸特征，不提供可用的进给、刀径、层数和时间。
function drawingFeatures() {
  return { warnings:[], features:{
    holeGroups:[
      { title:'安装孔', setup:1, count:4, levels:[
        { diameterMm:9, through:true }, { diameterMm:16, depthMm:9, through:false }
      ] },
      { title:'中心孔', setup:1, count:1, levels:[
        { diameterMm:42, through:true }, { diameterMm:54, depthMm:6, through:false },
        { diameterMm:64, depthMm:2, through:false }
      ] }
    ],
    outline:{ radiusMm:12, edgeMarks:[{ note:'外轮廓上下边 C1 倒角', side:'both', chamferMm:1 }] },
    otherOperations:[]
  } }
}
function featureModel(plan) {
  const calls = []
  const qwen = createQwen({apiKey:'test-only', fetchImpl:async (_url, init) => {
    calls.push(JSON.parse(init.body).messages[1].content)
    return Response.json({ choices:[{ finish_reason:'stop', message:{ content:JSON.stringify(plan) } }] })
  }})
  return { qwen, calls }
}

test('同图乱序、伪造进给和层数均不改变报价，双边倒角与单边倒角分开处理', async t => {
  const plan = drawingFeatures()
  const { qwen } = featureModel(plan)
  const api = await start(t, qwen)
  const run = () => api('program', { part:sample, image })
  const first = await run()
  assert.equal(first.quote.cost.total, 921.34)
  assert.equal(first.operations.length, 13)
  assert.ok(first.operations.every(op => op.match.mode === 'exact'))
  assert.deepEqual(first.operations.slice(0,4).map(op => op.geometry.layers), [2,1,3,1])
  assert.deepEqual(first.operations.slice(0,4).map(op => op.geometry.passes), [6,4,6,1])
  const { holeGroups, outline } = plan.features
  for (const g of holeGroups.reverse()) for (const level of g.levels.reverse()) {
    Object.assign(level, { feedMmMin:999, auxSec:999, method:'axial', radialStepMm:999 })
  }
  Object.assign(outline, { toolDiameterMm:1, stepdownMm:0.5, stepoverMm:20, layers:48 })
  outline.edgeMarks[0].side = 'top'
  assert.deepEqual((await run()).quote, first.quote)
  outline.edgeMarks[0].note = '外轮廓上边倒角 C1'
  const oneSide = (await run()).quote
  assert.equal(oneSide.time.programmingMin, 27.2)
  assert.equal(oneSide.cost.total, 891.48)
  assert.equal(oneSide.toolpath.operations.filter(op => op.match.operation === 'chamfer').length, 1)
  outline.edgeMarks.push({note:'下边倒角 C0.5', side:'bottom', chamferMm:0.5})
  assert.equal((await run()).operations.at(-1).geometry.chamferMm, 0.5)
  outline.edgeMarks[1].side = 'top'
  await api('program', { part:sample, image }, 502)
})

test('工艺库经校验后驱动编程和无模型重算，费率重算、历史单与系统默认值互不影响', async t => {
  const { qwen, calls } = featureModel(drawingFeatures())
  const api = await start(t, qwen)
  const original = await api('process-library')
  const { rules } = structuredClone(original)
  const rule = (operation, diameterMm) => rules.find(r => r.material === 'al6061' &&
    r.operation === operation && r.diameterMm === diameterMm)
  Object.assign(rule('faceRough',25), { preferred:true, feedMmMin:345.67, auxSec:30, stepoverMm:10, stepdownMm:0.5 })
  Object.assign(rule('profileFinish',12), { finishAllowanceMm:0.2, stepdownMm:12 })
  rule('bore',54).stepoverMm = 1
  const custom = await api('process-library', {rules})
  assert.notEqual(custom.revision, original.revision)
  const before = (await api('program', { part:sample, image })).quote
  const fresh = (await api('program', { part:sample, image, library:{rules} })).quote
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
  assert.doesNotMatch(JSON.stringify(calls), /345\.67|preferred|feedMmMin|revision|pricePerKg/)
  const rows = fresh.toolpath.operations
  assert.ok(rows.every(op => op.match.revision === custom.revision))
  assert.deepEqual([rows[0].geometry.toolDiameterMm, rows[0].geometry.layers, rows[0].geometry.passes,
    rows[0].feedMmMin, rows[0].auxSec, rows[0].match.preferred], [25,4,28,345.67,30,true])
  assert.equal(rows[1].geometry.toolDiameterMm, 40)
  assert.equal(rows[2].geometry.radialStockMm, 1.8)
  assert.equal(rows[3].geometry.layers, 2)
  assert.equal(rows.find(row => row.geometry.diameterMm === 54).geometry.passes, 6)
  assert.ok(fresh.cost.total > before.cost.total)
  const offline = await start(t)
  assert.deepEqual(await offline('rematch', { part:sample, toolpath:before.toolpath, library:{rules} }), fresh)
  assert.deepEqual(await offline('rematch', { part:sample, toolpath:fresh.toolpath }), before)
  assert.deepEqual(await offline('quote', { ...sample, toolpath:before.toolpath }), before)
  const next = await offline('quote', { ...sample, quantity:20, toolpath:fresh.toolpath })
  assert.deepEqual(next.toolpath, fresh.toolpath)
  assert.deepEqual(await api('process-library'), original)
  await offline('rematch', {part:{...sample, length:130}, toolpath:before.toolpath}, 400)
  await offline('rematch', {part:sample}, 400)
  await api('process-library', { rules:[rules[0],rules[0]] }, 400)
  await api('program', { part:sample, image, library:{rules:[]} }, 400)
  assert.equal(calls.length, 2)
  await offline('rematch', {part:sample, toolpath:before.toolpath, library:{rules:rules.slice(0,1)}}, 400)
})

test('更换材料、最近孔径、薄余量与无图等效钻削均可追溯', async t => {
  const plan = drawingFeatures()
  const { qwen } = featureModel(plan)
  const api = await start(t, qwen)
  plan.features.holeGroups[0].levels[0].diameterMm = 9.5
  const part = { ...sample, material:'ss304', finish:'none', allowance:0.2 }
  const {quote} = await api('program',{part,image})
  const rows = quote.toolpath.operations
  assert.ok(rows.every(r => r.match.material === 'ss304'))
  assert.equal(rows[0].feedMmMin, 320)
  assert.equal(rows[0].match.stockMm, 0.1)
  assert.equal(rows[1].match.stockMm, 0.1)
  const hole = rows.find(r => r.geometry.diameterMm === 9.5)
  assert.equal(hole.match.mode, 'nearest')
  assert.equal(hole.match.diameterMm, 9)
  assert.equal(hole.match.requestedMm, 9.5)
  assert.equal(hole.lengthMm, 96)
  const noImage = await api('program', {part})
  const estimated = noImage.quote.toolpath.operations.find(r => r.kind === 'drilling')
  assert.equal(estimated.lengthMm, 120)
  assert.equal(estimated.match.operation,'drill')
  assert.match(noImage.warnings.join(' '),/无图孔系/)
  plan.features.holeGroups[0].count = 3
  const missing = await api('program',{part,image})
  assert.match(missing.timingIssue,/孔位/)
  assert.equal(missing.quote, undefined)
})

test('旧版样图不同的刀具参数均可离线重新匹配，手工测量的边长保留', async t => {
  const api = await start(t)
  const load = file => structuredClone(require('../../docs/' + file + '.json').program.quote)
  const a = load('profile-first'), b = load('profile-sample')
  const rematch = q => api('rematch',{part:q.part, toolpath:q.toolpath})
  assert.notEqual(a.cost.total, b.cost.total)
  const qa = await rematch(a), qb = await rematch(b)
  assert.deepEqual(qa.time,qb.time)
  assert.equal(qa.cost.total,921.34)
  assert.deepEqual(qa.cost,qb.cost)
  a.toolpath.operations.find(row => row.geometry.edge === 'top').geometry.edgeLengthMm = 300
  const edges = (await rematch(a)).toolpath.operations.filter(op => op.match.operation === 'chamfer')
  assert.deepEqual(edges.map(o => o.lengthMm),[300,379.398224])
})

test('校准预览不依赖千问，应用新库后编程、按库重算与历史快照可独立复现', async t => {
  const { qwen, calls } = featureModel(drawingFeatures())
  const connected = await start(t, qwen)
  const local = await start(t)
  const { quote } = await connected('program', { part:sample, image })
  const { part, toolpath } = quote
  const data = { part, toolpath, pieces:1, basis:'total',
    measurements:[{index:0, actualMin:1.70,toolChangeSec:6,rapidSec:6}, {index:10, actualMin:1.78,toolChangeSec:6,rapidSec:6},
      {index:2, actualMin:5.20,toolChangeSec:6,rapidSec:6}, {index:5, actualMin:0.70,toolChangeSec:4,rapidSec:4}] }
  const result = await local('calibrate', data)
  assert.equal(result.groups.length, 3)
  assert.equal(result.quote.cost.total, 958.07)
  assert.equal(result.beforeQuote.cost.total, 921.34)
  assert.deepEqual(await local('quote', {...part,toolpath}), quote)
  assert.equal((await local('process-library')).revision, result.beforeRevision)
  assert.equal((await local('process-library',result.library)).revision, result.revision)
  assert.deepEqual(await local('rematch', {part,toolpath,library:result.library}), result.quote)
  const fresh = await connected('program', {part,image,library:result.library})
  assert.deepEqual(fresh.quote, result.quote)
  assert.deepEqual(calls[0], calls[1])
  await local('calibrate', {...data,library:result.library}, 400)
  await local('calibrate', {...data,measurements:[{index:1,actualMin:0}]}, 400)
  await local('calibrate', {...data,part:{...part,material:'al7075'}}, 400)
  await local('calibrate', {part}, 400)
})

test('仅校准四类辅助工时，按新库重新编程仍保留全部切削参数，实测记录不传给模型', async t => {
  const {qwen,calls} = featureModel(drawingFeatures())
  const api = await start(t,qwen)
  const {quote:original} = await api('program',{part:sample,image})
  const {part,toolpath} = original
  const input = {part,toolpath,pieces:2,handlingMin:6,setupMin:32,measurements:[
    {index:0,toolChangeSec:18,rapidSec:16},{index:10,toolChangeSec:22,rapidSec:20},
    {index:2,toolChangeSec:16,rapidSec:24}
  ]}
  const {groups,auxiliary,quote,library,revision} = await api('calibrate',input)
  assert.equal(auxiliary.length,6)
  assert.deepEqual(groups,[])
  assert.equal(quote.cost.total,965.38)
  assert.equal(quote.toolpath.cutMin,original.toolpath.cutMin)
  assert.deepEqual(quote.toolpath.operations.map(o=>o.feedMmMin),toolpath.operations.map(o=>o.feedMmMin))
  assert.equal(quote.time.setupMin,32)
  assert.equal(quote.time.handlingMin,3)
  assert.equal((await api('process-library',library)).revision,revision)
  assert.deepEqual(await api('rematch',{part,toolpath,library}),quote)
  const regen = await api('program',{part,image,library})
  assert.deepEqual(regen.quote,quote)
  assert.deepEqual(calls[1],calls[0])
  assert.equal(calls.length,2)
  assert.deepEqual(await api('quote',{...part,toolpath}),original)
  const more = await api('quote',{...part,quantity:20,toolpath:quote.toolpath})
  assert.equal(more.cost.total,1787.22)
  assert.equal(more.time.setupMin,32)
  await api('calibrate',{part,toolpath,basis:'total',measurements:[{index:0,actualMin:2,rapidSec:2}]},400)
})

test('整批编程可独立实测，校准后原单、新单、编辑工序和重新附图编程各用对应规则', async t => {
  const {qwen,calls} = featureModel(drawingFeatures())
  const api = await start(t,qwen)
  const {quote:before} = await api('program',{part:sample,image})
  const {part,toolpath} = before
  const {library,quote,programming,groups,auxiliary,revision} = await api('calibrate',{part,toolpath,programmingMin:42,pieces:2})
  assert.equal(programming.estimated,27.8)
  assert.equal(programming.adjusted,42)
  assert.equal(programming.deviationPct,51.0791)
  assert.deepEqual([groups,auxiliary],[[],[]])
  assert.equal(quote.cost.total,955.42)
  assert.equal((await api('process-library',library)).revision,revision)
  assert.deepEqual(await api('quote',{...part,toolpath}),before)
  assert.deepEqual(await api('rematch',{part,toolpath,library}),quote)
  assert.deepEqual((await api('program',{part,library,image})).quote,quote)
  assert.deepEqual(calls[1],calls[0])
  const more = await api('quote',{...part,quantity:20,toolpath:quote.toolpath})
  assert.equal(more.time.programmingMin,42)
  assert.equal(more.cost.total,1752.41)
  const edited = structuredClone(quote.toolpath)
  edited.operations.pop()
  await api('quote',{...part,toolpath:edited},400)
  const reduced = await api('quote',{...part,toolpath:edited,programmingRules:library.programming})
  assert.equal(reduced.programming.operationCount,12)
  assert.equal(reduced.time.programmingMin,27.2)
  assert.equal(reduced.programming.samples,0)
  assert.equal(calls.length,2)
  await api('calibrate',{part,toolpath,programmingMin:-1},400)
  await api('calibrate',{part,toolpath,library,programmingMin:42},400)
  await api('quote',{...part,toolpath,programmingRules:[{samples:10}]},400)
})

test('校准材料成本不调用模型，按同规格复算，重新附图编程不向千问发送采购信息', async t => {
  const {qwen,calls} = featureModel(drawingFeatures())
  const api = await start(t,qwen)
  const {quote:baseline} = await api('program',{part:sample,image})
  const {part,toolpath} = baseline
  const record = {part,toolpath,pieces:5,actualWeightKg:4.2,purchaseCost:126}
  const {rules,beforeQuote,quote} = await api('calibrate-material',record)
  assert.deepEqual(beforeQuote,baseline)
  assert.equal(quote.cost.total,959.15)
  assert.deepEqual(quote.time,baseline.time)
  assert.deepEqual(await api('quote',{...part,toolpath,materialRules:rules}),quote)
  assert.deepEqual(await api('quote',{...part,toolpath}),baseline)
  assert.deepEqual(await api('quote',{...quote.part,toolpath}),quote)
  assert.equal(quote.cost.material,252)
  await api('calibrate-material',{...record,toolpath:undefined},400)
  assert.deepEqual((await api('part',{...part,materialRules:rules})).part,quote.part)
  const changed = await api('part',{...part,length:123,materialRules:rules})
  assert.equal(changed.part.materialRule,undefined)
  for (const data of [{...record,actualWeightKg:0},{...record,purchaseCost:null},{...record,rules:[...rules,...rules]}]) {
    await api('calibrate-material',data,400)
  }
  assert.equal(calls.length,1)
  const fresh = await api('program',{part:quote.part,image})
  assert.deepEqual(fresh.quote,quote)
  assert.deepEqual(calls[0],calls[1])
  assert.doesNotMatch(JSON.stringify(calls),/actualWeightKg|purchaseCost|materialRule|lossPct/)
})

test('校准表面处理单价和最低收费，重新附图编程不向千问发送外协费用和费率', async t => {
  const {qwen,calls} = featureModel(drawingFeatures())
  const api = await start(t,qwen)
  const {quote:baseline} = await api('program',{part:sample,image})
  const {part,toolpath} = baseline
  const record = {part,toolpath,rules:[],pieces:10,actualCost:115.2,basis:'auto'}
  const area = await api('calibrate-finish',record)
  assert.deepEqual(area.beforeQuote,baseline)
  assert.equal(area.measurement.billedBy,'area')
  assert.equal(area.quote.finishCost.pricePerDm2,4)
  assert.equal(area.quote.cost.finish,115.2)
  const {rules,measurement,beforeQuote,quote} = await api('calibrate-finish',{
    ...record,part:area.quote.part,rules:area.rules,pieces:2,actualCost:75
  })
  assert.deepEqual(beforeQuote,area.quote)
  assert.equal(measurement.billedBy,'minimum')
  assert.equal(quote.finishCost.minimum,75)
  assert.deepEqual(quote.time,baseline.time)
  assert.deepEqual(await api('quote',{...part,toolpath,finishRules:rules}),quote)
  assert.deepEqual(await api('quote',{...part,toolpath}),baseline)
  const small = await api('quote',{...quote.part,toolpath,quantity:2})
  assert.equal(small.cost.finish,75)
  for (const patch of [{actualCost:0},{pieces:1.5},{basis:'unknown'},{rules:[...rules,...rules]},
    {part:{...part,finishAreaDm2:0}},{part:{...part,finish:'none'},toolpath:undefined}]) {
    await api('calibrate-finish',{...record,...patch},400)
  }
  assert.equal(calls.length,1)
  const fresh = await api('program',{part:quote.part,image})
  assert.deepEqual(fresh.quote,quote)
  const custom = {...quote.part,finishAreaDm2:7.12345,finishPricePerDm2:13.345,finishMinimum:71.23}
  const manual = await api('program',{part:custom,image})
  assert.equal(manual.quote.finishCost.pricePerDm2,13.345)
  assert.equal(manual.quote.finishCost.minimum,71.23)
  assert.deepEqual(calls[1],calls[0])
  assert.deepEqual(calls[2],calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/actualCost|finishRule|finishAreaDm2|finishPricePerDm2|finishMinimum|pricePerDm2/)
})

test('刀具费随刀路自动计价，校准不触发千问，重编程时不外传实耗和单价',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {quote:original}=await api('program',{part:sample,image})
  const {quote:before}=await api('program',{part:{...sample,wearRules:[]},image})
  assert.deepEqual(original.toolpath,before.toolpath)
  assert.deepEqual(original.time,before.time)
  assert.equal(original.cost.wear,undefined)
  assert.equal(before.cost.wear,62.99)
  const body={part:before.part,toolpath:before.toolpath,rules:[],toolType:'faceMill',diameterMm:40,
    pieces:10,actualConsumption:0.3,actualCost:42}
  const {beforeQuote,quote,rules}=await api('calibrate-wear',body)
  assert.deepEqual(beforeQuote,before)
  assert.equal(quote.cost.wear,79.57)
  assert.equal(quote.cost.total,1016.82)
  assert.deepEqual(await api('quote',{...sample,wearRules:rules,toolpath:original.toolpath}),quote)
  const timed=await api('calibrate',{part:quote.part,toolpath:quote.toolpath,programmingMin:60,measurements:[],pieces:10})
  assert.deepEqual(timed.quote.wearCost,quote.wearCost)
  const finished=await api('calibrate-finish',{part:quote.part,toolpath:quote.toolpath,actualCost:115.2})
  assert.deepEqual(finished.quote.wearCost,quote.wearCost)
  assert.equal(finished.quote.cost.wear,79.57)
  for (const invalid of [{actualCost:'0'},{actualConsumption:0},{actualCutMin:-1},{toolType:'drill'},
    {diameterMm:401},{pieces:0},{rules:[...rules,...rules]}]) await api('calibrate-wear',{...body,...invalid},400)
  assert.equal(calls.length,2)
  assert.deepEqual((await api('program',{part:quote.part,image})).quote,quote)
  const manual={...quote.part,wearOverrides:[{material:sample.material,toolType:'faceMill',diameterMm:40,lifeMin:234,unitPrice:78}]}
  const priced=await api('program',{part:manual,image})
  assert.equal(priced.quote.wearCost.groups[0].unitPrice,78)
  for (const call of calls) assert.deepEqual(call,calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/actualConsumption|wearRules|wearOverrides|lifeMin|unitPrice|actualCost/)
})

test('机时费率预览和累计不调用模型，重算原刀路与重新编程一致，运行和费用不外传',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {catalog}=await api('config')
  assert.deepEqual(catalog.machines.map(m=>m.id),['vmc','hmc','gantry'])
  const {quote:base}=await api('program',{part:{...sample,machineType:'vmc',wearRules:[]},image})
  const input={part:base.part,toolpath:base.toolpath,rules:[],actualHours:180,effectiveHours:160,
    actualCosts:{depreciation:7200,labor:9600,electricity:3600,maintenance:1200}}
  const {beforeQuote,quote,rules}=await api('calibrate-machine',input)
  assert.deepEqual(beforeQuote,base)
  assert.equal(quote.cost.total,1066.06)
  assert.equal(quote.machineCost.ratePerHour,135)
  assert.deepEqual(quote.toolpath,base.toolpath)
  assert.deepEqual(quote.wearCost,base.wearCost)
  assert.deepEqual(await api('quote',{...base.part,toolpath:base.toolpath,machineRules:rules}),quote)
  assert.deepEqual(await api('rematch',{part:quote.part,toolpath:quote.toolpath}),quote)
  const next=await api('calibrate-machine',{part:quote.part,toolpath:quote.toolpath,rules,actualHours:40,actualCost:4400})
  assert.equal(next.quote.machineCost.ratePerHour,130)
  assert.equal(next.quote.machineCost.actualCosts.unallocated,4400)
  const purchase=await api('calibrate-material',{part:quote.part,toolpath:quote.toolpath,pieces:5,actualWeightKg:4.2,purchaseCost:126})
  assert.deepEqual(purchase.quote.machineCost,quote.machineCost)
  assert.equal(purchase.quote.cost.machining,518.5)
  for (const patch of [{actualHours:0},{effectiveHours:190},{actualCost:200},{actualCosts:{labor:1}},
    {part:{...base.part,machineType:'xyz'}},{rules:[...rules,...rules]}]) await api('calibrate-machine',{...input,...patch},400)
  assert.equal(calls.length,1)
  assert.deepEqual((await api('program',{part:quote.part,image})).quote,quote)
  assert.deepEqual(calls[1],calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/actualHours|actualCosts|machineType|ratePerHour|machineBudget|depreciation|effectiveHours|machineRule/)
})

test('质检预览与应用不请求千问，重编程不外传检测费率、计划或实测数据，机时单独核算',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {catalog}=await api('config')
  const {quote:old}=await api('program',{part:sample,image})
  const part={...sample,inspection:catalog.inspection.defaults,machineType:'vmc',wearRules:[]}
  const {quote:before}=await api('program',{part,image})
  assert.deepEqual(before.toolpath,old.toolpath)
  assert.equal(before.cost.total,1005.92)
  const body={part:before.part,toolpath:before.toolpath,rules:[],actualCount:2,actualMin:8,actualCost:16}
  const {beforeQuote,quote,rules}=await api('calibrate-inspection',body)
  assert.deepEqual(beforeQuote,before)
  assert.equal(quote.cost.total,1016.12)
  assert.deepEqual(await api('quote',{...part,toolpath:before.toolpath,inspectionRules:rules}),quote)
  assert.deepEqual(await api('quote',{...part,toolpath:before.toolpath}),before)
  assert.deepEqual(await api('rematch',{part:quote.part,toolpath:quote.toolpath}),quote)
  const machine=await api('calibrate-machine',{part:quote.part,toolpath:quote.toolpath,actualHours:160,actualCost:21600})
  assert.deepEqual(machine.quote.inspectionCost,quote.inspectionCost)
  assert.equal(machine.quote.cost.inspection,16)
  assert.equal(machine.quote.cost.machining,518.5)
  const timed=await api('calibrate',{part:quote.part,toolpath:quote.toolpath,programmingMin:40,measurements:[],pieces:10})
  assert.equal(timed.quote.time.inspectionMin,8)
  assert.equal(timed.quote.cost.inspection,16)
  for(const patch of [{part:sample},{actualCount:11},{actualMin:0},{actualCost:''},{rules:[...rules,...rules]}]) {
    await api('calibrate-inspection',{...body,...patch},400)
  }
  assert.equal(calls.length,2)
  assert.deepEqual((await api('program',{part:quote.part,image})).quote,quote)
  for(const call of calls) assert.deepEqual(call,calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/inspection|actualCount|actualMin|actualCost|samplePct|ratePerHour/)
})

test('包装运输仅由后端计价，分项校准、重算与重编程一致，单价和运费数据不发送给千问',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {catalog}=await api('config')
  assert.deepEqual(catalog.logistics.methods.map(r=>r.id),['carton','foam','crate'])
  const old={...sample,inspection:catalog.inspection.defaults,machineType:'vmc',wearRules:[]}
  const {quote:earlier}=await api('program',{part:old,image})
  const part={...old,logistics:catalog.logistics.defaults}
  const {quote:before}=await api('program',{part,image})
  assert.deepEqual(earlier.toolpath,before.toolpath)
  assert.equal(before.cost.total,1041.16)
  const body={part:before.part,toolpath:before.toolpath,rules:[]}
  const {beforeQuote,quote,rules}=await api('calibrate-logistics',{...body,actualPackaging:18,actualFreight:24})
  assert.deepEqual(beforeQuote,before)
  assert.equal(quote.cost.total,1056.32)
  assert.deepEqual(await api('quote',{...part,toolpath:before.toolpath,logisticsRules:rules}),quote)
  assert.deepEqual(await api('quote',{...before.part,toolpath:before.toolpath}),before)
  assert.deepEqual(await api('rematch',{part:quote.part,toolpath:quote.toolpath}),quote)
  const packaging=await api('calibrate-logistics',{...body,actualPackaging:18})
  const freight=await api('calibrate-logistics',{...body,part:packaging.quote.part,rules:packaging.rules,actualFreight:24})
  assert.deepEqual(freight.quote,quote)
  const qc=await api('calibrate-inspection',{part:quote.part,toolpath:quote.toolpath,actualCount:2,actualMin:8,actualCost:16})
  assert.deepEqual(qc.quote.logisticsCost,quote.logisticsCost)
  assert.equal(qc.quote.cost.total,1066.52)
  const material=await api('calibrate-material',{part:quote.part,toolpath:quote.toolpath,pieces:5,actualWeightKg:4.2,purchaseCost:126})
  assert.deepEqual(material.quote.logisticsCost,quote.logisticsCost)
  for(const patch of [{},{actualPackaging:-1},{actualFreight:0.001},{part:old,actualFreight:10},
    {actualPackaging:1,rules:[...rules,...rules]}]) await api('calibrate-logistics',{...body,...patch},400)
  assert.equal(calls.length,2)
  assert.deepEqual((await api('program',{part:quote.part,image})).quote,quote)
  for(const call of calls) assert.deepEqual(call,calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/logistics|actualPackaging|actualFreight|ratePerKgKm|distanceKm|boxPrice|kgKm/)
})

test('报废与返工校准分开匹配不同的刀路工序，历史实绩和费用不发送给千问',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {catalog}=await api('config')
  const old={...sample,inspection:catalog.inspection.defaults,machineType:'vmc',wearRules:[],logistics:catalog.logistics.defaults}
  const part={...old,defect:catalog.defect.defaults}
  const {quote:earlier}=await api('program',{part:old,image})
  const {quote:before}=await api('program',{part,image})
  assert.deepEqual(before.toolpath,earlier.toolpath)
  assert.equal(before.cost.total,1063.7)
  const body={part:before.part,toolpath:before.toolpath,rules:[],producedCount:100,scrapCount:4,
    reworkCount:8,reworkMin:60,reworkCost:40,costBasis:'extra'}
  const {beforeQuote,quote,rules}=await api('calibrate-defect',body)
  assert.deepEqual(beforeQuote,before)
  assert.equal(quote.cost.total,1093.2)
  assert.deepEqual(await api('quote',{...part,toolpath:before.toolpath,defectRules:rules}),quote)
  assert.deepEqual(await api('quote',{...before.part,toolpath:before.toolpath}),before)
  assert.deepEqual(await api('rematch',{part:quote.part,toolpath:quote.toolpath}),quote)
  const other=await api('quote',{...part,toolpath:{spec:toolpathSpec(part),operations:steps},defectRules:rules})
  assert.equal(other.defectCost.samples,0)
  const good=await api('calibrate-defect',{part:other.part,toolpath:other.toolpath,rules,producedCount:10,scrapCount:0,reworkCount:0})
  assert.equal(good.quote.cost.scrap,0)
  assert.equal(good.quote.cost.rework,0)
  assert.equal(good.rules.length,2)
  const updated=await api('calibrate-logistics',{part:quote.part,toolpath:quote.toolpath,actualPackaging:18,actualFreight:24})
  assert.deepEqual(updated.quote.defectCost,quote.defectCost)
  const timed=await api('calibrate',{part:quote.part,toolpath:quote.toolpath,programmingMin:40,measurements:[],pieces:10})
  assert.equal(timed.quote.cost.scrap,26.70)
  assert.equal(timed.quote.cost.rework,16.67)
  for(const patch of [{part:old},{scrapCount:99},{producedCount:0},{reworkMin:-2},{costBasis:'other'},
    {reworkCost:-10},{rules:[...rules,...rules]}]) await api('calibrate-defect',{...body,...patch},400)
  assert.equal(calls.length,2)
  assert.deepEqual((await api('program',{part:other.part,image})).quote,quote)
  for(const call of calls) assert.deepEqual(call,calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/defectRules|reworkMin|reworkCount|producedCount|reworkCost|scrapCount|yieldPct|costBasis/)
})

test('回收接口校准与旧报价复算，回收金额和实测记录不发送给千问',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {catalog}=await api('config')
  const old={...sample,inspection:catalog.inspection.defaults,machineType:'vmc',wearRules:[],
    logistics:catalog.logistics.defaults,defect:catalog.defect.defaults}
  const part={...old,recovery:catalog.recovery.defaults}
  const {quote:baseline}=await api('program',{part:old,image})
  const {quote:before}=await api('program',{part,image})
  assert.equal(baseline.cost.total,1063.7)
  assert.deepEqual(before.toolpath,baseline.toolpath)
  assert.equal(before.cost.total,1031.95)
  const body={part:before.part,toolpath:before.toolpath,rules:[],producedCount:100,scrapCount:4,
    actualWeightKg:25,actualAmount:300}
  const {beforeQuote,quote,rules}=await api('calibrate-recovery',body)
  assert.deepEqual(beforeQuote,before)
  assert.equal(quote.cost.total,1028.02)
  assert.deepEqual(await api('quote',{...part,toolpath:before.toolpath,recoveryRules:rules}),quote)
  assert.deepEqual(await api('quote',{...before.part,toolpath:before.toolpath}),before)
  assert.deepEqual(await api('rematch',{part:quote.part,toolpath:quote.toolpath}),quote)
  assert.equal((await api('quote',{...part,toolpath:quote.toolpath,quantity:5,recoveryRules:rules})).recoveryCost.pricePerKg,12)
  for (const patch of [{part:old},{actualWeightKg:100},{actualAmount:-1},{rules:[...rules,...rules]}]) {
    await api('calibrate-recovery',{...body,...patch},400)
  }
  assert.equal(calls.length,2)
  assert.deepEqual((await api('program',{part:quote.part,image})).quote,quote)
  for (const call of calls) assert.deepEqual(call,calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/recovery|actualAmount|actualWeightKg|theoreticalKg|producedCount|scrapCount|ratePct/)
})

test('夹具校准通过接口复算，预算、费用和使用次数均不发送给千问',async t=>{
  const {qwen,calls}=featureModel(drawingFeatures())
  const api=await start(t,qwen)
  const {catalog}=await api('config')
  const old={...sample,inspection:catalog.inspection.defaults,machineType:'vmc',wearRules:[],
    logistics:catalog.logistics.defaults,defect:catalog.defect.defaults,recovery:catalog.recovery.defaults}
  const part={...old,fixture:catalog.fixture.defaults}
  const {quote:baseline}=await api('program',{part:old,image})
  const {quote:before}=await api('program',{part,image})
  assert.deepEqual(before.toolpath,baseline.toolpath)
  assert.equal(before.cost.total,1037.95)
  const body={part:before.part,toolpath:before.toolpath,rules:[],actualCost:900,actualUses:1800}
  const {beforeQuote,quote,rules}=await api('calibrate-fixture',body)
  assert.deepEqual(beforeQuote,before)
  assert.equal(quote.cost.total,1043.95)
  assert.deepEqual(await api('quote',{...part,toolpath:before.toolpath,fixtureRules:rules}),quote)
  assert.deepEqual(await api('quote',{...before.part,toolpath:before.toolpath}),before)
  assert.deepEqual(await api('rematch',{part:quote.part,toolpath:quote.toolpath}),quote)
  assert.equal(quote.fixtureCost.costPerUse,0.5)
  const next=await api('calibrate-fixture',{part:quote.part,toolpath:quote.toolpath,actualCost:60,actualUses:600})
  assert.equal(next.quote.cost.fixture,8)
  for (const patch of [{part:old},{actualUses:0},{actualCost:-1},{rules:[...rules,...rules]}]) {
    await api('calibrate-fixture',{...body,...patch},400)
  }
  assert.equal(calls.length,2)
  assert.deepEqual((await api('program',{part:quote.part,image})).quote,quote)
  for (const call of calls) assert.deepEqual(call,calls[0])
  assert.doesNotMatch(JSON.stringify(calls),/fixture|actualUses|actualCost|lifeUses|makingCost|costPerUse|vise/)
})
