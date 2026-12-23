'use strict'

const { invalid, numberField, round } = require('./fields')

function checkKeys(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(label + '应为对象')
  const extra = Object.keys(value).find(key => !allowed.includes(key))
  if (extra !== undefined) invalid(label + '含不支持的字段 ' + extra)
}

// 原库只有总辅助秒数。老规则按一半换刀、一半快移起算，尾数归快移，合计不变。
function splitSeconds(row, label = '工步') {
  if (row.toolChangeSec === undefined && row.rapidSec === undefined) {
    const toolChangeSec = round(row.auxSec / 2, 6)
    return { toolChangeSec, rapidSec:round(row.auxSec - toolChangeSec, 6) }
  }
  const range = {min:0,max:86400}
  const toolChangeSec = numberField(label + '换刀秒数', row.toolChangeSec, range)
  const rapidSec = numberField(label + '快移秒数', row.rapidSec, range)
  if ([toolChangeSec,rapidSec].some(n => round(n,6) !== n)) invalid(label + '辅助时间最多保留六位小数')
  if (round(toolChangeSec + rapidSec,6) !== row.auxSec) invalid(label + '换刀与快移之和须等于辅助时间')
  return { toolChangeSec, rapidSec }
}

const counter = { min:1, max:Number.MAX_SAFE_INTEGER, integer:true }

function validateAuxStats(rule, stats, label) {
  checkKeys(stats, ['toolChange','rapid'], label)
  const clean = {}
  for (const kind of ['toolChange','rapid']) {
    const c = stats[kind]
    if (c === undefined) continue
    checkKeys(c,['samples','pieces','seconds'],label)
    const samples = numberField(label + '样本数', c.samples, counter)
    const pieces = numberField(label + '实测件数', c.pieces, {...counter,min:samples})
    const seconds = numberField(label + '累计秒数', c.seconds, {min:0,max:Number.MAX_SAFE_INTEGER})
    if (round(seconds / pieces,6) !== rule[kind+'Sec']) invalid(label + '辅助统计与工步时间不符')
    clean[kind] = {samples,pieces,seconds}
  }
  if (!Object.keys(clean).length) invalid(label + '缺少辅助时间统计')
  return clean
}

// 装卸使用工件重量和装夹次数的原始估计；装夹调机保留精度系数，只在每批计一次。
// 保存相对基础公式的累计比例，避免将上一版已校准时间当成下一次的基数。
const overheadKey = p => [p.material,p.setups,p.precision].join('/')
function validateOverhead(entry, materials) {
  checkKeys(entry, ['material','setups','precision','handling','setup'], '装卸与调机规则')
  const {material,precision} = entry
  if (!materials.includes(material) || !['standard','fine','high'].includes(precision)) invalid('装卸与调机规则的材料或精度无效')
  const setups = numberField('装夹次数',entry.setups,{min:1,max:12,integer:true})
  const normalized = {material,setups,precision}
  for (const kind of ['handling','setup']) {
    const item = entry[kind]
    if (item === undefined) continue
    checkKeys(item,['samples','actualMin','baseMin'],'装卸与调机统计')
    const samples = numberField('累计样本数',item.samples,counter)
    const actualMin = numberField('累计实测分钟',item.actualMin,{min:0,max:Number.MAX_SAFE_INTEGER})
    const baseMin = numberField('累计基准分钟',item.baseMin,{min:0.0001,max:Number.MAX_SAFE_INTEGER})
    normalized[kind] = {samples,actualMin,baseMin}
  }
  if (!normalized.handling && !normalized.setup) invalid('缺少装卸或装夹调机统计')
  return normalized
}

function baseTimes(part, weightKg, factor) {
  return {
    handlingMin:round(0.5 + 0.9 * part.setups + 0.04 * weightKg, 4),
    setupMin:round(12 * part.setups * factor, 4)
  }
}
function adjustedTime(base, stats) {
  return stats ? round(base * stats.actualMin / stats.baseMin, 10) : base
}

module.exports = {checkKeys,splitSeconds,validateAuxStats,overheadKey,validateOverhead,baseTimes,adjustedTime}
