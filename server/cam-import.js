'use strict'

const { invalid, numberField, operationText, round } = require('./fields')
const { checkKeys } = require('./auxiliary')
const { fixture } = require('./fixture')
const { toolTypesByOperation } = require('./wear')

const axes = ['length','width','height']
const steps = {
  faceRough:['粗铣平面','roughing'], faceFinish:['精铣平面','finishing'],
  profileRough:['粗铣外轮廓','roughing'], profileFinish:['精铣外轮廓','finishing'],
  drill:['钻孔','drilling'], counterbore:['锪沉孔','drilling'], bore:['镗孔','drilling'],
  chamfer:['倒角','finishing'], mill:['通用铣削','roughing','finishing']
}
const minutes = (label,value) => numberField(label,value,{min:0,max:1e7})
const groupId = value => numberField('刀具组号',value,{min:1,max:Number.MAX_SAFE_INTEGER,integer:true})

function identifier(label,value) {
  const id = operationText(label,value,{min:1,max:80})
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u.test(id)) invalid(label+'含不支持的字符')
  return id
}

function identity(cam,legacy) {
  const {source,identity:id} = cam
  if (legacy) {
    checkKeys(source,['type','file','runIndex','usesDefaultCostRules','processLibraryRevision'],'旧版估算来源')
    checkKeys(id,['taskId','drawingVersion','featureVersion','processVersion','programVersion','camResultId','machineId'],'旧版估算标识')
    if (id.programVersion != null || id.camResultId != null || cam.timing?.source !== 'estimated') {
      invalid('旧版估算不能用作带仿真标识的 CAM 结果')
    }
    return {source:'estimate',programId:'LEGACY',programVersion:null,simulationId:null,machineId:null}
  }
  if (cam.schemaVersion !== 1 || !['cam','sample'].includes(source)) invalid('CAM 结果版本或来源无效')
  checkKeys(id,['programId','programVersion','simulationId','machineId'],'CAM 标识')
  return {source,programId:identifier('程序编号',id.programId),programVersion:identifier('程序版本',id.programVersion),
    simulationId:identifier('仿真报告编号',id.simulationId),machineId:identifier('机床编号',id.machineId)}
}

function dimensions(label,values,max) {
  if (!Array.isArray(values) || values.length !== 3) invalid(label+'须按长、宽、高提供三个毫米数值')
  return Array.from(values,v=>{
    const mm = numberField(label,v,{min:1,max})
    if (round(mm,6)!==mm) invalid(label+'最多保留六位小数')
    return mm
  })
}

function validateJob(job,part,legacy) {
  const fields = legacy ? ['quantity','machineTypeForCost','fixtureTypeForCost'] :
    ['finishedSizeMm','holes','machineType','fixtureType']
  checkKeys(job,['name','material','setupsPerPiece',...fields],'CAM 任务')
  if (job.name!==part.name || job.material!==part.material || job.setupsPerPiece!==part.setups) {
    invalid('CAM 零件名称、材料或装夹次数与订单不匹配')
  }
  const machine = legacy ? job.machineTypeForCost : job.machineType
  const clamp = legacy ? job.fixtureTypeForCost : job.fixtureType
  if (machine!==(part.machineType || 'vmc')) invalid('CAM 机床类型与订单不匹配')
  if (!fixture.types.some(row=>row.id===clamp) || (part.fixture && clamp!==part.fixture.type)) {
    invalid('CAM 夹具类型无效或与订单不匹配')
  }
  // 允许调整报价批量。旧版仅含历史批量，没有单独的成品包络与孔数。
  if (!legacy) {
    const size = dimensions('成品尺寸',job.finishedSizeMm,2000)
    if (size.some((v,i)=>v!==part[axes[i]]) || job.holes!==part.holes) invalid('CAM 成品尺寸或孔数与订单不匹配')
  }
}

function stockData(stock,part,legacy) {
  const fields = legacy ? ['weightKgPerPiece','netWeightKgPerPiece'] : []
  checkKeys(stock,['shape','sizeMm','removedCm3PerPiece',...fields],'CAM 毛坯')
  if (stock.shape!=='rectangular') invalid('当前仅支持长方体 CAM 毛坯')
  const size = dimensions('毛坯尺寸',stock.sizeMm,2100)
  if (size.some((v,i)=>v<part[axes[i]])) invalid('CAM 毛坯尺寸不能小于成品尺寸')
  if (legacy && size.some((v,i)=>v!==round(part[axes[i]]+2*part.allowance,6))) {
    invalid('旧版毛坯与成品尺寸、单边余量不匹配')
  }
  const [length,width,height] = size
  const gross = length*width*height/1000
  const envelope = part.length*part.width*part.height/1000
  const removedCm3 = numberField('单件去除体积（cm³）',stock.removedCm3PerPiece,{min:0,max:gross})
  // 临界值允许浮点乘减误差，成品体积须大于零且不能超出包络。
  if (removedCm3>=gross || gross-removedCm3 > envelope + 4*Number.EPSILON*gross) {
    invalid('CAM 去除体积与毛坯、成品尺寸不符')
  }
  return {length,width,height,removedCm3}
}

function overhead(timing,legacy) {
  checkKeys(timing,legacy ? ['source','note','perPieceMin','batchMin'] : ['perPieceMin','batchMin'],'CAM 时间')
  const {perPieceMin:p,batchMin:b} = timing
  if (legacy) {
    // 旧版装卸和调机已经含合计，无法分离的分项保留 null。历史汇总和金额不参与计价。
    checkKeys(p,['roughing','finishing','holeMachining','toolChange','nonCuttingRapid','loadUnloadAndClampingLegacy',
      'clamping','flip','cycle'],'旧版单件时间')
    checkKeys(b,['setupLegacy','initialSetup','firstArticleDebug','programming','inspection','estimatedMachine',
      'camSimulatedMachine'],'旧版批次时间')
    if ([p.clamping,p.flip,b.initialSetup,b.firstArticleDebug,b.camSimulatedMachine].some(v=>v!=null)) {
      invalid('旧版合计不能与拆分时间或仿真机时混用')
    }
    return {
      perPiece:{handlingMin:minutes('装卸装夹合计',p.loadUnloadAndClampingLegacy),clampingMin:null,flipMin:null},
      batch:{setupMin:minutes('调机合计',b.setupLegacy),firstArticleMin:null,programmingMin:minutes('编程时间',b.programming)}
    }
  }
  checkKeys(p,['handling','clamping','flip'],'CAM 单件时间')
  checkKeys(b,['initialSetup','firstArticleDebug','programming'],'CAM 批次时间')
  return {
    perPiece:{handlingMin:minutes('装卸时间',p.handling),clampingMin:minutes('装夹时间',p.clamping),flipMin:minutes('翻面时间',p.flip)},
    batch:{setupMin:minutes('首次调机时间',b.initialSetup),firstArticleMin:minutes('首件调试时间',b.firstArticleDebug),
      programmingMin:minutes('编程时间',b.programming)}
  }
}

function toolMap(rows,legacy) {
  if (!Array.isArray(rows) || !rows.length || rows.length>40) invalid('请提供 1 至 40 组 CAM 刀具')
  const groups = new Map(), numbers = new Set()
  const fields = legacy ? ['name','operationNumbers','cuttingEdgeLengthMm','toolMaterial'] : []
  for (const row of rows) {
    checkKeys(row,['groupId','type','diameterMm','toolNumber',...fields],'CAM 刀具')
    const id = groupId(row.groupId)
    if (groups.has(id)) invalid('CAM 刀具组号重复')
    const diameterMm = numberField('刀径（mm）',row.diameterMm,{min:0.001,max:2000})
    if (round(diameterMm,6)!==diameterMm) invalid('刀径最多保留六位小数')
    const tool = {toolType:row.type,diameterMm}
    if (!legacy || row.toolNumber!=null) {
      tool.toolNumber = identifier('刀号',row.toolNumber)
      if (numbers.has(tool.toolNumber)) invalid('CAM 刀号重复')
      numbers.add(tool.toolNumber)
    }
    groups.set(id,{tool,expected:row.operationNumbers,used:[]})
  }
  return groups
}

function cutting(row,label) {
  if (Object.hasOwn(row,'cutMin')) {
    if (Object.hasOwn(row,'lengthMm') || Object.hasOwn(row,'feedMmMin')) invalid(label+'净切削时间与长度进给只能选一种')
    return {cutMin:numberField(label+'净切削分钟',row.cutMin,{min:1e-8,max:1e7})}
  }
  const lengthMm = numberField(label+'刀路长度（mm）',row.lengthMm,{min:0.001,max:1e7})
  const feedMmMin = numberField(label+'进给速度（mm/min）',row.feedMmMin,{min:1,max:100000})
  return {lengthMm,feedMmMin,cutMin:lengthMm/feedMmMin}
}

function operations(cam,part,stock,legacy) {
  const rows = cam.operations
  if (!Array.isArray(rows) || !rows.length || rows.length>40) invalid('请提供 1 至 40 道 CAM 工序')
  const tools = toolMap(cam.toolGroups,legacy)
  const setups = new Set()
  const fields = ['sequence','setup','kind','operation','toolGroupId','cutMin','toolChangeSec','rapidSec']
  if (!legacy) fields.push('lengthMm','feedMmMin')
  const result = Array.from(rows,(row,i)=>{
    const label = 'CAM 第 '+(i+1)+' 道工序'
    checkKeys(row,fields,label)
    if (row.sequence!==i+1) invalid(label+'序号应从 1 开始连续递增')
    const setup = numberField(label+'装夹序号',row.setup,{min:1,max:part.setups,integer:true})
    setups.add(setup)
    const {operation:camOperation,kind} = row
    if (typeof camOperation!=='string' || !Object.hasOwn(steps,camOperation)) invalid(label+'加工方式无效')
    const [title,...kinds] = steps[camOperation]
    if (!kinds.includes(kind)) invalid(label+'分类与加工方式不符')
    const group = tools.get(groupId(row.toolGroupId))
    if (!group || group.tool.toolType!==toolTypesByOperation[camOperation]) invalid(label+'刀具组缺失或刀具类型不符')
    group.used.push(row.sequence)
    const time = cutting(row,label)
    const toolChangeSec = numberField(label+'换刀秒数',row.toolChangeSec,{min:0,max:86400})
    const rapidSec = numberField(label+'快移秒数',row.rapidSec,{min:0,max:86400})
    const auxSec = round(toolChangeSec+rapidSec,6)
    if (auxSec>86400 || round(toolChangeSec,6)!==toolChangeSec || round(rapidSec,6)!==rapidSec) {
      invalid(label+'辅助时间总计不能超过 86400 秒，分项最多保留六位小数')
    }
    return {title,kind,setup,camOperation,...group.tool,...time,toolChangeSec,rapidSec,auxSec,totalMin:round(time.cutMin+auxSec/60,10)}
  })
  for (const {expected,used} of tools.values()) {
    if (!used.length) invalid('CAM 刀具清单中有工序未使用的刀具组')
    if (legacy && (!Array.isArray(expected) || used.length!==expected.length || used.some(n=>!expected.includes(n)))) {
      invalid('旧版刀具组的工序编号与刀路不符')
    }
  }
  if (setups.size!==part.setups) invalid('CAM 工序缺少部分装夹的加工数据')
  if (result.some(row=>row.kind==='drilling')!==Boolean(part.holes)) invalid('CAM 孔加工工序与零件孔数不符')
  if (axes.some(k=>stock[k]>part[k]) && result.every(row=>row.kind==='drilling')) invalid('CAM 毛坯有外层余量，缺少铣削工序')
  return result
}

// 只读取报价所需的结构化数据。旧版示例的来源路径、报价与下发信息均不能进入程序标识或参与运算。
function normalizeCam(cam,part) {
  const legacy = cam?.source?.type==='legacy_toolpath_estimate'
  const fields = legacy ? ['purpose','comparison','costCheckCny','formalQuote','release','feedback'] : ['schemaVersion']
  checkKeys(cam,['source','identity','job','stock','timing','toolGroups','operations',...fields],'CAM 结果')
  const id = identity(cam,legacy)
  validateJob(cam.job,part,legacy)
  const stock = stockData(cam.stock,part,legacy)
  return {...id,stock,...overhead(cam.timing,legacy),operations:operations(cam,part,stock,legacy)}
}

module.exports = {normalizeCam}
