<template>
  <view class="estimate">
    <view class="row between estimate-head">
      <view class="section-title"><UiIcon name="money" :size="22" color="#2163F4"/>报价预览</view>
      <view class="live" :class="{ 'live-off': error || pending || !priced }"><view class="live-dot"/>{{ error ? '待补全' : pending ? '计算中' : priced ? '刀路报价' : '待编程' }}</view>
    </view>
    <view v-if="!priced" class="no-quote">
      <UiIcon name="calc" :size="40" color="#a2afc4"/>
      <text>{{ error || (pending ? '正在核算刀路…' : '请先生成刀路或导入 CAM 编程结果') }}</text>
      <button v-if="error" class="link" @tap="$emit('retry')">重新计算</button>
    </view>
    <view v-else class="quote-body" :class="{'is-pending':pending,'many-costs':costs.length>=9}">
      <view class="total-area">
        <view class="meta">预估总价 <text class="tax">未税 · 仅供参考</text></view>
        <view class="amount"><text class="currency">¥</text>{{ money(quote.cost.total) }}</view>
        <view class="unit-price">单件 ¥{{ money(quote.cost.unit) }} <text class="vert"/>共 {{ quote.part.quantity }} 件</view>
      </view>
      <view class="metrics">
        <button class="metric" @tap="$emit('details')">
          <view class="row metric-label"><UiIcon name="timer" :size="17" color="#52739d" />{{defect?'计划工时':'总工时'}}<UiIcon name="right" :size="13" color="#9aa9bb" /></view>
          <view class="number combined-hours">{{ digits(totalHours) }} <text class="unit">小时</text></view>
        </button>
        <button class="metric" @tap="$emit('details')">
          <view class="row metric-label"><UiIcon name="stack" :size="17" color="#52739d" />采购重量<UiIcon name="right" :size="13" color="#9aa9bb" /></view>
          <view class="number purchase-weight">{{ digits(quote.materialCost ? quote.materialCost.purchaseWeightKg : quote.stock.weightKg * quote.part.quantity,3) }} <text class="unit">kg</text></view>
        </button>
      </view>
      <button v-if="quote.toolpath.review" class="estimate-review" @tap="$emit('details')">
        <text>部分刀路需复核，查看工时明细</text><UiIcon name="right" :size="14" color="#874915" />
      </button>
      <view class="between row breakdown-head">
        <view class="subheading">费用构成</view>
        <button class="link" @tap="$emit('details')">计算明细<UiIcon name="right" :size="14" color="#2163F4" /></button>
      </view>
      <view class="cost-bar">
        <block v-for="item in costs" :key="item.key">
          <view v-if="quote.cost[item.key]" :style="{flexGrow: quote.cost[item.key], backgroundColor:item.color}" />
        </block>
      </view>
      <view class="cost-lines">
        <block v-for="item in costs" :key="item.key">
          <button v-if="item.key==='material'" class="recovery-entry" :disabled="pending" @tap="$emit('recovery')">
            <view class="row between cost-item">
              <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
                {{recovery ? '净材料费' : item.title}}<text class="cost-hint" v-if="quote.materialCost && quote.materialCost.samples">（采购已校准）</text>
              </view>
              <text class="sum">¥{{ money(quote.cost.material) }}</text>
            </view>
            <view class="row between recovery-action">
              <view class="row cost-action">废料回收{{recoveryHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
              <text v-if="recovery" class="recovery-credit">已抵扣 ¥{{money(recovery.credit)}}</text>
              <text v-else class="cost-hint">未抵扣</text>
            </view>
          </button>
          <button v-else-if="item.key==='machining'" class="row between cost-item machine-quote-entry" :disabled="pending" @tap="$emit('machine')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{item.title}}<view class="row cost-action">{{machineHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text class="sum">¥{{ money(quote.cost.machining) }}</text>
          </button>
          <button v-else-if="item.key==='wear'" class="row between cost-item wear-quote-entry" :disabled="pending" @tap="$emit('wear')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{item.title}}<view class="row cost-action">{{wearCount ? wearCount+' 组已校准' : '校准'}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text class="sum">¥{{ money(quote.cost.wear) }}</text>
          </button>
          <button v-else-if="item.key==='fixture'" class="row between cost-item fixture-entry" :disabled="pending" @tap="$emit('fixture')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{item.title}}<view class="row cost-action">{{fixtureHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text v-if="quote.fixtureCost" class="sum">¥{{ money(quote.cost.fixture) }}</text>
            <text v-else class="cost-hint">未计入</text>
          </button>
          <button v-else-if="item.key==='inspection'" class="row between cost-item inspection-entry" :disabled="pending" @tap="$emit('inspection')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{item.title}}<view class="row cost-action">{{inspectionHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text v-if="quote.inspectionCost" class="sum">¥{{ money(quote.cost.inspection) }}</text>
            <text v-else class="cost-hint">未计入</text>
          </button>
          <button v-else-if="item.key==='scrap' || item.key==='rework'" class="row between cost-item"
            :class="item.key==='scrap'?'defect-entry':'rework-entry'" :disabled="pending" @tap="$emit('defect')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{defect ? item.title : '报废与返工'}}<view class="row cost-action">{{item.key==='scrap' ? scrapHint : reworkHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text v-if="defect" class="sum">¥{{ money(quote.cost[item.key]) }}</text>
            <text v-else class="cost-hint">未计入</text>
          </button>
          <button v-else-if="item.key==='packaging'" class="row between cost-item logistics-entry" :disabled="pending" @tap="$emit('logistics')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{logistics ? item.title : '包装与运输'}}<view class="row cost-action">{{packagingHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text v-if="logistics" class="sum">¥{{ money(quote.cost.packaging) }}</text>
            <text v-else class="cost-hint">未计入</text>
          </button>
          <button v-else-if="item.key==='freight'" class="row between cost-item freight-entry" :disabled="pending" @tap="$emit('logistics')">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{item.title}}<view class="row cost-action">{{freightHint}}<UiIcon name="right" :size="13" color="#2163f4"/></view>
            </view>
            <text class="sum">¥{{ money(quote.cost.freight) }}</text>
          </button>
          <view v-else class="row between cost-item">
            <view class="row"><view class="swatch" :style="{backgroundColor:item.color}" />
              {{item.title}}<text class="cost-hint" v-if="item.key==='markup'">（{{ quote.part.markupPct }}%）</text>
              <text class="cost-hint finish-hint" v-if="item.key==='finish' && finishHint">（{{finishHint}}）</text>
            </view>
            <text class="sum">¥{{ money(quote.cost[item.key]) }}</text>
          </view>
        </block>
      </view>
      <view class="button-row" v-if="!compact">
        <button class="btn primary" @tap="$emit('save')" :disabled="pending || saved">
          <UiIcon :name="saved?'check':'save'" color="#ffffff" />{{ saved ? '已保存' : '保存报价' }}
        </button>
        <button class="btn line" @tap="$emit('copy')" :disabled="pending"><UiIcon name="copy" color="#40516b" :size="17" />复制报价</button>
      </view>
      <button v-if="!compact" class="link centered" :disabled="pending || !!error" @tap="$emit('share')"><UiIcon name="share" color="#2163f4" :size="16"/>核对并分享版本报价单</button>
    </view>
  </view>
</template>
<script setup>
import { computed, inject } from 'vue'
import { money, digits } from '../format'
import UiIcon from './UiIcon.vue'
const props = defineProps({ quote: Object, pending: Boolean, error: String, saved: Boolean, compact: Boolean })
defineEmits(['copy', 'save', 'share', 'details', 'retry', 'wear', 'machine', 'inspection', 'logistics', 'defect', 'recovery', 'fixture'])
const { describe } = inject('finishPricing')
const priced = computed(() => !!(props.quote?.toolpath?.operations?.length && props.quote.time && props.quote.cost))
const totalHours = computed(() => {
  const time = props.quote?.time
  return (time?.combinedMin ?? time?.totalMin ?? 0) / 60
})
const fixtureHint = computed(() => {
  const detail = props.quote?.fixtureCost
  if (!detail) return '设置'
  return (detail.source==='actual' ? '已校准' : '校准') + ' · ' + detail.typeName
})
const inspectionHint = computed(() => {
  const detail = props.quote?.inspectionCost
  if (!detail) return '设置'
  const scope = detail.samplePct===100 ? '全检' : '抽检'
  return (detail.samples ? '已校准' : '校准') + ' · ' + scope + ' ' + detail.sampleCount + ' 件'
})
const defect = computed(() => props.quote?.defectCost)
const recovery = computed(() => props.quote?.recoveryCost)
const recoveryHint = computed(() => {
  if (!recovery.value) return '设置'
  return recovery.value.source==='actual' ? '已校准' : '校准'
})
function lossHint(field) {
  const d = defect.value
  if (!d) return '设置'
  return (d.source==='actual' ? '已校准' : '校准') + ' · ' + digits(d[field]) + '%'
}
const scrapHint = computed(() => lossHint('scrapPct'))
const reworkHint = computed(() => lossHint('reworkPct'))
const logistics = computed(() => props.quote?.logisticsCost)
const packagingHint = computed(() => {
  const d = logistics.value
  if (!d) return '设置'
  return (d.packagingSamples ? '已校准' : '校准') + ' · ' + d.boxCount + ' 箱'
})
const freightHint = computed(() => {
  const d = logistics.value
  if (!d) return ''
  if (d.source==='pickup') return '客户自提'
  const label = d.source==='actual' ? '已校准' : d.source==='manual' ? '固定单价' : '校准'
  return label + ' · ' + digits(d.distanceKm) + ' km'
})
const machineHint = computed(() => {
  const q = props.quote
  if (!q) return ''
  const label = q.machineCost?.source==='actual' ? '已校准' : '费率校准'
  return label + ' · ¥' + digits(q.part.ratePerHour) + '/h'
})
const wearCount = computed(() => props.quote?.wearCost?.groups.filter(g=>g.samples).length || 0)
const finishHint = computed(() => {
  if (!props.quote || props.quote.part.finish === 'none') return ''
  const detail = describe(props.quote)
  if (detail.billedBy === 'minimum') return detail.minimumSamples ? '最低收费已校准' : '最低收费'
  return detail.areaSamples ? '已校准' : ''
})
const costItems = [
  { key: 'material', title: '材料费', color: '#2869fa' },
  { key: 'machining', title: '加工费', color: '#18c1ae' },
  { key: 'finish', title: '表面处理费', color: '#ffae49' },
  { key: 'wear', title: '刀具损耗费', color: '#ed7382' },
  { key: 'fixture', title: '工装夹具费', color: '#6479c4' },
  { key: 'inspection', title: '质检费', color: '#40a2e6' },
  { key: 'scrap', title: '报废补做费', color: '#c55449' },
  { key: 'rework', title: '返工费', color: '#aa61ab' },
  { key: 'packaging', title: '包装费', color: '#d28a4d' },
  { key: 'freight', title: '运输费', color: '#62b575' },
  { key: 'markup', title: '报价加价', color: '#9076f5' }
]
const costs = computed(() => costItems.filter(item => {
  if (item.key==='wear') return props.quote?.cost?.wear != null
  if (item.key==='rework') return !!defect.value
  if (item.key==='freight') return !!logistics.value
  return true
}))
</script>
<style>
.estimate-head { margin-bottom: 22px; }
.live { color: #11896f; background: #ebfaf5; border-radius: 20px; padding: 5px 10px; font-size: 12px; display: flex; align-items: center; gap: 6px; }
.live-dot { width: 6px; height: 6px; background: #13b28e; border-radius: 50%; }
.live-off { color: #667692; background: #eff3f8; }
.live-off .live-dot { background: #98a4b5; }
.no-quote { min-height: 275px; flex-direction: column; display: flex; gap: 15px; align-items: center; justify-content: center; color: #68788d; text-align: center; }
.is-pending { opacity: .65; pointer-events: none; }
.total-area { padding: 1px 0 20px; }
.meta,.unit-price { color: #66758e; line-height: 20px; font-size: 14px; }
.tax { font-size: 11px; color: #748097; border: 1px solid #dce3eb; line-height: 16px; padding: 1px 4px; border-radius: 4px; margin-left: 4px; }
.amount { font-family: Arial, sans-serif; color: #145bed; font-size: 46px; font-weight: 700; letter-spacing: -1.5px; line-height: 1.2; margin: 5px 0 7px; overflow-wrap: anywhere; }
.currency { font-size: 29px; margin-right: 6px; }
.vert { display: inline-block; background: #d7dfec; height: 12px; width: 1px; margin: 0 12px; vertical-align: -1px; }
.metrics { display: flex; background: #f4f7fc; border-radius: 11px; padding: 16px 0; }
.metric { flex: 1; flex-direction: column; gap: 5px; align-items: flex-start; padding: 0 20px; min-width: 0; }
.metric + .metric { border-left: 1px solid #dae3ef; border-radius: 0; }
.metric-label { font-size: 13px; font-weight: 400; color: #637691; gap: 6px; }
.number { font-size: 22px; font-weight: 700; color: #18294a; line-height: 1.25; overflow-wrap: anywhere; max-width: 100%; }
.unit { font-size: 13px; color: #53617a; font-weight: 400; }
.estimate-review { margin-top: 12px; width: 100%; background: #fff5e6; color: #874915; border-radius: 8px; padding: 10px 12px; justify-content: space-between; font-size: 13px; }
.breakdown-head { margin: 25px 0 15px; }
.cost-bar { display: flex; height: 9px; gap: 3px; border-radius: 5px; overflow: hidden; background: #f5f7fb; }
.cost-lines { padding: 10px 0 17px; }
.cost-item { min-height: 36px; color: #53617a; gap: 6px; }
.cost-item > .row { flex-wrap: wrap; }
.wear-quote-entry,.machine-quote-entry,.fixture-entry,.inspection-entry,.defect-entry,.rework-entry,.logistics-entry,.freight-entry { width: 100%; font-weight: 400; }
.many-costs .cost-bar { gap: 2px; }
.many-costs .cost-item { min-height: 32px; }
.cost-action { margin-left: 8px; font-size: 13px; font-weight: 500; color: #2163f4; }
.recovery-entry { display: block; width: 100%; font-weight: 400; }
.recovery-action { flex-wrap: wrap; gap: 2px 6px; margin: -3px 0 3px 19px; }
.recovery-action .cost-action { margin-left: 0; }
.recovery-credit { font-size: 13px; color: #117761; overflow-wrap: anywhere; }
.cost-hint { color: #7b879d; font-size: 13px; }
.swatch { width: 9px; height: 9px; border-radius: 3px; margin-right: 10px; }
.sum { color: #24314b; font-weight: 600; font-size: 15px; text-align: right; overflow-wrap: anywhere; }
@media(max-width: 859px) {
  .estimate-head .section-title { display: none; }
  .estimate-head { float:right; margin-bottom: 0; }
  .total-area { padding-bottom: 12px; }
  .metric { padding: 0 14px; }
  .amount { font-size: 37px; }
  .breakdown-head { margin: 17px 0 12px; }
  .cost-item { min-height: 31px; }
  .cost-lines { padding: 6px 0 10px; }
  .many-costs .total-area { padding-bottom: 8px; }
  .many-costs .metrics { padding: 10px 0; }
  .many-costs .breakdown-head { margin: 10px 0 7px; }
  .many-costs .cost-item { min-height: 30px; }
  .many-costs .cost-lines { padding: 5px 0 1px; }
}
@media(max-width:350px) {
  .cost-action { margin-left: 5px; font-size: 12px; }
}
</style>
