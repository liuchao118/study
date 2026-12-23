<template>
  <view v-if="path" class="path-summary">
    <view class="row between path-heading">
      <view class="subheading">单件刀路工时</view>
      <text class="caption">{{path.operations.length}} 道工步</text>
    </view>
    <view class="path-stats">
      <view class="path-stat"><view>刀路 mm</view><text>{{ digits(path.lengthMm) }}</text></view>
      <view class="path-stat"><view>切削 min</view><text>{{ digits(path.cutMin,3) }}</text></view>
      <view class="path-stat"><view>工步辅助 min</view><text>{{ digits(path.auxMin,3) }}</text></view>
    </view>
    <view v-if="quote.time && quote.time.toolChangeMin!=null" class="aux-summary">
      <view>每件换刀 {{digits(quote.time.toolChangeMin*60,3)}} 秒 · 快移 {{digits(quote.time.rapidMin*60,3)}} 秒</view>
      <view>装卸 {{digits(quote.time.handlingMin,4)}} 分/件 · 装夹调机 {{digits(quote.time.setupMin)}} 分/批</view>
    </view>
    <view class="path-review" v-if="path.review">{{path.review}}</view>
    <view class="path-step" v-for="(step,i) in path.operations" :key="i">
      <button class="path-toggle" @tap="expanded = expanded === i ? -1 : i"
        :aria-label="stepTitle(step) + (expanded === i ? '，收起依据' : '，查看估算依据')">
        <view class="path-label row">
          <view class="path-setup">装夹 {{step.setup}}</view>
          <view class="path-title">{{i+1}}. {{stepTitle(step)}}</view>
          <UiIcon :name="expanded === i ? 'down' : 'right'" :size="15" color="#7286a7" />
        </view>
        <view v-if="step.match" class="path-match">
          <text class="match-source">参数库</text>
          <text>{{ operationNames[step.match.operation] }} · {{ matchText(step.match) }}{{step.match.samples?' · 已校准':''}}</text>
        </view>
        <view v-else class="path-unmatched">沿用工步参数，未关联参数库</view>
        <view v-if="step.geometry && step.geometry.mode==='face'" class="path-geometry face-info">
          <text>刀径 Ø{{step.geometry.toolDiameterMm}} mm</text>
          <text v-if="step.match && step.match.stepdownMm">切深 {{step.match.stepdownMm}} mm</text>
          <text v-if="step.match && step.match.stockMm!=null">去除 {{step.match.stockMm}} mm</text>
          <text>步距 {{step.geometry.stepoverMm}} mm</text>
          <text>{{step.geometry.passesPerLayer}} 道 × {{step.geometry.layers}} 层，共 {{step.geometry.passes}} 道</text>
        </view>
        <view v-else-if="step.geometry && step.geometry.mode==='profile'" class="path-geometry profile-info">
          <text>刀径 Ø{{step.geometry.toolDiameterMm}} mm</text>
          <text>轴向切深 {{step.geometry.stepdownMm}} mm</text>
          <text>侧向步距上限 {{step.geometry.stepoverMm}} mm</text>
          <text>单边去除 {{digits(step.geometry.radialStockMm,3)}} mm</text>
          <text>{{step.geometry.layers}} 层 × 每层 {{step.geometry.passesPerLayer}} 圈，共 {{step.geometry.passes}} 圈</text>
        </view>
        <view v-else-if="step.geometry && step.geometry.mode==='chamfer'" class="path-geometry chamfer-info">
          <text>{{step.geometry.edge==='top'?'上边':'下边'}} C{{step.geometry.chamferMm}}</text>
          <text>外形 R{{step.geometry.radiusMm}}</text>
          <text>{{step.geometry.edgeLengthMm!=null?'实测边长':'计算边长'}} {{digits(step.lengthMm,3)}} mm</text>
        </view>
        <view v-else-if="step.geometry && step.geometry.mode==='hole'" class="path-geometry hole-info">
          <text>孔组 {{step.geometry.group}}</text>
          <text>Ø{{step.geometry.diameterMm}} mm · {{step.geometry.through ? '通孔' : '深'}} {{step.geometry.depthMm}} mm</text>
          <text>{{step.geometry.count}} 孔 × 每孔 {{step.geometry.passes}} 刀</text>
        </view>
        <view class="path-calc row">
          <view class="path-formula">
            <text>{{ digits(step.lengthMm,3) }} mm</text>
            <text>÷ {{ digits(step.feedMmMin,3) }} mm/min</text>
            <text>+ {{ digits(step.auxSec / 60,3) }} min</text>
          </view>
          <text class="path-result">{{ digits(step.totalMin,3) }} min</text>
        </view>
      </button>
      <view v-if="expanded === i" class="path-basis">
        <view class="path-breakout">切削 {{ digits(step.cutMin,3) }} min ＋ 辅助 {{ digits(step.auxSec / 60,3) }} min</view>
        <view v-if="step.toolChangeSec!=null">换刀 {{digits(step.toolChangeSec,4)}} 秒，快移 {{digits(step.rapidSec,4)}} 秒{{step.match && step.match.auxCalibrated?' · 辅助已校准':''}}</view>
        <view v-if="step.match">{{ materialName(step.match.material) }} · 参数库版本 {{ step.match.revision }}</view>
        <view v-if="step.match && step.match.samples">报价进给已按 {{step.match.samples}} 条实测工时校准。</view>
        <view>{{step.basis}}</view>
        <view v-if="step.geometry && step.geometry.mode==='profile'" class="path-limit">
          <text v-if="step.geometry.stepoverMm > step.geometry.radialStockMm">本层仅需去除 {{digits(step.geometry.radialStockMm,3)}} mm，按余量收刀。</text>
          <text v-if="step.geometry.layers===1">按全高一层估算，请核对刀具有效刃长。</text>
        </view>
      </view>
    </view>
    <view class="path-foot">点击工步查看估算依据。刀路长度和等效进给仅供报价，请勿作为机床参数。</view>
  </view>
</template>
<script setup>
import { computed, inject, ref } from 'vue'
import { digits, stepTitle } from '../format'
import UiIcon from './UiIcon.vue'

const props = defineProps({ quote: Object })
const path = computed(() => props.quote?.toolpath)
const expanded = ref(-1)
const { catalog } = inject('processLibrary')
const operationNames = {
  faceRough:'粗铣平面', faceFinish:'精铣平面', profileRough:'粗铣外轮廓', profileFinish:'精铣外轮廓',
  drill:'钻孔', counterbore:'锪沉孔', bore:'镗孔', chamfer:'倒角', mill:'通用铣削'
}
function materialName(id) { return catalog.value.materials.find(m => m.id === id)?.name || id }
function matchText(match) {
  const diameter = 'Ø' + match.diameterMm + ' mm'
  if (match.preferred === true) return '指定刀径 ' + diameter
  if (match.mode === 'nearest') return '目标 Ø' + match.requestedMm + '，就近匹配 ' + diameter
  return (match.mode === 'exact' ? '精确匹配 ' : '自动选用 ') + diameter
}
</script>
<style>
.path-summary { font-variant-numeric: tabular-nums; }
.aux-summary { line-height: 1.8; margin: 10px 0; font-size: 13px; color: #42577a; }
.path-heading { margin-bottom: 10px; }
.path-stats { display: flex; padding: 12px 0; background: #f2f6ff; border-radius: 10px; }
.path-stat { flex: 1; min-width: 0; padding: 0 5px; text-align: center; font-size: 12px; color: #61718d; }
.path-stat + .path-stat { border-left: 1px solid #dce5fb; }
.path-stat text { display: block; font-size: 17px; font-weight: 650; color: #183a81; overflow-wrap: anywhere; }
.path-step { border-bottom: 1px solid #e9eff7; }
.path-review { margin-top: 10px; padding: 9px 11px; border-radius: 8px; color: #874915; background: #fff5e6; font-size: 13px; line-height: 1.6; }
.path-toggle { display: block; width: 100%; padding: 12px 0; font-weight: 400; }
.path-label { gap: 8px; }
.path-setup { flex-shrink: 0; background: #edf4ff; color: #245bcc; border-radius: 5px; padding: 2px 6px; font-size: 12px; }
.path-title { min-width: 0; flex: 1; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.path-match,.path-unmatched { margin-top: 7px; font-size: 12px; color: #60728f; }
.path-match { display: flex; gap: 6px; align-items: baseline; color: #146e65; }
.match-source { background: #e6f7f2; border-radius: 4px; padding: 1px 5px; flex-shrink: 0; }
.path-geometry { display: flex; flex-wrap: wrap; gap: 3px 12px; margin-top: 7px; font-size: 12px; color: #385789; overflow-wrap: anywhere; }
.path-calc { margin-top: 5px; gap: 6px; justify-content: space-between; }
.path-formula { display: flex; flex-wrap: wrap; gap: 4px; color: #60728f; font-size: 13px; }
.path-result { font-size: 14px; color: #1a58d9; font-weight: 600; white-space: nowrap; }
.path-basis { background: #f6f8fb; color: #576b88; font-size: 13px; line-height: 1.65; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; overflow-wrap: anywhere; }
.path-breakout { color: #263e64; font-weight: 500; margin-bottom: 3px; }
.path-foot { margin-top: 10px; font-size: 12px; color: #687992; line-height: 1.65; }
@media(max-width:380px) {
  .path-stat text { font-size: 15px; }
  .path-formula { font-size: 12px; gap: 3px; }
  .path-result { font-size: 13px; }
}
</style>
