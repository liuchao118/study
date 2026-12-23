<template>
  <view class="path-editor">
    <view class="note">按单件校准。更新报价时会重算走刀次数和累计刀路。辅助时间只填快移、换刀等，装卸与调机另算。</view>
    <view v-for="(row, i) in rows" :key="i" class="edit-row">
      <view class="row edit-title">
        <text class="edit-index">{{i + 1}}</text>
        <text v-if="!row.added">{{stepTitle(row)}}</text>
        <input v-else class="control" v-model="row.title" :maxlength="80" placeholder="补充工步名称"/>
        <button v-if="row.added" class="minor" @tap="$emit('remove',i)">移除</button>
        <button v-if="row.geometry && row.geometry.mode==='face'" class="link manual-toggle" @tap="toggleManual(row)">
          {{row.manual?'按刀径计算':'改填总长'}}
        </button>
      </view>
      <view v-if="repair || row.added" class="fields two edit-extra">
        <view><view class="label">装夹序号</view><NumBox v-model="row.setup" integer /></view>
        <view><view class="label">工步类型</view>
          <picker :value="kindIndex(row.kind)" :range="kinds" range-key="label" @change="row.kind = kinds[$event.detail.value].id">
            <view class="control row between">{{kindLabel(row.kind)}}<UiIcon name="down" :size="14"/></view>
          </picker>
        </view>
      </view>
      <view v-if="row.geometry && !row.manual && row.geometry.mode==='face'" class="fields three edit-params edit-face">
        <view class="face-diameter"><view class="label">刀径 mm</view><NumBox v-model="row.geometry.toolDiameterMm" /></view>
        <view class="face-stepover"><view class="label">步距 mm</view><NumBox v-model="row.geometry.stepoverMm" /></view>
        <view class="face-layers"><view class="label">层数</view><NumBox v-model="row.geometry.layers" integer /></view>
      </view>
      <view v-if="row.geometry && row.geometry.mode==='profile'" class="edit-profile">
        <view class="fields three edit-params">
          <view class="profile-diameter"><view class="label">刀径 mm</view><NumBox v-model="row.geometry.toolDiameterMm" /></view>
          <view class="profile-stepdown"><view class="label">轴向切深 mm</view><NumBox v-model="row.geometry.stepdownMm" /></view>
          <view class="profile-stepover"><view class="label">侧向步距 mm</view><NumBox v-model="row.geometry.stepoverMm" /></view>
        </view>
        <view class="fields two edit-params">
          <view class="profile-radius"><view class="label">外形圆角 R (mm)</view>
            <NumBox :model-value="row.geometry.radiusMm" @update:model-value="setShared('radiusMm',$event)" />
          </view>
          <view class="profile-allowance"><view class="label">精加工留量 mm</view>
            <NumBox :model-value="row.geometry.finishAllowanceMm" @update:model-value="setShared('finishAllowanceMm',$event)" />
          </view>
        </view>
      </view>
      <view v-if="row.geometry && row.geometry.mode==='chamfer'" class="edit-chamfer">
        <view v-if="repair" class="edit-params chamfer-edge">
          <view class="label">倒角所在边</view>
          <picker :value="row.geometry.edge==='bottom'?1:0" :range="edgeNames" @change="row.geometry.edge=Number($event.detail.value)===1?'bottom':'top'">
            <view class="control row between">{{edgeLabel(row.geometry.edge)}}<UiIcon name="down" :size="14"/></view>
          </picker>
        </view>
        <view class="fields three edit-params">
          <view class="chamfer-radius"><view class="label">圆角 R (mm)</view>
            <NumBox :model-value="row.geometry.radiusMm" @update:model-value="setShared('radiusMm',$event)" />
          </view>
          <view class="chamfer-width"><view class="label">倒角 C (mm)</view><NumBox v-model="row.geometry.chamferMm" /></view>
          <view class="chamfer-length"><view class="label">{{edgeLabel(row.geometry.edge)}}实长 mm</view>
            <NumBox v-model="row.geometry.edgeLengthMm" placeholder="自动计算" />
          </view>
        </view>
      </view>
      <view v-if="row.geometry && row.geometry.mode==='hole'" class="edit-hole">
        <view v-if="repair" class="fields three edit-params">
          <view class="hole-group"><view class="label">孔组</view>
            <input class="control" v-model="row.geometry.group" placeholder="组号" :maxlength="24" />
          </view>
          <view class="hole-type"><view class="label">深度类型</view>
            <picker :value="row.geometry.through ? 1 : 0" :range="depthTypes" @change="row.geometry.through=Number($event.detail.value)===1">
              <view class="control row between">{{throughLabel(row.geometry.through)}}<UiIcon name="down" :size="14"/></view>
            </picker>
          </view>
          <view class="hole-method"><view class="label">加工方式</view>
            <picker :value="row.geometry.method==='boring' ? 1 : 0" :range="methods" @change="row.geometry.method=Number($event.detail.value)===1?'boring':'axial'">
              <view class="control row between">{{methodLabel(row.geometry.method)}}<UiIcon name="down" :size="14"/></view>
            </picker>
          </view>
        </view>
        <view v-else class="caption group-note">孔组 {{row.geometry.group}} · {{methodLabel(row.geometry.method)}} · 同组各级共用孔数</view>
        <view class="fields three edit-params">
          <view class="hole-diameter"><view class="label">孔径 mm</view><NumBox v-model="row.geometry.diameterMm" /></view>
          <view v-if="row.geometry.through" class="hole-through">
            <view class="label">通孔深 mm</view>
            <view class="row control fixed-depth">{{height}}</view>
          </view>
          <view v-else class="hole-depth"><view class="label">孔深 mm</view><NumBox v-model="row.geometry.depthMm" /></view>
          <view class="hole-count"><view class="label">孔数</view>
            <NumBox :model-value="row.geometry.count" integer @update:model-value="setCount(row.geometry,$event)" />
          </view>
        </view>
      </view>
      <view class="fields edit-params" :class="parameterColumns(row)">
        <view v-if="row.manual || !row.geometry"><view class="label">刀路 mm</view><NumBox v-model="row.lengthMm" /></view>
        <view v-else-if="row.geometry.mode==='face'" class="face-direction">
          <view class="label">走刀方向</view>
          <picker :value="row.geometry.direction==='width'?1:0" :range="directions" @change="row.geometry.direction=Number($event.detail.value)===1?'width':'length'">
            <view class="control row between">{{directionLabel(row.geometry.direction)}}<UiIcon name="down" :size="14"/></view>
          </picker>
        </view>
        <view v-else-if="row.geometry.method==='boring'" class="hole-step">
          <view class="label">径向步距 mm</view><NumBox v-model="row.geometry.radialStepMm" />
        </view>
        <view class="edit-feed"><view class="label">进给 mm/min</view><NumBox v-model="row.feedMmMin" /></view>
        <template v-if="row.toolChangeSec!=null">
          <view class="edit-change"><view class="label">换刀 s</view><NumBox v-model="row.toolChangeSec" /></view>
          <view class="edit-rapid"><view class="label">快移 s</view><NumBox v-model="row.rapidSec" /></view>
        </template>
        <view v-else><view class="label">辅助 s</view><NumBox v-model="row.auxSec" /></view>
      </view>
      <view v-if="row.manual" class="caption edit-reason">手填含全部走刀的单件总长。更新后此工步将按手填值计时。</view>
      <view v-else-if="row.geometry" class="caption edit-reason">
        <text v-if="row.geometry.mode==='face'">每层覆盖整个毛坯平面，步距不能超过刀径。</text>
        <text v-else-if="row.geometry.mode==='profile'">侧壁高 {{height}} mm，轴向切深决定层数。单边余量 {{allowance}} mm，侧向步距决定每层圈数，末圈只去除剩余量。精留量与圆角共用。</text>
        <text v-else-if="row.geometry.mode==='chamfer'">圆角与外轮廓同步。可单独填本边实测长度，清空后按成品外形自动计算。</text>
        <text v-else-if="row.geometry.through">通孔深度取工件厚度。</text>
        <text v-else>同组各级孔深均从同一入口面量起。</text>
      </view>
      <view v-else-if="repair || row.added" class="edit-reason">
        <input class="control" placeholder="补充刀路与进给估算依据" v-model="row.basis" :maxlength="300"/>
      </view>
      <view v-else class="caption edit-reason">{{row.basis}}</view>
    </view>
    <button class="link centered" v-if="rows.length < 40" @tap="$emit('add')"><UiIcon name="plus" color="#2163f4" />添加缺失工步</button>
  </view>
</template>
<script setup>
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'
import { stepTitle } from '../format'
const props = defineProps({ rows: Array, repair: Boolean, height: Number, allowance: Number })
defineEmits(['add', 'remove'])
const directions = ['沿长', '沿宽']
const depthTypes = ['定深', '通孔']
const methods = ['轴向', '镗削']
const edgeNames = ['上边', '下边']
function edgeLabel(id) { return id==='top' ? edgeNames[0] : id==='bottom' ? edgeNames[1] : '请选择' }
function parameterColumns(row) {
  const g = row.geometry
  return row.manual || !g || g.mode === 'face' || g.method === 'boring' ? 'three' : 'two'
}
function setShared(key, value) {
  for (const row of props.rows) {
    const g = row.geometry
    if (g?.mode === 'profile' || (g?.mode === 'chamfer' && key === 'radiusMm')) g[key] = value
  }
}
function directionLabel(id) { return id==='length' ? directions[0] : id==='width' ? directions[1] : '请选择' }
function throughLabel(id) { return id===false ? depthTypes[0] : id===true ? depthTypes[1] : '请选择' }
function methodLabel(id) { return id==='axial' ? methods[0] : id==='boring' ? methods[1] : '请选择' }
function toggleManual(row) {
  row.manual = !row.manual
  if (row.manual) row.lengthMm = ''
}
function setCount(geometry, count) {
  geometry.count = count
  if (!geometry.group) return
  for (const row of props.rows) {
    const g = row.geometry
    if (g?.mode === 'hole' && g.group === geometry.group) g.count = count
  }
}
const kinds = [
  { id: 'roughing', label: '粗加工' }, { id: 'finishing', label: '精加工' }, { id: 'drilling', label: '孔加工' }
]
function kindLabel(id) { return kinds.find(item => item.id === id)?.label || '请选择' }
function kindIndex(id) { return Math.max(0,kinds.findIndex(item => item.id === id)) }
</script>
<style>
.edit-row { padding: 15px 0; border-bottom: 1px solid #e6ebf5; }
.edit-title { gap: 8px; font-weight: 600; margin-bottom: 9px; }
.edit-title .minor { flex-shrink: 0; }
.manual-toggle { flex-shrink: 0; margin-left: auto; }
.edit-index { display: block; flex-shrink: 0; min-width: 24px; height: 24px; line-height: 24px; text-align: center; border-radius: 6px; color: #145bed; background: #edf3ff; }
.edit-extra { margin-bottom: 8px; }
.edit-params { gap: 9px; }
.edit-params + .edit-params, .edit-hole + .edit-params,
.edit-profile + .edit-params, .edit-chamfer + .edit-params { margin-top: 8px; }
.edit-params .label { font-size: 12px; margin-bottom: 3px; }
.edit-params .control { padding: 0 8px; }
.fixed-depth { background: #f4f7fc; color: #607492; }
.group-note { margin-bottom: 8px; overflow-wrap: anywhere; }
.edit-reason { margin-top: 8px; overflow-wrap: anywhere; }
@media(max-width: 370px) {
  .edit-params { gap: 6px; }
  .edit-params .label { font-size: 11px; }
}
</style>
