<template>
  <view v-if="geometry" class="geometry-drawing">
    <view class="trace-board"><image :src="drawing" mode="aspectFit"/></view>
  </view>
  <view v-else-if="simulation && op" class="cam-trace">
    <view class="row between trace-heading">
      <view class="strong">刀路去料仿真</view>
      <text :class="simulation.passed?'trace-ok':'trace-warn'">{{simulation.passed?'网格校验通过':'请复核仿真'}}</text>
    </view>
    <view class="row trace-tabs">
      <button class="trace-path" :class="{'trace-active':!stock}" @tap="stock=false">刀具轨迹</button>
      <button v-if="simulation.previewRows && simulation.previewRows.length" class="trace-stock" :class="{'trace-active':stock}" @tap="stock=true">成品厚度</button>
    </view>
    <view v-if="!stock" class="row between trace-nav">
      <button class="trace-prev" :disabled="!index" @tap="select(index-1)" aria-label="上一道工序"><UiIcon name="right" :size="16"/></button>
      <picker class="trace-picker" :range="titles" :value="index" @change="select(Number($event.detail.value))">
        <view class="row trace-title">{{index+1}} / {{titles.length}} · {{op.title}}<UiIcon name="down" :size="15"/></view>
      </picker>
      <button class="trace-next" :disabled="index>=titles.length-1" @tap="select(index+1)" aria-label="下一道工序"><UiIcon name="right" :size="16"/></button>
    </view>
    <view v-else class="trace-stock-title">全部工序完成后 · 正面俯视</view>
    <view class="trace-plot">
      <view class="trace-board trace-drawing"><image :src="drawing" mode="aspectFit"/></view>
      <view v-if="stock" class="row trace-legend">
        <text>贯穿</text><view class="trace-scale"/><text>{{part.height}} mm</text>
      </view>
      <view v-else class="row trace-legend">
        <view class="row"><view class="trace-key"/>进给</view>
        <view class="row"><view class="trace-key trace-dash"/>快移</view>
        <view class="row"><view class="trace-ring"/>刀径</view>
      </view>
    </view>
    <view v-if="stock" class="caption trace-info">按去料网格缩略显示剩余厚度，浅色较厚。边缘取网格均值，尺寸以图纸为准。</view>
    <view v-else>
      <view v-if="move" class="trace-step">
        <view class="row between">
          <text>{{step}} / {{op.moves.length}} 段 · {{moveTypes[move.mode]}}</text>
          <button class="link" @tap="step=op.moves.length">显示全程</button>
        </view>
        <slider v-if="op.moves.length>1" :min="1" :max="op.moves.length" :value="step" :step="1"
          activeColor="#2163f4" backgroundColor="#dce5f6" :block-size="16" @change="seek"/>
        <view class="trace-coords">X {{axis(move.to[0])}}　Y {{axis(move.to[1])}}　Z {{axis(move.to[2])}} mm</view>
      </view>
      <view class="trace-info">装夹 {{op.setup}} · {{op.setup===1?'正面':'翻面'}} · {{op.toolNumber}} Ø{{op.diameterMm}} mm · {{digits(op.feedMmMin)}} mm/min</view>
      <view class="trace-info">进给 {{digits(op.lengthMm)}} mm · 快移 {{digits(op.rapidMm)}} mm<text v-if="simulation.operationRemovedCm3"> · 去料 {{digits(simulation.operationRemovedCm3[index],3)}} cm³</text></view>
    </view>
    <view class="strong trace-sub">单件仿真结果</view>
    <view class="line-item"><text>运动段数</text><text>{{simulation.segmentCount}} 段</text></view>
    <view class="line-item"><text>进给 / 快移</text><text>{{digits(simulation.feedMm)}} / {{digits(simulation.rapidMm)}} mm</text></view>
    <view class="line-item"><text>去料 / 成品</text><text>{{digits(simulation.removedCm3,3)}} / {{digits(simulation.remainingCm3,3)}} cm³</text></view>
    <view class="line-item"><text>残料 / 过切</text><text>{{digits(simulation.residualCm3,4)}} / {{digits(simulation.gougeCm3,4)}} cm³</text></view>
    <view v-if="simulation.maxResidualMm!=null" class="line-item"><text>最大残料 / 过切</text><text>{{digits(simulation.maxResidualMm,4)}} / {{digits(simulation.maxGougeMm,4)}} mm</text></view>
    <view class="line-item"><text>快移碰料</text><text>{{simulation.rapidCollisions}} 段</text></view>
    <view class="line-item"><text>网格步长</text><text>{{digits(simulation.gridMm,4)}} mm</text></view>
    <view v-if="simulation.toleranceMm!=null" class="line-item"><text>校验容差</text><text>{{digits(simulation.toleranceMm,4)}} mm</text></view>
    <view class="caption trace-info">仅检查刀具与毛坯，未验证刀柄、夹具和整机干涉。仿真结果供核价使用。</view>
  </view>
</template>

<script setup>
import {computed,inject,ref,watch} from 'vue'
import {digits} from '../format'
import UiIcon from './UiIcon.vue'

// 几何核对和轨迹共用一套成品坐标。长刀位数组留在逻辑层，仅向视图传当前图形与数值。
const props=defineProps({part:Object,geometry:Object,highlight:Number,version:String,simulation:Object})
const readSimulation=inject('camSimulation',()=>null)
const simulation=computed(()=>props.geometry ? null : props.simulation || readSimulation())
const index=ref(0)
const stock=ref(false)
const step=ref(1)
const titles=computed(()=>simulation.value?.paths.map((p,i)=>(i+1)+' · '+p.title) || [])
const op=computed(()=>simulation.value?.paths[index.value])
const move=computed(()=>op.value?.moves[step.value-1])
const moveTypes={rapid:'快速移动',line:'直线进给',cw:'顺时针圆弧',ccw:'逆时针圆弧'}
const axis=n=>Number(n.toFixed(3))
function select(i) {
  if (i<0 || i>=titles.value.length) return
  index.value=i
  step.value=op.value.moves.length
}
function seek(e) {
  step.value=Math.max(1,Math.min(op.value.moves.length,Number(e.detail.value)))
}
watch([()=>props.version,simulation],()=>{
  stock.value=false
  select(0)
},{immediate:true})

// 数据图只插入数字，使用定宽的 SVG 用户坐标以适配 H5 和小程序的任意屏宽。
const W=480,H=264
const paper='#112943',feed='#35e0c0',rapid='#ffc16f',white='#f7fcff'
const round=n=>Number(n.toFixed(2))
const pair=(x,y)=>round(x)+' '+round(y)
const circle=(x,y,r,options)=>'<circle cx="'+round(x)+'" cy="'+round(y)+'" r="'+round(r)+'" '+options+'/>'
function frame(minX,minY,maxX,maxY) {
  const s=Math.min((W-42)/(maxX-minX),(H-32)/(maxY-minY))
  const x=t=>W/2+(t-(minX+maxX)/2)*s
  const y=t=>H/2-(t-(minY+maxY)/2)*s
  return {s,x,y}
}
function board(data) {
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="264" viewBox="0 0 480 264">'+
    '<defs><pattern id="g" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" stroke="#203d5b" fill="none"/></pattern></defs>'+
    '<rect width="480" height="264" fill="'+paper+'"/><rect width="480" height="264" fill="url(#g)"/>'+data+
    '<path d="M18 212v33h34m-38-28 4-5 4 5m25 24 5 4-5 4" fill="none" stroke="#a9c9ed" stroke-width="1.5"/>'+
    '<g fill="#badaff" font-size="15" font-family="sans-serif"><text x="12" y="206">Y</text><text x="56" y="250">X</text></g></svg>'
  const bytes=new Uint8Array(svg.length)
  for (let i=0;i<bytes.length;i++) bytes[i]=svg.charCodeAt(i)
  return 'data:image/svg+xml;base64,'+uni.arrayBufferToBase64(bytes.buffer)
}
function outline(g,{x,y,s},path) {
  const {length:l,width:w,allowance:a}=props.part
  function box(inset,radius,fill,stroke,extra='') {
    return '<rect x="'+x(inset)+'" y="'+y(w-inset)+'" width="'+s*(l-2*inset)+'" height="'+s*(w-2*inset)+
      '" rx="'+s*radius+'" fill="'+fill+'" stroke="'+stroke+'" '+extra+'/>'
  }
  let shape=path ? box(-a,0,'none','#6583a4','stroke-dasharray="5 4"') : ''
  shape+=box(0,g.cornerRadiusMm,'#284966','#a2c4ea','stroke-width="1.8"')
  if (g.chamferMm) shape+=box(g.chamferMm,Math.max(0,g.cornerRadiusMm-g.chamferMm),'none','#749cbc')
  const labels=[]
  for (const [i,hole] of g.holes.entries()) {
    const cx=x(hole.x),cy=y(path?.setup===2?w-hole.y:hole.y)
    const active=!path && i===props.highlight
    // 翻面看通孔，正面按从外到内的顺序显示台阶。
    for (let n=path?.setup===2 ? 0 : hole.levels.length-1;n>=0;n--) {
      const r=hole.levels[n].diameterMm*s/2
      shape+=circle(cx,cy,r,'stroke="'+(active?feed:'#94b5d8')+'" stroke-width="1.6" fill="'+(n===0?paper:'#3a5e82')+'"')
    }
    if (active) {
      shape+='<path d="M'+pair(x(0),cy)+'H'+cx+'V'+y(0)+'" stroke="'+feed+'" stroke-dasharray="4 4" fill="none"/>'
    }
    if (!path && (g.holes.length<=20 || active)) {
      labels.push(circle(cx,cy,11,'fill="'+(active?feed:paper)+'"')+
        '<text x="'+cx+'" y="'+(cy+5.5)+'" text-anchor="middle" font-size="16" font-family="sans-serif" fill="'+(active?paper:white)+'">'+(i+1)+'</text>')
    }
  }
  return shape+labels.join('')
}

// 圆弧为绝对圆心。屏幕 Y 向下，正向 SVG 圆弧是机床坐标的顺时针圆弧。
function segment(m,{x,y,s}) {
  const [fx,fy]=m.from,[tx,ty]=m.to
  let d='M'+pair(x(fx),y(fy))
  if (m.mode==='line' || m.mode==='rapid') return d+'L'+pair(x(tx),y(ty))
  const [cx,cy]=m.center
  const r=round(s*Math.hypot(fx-cx,fy-cy))
  const clockwise=m.mode==='cw'
  const arc=(a,b,long)=>'A'+r+' '+r+' 0 '+(long?1:0)+' '+(clockwise?1:0)+' '+pair(x(a),y(b))
  if (fx===tx && fy===ty) return d+arc(2*cx-fx,2*cy-fy,false)+arc(tx,ty,false)
  const cross=(fx-cx)*(ty-cy)-(fy-cy)*(tx-cx)
  return d+arc(tx,ty,clockwise ? cross>0 : cross<0)
}
function track(path,view) {
  const cuts=new Set(),rapids=new Set(),plunges=new Set()
  // 不同 Z 层的重合投影只需绘制一次。
  for (let i=0;i<step.value;i++) {
    const m=path.moves[i]
    if (m.mode==='line' && m.from[0]===m.to[0] && m.from[1]===m.to[1]) {
      plunges.add(circle(view.x(m.to[0]),view.y(m.to[1]),3.8,'fill="'+feed+'"'))
    } else if (m.mode==='rapid') rapids.add(segment(m,view))
    else cuts.add(segment(m,view))
  }
  const pt=move.value.to
  const x=view.x(pt[0]),y=view.y(pt[1])
  return '<g fill="none" stroke-linecap="round" stroke-linejoin="round">'+
    '<path d="'+[...cuts].join('')+'" stroke="'+feed+'" stroke-width="2.5"/>'+
    '<path d="'+[...rapids].join('')+'" stroke="'+rapid+'" stroke-width="2" stroke-dasharray="5 5"/></g>'+
    [...plunges].join('')+circle(x,y,view.s*path.diameterMm/2,'fill="'+white+'" fill-opacity=".1" stroke="white" stroke-width="1.6"')+
    circle(x,y,3,'fill="white"')
}
function thickness(rows) {
  const {length,width,allowance:a}=props.part
  const {s,x,y}=frame(-a,-a,length+a,width+a)
  const palette=[paper,'#154871','#115e91','#1577ab','#128eaf','#11a6b0','#26bcb7','#62d2c4','#a6e5d6','#dbf8eb']
  const paths=palette.map(()=>'')
  // 只使用去料网格的实际余厚，横向连续同值压成一个矩形。
  for (const [j,row] of rows.entries()) {
    for (let i=0;i<row.length;) {
      let k=i+1
      while (k<row.length && row[k]===row[i]) k++
      paths[Number(row[i])]+='M'+i+' '+j+'h'+(k-i)+'v1H'+i+'Z'
      i=k
    }
  }
  return '<g shape-rendering="crispEdges" transform="translate('+pair(x(-a),y(width+a))+') scale('+
    s*(length+2*a)/rows[0].length+' '+s*(width+2*a)/rows.length+')">'+
    paths.map((d,i)=>d ? '<path fill="'+palette[i]+'" d="'+d+'"/>' : '').join('')+'</g>'
}
const drawing=computed(()=>{
  const {length,width,allowance}=props.part
  if (props.geometry) return board(outline(props.geometry,frame(0,0,length,width)))
  if (stock.value) return board(thickness(simulation.value.previewRows))
  const path=op.value
  const r=path.diameterMm/2
  let l=-allowance,b=-allowance,h=width+allowance,w=length+allowance
  for (const m of path.moves) {
    for (const [x,y] of [m.from,m.to]) {
      l=Math.min(l,x-r); b=Math.min(b,y-r)
      w=Math.max(w,x+r); h=Math.max(h,y+r)
    }
  }
  const view=frame(l,b,w,h)
  return board(outline(simulation.value.geometry,view,path)+track(path,view))
})
</script>

<style>
.geometry-drawing { margin:12px 0; }
.trace-board { position:relative; height:0; padding-bottom:55%; overflow:hidden; border-radius:10px; }
.trace-board image { position:absolute; left:0; top:0; width:100%; height:100%; }
.cam-trace { margin-bottom:16px; }
.trace-heading { flex-wrap:wrap; gap:7px; margin-bottom:10px; }
.trace-ok,.trace-warn { font-size:12px; color:#087960; background:#e6f6f1; border-radius:6px; padding:3px 7px; }
.trace-warn { color:#9d4919; background:#fff0de; }
.trace-tabs { gap:18px; border-bottom:1px solid #e2eaf3; }
.trace-tabs button { color:#73819a; height:35px; border-bottom:2px solid transparent; }
.trace-tabs .trace-active { color:#2163f4; border-color:#2163f4; font-weight:600; }
.trace-nav,.trace-stock-title { min-height:52px; gap:8px; }
.trace-stock-title { display:flex; align-items:center; font-weight:600; }
.trace-picker { flex:1; min-width:0; }
.trace-title { justify-content:center; text-align:center; gap:6px; color:#234477; font-weight:600; }
.trace-prev,.trace-next { width:32px; height:31px; background:#f0f4fb; border-radius:7px; flex-shrink:0; justify-content:center; }
.trace-prev { transform:rotate(180deg); }
.trace-plot { background:#112943; overflow:hidden; border-radius:10px; }
.trace-legend { font-size:12px; color:#d1e3fb; padding:5px 10px 12px; justify-content:center; gap:16px; }
.trace-key { width:17px; margin-right:6px; border-top:2px solid #35e0c0; }
.trace-dash { border-top:2px dashed #ffc16f; }
.trace-ring { border:1px solid white; border-radius:50%; width:13px; height:13px; margin-right:6px; }
.trace-scale { flex:1; max-width:225px; height:9px; border:1px solid #7794b6; border-radius:4px; background:linear-gradient(to right,#112943,#1577ab,#26bcb7,#dbf8eb); }
.trace-step { margin-top:9px; }
.trace-step slider { margin:8px 10px 12px; }
.trace-coords { text-align:center; font-size:12px; color:#274b84; background:#eff5ff; padding:7px; border-radius:6px; }
.trace-info { color:#5e708d; font-size:13px; margin-top:7px; }
.trace-sub { margin-top:16px; }
@media(max-width:380px){
  .trace-title,.trace-info,.cam-trace .line-item { font-size:12px; }
  .trace-legend { gap:11px; }
}
</style>
