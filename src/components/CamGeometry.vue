<template>
  <view class="cam-geometry">
    <view class="row between geometry-heading">
      <text class="strong">{{part.name}}</text>
      <text class="caption">{{part.length}} × {{part.width}} × {{part.height}} mm</text>
    </view>
    <view v-if="note" class="geometry-note">{{note}}</view>
    <view class="caption">请对照图纸核对尺寸。坐标从成品左下角起算，孔深从顶面起算，单位均为 mm。</view>
    <CamTrace v-if="checked.geometry" :geometry="checked.geometry" :part="part" :highlight="selected"/>
    <view v-else class="geometry-invalid"><view>{{checked.error}}</view></view>
    <view class="fields two geometry-fields">
      <view class="field geometry-radius">
        <view class="label">四角半径 R</view>
        <NumBox v-model="draft.cornerRadiusMm"/>
      </view>
      <view class="field geometry-chamfer">
        <view class="label">上下外缘倒角 C</view>
        <NumBox v-model="draft.chamferMm"/>
      </view>
    </view>
    <view v-if="hole" class="geometry-section">
      <view class="row between">
        <text class="strong">孔位 · {{draft.holes.length}} 个</text>
        <text class="caption">选择孔位可修改</text>
      </view>
      <view class="geometry-holes">
        <button v-for="(label,i) in summaries" :key="i"
          class="geometry-hole" :class="{'geometry-selected':selected===i}" @tap="selected=i">
          <text class="geometry-number">{{i+1}}</text>
          <text class="geometry-xy">X{{draft.holes[i].x}} Y{{draft.holes[i].y}}</text>
          <text class="geometry-size">{{label}}</text>
        </button>
      </view>
      <view :key="selected" class="geometry-detail">
        <view class="fields two geometry-fields">
          <view class="field geometry-x">
            <view class="label">{{selected+1}} 号孔 · X</view>
            <NumBox v-model="hole.x"/>
          </view>
          <view class="field geometry-y">
            <view class="label">{{selected+1}} 号孔 · Y</view>
            <NumBox v-model="hole.y"/>
          </view>
        </view>
        <view class="row between geometry-caption">
          <text>各级孔径与深度</text>
          <button class="link geometry-add" :disabled="hole.levels.length>=40" @tap="addLevel">
            <UiIcon name="plus" :size="14" color="#2163f4"/>加一级
          </button>
        </view>
        <view v-for="(level,i) in hole.levels" :key="i" class="geometry-level">
          <text>{{i===0?'通孔':i+' 阶'}}</text>
          <view class="geometry-diameter"><NumBox v-model="level.diameterMm" prefix="Ø"/></view>
          <view v-if="i===0" class="geometry-fixed">深 {{part.height}}</view>
          <view v-else class="geometry-depth"><NumBox v-model="level.depthMm" prefix="深"/></view>
          <button v-if="i>0" class="geometry-remove" :aria-label="'删除第 '+i+' 阶'" @tap="hole.levels.splice(i,1)">
            <UiIcon name="minus" :size="16"/>
          </button>
        </view>
        <view class="caption">从通孔开始逐级增大孔径，台阶深度依次减小。</view>
      </view>
    </view>
    <view v-else class="geometry-section caption">无孔板件，仅加工表面、外轮廓及指定倒角。</view>
    <view v-if="checked.error" class="error geometry-error">{{checked.error}}</view>
    <button class="btn primary cam-simulate" :disabled="busy || !!checked.error" @tap="confirm">
      <UiIcon name="code" color="#fff" :size="18"/>{{busy?'正在生成并仿真…':'确认并生成刀路仿真'}}
    </button>
  </view>
</template>

<script setup>
import {computed,ref,watch} from 'vue'
import CamTrace from './CamTrace.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({part:Object,geometry:Object,note:String,busy:Boolean})
const emit = defineEmits(['confirm'])
const draft = ref(null)
const selected = ref(0)
watch(()=>props.geometry, data=>{
  draft.value = JSON.parse(JSON.stringify(data))
  selected.value = 0
},{immediate:true})
const hole = computed(()=>draft.value.holes[selected.value])
const summaries = computed(()=>draft.value.holes.map(h=>h.levels.map((l,i)=>
  'Ø'+(l.diameterMm || '…')+(i===0?' 通':' 深'+(l.depthMm || '…'))).join('  /  ')))
function addLevel() {
  if (hole.value.levels.length<40) hole.value.levels.push({diameterMm:'',depthMm:''})
}
function mm(value,label,min=0) {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error('请填写'+label+'，补齐所有尺寸后显示轮廓和孔位。')
  if (!/^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/.test(raw) || !Number.isFinite(Number(raw)) || Number(raw)<min) {
    throw new Error(label+'应至少为 '+min+' mm，最多保留六位小数。')
  }
  return Number(raw)
}
// 编辑时只预览通过校验的数值。服务端在编程前还会独立验证全部几何关系。
function validate() {
  const {length,width,height,holes:count} = props.part
  const raw = draft.value
  const r = mm(raw.cornerRadiusMm,'外形圆角半径')
  const c = mm(raw.chamferMm,'外缘倒角')
  if (r*2>Math.min(length,width)) throw new Error('圆角半径不能超过短边的一半。')
  if (c*2>=Math.min(length,width,height)) throw new Error('倒角须小于长、宽、厚度最小值的一半。')
  if (raw.holes.length!==count) throw new Error('孔数与订单不符，请返回核对零件参数。')
  const holes = []
  const radii = []
  for (const [i,h] of raw.holes.entries()) {
    const name = (i+1)+' 号孔'
    const x = mm(h.x,name+' X'), y = mm(h.y,name+' Y')
    if (x<=0 || x>=length || y<=0 || y>=width) throw new Error(name+'中心须在成品轮廓内。')
    if (h.levels.length<1 || h.levels.length>40) throw new Error(name+'应有 1 至 40 级孔径。')
    const levels = []
    for (const [j,l] of h.levels.entries()) {
      const label = name+(j===0?'通孔':'第 '+j+' 阶')
      const diameterMm = mm(l.diameterMm,label+'直径',0.001)
      const depthMm = mm(l.depthMm,label+'深度',0.001)
      if (!j && depthMm!==height) throw new Error(name+'的通孔深度与板厚不符，请核对原图。')
      if (j && (diameterMm<=levels[j-1].diameterMm || depthMm>=levels[j-1].depthMm)) {
        throw new Error(label+'应比上一级直径更大、深度更小。')
      }
      levels.push({diameterMm,depthMm})
    }
    // 到圆角矩形边界的有符号距离，最外层台阶不能切入倒角区。
    const radius = levels[levels.length-1].diameterMm/2
    const dx = r-Math.min(x,length-x), dy = r-Math.min(y,width-y)
    const inset = r-Math.hypot(Math.max(dx,0),Math.max(dy,0))-Math.min(Math.max(dx,dy),0)
    if (radius+c>=inset-1e-9) throw new Error(name+'外缘触及轮廓或倒角，请核对孔径和位置。')
    for (const [k,other] of holes.entries()) {
      if (Math.hypot(x-other.x,y-other.y)<=radius+radii[k]+1e-9) {
        throw new Error(name+'与 '+(k+1)+' 号孔相交或相切，请核对位置。')
      }
    }
    radii.push(radius)
    holes.push({x,y,levels})
  }
  return {cornerRadiusMm:r,chamferMm:c,holes}
}
const checked = computed(()=>{
  try { return {geometry:validate()} }
  catch (e) { return {error:e.message} }
})
function confirm() {
  if (!props.busy && checked.value.geometry) emit('confirm',checked.value.geometry)
}
</script>

<style>
.cam-geometry { overflow-wrap:anywhere; }
.geometry-heading { gap:4px 8px; flex-wrap:wrap; margin-bottom:8px; }
.geometry-note { padding:9px 12px; margin:8px 0; border-radius:8px; background:#fff6e6; color:#855116; font-size:13px; }
.geometry-invalid { position:relative; height:0; margin:12px 0; padding-bottom:55%; background:#f3f6fb; border-radius:10px; }
.geometry-invalid > view { position:absolute; width:100%; height:100%; display:flex; justify-content:center; align-items:center; color:#b33f2e; padding:12px; }
.geometry-fields { margin:12px 0; }
.geometry-section { border-top:1px solid #e1e7ef; padding-top:14px; margin-top:14px; }
.geometry-holes { margin-top:9px; max-height:250px; overflow-y:auto; }
.geometry-hole { display:grid; grid-template-columns:22px minmax(55px,1fr) minmax(0,2.2fr); gap:7px; width:100%; color:#435776; padding:7px; border-radius:8px; font-size:13px; line-height:1.45; }
.geometry-number { background:#edf2fb; border-radius:50%; line-height:22px; font-size:12px; text-align:center; }
.geometry-size { text-align:right; }
.geometry-selected { color:#145adf; background:#edf4ff; }
.geometry-selected .geometry-number { color:white; background:#2163f4; }
.geometry-caption { color:#51617b; }
.geometry-level { margin:7px 0; color:#51617b; display:grid; grid-template-columns:34px repeat(2,minmax(0,1fr)) 26px; gap:8px; align-items:center; font-size:13px; }
.geometry-fixed { padding-left:10px; }
.geometry-remove { width:26px; height:28px; justify-content:center; background:#f2f5fa; border-radius:8px; }
.cam-simulate { margin-top:15px; }
@media(max-width:370px){
  .geometry-hole { font-size:12px; gap:4px; padding:6px 4px; }
  .geometry-level { gap:5px; }
  .geometry-level .control { padding:0 6px; font-size:13px; }
}
</style>
