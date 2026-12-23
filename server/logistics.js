'use strict'

const { invalid, numberField, round, roundedProduct } = require('./fields')
const { checkKeys } = require('./auxiliary')

// 箱规为报价用的名义尺寸。单价、包装重量、体积重折算和里程分段都是可替换的演示参数。
const logistics = {
  methods:[
    {id:'carton',name:'纸箱',sizeMm:[300,200,140],paddingMm:5,maxNetKg:12,boxPrice:8,areaPrice:20,boxKg:0.4,wrapKgPerM2:0.25},
    {id:'foam',name:'防护泡棉箱',sizeMm:[400,300,220],paddingMm:15,maxNetKg:16,boxPrice:14,areaPrice:42,boxKg:0.7,wrapKgPerM2:0.4},
    {id:'crate',name:'木箱',sizeMm:[800,600,500],paddingMm:20,maxNetKg:150,boxPrice:85,areaPrice:30,boxKg:8,wrapKgPerM2:0.35}
  ],
  cm3PerKg:6000,
  bands:[
    {id:'local',name:'100 km 以内',maxKm:100},
    {id:'regional',name:'超过 100 至 500 km',maxKm:500},
    {id:'long',name:'超过 500 km',maxKm:50000}
  ],
  defaults:{method:'carton',distanceKm:300,ratePerKgKm:0.01,mode:'auto'}
}
function methodFor(id) {
  const item = logistics.methods.find(m=>m.id===id)
  if (!item) invalid('请选择有效的包装方式')
  return item
}
const bandFor = km => km>0 ? logistics.bands.find(b=>km<=b.maxKm) : null
const key = r => [r.method,r.kind,r.band || ''].join('/')
function decimal(label,value,min,max,places) {
  const n = numberField(label,value,{min,max})
  if (round(n,places)!==n) invalid(label+'最多保留 '+places+' 位小数')
  return n
}
function validateRule(row) {
  const freight = row?.kind==='freight'
  const extra = freight ? ['band','kgKm'] : ['basePackaging']
  checkKeys(row,['kind','method','samples','actualCost',...extra],'包装运输校准记录')
  if (!freight && row.kind!=='packaging') invalid('包装运输校准项目无效')
  const method = methodFor(row.method).id
  const samples = numberField('累计实测批数',row.samples,{min:1,max:1e6,integer:true})
  const actualCost = decimal('累计实际费用',row.actualCost,0,Math.min(1e12,1e9*samples),2)
  const result = {kind:row.kind,method,samples,actualCost}
  if (!freight) {
    const basePackaging = decimal('累计基准包装费',row.basePackaging,samples*methodFor(method).boxPrice,1e12,2)
    return {...result,basePackaging}
  }
  const band = logistics.bands.find(b=>b.id===row.band)
  if (!band) invalid('运费里程段无效')
  const kgKm = decimal('累计计费公斤公里',row.kgKm,samples/1000,8e12,3)
  return {...result,band:band.id,kgKm}
}
function normalize(rows) {
  if (!Array.isArray(rows) || rows.length>logistics.methods.length*(1+logistics.bands.length)) invalid('包装运输校准记录列表无效')
  const result = Array.from(rows,validateRule)
  if (new Set(result.map(key)).size!==result.length) invalid('包装运输校准记录重复')
  return result
}
function logisticsInputs(input,part) {
  if (input.logistics===undefined) {
    if (input.logisticsRules!==undefined) invalid('请先设置包装与运输方式')
    return
  }
  checkKeys(input.logistics,['method','distanceKm','ratePerKgKm','mode'],'包装运输方案')
  const plan = {...logistics.defaults,...input.logistics}
  const method = methodFor(plan.method).id
  const distanceKm = decimal('运输距离（公里）',plan.distanceKm,0,50000,2)
  const ratePerKgKm = decimal('运费单价（元/公斤公里）',plan.ratePerKgKm,0.000001,100,6)
  if (!['auto','manual'].includes(plan.mode)) invalid('运费单价模式无效')
  part.logistics = {method,distanceKm,ratePerKgKm,mode:plan.mode}
  const band = bandFor(distanceKm)
  const rows = normalize(input.logisticsRules===undefined ? [] : input.logisticsRules)
  // 只把本单用到的两条记录写进报价快照，自提时只保存包装。
  const matched = rows.filter(r=>r.method===method && (r.kind==='packaging' || r.band===band?.id))
    .sort((a,b)=>a.kind===b.kind ? 0 : a.kind==='packaging' ? -1 : 1)
  if (matched.length) part.logisticsRules = matched
}

const area = ([l,w,h])=>2*(l*w+l*h+w*h)
function boxes(part,stock,method) {
  const size = [part.length,part.width,part.height]
  const padded = size.map(mm=>mm+2*method.paddingMm)
  const [l,w,h] = method.sizeMm
  // 六种整齐摆放方向中取最大装箱数，并按成品净重限制每箱件数。
  const capacity = (x,y,z)=>Math.floor(l/x)*Math.floor(w/y)*Math.floor(h/z)
  const [x,y,z] = padded
  const bySize = Math.max(capacity(x,y,z),capacity(x,z,y),capacity(y,x,z),capacity(y,z,x),capacity(z,x,y),capacity(z,y,x))
  const byWeight = Math.floor(Math.round(method.maxNetKg*1e8)/Math.round(stock.netWeightKg*1e8))
  const oversized = bySize<1 || byWeight<1
  const piecesPerBox = Math.max(1,Math.min(bySize,byWeight))
  const boxCount = Math.ceil(part.quantity/piecesPerBox)
  // 超规格按一件一箱估算，箱费与自重按表面积或承重的较大增幅修正，同时提示人工复核。
  const sizeMm = oversized ? padded.sort((a,b)=>b-a).map((v,i)=>Math.max(v,method.sizeMm[i])) : method.sizeMm
  const scale = oversized ? Math.max(area(sizeMm)/area(method.sizeMm),stock.netWeightKg/method.maxNetKg) : 1
  const boxPrice = round(method.boxPrice*scale,2)
  const areaM2 = round(area(size)*part.quantity/1e6,10)
  const basePackaging = (roundedProduct([areaM2,method.areaPrice,100],1)+roundedProduct([boxPrice,boxCount,100],1))/100
  const packagingKg = round(boxCount*method.boxKg*scale+areaM2*method.wrapKgPerM2,8)
  const netKg = round(stock.netWeightKg*part.quantity,8)
  const grossKg = round(netKg+packagingKg,8)
  const volumetricKg = round(sizeMm[0]*sizeMm[1]*sizeMm[2]*boxCount/(logistics.cm3PerKg*1000),8)
  const billableKg = Math.ceil(Math.round(Math.max(grossKg,volumetricKg)*1e8)/1e7)/10
  return {sizeMm,oversized,piecesPerBox,boxCount,netKg,packagingKg,grossKg,volumetricKg,billableKg,
    boxPrice,areaM2,areaPrice:method.areaPrice,basePackaging}
}
function estimateLogistics(part,stock) {
  if (!part.logistics) return
  const {method,distanceKm,ratePerKgKm:budget,mode} = part.logistics
  const spec = methodFor(method)
  const info = boxes(part,stock,spec)
  const band = bandFor(distanceKm)
  const packing = part.logisticsRules?.find(r=>r.kind==='packaging')
  const freight = part.logisticsRules?.find(r=>r.kind==='freight')
  const source = !distanceKm ? 'pickup' : mode==='manual' ? 'manual' : freight ? 'actual' : 'budget'
  const kgKm = round(info.billableKg*distanceKm,3)
  const ratePerKgKm = source==='actual' ? round(freight.actualCost/freight.kgKm,10) : source==='pickup' ? 0 : budget
  const packagingFactor = packing ? round(packing.actualCost/packing.basePackaging,10) : 1
  // 金额用累计金额和分母直接复算，避免按展示单价或校准系数重算产生分差。
  const packagingCents = packing ? roundedProduct([info.basePackaging,packing.actualCost,100],packing.basePackaging)
    : Math.round(info.basePackaging*100)
  const freightCents = source==='actual' ? roundedProduct([kgKm,freight.actualCost,100],freight.kgKm)
    : roundedProduct([kgKm,ratePerKgKm,100],1)
  return {packagingCents,freightCents,detail:{method,methodName:spec.name,...info,distanceKm,distanceBand:band?.name || '自提',
    kgKm,source,ratePerKgKm,packagingFactor,packagingSamples:packing?.samples || 0,freightSamples:freight?.samples || 0}}
}

function calibrateLogistics({part,toolpath,rules,actualPackaging,actualFreight}) {
  const {calculateQuote} = require('./pricing')
  const beforeQuote = calculateQuote(part,toolpath)
  const current = beforeQuote.part
  const detail = beforeQuote.logisticsCost
  if (!detail) invalid('请先开启包装与运输计费')
  if (actualPackaging===undefined && actualFreight===undefined) invalid('请至少录入实际包装费用或实际运费')
  if (actualFreight!==undefined && !detail.distanceKm) invalid('自提订单只能校准包装费用')
  const {method,methodName,distanceKm,boxCount,billableKg,kgKm,basePackaging} = detail
  const measurement = {method,methodName,distanceKm,boxCount,billableKg,kgKm,basePackaging}
  const warnings = []
  if (detail.oversized) warnings.push('本单为超规格估算，请核实定制箱费用是否适用于其他同类订单。')
  const snapshot = current.logisticsRules || []
  const prior = normalize(rules===undefined ? snapshot : rules)
  const changes = []
  function learn(kind,input) {
    const isPack = kind==='packaging'
    const label = isPack ? '包装费' : '运费'
    const value = decimal('实际'+label,input,0,1e9,2)
    const basis = isPack ? 'basePackaging' : 'kgKm'
    const scope = {method,kind,...(isPack ? {} : {band:bandFor(distanceKm).id})}
    const prev = prior.find(row=>key(row)===key(scope))
    const actualCost = round((prev?.actualCost || 0)+value,2)
    const updated = validateRule({...scope,samples:(prev?.samples || 0)+1,actualCost,
      [basis]:round((prev?.[basis] || 0)+detail[basis],isPack?2:3)})
    changes.push(updated)
    measurement[isPack ? 'actualPackaging':'actualFreight'] = value
    const estimate = beforeQuote.cost[kind]
    if (!value) warnings.push('本次'+label+'为 0 元，将按免费计入累计记录。没有账单请留空。')
    else if (Math.abs(value-estimate)>estimate*0.5) warnings.push('实际'+label+'与报价偏差超过 50%，请核对件数和账单。')
  }
  if (actualPackaging!==undefined) learn('packaging',actualPackaging)
  if (actualFreight!==undefined) learn('freight',actualFreight)
  // 仅替换本次有账单的费用。旧单的另一项继续用原快照，不受本机后来校准的影响。
  const merge = rows=>[...rows.filter(r=>!changes.some(item=>key(item)===key(r))),...changes]
  const plan = actualFreight===undefined ? current.logistics : {...current.logistics,mode:'auto'}
  const quote = calculateQuote({...current,logistics:plan,logisticsRules:merge(snapshot)},beforeQuote.toolpath)
  return {beforeQuote,quote,rules:merge(prior),measurement,warnings}
}
module.exports = {logistics,logisticsInputs,estimateLogistics,calibrateLogistics}
