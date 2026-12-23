// 静态检查构建目录的入口、页面、组件引用与敏感配置边界。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../dist/build/mp-weixin')
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const seen = new Set()
function check(base) {
  if (seen.has(base)) return
  seen.add(base)
  assert.ok(base.startsWith(root + path.sep))
  for (const ext of ['.js', '.json', '.wxml']) assert.ok(fs.existsSync(base + ext), base + ext)
  const config = json(base + '.json')
  for (const relative of Object.values(config.usingComponents || {})) {
    check(relative.startsWith('/') ? path.join(root, relative) : path.resolve(path.dirname(base), relative))
  }
}
assert.equal(json(path.join(root, 'project.config.json')).compileType, 'miniprogram')
const app = json(path.join(root, 'app.json'))
for (const component of ['CamGeometry','CamTrace']) {
  const view=fs.readFileSync(path.join(root,'components',component+'.wxml'),'utf8')
  assert.ok(view.includes(component==='CamGeometry'?'cam-simulate':'trace-stock'),component+' 缺少几何或仿真入口')
}
assert.ok(app.pages.includes('pages/share/index'), '缺少客户报价分享页')
const shareView = fs.readFileSync(path.join(root,'components/QuoteShare.wxml'),'utf8')
assert.match(shareView, /open-type="share"/)
assert.match(shareView, /canvas-id="quotePoster"/)
const sender = fs.readFileSync(path.join(root,'pages/index/index.js'),'utf8')
assert.ok(sender.includes('onShareAppMessage') && sender.includes('/pages/share/index?token='), '微信转发未绑定客户报价页')
for (const page of app.pages) check(path.join(root, page))
for (const file of ['app.js', 'app.wxss', 'static/part.png', 'static/sample.png', 'static/brand.svg', 'static/dimensions.svg']) {
  assert.ok(fs.statSync(path.join(root, file)).size > 0)
}
for (const file of fs.readdirSync(root, { recursive: true })) {
  assert.doesNotMatch(file, /(^|\/)\.env/)
  if (!file.endsWith('.js')) continue
  const code = fs.readFileSync(path.join(root, file), 'utf8')
  assert.doesNotMatch(code, /DASHSCOPE_API_KEY|dashscope\.aliyuncs\.com|Bearer sk-/)
}
console.log('微信构建入口、页面、组件和静态资源检查通过，共 ' + seen.size + ' 个页面及组件。')
