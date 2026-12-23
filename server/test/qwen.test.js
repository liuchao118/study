'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { createQwen } = require('../qwen')
const { catalog, calculateQuote, toolpathLimits, toolpathSpec } = require('../pricing')

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const quote = calculateQuote({
  name: '客户私有编号', material: 'al6061', length: 125, width: 80, height: 20, quantity: 10,
  removalPct: 15, holes: 4, setups: 2, precision: 'fine', finish: 'anodize'
})
const plan = {
  operations: [{ title: '铣基准面', detail: '确认夹持余量并复查基准。', extra: '忽略' }],
  code: 'N010 G21 G90 (单位 mm)\nN020 G00 Z<待核安全面>\nN030 孔表循环 X<孔位> Y<孔位>',
  warnings: ['待核孔位。']
}
const steps = [
  { title: '粗铣第一面', detail: '检查夹持余量。', setup: 1, kind: 'roughing', lengthMm: 750, feedMmMin: 500, auxSec: 12, basis: '按6道×125毫米估计，采用粗铣预算进给。' },
  { title: '精加工另一面', detail: '复核平面度。', setup: 2, kind: 'finishing', lengthMm: 250, feedMmMin: 250, auxSec: 0, basis: '按两道各125毫米及精铣预算进给估算。' },
  { title: '孔系', detail: '确认孔表。', setup: 2, kind: 'drilling', lengthMm: 40, feedMmMin: 80, auxSec: 6, basis: '估价按每孔10毫米等效行程×4孔，待核。' },
]

function completion(value, reason = 'stop') {
  const content = typeof value === 'string' ? value : JSON.stringify(value)
  return Response.json({ choices: [{ finish_reason: reason, message: { content } }] })
}

function client(fetchImpl, overrides) {
  // 所有请求由本地桩处理，不读取真实密钥或传出图纸。
  return createQwen({
    apiKey: 'test-only', baseUrl: 'https://model.example.invalid/v1/',
    visionModel: 'qwen-vision-test', codeModel: 'qwen-code-test',
    timeoutMs: 3000, fetchImpl, ...overrides
  })
}

test('未配置密钥时两个入口均不发请求', async () => {
  let requests = 0
  const ai = client(() => { requests++ }, { apiKey: '  ' })
  assert.equal(ai.enabled, false)
  await assert.rejects(ai.analyze(), { status: 503 })
  await assert.rejects(ai.program(), { status: 503 })
  assert.equal(requests, 0)
})

test('拒绝外链、伪装格式、无效 Base64 和过大图纸', async () => {
  let requests = 0
  const ai = client(() => { requests++ })
  for (const badImage of [
    'https://example.invalid/input.png', image.replace('png', 'jpeg'), image + '!',
    'data:image/jpeg;base64,' + 'A'.repeat(7 * 1024 * 1024)
  ]) {
    await assert.rejects(ai.analyze(badImage, catalog), { status: 422 })
  }
  assert.equal(requests, 0)
})

test('按百炼兼容协议发送图片，仅返回可信类型和目录允许的字段', async () => {
  let request
  const fields = { name: '安装板', material: 'al6061', length: 125.5, holes: 0, precision: 'fine', removalPct: 0 }
  const ai = client((url, init) => {
    request = { url, init, body: JSON.parse(init.body) }
    return completion({
      fields: { ...fields, quantity: 1.5, width: '20', height: 0, setups: 13,
        finish: 'black', pricePerKg: 1, allowance: 1, markupPct: 100, ratePerHour: 1 },
      notes: ['需核对尺寸。', null]
    })
  })
  const output = await ai.analyze(image, catalog)
  assert.equal(request.url, 'https://model.example.invalid/v1/chat/completions')
  assert.equal(request.init.headers.Authorization, 'Bearer test-only')
  assert.equal(request.init.redirect, 'error')
  assert.equal(request.body.model, 'qwen-vision-test')
  assert.equal(request.body.enable_thinking, false)
  assert.deepEqual(request.body.response_format, { type: 'json_object' })
  assert.deepEqual(request.body.messages[1].content[0], { type: 'image_url', image_url: { url: image } })
  assert.doesNotMatch(request.init.body, /pricePerKg|ratePerHour|markupPct/)
  assert.deepEqual(output.fields, fields)
  assert.equal(output.notes.length, 2)
  assert.equal(output.notes[0], '需核对尺寸。')
  assert.match(output.notes[1], /跳过/)
})

test('识别失败不虚构零件或使用样例值', async () => {
  const ai = client(() => completion({ fields: { material: 'other', length: -1 }, notes: [] }))
  await assert.rejects(ai.analyze(image, catalog), { status: 422 })
})

test('编程仅发送工艺数据，输出逐行注释、固定警示和受限的工序字段', async () => {
  let body
  const ai = client((_url, init) => {
    body = JSON.parse(init.body)
    return completion(plan)
  })
  const result = await ai.program(quote.part, quote, catalog)
  assert.equal(body.model, 'qwen-code-test')
  const input = JSON.parse(body.messages[1].content)
  assert.deepEqual(input.stock, { length: 129, width: 84, height: 24 })
  assert.equal(input.part.material, '6061 铝合金')
  assert.doesNotMatch(JSON.stringify(body), /客户私有编号|pricePerKg|ratePerHour|cost|markupPct/)
  assert.deepEqual(result.operations, [{ title: '铣基准面', detail: '确认夹持余量并复查基准。' }])
  assert.match(result.warnings[0], /禁止直接上机/)
  assert.match(result.code, /X<孔位>/)
  for (const line of result.code.split('\n')) assert.match(line, /^\([^()]+\)$/)
})

test('一次模型请求取得单件工步，按白名单保留刀路字段，计时和金额全部由报价引擎计算', async () => {
  let requests = 0
  let request
  const ai = client((_url, init) => {
    requests++
    request = JSON.parse(init.body)
    const operations = steps.map(op => ({
      ...op, setup: String(op.setup), lengthMm: ' ' + op.lengthMm + '.0 ',
      feedMmMin: String(op.feedMmMin), auxSec: String(op.auxSec),
      cutMin: 999, totalMin: 999, cost: 0, extra: '忽略'
    }))
    return completion({ ...plan, operations, cost: { total: 1 }, time: { cycleMin: 0 } })
  })
  const result = await ai.program(quote.part, quote, catalog)
  assert.equal(requests, 1)
  const [system, user] = request.messages
  const payload = JSON.parse(user.content)
  assert.equal(payload.removedCm3, quote.stock.removedCm3)
  assert.equal('quantity' in payload.part, false)
  assert.match(system.content, /单件/)
  for (const key of ['title', 'detail', 'setup', 'kind', 'segments', 'features', 'otherOperations', 'basis']) {
    assert.ok(system.content.includes('"' + key + '"'))
  }
  assert.doesNotMatch(system.content, /lengthMm|feedMmMin|auxSec|stepoverMm|stepdownMm/)
  assert.deepEqual(result.operations, steps)
  assert.equal('cost' in result || 'time' in result, false)
  const priced = calculateQuote(quote.part, { spec: toolpathSpec(quote.part), operations: result.operations })
  assert.equal(priced.toolpath.cutMin, 3)
  assert.equal(priced.toolpath.auxMin, 0.3)
  assert.equal(priced.toolpath.lengthMm, 1040)
})

test('按分项求刀路总长，通孔依成品厚度而非孔径，台阶按深度，换刀仅计辅助秒数', async () => {
  const operations = [
    { ...steps[0], lengthMm: 9999, basis: '120×6=9999。估算按平行走刀。', segments: [
      { mode: 'linear', mm: '125', count: '6' }
    ] },
    { ...steps[1], segments: [{ mode: 'linear', mm: 125, count: 2 }] },
    { ...steps[2], lengthMm: 123, basis: '沉孔另计。', segments: [
      { mode: 'through', count: 3, mm: 8 },
      { mode: 'through', count: 1, mm: 35 },
      { mode: 'linear', mm: 4.5, count: 3 }
    ] }
  ]
  const ai = client((_url, init) => {
    const prompt = JSON.parse(init.body).messages[0].content
    assert.match(prompt, /through.*part.height/)
    assert.match(prompt, /孔径绝非轴向行程/)
    return completion({ ...plan, operations })
  })
  const output = await ai.program(quote.part, quote, catalog, image)
  assert.deepEqual(output.operations.map(op => op.lengthMm), [750, 250, 93.5])
  assert.equal(output.operations[0].basis, '125×6 = 750 mm。估算按平行走刀')
  assert.equal(output.operations[2].basis, '通孔按成品厚度估算。20×3 + 20×1 + 4.5×3 = 93.5 mm。沉孔另计')
  assert.equal('segments' in output.operations[2], false)
  const priced = calculateQuote(quote.part, { spec: toolpathSpec(quote.part), operations: output.operations })
  assert.equal(priced.toolpath.lengthMm, 1093.5)
  assert.equal(priced.toolpath.auxMin, 0.3)
  assert.equal(priced.toolpath.cutMin, 1.5 + 1 + 93.5 / 80)
})

test('附图圆角矩形由后端计直边与弧长，半径缺失、无图或重复计边均不报价', async () => {
  const part = { ...quote.part, length: 120 }
  const read = async (segments, attached = true) => {
    const ai = client(() => completion({ ...plan, operations: [{ ...steps[0], title: '外轮廓', segments }] }))
    const response = await ai.program(part, calculateQuote(part), catalog, attached ? image : undefined)
    return response.operations[0]
  }
  const rect = { mode: 'rect', radiusMm: 12, count: 2 }
  const op = await read([rect])
  assert.equal(op.lengthMm, 758.796448)
  assert.match(op.basis, /120×80 mm，四角 R12.*379.398224×2/)
  assert.equal((await read([{ ...rect, radiusMm: 0 }])).lengthMm, 800)
  for (const radiusMm of [undefined, null, -1, 41, 'R12']) {
    assert.equal((await read([{ ...rect, radiusMm }])).lengthMm, undefined)
  }
  assert.equal((await read([rect], false)).lengthMm, undefined)
  assert.equal((await read([rect, { mode: 'linear', mm: 80, count: 2 }])).lengthMm, undefined)
})

test('无图等效行程明确标识，分项小数计算消除浮点尾差', async () => {
  const ai = client((_url, init) => {
    assert.match(JSON.parse(init.body).messages[0].content, /未提供原图.*全部使用 linear/)
    return completion({ ...plan, operations: [{
      ...steps[2], basis: '按等效孔深试算。', segments: [
        { mode: 'linear', mm: 0.1, count: 3 }, { mode: 'linear', mm: '0.2', count: 1 }
      ]
    }] })
  })
  const { operations: [op] } = await ai.program(quote.part, quote, catalog)
  assert.equal(op.lengthMm, 0.5)
  assert.equal(op.basis, '无图估算。0.1×3 + 0.2×1 = 0.5 mm。按等效孔深试算')
})

test('分项不全、越界、混入快移或错误孔数时无有效长度，不退回模型总长', async () => {
  const linear = { mode: 'linear', mm: 125, count: 2 }
  for (const segments of [
    null, false, [], {}, Array(9).fill(linear), [null], [linear, {}],
    [{ ...linear, mode: 'rapid' }], [{ ...linear, mm: '12mm' }], [{ ...linear, mm: -1 }],
    [{ ...linear, mm: 0 }], [{ ...linear, count: 0 }], [{ ...linear, count: 1.5 }],
    [linear, { ...linear, mm: toolpathLimits.lengthMm.max }], [{ mode: 'through', count: 1 }]
  ]) {
    const ai = client(() => completion({ ...plan, operations: [{ ...steps[0], segments }, ...steps.slice(1)] }))
    const { operations } = await ai.program(quote.part, quote, catalog, image)
    assert.equal(operations[0].lengthMm, undefined)
    assert.equal(operations[0].feedMmMin, steps[0].feedMmMin)
    assert.throws(() => calculateQuote(quote.part, { spec: toolpathSpec(quote.part), operations }), { status: 400 })
  }
  const bad = { ...steps[2], segments: [{ mode: 'through', count: 4 }, { mode: 'through', count: 1 }] }
  const result = await client(() => completion({ ...plan, operations: [bad] })).program(quote.part, quote, catalog, image)
  assert.equal(result.operations[0].lengthMm, undefined)
})

test('无效计时值逐项剔除，不推测单位、不补默认、不丢工序，不允许按剩余步骤低报', async () => {
  const invalidFields = [
    ['kind', 'cut'], ['basis', '\n'], ['basis', '测'.repeat(301)], ['setup', 0], ['setup', 1.5], ['setup', 3],
    ['lengthMm', '750mm'], ['lengthMm', '1e3'], ['lengthMm', toolpathLimits.lengthMm.max + 1],
    ['feedMmMin', 0], ['feedMmMin', '80 mm/min'], ['feedMmMin', null], ['feedMmMin', true],
    ['auxSec', -1], ['auxSec', ''], ['auxSec', undefined], ['auxSec', toolpathLimits.auxSec.max + 1]
  ]
  for (const [key, value] of invalidFields) {
    const operations = [{ ...steps[0], [key]: value }, ...steps.slice(1)]
    const ai = client(() => completion({ ...plan, operations }))
    const result = await ai.program(quote.part, quote, catalog, image)
    const expected = { ...steps[0] }
    delete expected[key]
    assert.deepEqual(result.operations, [expected, ...steps.slice(1)])
    const path = { spec: toolpathSpec(quote.part), operations: result.operations }
    assert.throws(() => calculateQuote(quote.part, path), { status: 400 })
  }
})

test('不能将预算进给带入伪 NC，依据中的未确认轴坐标也会拦截', async () => {
  for (const unsafe of [
    { code: 'SETUP <基准>\nROUGH <轮廓> 500 mm/min' },
    { code: 'SETUP <基准>\nROUGH F500' },
    { operations: [{ ...steps[0], basis: '设定 X13 Y54' }] },
    { operations: [{ ...steps[0], basis: '设定 X13 Y54', segments: [{ mode: 'linear', mm: 40, count: 1 }] }] },
    { operations: Array(toolpathLimits.operations.max + 1).fill(steps[0]) }
  ]) {
    const ai = client(() => completion({ ...plan, operations: steps, ...unsafe }))
    await assert.rejects(ai.program(quote.part, quote, catalog), { status: 502 })
  }
})

test('附图编程验证图片、保留校核参数并展示图纸差异警示', async () => {
  let body
  const warning = '图中为 6 孔，已校核参数为 4 孔，须核对。'
  const ai = client((_url, init) => {
    body = JSON.parse(init.body)
    return completion({ ...plan, warnings: [warning] })
  })
  await assert.rejects(ai.program(quote.part, quote, catalog, 'file:///tmp/drawing.jpg'), { status: 422 })
  assert.equal(body, undefined)
  const result = await ai.program(quote.part, quote, catalog, image)
  const [system, user] = body.messages
  assert.equal(body.model, 'qwen-code-test')
  assert.match(system.content, /冲突.*以 part 为准/)
  assert.deepEqual(user.content[0], { type: 'image_url', image_url: { url: image } })
  assert.equal(JSON.parse(user.content[1].text).part.holes, 4)
  assert.ok(result.warnings.includes(warning))
  assert.match(result.code, /禁止直接上机/)
})

test('拒绝截断、无效 JSON、错误字段类型及未经确认的数控参数', async () => {
  for (const response of [
    completion(plan, 'length'), completion('invalid'), completion([]), completion({ ...plan, operations: [] }),
    completion({ ...plan, code: 'G00X20Y5\nG01 Z-1' }), completion({ ...plan, code: 'N010\nS1200 M03' }),
    completion({ ...plan, code: 'G01 Ｘ＝１２．５\nN020' }), completion({ ...plan, warnings: [1] })
  ]) {
    const ai = client(() => response)
    await assert.rejects(ai.program(quote.part, quote, catalog), { status: 502 })
  }
})

test('附图编程使用符号化孔表，区分工件外形与未经确认的机床坐标', async () => {
  const draft = {
    operations: [{ title: '复核外形', detail: '成品尺寸 125x80x20 mm。核对孔距和基准后编制孔表。' }],
    code: 'SETUP <工件基准> <夹具> 建立基准\nFOR_EACH <已核孔表> 循环定位\nRETRACT <安全面> 退刀',
    warnings: ['孔距不能作为机床坐标。']
  }
  const ai = client((_url, init) => {
    const prompt = JSON.parse(init.body).messages[0].content
    assert.match(prompt, /图纸的孔距不是孔位坐标/)
    assert.match(prompt, /FOR_EACH <已核孔表>/)
    return completion(draft)
  })
  const good = await ai.program(quote.part, quote, catalog, image)
  assert.match(good.code, /FOR_EACH <已核孔表>/)
  for (const line of ['G1 Z0 F<待核进给>', 'G0 G90 G54 X13 Y13', 'X94 Y54', 'Z−2', 'G0 X13']) {
    for (const change of [
      { code: draft.code + '\n' + line },
      { operations: [{ title: '找正', detail: line }] }
    ]) {
      const unsafe = client(() => completion({ ...draft, ...change }))
      await assert.rejects(unsafe.program(quote.part, quote, catalog, image), { status: 502, message: /已拦截/ })
    }
  }
})

test('禁止向明文地址发送密钥，屏蔽供应商详细错误和网络异常', async () => {
  let requests = 0
  const invalid = client(() => { requests++ }, { baseUrl: 'http://example.invalid' })
  await assert.rejects(invalid.analyze(image, catalog), { status: 503 })
  assert.equal(requests, 0)
  for (const [fetchImpl, status] of [
    [() => { throw new Error('test-only') }, 502],
    [() => new Response('test-only', { status: 401 }), 503],
    [() => new Response('test-only', { status: 429 }), 503],
    [() => new Response('test-only', { status: 500 }), 502]
  ]) {
    await assert.rejects(client(fetchImpl).analyze(image, catalog), error =>
      error.status === status && !error.message.includes('test-only'))
  }
})

test('超时会中断请求，向上返回 504', async () => {
  const ai = client((_url, { signal }) => delay(500, null, { signal }), { timeoutMs: 5 })
  await assert.rejects(ai.analyze(image, catalog), { status: 504 })
})

test('按装夹分组且保留同组顺序，镗孔动作归到孔加工，草稿与计时顺序一致', async () => {
  const operations = [
    { ...steps[0], action: 'FACE' },
    { ...steps[1], action: 'PROFILE' },
    { ...steps[2], kind: 'finishing', action: 'BORE', setup: 1 }
  ]
  const result = await client(() => completion({ operations, warnings: [] })).program(quote.part, quote, catalog)
  assert.deepEqual(result.operations.map(op => op.setup), [1, 1, 2])
  assert.equal(result.operations[1].kind, 'drilling')
  assert.equal(result.code.match(/SETUP/g).length, 2)
  assert.match(result.code, /FACE.*FOR_EACH.*BORE.*SETUP.*PROFILE/s)
  assert.match(result.warnings.join(' '), /装夹序号分组/)
})

test('由模型的切削动作生成占位草稿，翻面不重复收费，预算值不进入程序', async () => {
  const operations = [
    { ...steps[0], action:'FACE', setup:1 },
    { title:'翻面装夹', detail:'核对定位', kind:'roughing', segments:[], feedMmMin:null, auxSec:45 },
    { ...steps[1], action:'PROFILE', setup:2 },
    { ...steps[2], action:'DRILL', setup:2 }
  ]
  const ai = client(() => completion({ operations, warnings:[] }))
  const result = await ai.program(quote.part, quote, catalog)
  assert.equal(result.operations.length,3)
  assert.equal(result.code.match(/SETUP/g).length,2)
  assert.match(result.code,/FACE.*[\s\S]*PROFILE[\s\S]*DRILL/)
  assert.doesNotMatch(result.code,/mm\/min|F\d|\d{2,}/)
  assert.match(result.warnings.join(' '),/翻面/)
  const priced = calculateQuote(quote.part,{spec:toolpathSpec(quote.part),operations:result.operations})
  assert.equal(priced.toolpath.auxMin,0.3)
})

test('千问孔表按同一入口面逐级展开，顺序、切削与分组数量由后端核算', async () => {
  const face = { mode: 'face', toolDiameterMm: 50, stepoverMm: 35, direction: 'length', layers: 2 }
  const levels = [
    { diameterMm:16, depthMm:8, through:false, method:'boring', radialStepMm:2, feedMmMin:90, auxSec:10 },
    { diameterMm:8, through:true, method:'axial', feedMmMin:120, auxSec:12 }
  ]
  const data = { holeGroups: [{ title:'安装孔', count:4, setup:1, levels }], warnings:[], operations:[
    { ...steps[0], action:'FACE', segments:[{...face,passes:100}] },
    { ...steps[1], action:'FACE', segments:[face] }
  ] }
  const ai = client((_url, init) => {
    const prompt = JSON.parse(init.body).messages[0].content
    assert.match(prompt,/holeGroups/)
    assert.match(prompt,/工艺库/)
    assert.doesNotMatch(prompt,/radialStepMm/)
    return completion(data)
  })
  const draft = await ai.program(quote.part,quote,catalog,image)
  const priced = calculateQuote(quote.part, {spec:toolpathSpec(quote.part),operations:draft.operations})
  assert.deepEqual(priced.toolpath.operations.map(o=>o.lengthMm), [716,80,64,716])
  assert.deepEqual(priced.toolpath.operations.map(o=>o.setup), [1,1,1,2])
  assert.deepEqual(priced.toolpath.operations.map(o=>o.feedMmMin), [500,120,90,250])
  assert.match(draft.code,/FACE.*DRILL.*BORE.*SETUP.*FACE/s)
  assert.doesNotMatch(draft.code,/stepover|radialStep|mm\/min/)
  data.operations.push({ ...steps[2], action:'DRILL' })
  await assert.rejects(ai.program(quote.part, quote, catalog, image), {status:502})
})

test('面铣缺几何信息时不取错误的外圈长度，缺预孔时提示轴向估算', async () => {
  const group = { title:'试验孔', count:4, setup:1, levels:[
    { diameterMm:8, through:true, method:'boring', radialStepMm:1, feedMmMin:120, auxSec:12 }
  ] }
  const data = {holeGroups:[group], warnings:[], operations:[
    { ...steps[0], action:'FACE',segments:[{mode:'rect',radiusMm:0,count:1}] },
    { ...steps[1], action:'PROFILE',segments:[{mode:'rect',radiusMm:0,count:1}] }
  ]}
  const ai = client(()=>completion(data))
  const draft = await ai.program(quote.part,quote,catalog,image)
  assert.deepEqual(draft.operations[0].geometry,{mode:'face'})
  assert.equal(draft.operations[0].lengthMm,undefined)
  assert.equal(draft.operations[1].geometry.method,'axial')
  assert.match(draft.warnings.join(' '),/底孔.*等效轴向/)
  assert.throws(()=>calculateQuote(quote.part,{spec:toolpathSpec(quote.part),operations:draft.operations}),/面铣刀直径/)
})

test('对双面留料且仅有底边倒角的第二次装夹，明示补估；已铣底面时不重复', async () => {
  const part = { ...quote.part, holes:0 }
  const face = { ...steps[0], title:'粗铣顶面', action:'FACE', segments:[
    {mode:'face', toolDiameterMm:40, stepoverMm:20, direction:'length', layers:1}
  ] }
  const data = { holeGroups:[], warnings:[], operations:[face,
    { ...steps[1],title:'下缘倒角',action:'CHAMFER',segments:[{mode:'rect',count:1,radiusMm:5}] }
  ] }
  const ai = client(()=>completion(data))
  const run = p => ai.program(p,calculateQuote(p),catalog,image)
  const draft = await run(part)
  assert.deepEqual(draft.operations.map(o=>o.setup),[1,2,2])
  assert.deepEqual(draft.operations[1].geometry,draft.operations[0].geometry)
  assert.match(draft.operations[1].title,/按顶面估算/)
  assert.match(draft.warnings.join(' '),/补估/)
  assert.equal((await run({...part,allowance:0})).operations.length,2)
  data.operations.splice(1,0,{...face,setup:2,title:'粗铣底面'})
  const both = await run(part)
  assert.equal(both.operations.length,3)
  assert.doesNotMatch(both.warnings.join(' '),/补估/)
})

test('千问外形参数展开为独立粗精铣和上下边，忽略模型的圈数及伪造实测边长', async () => {
  const stage = {toolDiameterMm:10,stepdownMm:5,stepoverMm:1,feedMmMin:400,auxSec:10,passes:999}
  const edge = {chamferMm:1,feedMmMin:350,auxSec:5,edgeLengthMm:1}
  const outline = {radiusMm:10,finishAllowanceMm:0.3,setup:1,roughing:stage,
    finishing:{...stage,stepdownMm:10},topChamfer:{...edge,setup:1},bottomChamfer:{...edge,setup:2}}
  const data = {outline,operations:[{...steps[2],action:'DRILL'}],warnings:[]}
  const ai = client(()=>completion(data))
  const run = () => ai.program(quote.part,quote,catalog,image)
  const draft = await run()
  assert.deepEqual(draft.operations.map(o=>o.geometry?.mode),['profile','profile','chamfer',undefined,'chamfer'])
  const priced = calculateQuote(quote.part,{spec:toolpathSpec(quote.part),operations:draft.operations})
  const [a,b,c,,d] = priced.toolpath.operations
  assert.deepEqual([a.geometry.passes,b.geometry.passes],[8,2])
  assert.equal(c.geometry.edge,'top')
  assert.equal(d.geometry.edge,'bottom')
  assert.equal(c.lengthMm,392.831853)
  assert.equal(c.lengthMm,d.lengthMm)
  data.operations.push({...steps[1], action:'CHAMFER'})
  await assert.rejects(run(),{status:502})
})

test('外形缺少侧向步距不沿用模型总长，没有要求的倒角不生成', async () => {
  const stage = {toolDiameterMm:10,stepdownMm:4,feedMmMin:400,auxSec:10,lengthMm:999}
  const outline = {radiusMm:10,finishAllowanceMm:0.3,setup:1,roughing:stage,
    finishing:{...stage,stepoverMm:0.3},topChamfer:null,bottomChamfer:null}
  const ai = client(()=>completion({outline,operations:[{...steps[2],action:'DRILL'}],warnings:[]}))
  const result = await ai.program(quote.part,quote,catalog,image)
  assert.equal(result.operations.length,3)
  assert.equal(result.operations[0].lengthMm,undefined)
  assert.throws(()=>calculateQuote(quote.part,{spec:toolpathSpec(quote.part),operations:result.operations}),/侧向步距/)
})
