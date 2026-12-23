'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomBytes, randomUUID } = require('node:crypto')

const sources = {
  simulated: { title: 'CNC 加工报价单', note: '依据板件 CAM 刀路与双面去料仿真计价。未验证整机、夹具与刀柄干涉。' },
  cam: { title: 'CNC 加工报价单', note: '依据导入的 CAM 报告，未核验外部仿真。' },
  estimate: { title: '刀路估算单', note: '依据规划刀路和工艺参数估算，尚未通过 CAM 仿真核验。' },
  sample: { title: '样例试算单', note: '依据示例刀路和毛坯数据试算，仅用于演示报价流程。' }
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

async function readJson(file) {
  const flag = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
  return JSON.parse(await fs.readFile(file, { encoding: 'utf8', flag }))
}

// 同一目录先写完整临时文件，再以硬链接一次发布。并发提交只有一方能创建目标，
// 其他请求读取该结果。每一步都能在重启后重试，不依赖进程内的锁或计数器。
async function createOnce(file, value) {
  try { return await readJson(file) } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true })
    try {
      await fs.link(tmp, file)
      return value
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      return await readJson(file)
    }
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

async function readOptional(file) {
  try { return await readJson(file) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

const tokenFormat = /^[a-f0-9]{64}$/
const quoteFormat = /^CQ-[A-F0-9]{24}$/
const shareFormat = /^QS-[A-F0-9]{16}$/
const inactiveShare = () => fail(404, '分享已失效或不存在')

// 客户视图独立列出字段。工件名称和程序标识也可能包含内部单号。
function customerQuote(record, reference, expiresAt) {
  const { part, cost, time } = record
  const text = value => String(value).replace(/CQ-[a-f0-9]{24}|[a-f0-9]{64}/gi, '已隐藏')
  return {
    ...(shareFormat.test(reference) ? { id: reference } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    createdAt: record.createdAt, source: record.source,
    programId: text(record.programId), programVersion: text(record.programVersion),
    part: { name: text(part.name), quantity: part.quantity, length: part.length, width: part.width, height: part.height },
    materialName: text(record.materialName), precisionName: text(record.precisionName), finishName: text(record.finishName),
    cost: { total: cost.total, unit: cost.unit }, time: { machineMin: time.machineMin }
  }
}

function createCamStore(directory = path.resolve(__dirname, '../.local/cam-quotes'), { now = Date.now } = {}) {
  function quoteFile(id) {
    if (typeof id !== 'string' || !quoteFormat.test(id)) fail(404, '未找到报价单')
    return path.join(directory, id + '.json')
  }

  async function get(id) {
    try {
      const record = await readJson(quoteFile(id))
      if (record.id !== id) throw new Error('报价单号与存档不符')
      return record
    } catch (error) {
      if (error.code === 'ENOENT') fail(404, '未找到报价单')
      throw error
    }
  }

  // 仅接收后端重算的预览。归档完整快照，之后查单和打印不再读取实时参数库。
  async function save(preview) {
    const snapshot = JSON.parse(JSON.stringify(preview))
    const { source, programId, programVersion, programFingerprint, previewId } = snapshot
    if (!Object.hasOwn(sources, source) || !programId || !programVersion ||
        ![programFingerprint, previewId].every(id => typeof id === 'string' && /^[a-f0-9]{64}$/i.test(id))) {
      fail(400, '报价缺少有效的程序版本或内容指纹')
    }
    const key = createHash('sha256').update(JSON.stringify([source, programId, programVersion])).digest('hex')
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    const version = await createOnce(path.join(directory, 'program-' + key + '.json'), { programFingerprint })
    if (version.programFingerprint !== programFingerprint) {
      fail(409, '该程序版本已绑定其他加工内容，请更新程序版本后重新报价')
    }
    // 同一程序可以多次计价，整份预览相同才复用单号和开单时间。
    const issue = await createOnce(path.join(directory, 'issue-' + previewId + '.json'), {
      id: 'CQ-' + randomBytes(12).toString('hex').toUpperCase(), createdAt: new Date(now()).toISOString()
    })
    const record = await createOnce(quoteFile(issue.id), { ...snapshot, id: issue.id, createdAt: issue.createdAt })
    if (record.id !== issue.id || record.previewId !== previewId || record.programFingerprint !== programFingerprint) {
      throw new Error('报价单与存档索引不符')
    }
    return record
  }

  // 每次重新分享使用下一代独立记录，失效标记只写一次。并发创建复用同一代，
  // 迟到的撤销请求只关闭已读到的那一代，绝不覆盖原报价或删掉新链接。
  const slot = (id, generation) => path.join(directory, 'share-' + id + '-' + generation + '.json')
  const lookup = token => path.join(directory, 'link-' + createHash('sha256').update(token).digest('hex') + '.json')
  const close = file => createOnce(file + '.closed', { closed: true })

  async function current(id, days) {
    await get(id)
    if (!(await fs.lstat(directory)).isDirectory()) throw new Error('报价存档目录无效')
    for (let generation = 1; ; generation++) {
      const file = slot(id, generation)
      if (await readOptional(file + '.closed')) continue
      let share = await readOptional(file)
      if (!share && days === undefined) return null
      if (!share) {
        share = await createOnce(file, {
          token: randomBytes(32).toString('hex'),
          reference: 'QS-' + randomBytes(8).toString('hex').toUpperCase(),
          expiresAt: new Date(now() + days * 86400000).toISOString()
        })
      }
      if (!tokenFormat.test(share.token) || !shareFormat.test(share.reference) ||
          !Number.isFinite(Date.parse(share.expiresAt))) throw new Error('分享记录无效')
      // 跨进程重试可以补齐中断的索引写入。访问凭证不会出现在文件名里。
      const index = await createOnce(lookup(share.token), { id, generation })
      if (index.id !== id || index.generation !== generation) throw new Error('分享索引与存档不符')
      if (await readOptional(file + '.closed')) {
        if (days === undefined) return null
        continue
      }
      if (Date.parse(share.expiresAt) > now()) return { file, share }
      await close(file)
      if (days === undefined) return null
    }
  }

  async function shareStatus(id) {
    const row = await current(id)
    if (!row) return { active: false }
    const { token, reference, expiresAt } = row.share
    return { active: true, token, reference, expiresAt }
  }

  async function createShare(id, days = 7) {
    if (![1, 7, 30].includes(days)) fail(400, '分享期限应为 1、7 或 30 天')
    const { token, reference, expiresAt } = (await current(id, days)).share
    return { active: true, token, reference, expiresAt }
  }

  async function revokeShare(id) {
    const row = await current(id)
    if (row) await close(row.file)
    return { active: false }
  }

  async function sharedQuote(token) {
    if (typeof token !== 'string' || !tokenFormat.test(token)) inactiveShare()
    const index = await readOptional(lookup(token))
    if (!index || typeof index.id !== 'string' || !quoteFormat.test(index.id) ||
        !Number.isSafeInteger(index.generation) || index.generation < 1) inactiveShare()
    const file = slot(index.id, index.generation)
    const share = await readOptional(file)
    if (share?.token !== token || !shareFormat.test(share.reference)) inactiveShare()
    const record = await readOptional(quoteFile(index.id))
    // 只读服务不写入状态，过期时直接拒绝，换发时再由内部服务封存旧链接。
    if (record?.id !== index.id || await readOptional(file + '.closed') ||
        !(Date.parse(share.expiresAt) > now())) inactiveShare()
    return customerQuote(record, share.reference, share.expiresAt)
  }

  return { save, get, shareStatus, createShare, revokeShare, sharedQuote }
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
// 模板只插入纯文本。客户页只列最终价格和必要的加工信息。
function html(strings, ...values) {
  return strings.reduce((out, s, i) => out + String(values[i - 1]).replace(/[&<>"']/g, c => entities[c]) + s)
}

const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeZone: 'Asia/Shanghai' })
const expiry = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'medium', timeZone: 'Asia/Shanghai' })

function renderCamQuote(record) {
  const { title, note } = sources[record.source]
  const { part, cost, time } = record
  const size = [part.length, part.width, part.height].join(' × ')
  const minutes = time.machineMin.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  const validity = record.expiresAt ? '链接有效至 ' + expiry.format(new Date(record.expiresAt)) : ''
  return html`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}${record.id ? ' · ' + record.id : ''} · 铣算 CNC</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#edf1f4;color:#122839;font:15px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:800px;margin:32px auto;padding:52px 60px;background:white;overflow-wrap:anywhere}
header{display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #135f66;padding-bottom:18px}
strong{font-size:20px;color:#135f66;letter-spacing:.05em}
button{border:1px solid #135f66;border-radius:5px;padding:8px 14px;background:white;color:#135f66;cursor:pointer}
h1{margin:36px 0 6px;font-size:30px}
p,dt,footer{margin:0;color:#516571;font-size:14px}
.meta{display:flex;gap:0 18px;flex-wrap:wrap}
h2{font-size:17px;margin:34px 0 12px}
dl{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:16px 28px;border-top:1px solid #d4dee2;padding-top:18px}
dd{margin:3px 0 0;font-size:16px;font-weight:550}
.prices{margin-top:28px;padding:20px 0;border-block:2px solid #135f66;grid-template-columns:1fr 1.4fr 2fr;align-items:end}
.prices dd{font-size:20px}
.total{text-align:right}
.total dd{color:#135f66;font-size:26px;line-height:1.35}
footer{border-top:1px solid #d4dee2;padding-top:16px;margin-top:42px}
@media screen and (max-width:620px){
main{padding:20px;margin:0}h1{font-size:25px;margin-top:24px}dl{gap:14px}
.meta{display:block}p{font-size:13px}h2{margin-top:24px}.prices{margin-top:18px}
.prices{grid-template-columns:1fr 1fr}.total{grid-column:1/-1;text-align:left}
}
@page{size:A4;margin:18mm}
@media print{body{background:white}main{margin:0;padding:0;max-width:none}button{display:none}section,dl,footer{break-inside:avoid}}
</style>
</head>
<body>
<main>
<header><strong>铣算 CNC</strong><button type="button" onclick="window.print()">打印 / 保存 PDF</button></header>
<h1>${title}</h1>
<div class="meta"><p>${record.id ? (record.expiresAt ? '分享编号 ' : '单号 ') + record.id : ''}</p><p>开单日期 ${date.format(new Date(record.createdAt))}</p></div>
<p>${validity}<span style="white-space:nowrap">${validity ? '（北京时间）' : ''}</span></p>
<dl class="prices">
  <div><dt>数量</dt><dd>${part.quantity} 件</dd></div>
  <div><dt>参考单价</dt><dd>¥${money.format(cost.unit)} / 件</dd></div>
  <div class="total"><dt>整批报价（未税）</dt><dd>¥${money.format(cost.total)}</dd></div>
</dl>
<section>
<h2>零件要求</h2>
<dl>
  <div><dt>零件名称</dt><dd>${part.name}</dd></div>
  <div><dt>成品尺寸</dt><dd>${size} mm</dd></div>
  <div><dt>材料</dt><dd>${record.materialName}</dd></div>
  <div><dt>加工精度</dt><dd>${record.precisionName}</dd></div>
  <div><dt>表面处理</dt><dd>${record.finishName}</dd></div>
</dl>
</section>
<section>
<h2>报价依据</h2>
<dl>
  <div><dt>程序编号</dt><dd>${record.programId}</dd></div>
  <div><dt>程序版本</dt><dd>${record.programVersion}</dd></div>
  <div><dt>整批预计机时</dt><dd>${minutes} 分钟</dd></div>
</dl>
</section>
<footer>${note}<br>金额以人民币计，按整批报价结算。图纸、程序版本或数量变更后需重新报价。<br>本单仅供报价使用，不作为 NC 仿真审核或机床下发凭证。</footer>
</main>
</body>
</html>`
}

module.exports = { createCamStore, renderCamQuote, customerQuote }
