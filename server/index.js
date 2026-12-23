'use strict'

const http = require('node:http')
const path = require('node:path')
const fs = require('node:fs/promises')
const { catalog, calculateQuote, preparePart, toolpathSpec } = require('./pricing')
const { sample, localProgram } = require('./workflow')
const { readSettings } = require('./config')
const { getLibrary } = require('./library')
const { matchedToolpath } = require('./process')
const { calibrate } = require('./calibration')
const { normalizeProgramming } = require('./programming')
const { calibrateMaterial } = require('./material')
const { calibrateFinish } = require('./finish')
const { calibrateWear } = require('./wear')
const { calibrateMachine } = require('./machine')
const { calibrateInspection } = require('./inspection')
const { calibrateLogistics } = require('./logistics')
const { calibrateDefect } = require('./defect')
const { calibrateRecovery } = require('./recovery')
const { previewCam } = require('./cam')
const { createCamStore, renderCamQuote, customerQuote } = require('./cam-store')
const camSample = require('../docs/cam-sample.json')
const { calibrateFixture } = require('./fixture')

const calibrationRoutes = {
  '/api/calibrate': calibrate,
  '/api/calibrate-material': calibrateMaterial,
  '/api/calibrate-finish': calibrateFinish,
  '/api/calibrate-wear': calibrateWear,
  '/api/calibrate-machine': calibrateMachine,
  '/api/calibrate-inspection': calibrateInspection,
  '/api/calibrate-logistics': calibrateLogistics,
  '/api/calibrate-defect': calibrateDefect,
  '/api/calibrate-recovery': calibrateRecovery,
  '/api/calibrate-fixture': calibrateFixture
}

// 所有公开报价与校准操作都要先取得刀路，具体工步按对应零件在报价引擎内复核。
function requireToolpath(toolpath) {
  if (!Array.isArray(toolpath?.operations) || !toolpath.operations.length) fail(400,'请先生成有效刀路，再核算报价或校准')
}

const webRoot = path.resolve(__dirname, '../dist/build/h5')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

async function jsonBody(req, max) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, '请求格式应为 JSON')
  }
  if (Number(req.headers['content-length']) > max) fail(413, '请求过大，图片不得超过 5 MiB')
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > max) fail(413, '请求过大，图片不得超过 5 MiB')
    chunks.push(chunk)
  }
  let data
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail(400, '无法解析 JSON') }
  if (!data || Array.isArray(data) || typeof data !== 'object') fail(400, '请求内容应为对象')
  return data
}

async function servePage(url, res) {
  const file = path.resolve(webRoot, '.' + (url === '/' ? '/index.html' : url))
  const mime = types[path.extname(file)]
  if (!mime || !file.startsWith(webRoot + path.sep)) fail(404, '页面不存在')
  let content
  try { content = await fs.readFile(file) } catch { fail(404, '未找到页面，请先运行 npm run build:h5') }
  res.writeHead(200, { 'Content-Type': mime })
  res.end(content)
}

function createServer({ qwen: fixedQwen, aiCallsPerMinute = 12, camStore = createCamStore(), publicOnly = false } = {}) {
  // 本地工具按进程限制千问请求。多用户部署需由鉴权网关按用户设置配额。
  const calls = []
  let busy = 0
  async function withQuota(run) {
    const now = Date.now()
    while (calls.length && calls[0] <= now - 60000) calls.shift()
    if (busy >= 3 || calls.length >= aiCallsPerMinute) fail(429, '千问请求频繁，请稍后重试')
    calls.push(now)
    busy++
    try { return await run() } finally { busy-- }
  }

  async function api(req, route) {
    const share = /^\/api\/cam\/quotes\/(CQ-[A-F0-9]{24})\/(customer|share|share\/revoke)$/.exec(route)
    if (share) {
      const [,id,action] = share
      if (req.method === 'GET' && action === 'customer') return customerQuote(await camStore.get(id))
      if (req.method === 'GET' && action === 'share') return camStore.shareStatus(id)
      if (req.method === 'POST' && action !== 'customer') {
        const body = await jsonBody(req,1024)
        if (Object.keys(body).some(key=>action!=='share' || key!=='days')) fail(400,'无效的分享参数')
        return action==='share' ? camStore.createShare(id,body.days) : camStore.revokeShare(id)
      }
      fail(405,'不支持此方法')
    }
    if (req.method === 'GET' && route === '/api/cam/sample') return camSample
    if (req.method === 'POST' && (route === '/api/cam/preview' || route === '/api/cam/quote')) {
      const body = await jsonBody(req,896 * 1024)
      if (body.cam && Buffer.byteLength(JSON.stringify(body.cam))>512 * 1024) fail(413,'CAM 报告不能超过 512 KiB')
      const preview = previewCam(body)
      if (route === '/api/cam/preview') return preview
      if (body.previewId !== preview.previewId) fail(409,'核算内容已变化或未预览，请重新核算后生成报价单')
      return camStore.save(preview)
    }
    if (route === '/api/process-library') {
      if (req.method === 'GET') return getLibrary()
      if (req.method === 'POST') return getLibrary(await jsonBody(req, 256 * 1024))
    }
    if (req.method === 'POST' && Object.hasOwn(calibrationRoutes,route)) {
      const input = await jsonBody(req, 384 * 1024)
      requireToolpath(input.toolpath)
      return calibrationRoutes[route](input)
    }
    if (req.method === 'POST' && route === '/api/rematch') {
      const { part, toolpath, library } = await jsonBody(req, 384 * 1024)
      requireToolpath(toolpath)
      const checked = calculateQuote(part, toolpath)
      return calculateQuote(checked.part, matchedToolpath(checked.part, checked.toolpath.operations, getLibrary(library)))
    }
    if (req.method === 'POST' && (route === '/api/part' || route === '/api/quote')) {
      const { toolpath, programmingRules, materialRules, wearRules, wearOverrides, inspectionRules, defectRules, fixtureRules, ...part } = await jsonBody(req, 384 * 1024)
      if (Buffer.byteLength(JSON.stringify(part)) > 16 * 1024) fail(413, '零件参数过大')
      if (materialRules !== undefined) part.materialRules = materialRules
      if (wearRules !== undefined) part.wearRules = wearRules
      if (wearOverrides !== undefined) part.wearOverrides = wearOverrides
      if (inspectionRules !== undefined) part.inspectionRules = inspectionRules
      if (defectRules !== undefined) part.defectRules = defectRules
      if (fixtureRules !== undefined) part.fixtureRules = fixtureRules
      if (route === '/api/part') {
        if (toolpath !== undefined) fail(400,'校验零件参数时无需提交刀路')
        return preparePart(part)
      }
      requireToolpath(toolpath)
      return calculateQuote(part, toolpath, programmingRules === undefined ? undefined : normalizeProgramming(programmingRules))
    }
    const qwen = fixedQwen ?? readSettings().qwen
    if (req.method === 'POST' && route === '/api/cam/geometry') {
      const {part,image} = await jsonBody(req,7*1024*1024 + 256*1024)
      const prepared = preparePart(part)
      if (!qwen.enabled || !qwen.camGeometry) fail(503,'尚未配置千问图纸识别服务')
      if (prepared.part.setups!==2) fail(400,'双面板件 CAM 需正、反两次装夹')
      return withQuota(async()=>({source:'qwen',geometry:await qwen.camGeometry(image,prepared.part)}))
    }
    if (req.method === 'GET') {
      if (route === '/api/health') return { ok: true, aiEnabled: qwen.enabled }
      if (route === '/api/config') return { catalog, sample, aiEnabled: qwen.enabled }
    }
    if (req.method !== 'POST') fail(404, '接口不存在')
    if (route === '/api/analyze') {
      const { image } = await jsonBody(req, 7 * 1024 * 1024)
      return withQuota(() => qwen.analyze(image, catalog))
    }
    if (route === '/api/program') {
      const { part, image, library } = await jsonBody(req, 7 * 1024 * 1024 + 256 * 1024)
      const prepared = preparePart(part)
      const rules = getLibrary(library)
      if (!qwen.enabled) return { source: 'local', ...localProgram(prepared, catalog) }
      const result = await withQuota(() => qwen.program(prepared.part, prepared, catalog, image))
      const spec = toolpathSpec(prepared.part)
      const { code, warnings } = result
      const path = result.needsMatching || library !== undefined
        ? matchedToolpath(prepared.part, result.operations, rules) : {spec,operations:result.operations,programming:{version:1}}
      const { operations } = path
      const program = { source: 'qwen', operations, code, warnings }
      try {
        // 模型只提供单件切削工步。金额、各级合计、批量换算一律交给报价服务。
        const priced = calculateQuote(prepared.part, path)
        program.operations = operations.map((op, index) => {
          if (!op.geometry) return op
          const { geometry, lengthMm, basis } = priced.toolpath.operations[index]
          return { ...op, geometry, lengthMm, basis }
        })
        return { ...program, quote: priced }
      } catch (error) {
        // 允许核对及修正草稿，但不把部分工步作为完整报价返回。
        if (error.status !== 400) throw error
        return { ...program, timingIssue: error.message, spec }
      }
    }
    fail(404, '接口不存在')
  }

  return http.createServer({ requestTimeout: 30000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cache-Control', 'no-store')
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    const page = (status,content) => {
      res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"})
      res.end(content)
    }
    const route = req.url.split('?')[0]
    const customerPage = route.startsWith('/s/')
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive')
    res.setHeader('Referrer-Policy','no-referrer')
    try {
      // 客户端只持有独立分享凭据。公开监听器只能读取有效分享，不能查内部订单、编程或操作管理接口。
      if (customerPage || route.startsWith('/api/cam/shared/')) {
        if (req.method !== 'GET') fail(405,'只支持读取分享')
        const match = /^\/(?:s|api\/cam\/shared)\/([0-9a-f]{64})$/.exec(route)
        if (!match) fail(404,'分享已失效或不存在')
        const shared = await camStore.sharedQuote(match[1])
        if (customerPage) return page(200,renderCamQuote(shared))
        return send(200,shared)
      }
      if (publicOnly) fail(404,'页面不存在')
      const camOrder = /^\/api\/cam\/quotes\/(CQ-[A-F0-9]{24})(\/print)?$/.exec(route)
      if (req.method === 'GET' && camOrder) {
        const record = await camStore.get(camOrder[1])
        if (!camOrder[2]) return send(200,record)
        return page(200,renderCamQuote(record))
      }
      if (route.startsWith('/api/')) send(200, await api(req, route))
      else if (req.method === 'GET') await servePage(route, res)
      else fail(405, '不支持此方法')
    } catch (error) {
      if (res.headersSent || res.destroyed) return
      if (customerPage && error.status === 404) {
        return page(404,`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1"><title>报价单分享已失效</title>
          <style>body{margin:15vh auto;padding:24px;max-width:460px;background:#f2f6fa;font:16px/1.6 system-ui;color:#25384a}
          strong{color:#135f66}h1{font-size:24px;margin-top:48px}p{color:#576d81}</style></head>
          <body><strong>铣算 CNC</strong><h1>分享已失效或不存在</h1><p>链接可能已到期或停止分享。请联系报价方获取新链接。</p></body></html>`)
      }
      if ([400,404,405,409,413,415,422,429,502,503,504].includes(error.status)) {
        send(error.status, { error: error.message })
      } else send(500, { error: '服务暂时不可用，请稍后重试' })
    }
  })
}

if (require.main === module) {
  if (process.argv.includes('--share-only')) {
    const sharePort=Number(process.env.SHARE_PORT || 8788)
    createServer({publicOnly:true}).listen(sharePort,'127.0.0.1',()=>{
      console.log('铣算 CNC · 只读分享服务  http://127.0.0.1:'+sharePort)
    })
  } else {
    const { host, port, qwen } = readSettings()
    createServer().listen(port, host, () => {
      console.log('铣算 CNC  http://' + host + ':' + port + '  |  ' + (qwen.enabled ? '已配置千问' : '本地工艺模板模式'))
    })
  }
}
module.exports = { createServer }
