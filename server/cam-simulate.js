'use strict'

const {createHash} = require('node:crypto')
const {invalid,numberField,round} = require('./fields')
const {checkKeys,adjustedTime,overheadKey} = require('./auxiliary')
const {catalog,preparePart,baselineOverheads} = require('./pricing')
const {getLibrary} = require('./library')
const {estimateProgramming,snapshot} = require('./programming')
const {normalizeGeometry} = require('./cam-geometry')
const {programPaths} = require('./cam-path')
const {sweep} = require('./cam-sweep')

const id = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0,16).toUpperCase()
const sum = (paths,key) => round(paths.reduce((s,p)=>s+p[key],0),9)

// 独立体积复核。倒角截面由向内偏置的圆角矩形积分，孔按同心环分层，
// 仅用于拦截分辨率过低的结果。计价用逐刀扫掠得到的实际剩余体积。
function exactVolume({length:l,width:w,height:h},{cornerRadiusMm:r,chamferMm:c,holes}) {
  const corner=4-Math.PI
  const bevel=(l+w)*c*c-4*c**3/3-corner*(r*r*c-(r**3-Math.max(0,r-c)**3)/3)
  let volume=(l*w-corner*r*r)*h-2*bevel
  for (const {levels} of holes) {
    let prev=0
    for (const {diameterMm:d,depthMm:z} of levels) {
      volume-=Math.PI/4*(d*d-prev*prev)*z
      prev=d
    }
  }
  return volume/1000
}

function simulationPlan(input,request,warnings) {
  checkKeys(request,['geometry','confirmed','library','rapidMmMin'],'CAM 编程')
  if (request.confirmed!==true) invalid('请逐项确认图纸几何后再生成刀路')
  const {part,stock}=preparePart(input)
  const geometry=normalizeGeometry(part,request.geometry)
  const library=getLibrary(request.library)
  const rapidMmMin=numberField('机床快移速度',request.rapidMmMin===undefined ? 12000 : request.rapidMmMin,{min:100,max:100000})
  const paths=programPaths(part,geometry,library,rapidMmMin)
  const solid=sweep({part,geometry,paths})
  if (!solid.passed) invalid('去料仿真未通过，不能报价。快移碰料 '+solid.rapidCollisions+
    ' 段，最大残料 '+solid.maxResidualMm+' mm，最大过切 '+solid.maxGougeMm+' mm。请核对刀具、工件和步距。')
  const analytical=exactVolume(part,geometry)
  const errorPct=Math.abs(solid.remainingCm3-analytical)/analytical*100
  if (!(analytical>0 && errorPct<=0.5)) invalid('仿真与几何体积偏差超过 0.5%，当前网格无法可靠计价')
  const envelope=part.length*part.width*part.height/1000
  const removalPct=round(100*(1-solid.remainingCm3/envelope),8)
  if (removalPct<0 || removalPct>95) invalid('仿真净体积超出可核算范围，请核对尺寸及毛坯余量')
  part.removalPct=removalPct
  const material=catalog.materials.find(m=>m.id===part.material)
  stock.netWeightKg=round(solid.remainingCm3*material.density/1000,8)
  stock.removedCm3=solid.removedCm3
  const operations=paths.map(({moves,rule,...op})=>({
    ...op,segments:moves.length,cutMin:op.lengthMm/op.feedMmMin,auxSec:round(op.rapidSec+op.toolChangeSec,8),
    totalMin:round(op.lengthMm/op.feedMmMin+(op.rapidSec+op.toolChangeSec)/60,10)
  }))
  const path={toolpath:{operations,programming:snapshot(part,operations,library)}}
  const programming=estimateProgramming(part,path.toolpath)
  const base=baselineOverheads(part)
  const overhead=library.overheads?.find(item=>overheadKey(item)===overheadKey(part))
  const handling=adjustedTime(base.handlingMin,overhead?.handling)
  const setup=adjustedTime(base.setupMin,overhead?.setup)
  // 保留现有校准口径。装夹、翻面和首件为合计内的预算拆分，不能再叠加到机时。
  const clampingMin=round(handling*0.7/base.handlingMin,10)
  const flipMin=round(handling*0.5/base.handlingMin,10)
  const perPiece={handlingMin:round(handling-clampingMin-flipMin,10),clampingMin,flipMin}
  const firstArticleMin=round(setup/3,10)
  const batch={setupMin:round(setup-firstArticleMin,10),firstArticleMin,programmingMin:programming.minutes}
  const machineId='MODEL-'+(part.machineType||'vmc').toUpperCase()
  const simulation={engine:'plate-2.5D-v1',geometry,paths,rapidMmMin,libraryRevision:library.revision,
    feedMm:sum(paths,'lengthMm'),rapidMm:sum(paths,'rapidMm'),segmentCount:paths.reduce((n,p)=>n+p.moves.length,0),
    ...solid,analyticalCm3:round(analytical,9),volumeErrorPct:round(errorPct,6)}
  const programId='PLATE-'+id([part.name,part.material,part.length,part.width,part.height])
  const simulationId='SIM-'+id(simulation)
  const programVersion='CL-'+id([programId,simulationId,part.precision,part.fixture?.type,machineId,stock,perPiece,batch])
  const identity={source:'simulated',programId,programVersion,simulationId,machineId}
  warnings.push('毛坯按每侧余量计算，净重与废料按仿真剩余体积核算。快移按 '+rapidMmMin+' mm/min 匀速计时，未计加减速。')
  warnings.push('装夹、翻面与首件调试从装卸和调机预算中拆分，沿用匹配的校准合计。编程整批计一次。')
  return {part,stock,material,path,identity,perPiece,batch,programming,simulation}
}

module.exports={simulationPlan,exactVolume}
