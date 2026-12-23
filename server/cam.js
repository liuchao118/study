'use strict'

const { createHash } = require('node:crypto')
const { catalog, planQuote, pricePlan, validatePart } = require('./pricing')
const { invalid, numberField, round, roundedProduct } = require('./fields')
const { checkKeys, splitSeconds } = require('./auxiliary')
const { estimateMaterial } = require('./material')
const { estimateMachine } = require('./machine')
const { estimateProgramming } = require('./programming')
const { groupTools } = require('./wear')
const { normalizeCam } = require('./cam-import')
const { simulationPlan } = require('./cam-simulate')

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const axes = ['length','width','height']
const minutes = n => round(n,10)

function option(options,key,label,min,max,places) {
  if (options[key] === undefined) return
  const n = numberField(label,options[key],{min,max})
  if (round(n,places)!==n) invalid(label+'最多保留 '+places+' 位小数')
  return n
}

function procurement({part,stock,material},options) {
  const pct = option(options,'utilizationPct','材料利用率',0.01,100,4)
  const loss = option(options,'extraLoss','整批额外损耗',0,1e9,2)
  if (part.materialRule && (pct !== undefined || loss !== undefined)) {
    invalid('实购价格已包含采购损耗，不能重复指定材料利用率或额外损耗')
  }
  const bill = estimateMaterial(part,stock,material.density)
  const {detail} = bill
  if (pct !== undefined) {
    // 利用率取代旧损耗率。按未舍入的整批采购量计价，不以显示重量反算。
    const factors = [stock.length,stock.width,stock.height,material.density,part.quantity]
    detail.purchaseWeightKg = round(factors.reduce((p,n)=>p*n,1)/(1e4*pct),10)
    // 利用率保留四位百分数。将分母化为整数，避免 0.01% 等小值的浮点误差。
    bill.costCents = roundedProduct([...factors,part.pricePerKg,100],Math.round(1e4*pct))
  }
  bill.costCents += Math.round((loss ?? 0)*100)
  if (!Number.isSafeInteger(bill.costCents)) invalid('材料费超出范围，请核对采购量')
  Object.assign(stock,{
    purchaseWeightKg:detail.purchaseWeightKg,pricePerKg:detail.pricePerKg,
    utilizationPct:part.materialRule ? null : pct ?? round(100/(1+detail.lossPct/100),8),
    extraLoss:loss ?? 0,grossMaterial:bill.costCents/100
  })
  return bill
}

function importedPlan(input,cam,warnings) {
  const part = validatePart(input)
  const material = catalog.materials.find(m=>m.id===part.material)
  const {stock,operations,perPiece,batch,...identity} = normalizeCam(cam,part)
  if (part.materialRule && axes.some(k=>stock[k]!==part.materialRule[k])) {
    invalid('CAM 毛坯与实购规格不匹配，请先核对余量或改用手填采购价')
  }
  const gross = stock.length*stock.width*stock.height/1000
  const net = gross-stock.removedCm3
  const removalPct = Math.max(0,round(100*(1-net*1000/(part.length*part.width*part.height)),8))
  if (removalPct>catalog.limits.removalPct.max) invalid('CAM 去除体积超出当前零件去除率范围')
  if (axes.some(k=>stock[k]!==round(part[k]+2*part.allowance,6)) || removalPct!==part.removalPct) {
    warnings.push('毛坯或去除量与表单估值不同，按导入尺寸和去除体积核算重量及成本。')
  }
  part.removalPct = removalPct
  stock.weightKg = round(gross*material.density/1000,8)
  stock.netWeightKg = round(net*material.density/1000,8)
  const path = {toolpath:{operations}}
  const programming = {...estimateProgramming(part,path.toolpath),minutes:batch.programmingMin}
  return {part,material,stock,path,programming,identity,perPiece,batch}
}

function estimatedPlan(input,toolpath,warnings) {
  const plan = planQuote(input,toolpath)
  const {time,path} = plan
  if (path.toolpath.operations.some(op=>op.toolChangeSec===undefined)) {
    warnings.push('旧工序只提供辅助总秒数，换刀和快移暂按各半拆分。')
  }
  path.toolpath.operations = path.toolpath.operations.map(op=>({...op,...splitSeconds(op)}))
  return {...plan,identity:{source:'estimate',programId:'EST',simulationId:null,machineId:null},
    perPiece:{handlingMin:time.handlingMin,clampingMin:null,flipMin:null},
    batch:{setupMin:time.setupMin,firstArticleMin:null,programmingMin:time.programmingMin}}
}

function timeFromPath({part,path,perPiece,batch}) {
  const cut = {roughing:0,finishing:0,drilling:0}
  let change=0, rapid=0
  for (const op of path.toolpath.operations) {
    cut[op.kind] += op.lengthMm===undefined ? op.cutMin : op.lengthMm/op.feedMmMin
    change += op.toolChangeSec
    rapid += op.rapidSec
  }
  const cycle = cut.roughing+cut.finishing+cut.drilling+(change+rapid)/60+
    perPiece.handlingMin+(perPiece.clampingMin ?? 0)+(perPiece.flipMin ?? 0)
  const machine = cycle*part.quantity + batch.setupMin + (batch.firstArticleMin ?? 0)
  return {...perPiece,...batch,roughingMin:minutes(cut.roughing),finishingMin:minutes(cut.finishing),
    drillingMin:minutes(cut.drilling),toolChangeMin:minutes(change/60),rapidMin:minutes(rapid/60),
    cycleMin:minutes(cycle),machineMin:minutes(machine),totalMin:minutes(machine+batch.programmingMin)}
}

// 计费时同类同径刀具合并，程序清单仍保留每把刀的刀号和工步。
function toolList({part,path,time}) {
  const operations = path.toolpath.operations
  return groupTools(part,path.toolpath,time).flatMap(group=>{
    const byNumber = new Map()
    for (const i of group.operationNumbers) {
      const number = operations[i-1].toolNumber
      if (!byNumber.has(number)) byNumber.set(number,[])
      byNumber.get(number).push(i)
    }
    return Array.from(byNumber,([toolNumber,operationNumbers])=>({
      toolName:group.toolName,toolType:group.toolType,diameterMm:group.diameterMm,
      ...(toolNumber ? {toolNumber} : {}),operationNumbers,estimated:group.estimated
    }))
  })
}

function previewCam(payload) {
  checkKeys(payload,['part','cam','toolpath','simulation','options','previewId'],'版本报价')
  const {cam,toolpath,simulation,options={}} = payload
  if ([cam,toolpath,simulation].filter(v=>v!==undefined).length!==1) invalid('请提供一份 CAM 报告或已生成的刀路，或单独提交确认后的几何')
  checkKeys(options,['utilizationPct','extraLoss','programmingRate'],'报价选项')
  const warnings = []
  const plan = simulation!==undefined ? simulationPlan(payload.part,simulation,warnings) :
    cam===undefined ? estimatedPlan(payload.part,toolpath,warnings) : importedPlan(payload.part,cam,warnings)
  const {part,material,path,stock,identity,perPiece,batch} = plan
  const {operations} = path.toolpath
  const machineType = part.machineType || 'vmc'
  const fixtureType = cam?.job?.fixtureType ?? cam?.job?.fixtureTypeForCost ?? part.fixture?.type ?? null
  const {name,precision,length,width,height,setups,holes} = part
  const tools = toolList(plan)
  // 版本绑定的是单件程序与批次准备内容。报价批量和费率只参与预览指纹。
  const programFingerprint = digest({identity,name,material:part.material,precision,length,width,height,
    setups,holes,machineType,fixtureType,stock,perPiece,batch,operations,tools})
  if (!identity.programVersion) identity.programVersion='EST-'+programFingerprint.slice(0,12).toUpperCase()
  if (identity.source==='estimate') warnings.push('装夹、翻面和首件调试未单列，请核对装卸与调机合计。')
  if (tools.some(t=>t.estimated)) warnings.push('部分工序缺少刀径，已按刀具类型采用默认直径估价。')
  const time = plan.time = timeFromPath(plan)
  const bill = procurement(plan,options)
  const rate = option(options,'programmingRate','编程费率',0,10000,2)
  const programmingCents = rate===undefined ? estimateMachine(part,time.programmingMin).costCents :
    roundedProduct([time.programmingMin,rate,100],60)
  const priced = pricePlan(plan,bill,programmingCents)
  const {cost} = priced
  cost.programmingPerPiece = Math.round(programmingCents/part.quantity)/100
  stock.recovery = cost.recovery ?? 0
  const preview = {...identity,programFingerprint,part,fixtureType,materialName:material.name,
    precisionName:catalog.precisions.find(p=>p.id===precision).name,
    finishName:catalog.finishes.find(f=>f.id===part.finish).name,
    machineName:catalog.machines.find(m=>m.id===machineType).name,
    ratePerHour:part.ratePerHour,programmingRate:rate ?? part.ratePerHour,
    time,stock,cost,tools,operations,...(plan.simulation ? {simulation:plan.simulation} : {}),warnings:[...warnings,...priced.warnings]}
  return {...preview,previewId:digest(preview)}
}

module.exports = {previewCam}
