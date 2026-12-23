'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { createQwen } = require('../qwen')
const { normalizeGeometry } = require('../cam-geometry')
const { sample } = require('../workflow')

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const plate = { length: 120, width: 80, height: 24, material: 'al6061' }
const level = (diameterMm, depthMm) => ({ diameterMm, depthMm })
const mount = (x, y) => ({ x, y, levels: [level(9, 24), level(16, 9)] })
const center = { x: 60, y: 40, levels: [level(42, 24), level(54, 6), level(64, 2)] }
const geometry = {
  cornerRadiusMm: 12, chamferMm: 1,
  holes: [mount(13, 13), mount(107, 13), center, mount(13, 67), mount(107, 67)]
}
const response = { plate, geometry, unsupported: [], uncertain: [] }
function mock(output, capture = () => {}) {
  return createQwen({
    apiKey: 'offline', visionModel: 'stub-vision', baseUrl: 'https://model.example.invalid/v1',
    fetchImpl: async (_, init) => {
      capture(JSON.parse(init.body))
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] })
    }
  })
}

test('板件几何完整保存每个孔位的绝对深度，支持无孔、无圆角及无倒角', () => {
  const input = structuredClone(geometry)
  input.holes[2].levels[1].diameterMm = '54.0'
  const clean = normalizeGeometry(sample, input)
  assert.deepEqual(clean, geometry)
  input.holes[0].x = 1
  assert.equal(clean.holes[0].x, 13)
  const plain = { cornerRadiusMm: 0, chamferMm: 0, holes: [] }
  assert.deepEqual(normalizeGeometry({ ...sample, holes: 0 }, plain), plain)
  assert.throws(() => normalizeGeometry({ ...sample, setups: 1 }, geometry), /装夹/)
})

test('拒绝孔位遗漏、级数或深度错误以及未声明的进给或时间', () => {
  for (const bad of [
    {}, { ...geometry, holes: geometry.holes.slice(0, 4) }, { ...geometry, cornerRadiusMm: 41 },
    { ...geometry, chamferMm: 12 }, { ...geometry, chamferMm: 1.0000001 },
    { ...geometry, feedMmMin: 100 }, { ...geometry, cutMin: 0 }
  ]) assert.throws(() => normalizeGeometry(sample, bad), { status: 400 })
  for (const levels of [
    [], [level(9, 23)], [level(9, 24), level(16, 24)], [level(16, 24), level(9, 5)],
    [level(9, 24), level(9, 5)], [level(9, 24), level(16, 0)], [level(9, 24), level(16, 6), level(17, 7)],
    [level(9, 24), { diameterMm: 16 }], [{ ...level(9, 24), feedMmMin: 5 }]
  ]) assert.throws(() => normalizeGeometry({ ...sample, holes: 1 }, {
    ...geometry, holes: [{ x: 60, y: 40, levels }]
  }), { status: 400 })
})

test('按最大孔口和圆角矩形实际边界检查相交、相切、倒角干涉和重复坐标', () => {
  const check = (...holes) => normalizeGeometry({ ...sample, holes: holes.length }, { ...geometry, holes })
  assert.throws(() => check(mount(9, 40)), /倒角/)
  assert.throws(() => check(mount(9.5, 9.5)), /圆角/)
  assert.throws(() => check(mount(16, 40), mount(32, 40)), /相切/)
  assert.throws(() => check(mount(16, 40), mount(30, 40)), /相交/)
  assert.throws(() => check(center, center), /相交/)
  assert.equal(check(mount(10, 10), mount(26.001, 10)).holes.length, 2)
})

test('千问独立识别图纸，不发送订单或报价信息，返回按坐标稳定排列的纯几何', async () => {
  let body
  const shuffled = { ...geometry, holes: [...geometry.holes].reverse() }
  const ai = mock({ ...response, geometry: shuffled }, b => { body = b })
  const result = await ai.camGeometry(image, { ...sample, name: '保密工单', pricePerKg: 8, ratePerHour: 5 })
  assert.deepEqual(result, geometry)
  assert.equal(body.model, 'stub-vision')
  assert.deepEqual(body.messages[1].content[0], { type: 'image_url', image_url: { url: image } })
  assert.doesNotMatch(JSON.stringify(body), /保密工单|pricePerKg|ratePerHour|markupPct|120|FLANGE/)
})

test('千问同一牌号的目录名称和单位后缀大小写可归一，冲突和近似牌号必须拒绝',async()=>{
  const data=structuredClone(response)
  data.plate.material='6061 铝合金'
  data.geometry.holes[2].levels[1]={diameterMM:54,depthmm:6}
  assert.deepEqual(await mock(data).camGeometry(image,sample),geometry)
  data.geometry.holes[2].levels[1].diameterMm=55
  await assert.rejects(mock(data).camGeometry(image,sample),{status:422})
  await assert.rejects(mock({...response,plate:{...plate,material:'6063 铝合金'}}).camGeometry(image,sample),{status:422})
})

test('千问未配置、无图、订单不匹配、漏孔、特殊特征及读图歧义时阻断 CAM 编程', async () => {
  await assert.rejects(createQwen({ apiKey: '' }).camGeometry(image, sample), { status: 503 })
  let requests = 0
  await assert.rejects(mock(response, () => requests++).camGeometry('https://example.invalid/img', sample), { status: 422 })
  assert.equal(requests, 0)
  for (const changes of [
    { plate: { ...plate, width: 81 } }, { plate: { ...plate, material: 'al7075' } },
    { geometry: { ...geometry, holes: [] } }, { unsupported: ['异形槽'] },
    { uncertain: ['孔径模糊'], geometry: null }, { toolpath: {} }
  ]) await assert.rejects(mock({ ...response, ...changes }).camGeometry(image, sample), { status: 422 })
  await assert.rejects(mock({ plate, geometry }).camGeometry(image, sample), { status: 502 })
})
