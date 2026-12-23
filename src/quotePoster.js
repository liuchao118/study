import {digits, money, stamp} from './format'

const width = 750
const maxHeight = 1700
const margin = 40
const right = width - margin
const ink = '#152a48'
const muted = '#526984'
const blue = '#175cea'
export const labels = {
  simulated: ['CNC 加工报价单', '板件 CAM 仿真', '按双面去料仿真报价，未验证整机、夹具与刀柄干涉。'],
  estimate: ['刀路估算单', '刀路估算', '依据规划刀路估算，尚未通过 CAM 仿真核验。'],
  sample: ['样例试算单', '教学样例', '仅用于演示报价流程，未进行真实 CAM 仿真。'],
  cam: ['CNC 加工报价单', 'CAM 导入', '依据导入的 CAM 报告，外部仿真尚未核验。']
}

// 只排版客户字段，不写入单号、分享凭证或内部核算快照。
function drawQuote(ctx,q) {
  const [title,source,note] = labels[q.source]
  const part = q.part
  const clean = value => String(value).replace(/CQ-[a-f0-9]{24}|[a-f0-9]{64}/gi,'已隐藏')
  const rect = (color,x,y,w,h) => {
    ctx.setFillStyle(color)
    ctx.fillRect(x,y,w,h)
  }
  const font = (size,bold) => {
    ctx.font = (bold ? 'bold ' : 'normal ') + size + 'px sans-serif'
  }
  function line(text,x,y,size,color=ink,bold=false,align='left',maxWidth) {
    font(size,bold)
    if (maxWidth) {
      const measured = ctx.measureText(text).width
      if (measured>maxWidth) font(Math.floor(size*maxWidth/measured),bold)
    }
    ctx.setFillStyle(color)
    ctx.setTextAlign(align)
    ctx.fillText(text,x,y)
  }
  function wrap(value,size,available,bold=false) {
    font(size,bold)
    const lines=[]
    let current=''
    for (const ch of clean(value)) {
      if (current && ctx.measureText(current+ch).width>available) {
        lines.push(current)
        current=''
      }
      current+=ch
    }
    lines.push(current)
    return lines
  }

  ctx.setTextBaseline('middle')
  rect('#ffffff',0,0,width,maxHeight)
  // 与应用图标相同的三面立方体，直接绘制以免导出依赖网络资源。
  function face(color,points) {
    ctx.beginPath()
    points.forEach(([x,y],i)=>i ? ctx.lineTo(margin+x,31+y) : ctx.moveTo(margin+x,31+y))
    ctx.closePath()
    ctx.setFillStyle(color)
    ctx.fill()
  }
  face('#438dff',[[20,1],[38,11],[30,16],[20,10],[10,16],[2,11]])
  face('#1459ee',[[2,15],[10,20],[10,28],[18,33],[18,41],[2,32]])
  face('#1639c5',[[20,33],[31,27],[31,20],[38,16],[38,31],[20,42]])
  face('#70baff',[[13,17],[20,13],[27,17],[20,21]])
  face('#1966fe',[[13,17],[20,21],[20,29],[13,25]])
  face('#1841cf',[[20,21],[27,17],[27,25],[20,29]])
  line('铣算 CNC',94,53,28,ink,true)
  line('开单日期  '+stamp(q.createdAt).slice(0,10),right,53,22,muted,false,'right')
  rect(blue,margin,94,right-margin,3)
  line(title,margin,151,40,ink,true)
  line(source,right,151,23,['cam','simulated'].includes(q.source) ? blue : '#965013',true,'right')
  let y=204
  for (const text of wrap(part.name,28,right-margin-4,true)) {
    line(text,margin,y,28,ink,true)
    y+=38
  }
  y+=5
  rect('#edf4ff',margin,y,right-margin,217)
  line('整批报价（人民币 · 未税）',68,y+39,23,'#38537f')
  line('¥'+money(q.cost.total),68,y+97,52,blue,true,'left',608)
  rect('#c6d9f3',68,y+142,614,2)
  line('数量',68,y+179,22,muted)
  line(part.quantity+' 件',131,y+179,25,ink,true)
  line('参考单价',291,y+179,22,muted)
  line('¥'+money(q.cost.unit)+' / 件',682,y+179,25,ink,true,'right',280)
  y+=217

  function section(heading,rows) {
    rect(blue,margin,y+39,6,26)
    line(heading,margin+20,y+52,28,ink,true)
    y+=85
    for (const [label,value] of rows) {
      line(label,margin,y+28,23,muted)
      for (const text of wrap(value,24,488)) {
        line(text,right,y+28,24,ink,false,'right')
        y+=33
      }
      y+=23
      rect('#e2e9f2',margin,y,right-margin,1)
    }
  }
  section('零件要求',[
    ['材料',q.materialName],
    ['成品尺寸',[part.length,part.width,part.height].join(' × ')+' mm'],
    ['加工精度',q.precisionName],
    ['表面处理',q.finishName]
  ])
  section('报价依据',[
    ['程序编号',q.programId],
    ['程序版本',q.programVersion],
    ['整批预计机时',digits(q.time.machineMin)+' 分钟']
  ])
  y+=42
  for (const text of [note,'按整批金额结算。图纸、程序或数量变更后需重新报价。']) {
    for (const row of wrap(text,22,right-margin)) {
      line(row,margin,y,22,muted)
      y+=33
    }
  }
  return y+16
}

export async function makePoster(q,vm) {
  const canvasId='quotePoster'
  const ctx=uni.createCanvasContext(canvasId,vm)
  const height=drawQuote(ctx,q)
  if (height>maxHeight) throw new Error('报价信息较长，请改用客户链接分享')
  return new Promise((resolve,reject)=>{
    const fail=()=>{
      clearTimeout(timer)
      reject(new Error('生成报价图片失败，请重试或使用分享链接'))
    }
    const timer=setTimeout(fail,12000)
    ctx.draw(false,()=>{
      uni.canvasToTempFilePath({
        canvasId,x:0,y:0,width,height,destWidth:width,destHeight:height,fileType:'png',
        success(res) {
          clearTimeout(timer)
          if (res.tempFilePath) resolve(res.tempFilePath)
          else fail()
        },fail
      },vm)
    })
  })
}
