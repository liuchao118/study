<template>
  <Sheet :key="mode" :title="title" :locked="busy" @close="emit('close')">
    <view v-if="showHistory" class="material-history">
      <view class="caption">本机采购记录按录入时间排列。已保存的历史报价保持原值。</view>
      <view class="material-record" v-for="(entry,i) in history" :key="entry.id">
        <view class="strong">{{entry.name}} · {{entry.materialName}}</view>
        <view class="caption">{{stamp(entry.id)}} · 毛坯 {{spec(entry.stock)}}{{entry.undone?' · 已撤销':''}}</view>
        <view class="note">{{entry.measurement.pieces}} 件实购 {{digits(entry.measurement.actualWeightKg,6)}} kg · ¥{{money(entry.measurement.purchaseCost)}}</view>
        <view class="material-record-prices">
          <view>整批采购成本　¥{{money(entry.oldMaterial)}} → ¥{{money(entry.newMaterial)}}</view>
          <view>整批未税价　¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</view>
        </view>
        <button v-if="i===0 && canUndo && !entry.undone" class="link material-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
      </view>
    </view>
    <view v-else class="material-sheet">
      <view class="strong">{{materialName}} · 毛坯 {{spec(quote.stock)}}</view>
      <view class="caption material-part">{{quote.part.name}} · 订单 {{quote.part.quantity}} 件 · 理论毛重 {{digits(quote.stock.weightKg,6)}} kg/件</view>
      <view v-if="!result" :class="{'material-pending':busy}">
        <view class="row between material-summary">
          <view>
            <view class="caption">当前采购单价</view>
            <view>{{digits(beforePrice,4)}} 元/kg</view>
          </view>
          <view>
            <view class="caption">损耗率</view>
            <view>{{digits(beforeLoss,4)}}%</view>
          </view>
          <view>
            <view class="caption">整批采购成本</view>
            <view>¥{{money(quote.recoveryCost ? quote.recoveryCost.grossMaterial : quote.cost.material)}}</view>
          </view>
        </view>
        <view v-if="beforeFactor<1" class="caption">当前毛重修正系数 × {{digits(beforeFactor,6)}}</view>
        <view v-if="canRefresh">
          <view class="note">当前报价与本机采购记录不同。新增采购时将与本机记录合并。</view>
          <button class="link material-refresh" :disabled="busy" @tap="refreshQuote">按最新材料记录重算</button>
        </view>
        <view class="material-pieces">
          <view>
            <view class="strong">实测件数</view>
            <view class="caption">本次采购对应的毛坯数</view>
          </view>
          <NumBox v-model="pieces" integer suffix="件"/>
        </view>
        <view class="fields two">
          <view class="field material-weight">
            <view class="label">实际材料重量</view>
            <NumBox v-model="weight" suffix="kg" placeholder="合计重量"/>
          </view>
          <view class="field material-cost-input">
            <view class="label">实际采购成本</view>
            <NumBox v-model="cost" suffix="元" placeholder="合计金额"/>
          </view>
        </view>
        <view class="note tip">
          <view>两项都填实测件数的合计值。重量含锯切、边料等采购损耗，金额不含税、运费及加工费。</view>
          <view v-if="quote.recoveryCost">请填回收抵扣前的采购总额。回收收益在报价时另行抵扣。</view>
          <view>相同材料和毛坯长宽高共用校准结果。损耗已计入采购重量，报价时只算一次。</view>
        </view>
        <button v-if="history.length" class="link material-history-entry" :disabled="busy" @tap="openHistory">
          <UiIcon name="history" color="#2163f4" :size="16"/>材料校准记录 · {{history.length}} 次
          <view class="spacer"/><UiIcon name="right" color="#2163f4" :size="15"/>
        </button>
      </view>
      <view v-else class="material-comparison">
        <view class="material-totals">
          <view class="caption">整批未税报价 · {{quote.part.quantity}} 件</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="material-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>采购 ¥{{money(result.beforeQuote.recoveryCost ? result.beforeQuote.recoveryCost.grossMaterial : result.beforeQuote.cost.material)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="material-money material-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>采购 ¥{{money(result.quote.recoveryCost ? result.quote.recoveryCost.grossMaterial : result.quote.cost.material)}}</view>
            </view>
          </view>
          <view class="material-delta">报价变化 {{delta}} · 工时不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note material-warning">{{warning}}</view>
        <view class="strong">本次采购 · {{measurement.pieces}} 件合计</view>
        <view class="caption">预估 → 实际</view>
        <view class="line-item"><text>重量</text><text>{{digits(measurement.estimatedWeightKg,6)}} → {{digits(measurement.actualWeightKg,6)}} kg</text></view>
        <view class="line-item"><text>金额</text><text>¥{{money(measurement.estimatedCost)}} → ¥{{money(measurement.purchaseCost)}}</text></view>
        <view class="strong gap-top">同规格累计校准 · {{adjusted.samples}} 批</view>
        <view class="line-item"><text>采购单价</text><text>{{digits(beforePrice,4)}} → {{digits(adjusted.pricePerKg,4)}} 元/kg</text></view>
        <view class="line-item"><text>损耗率</text><text>{{digits(beforeLoss,4)}}% → {{digits(adjusted.lossPct,4)}}%</text></view>
        <view v-if="beforeFactor<1 || adjusted.weightFactor<1" class="line-item"><text>毛重修正系数</text><text>{{digits(beforeFactor,6)}} → {{digits(adjusted.weightFactor,6)}}</text></view>
        <view class="line-item"><text>整批计费重量</text><text>{{digits(adjusted.purchaseWeightKg,6)}} kg</text></view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error material-error">{{error}}</view>
      <button v-if="showHistory" class="btn line" :disabled="busy" @tap="back">返回材料校准</button>
      <view v-else-if="result">
        <view class="caption material-footer">应用后更新本机同规格记录并重算当前报价。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary material-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="emit('close')">取消</button>
        <button class="btn primary material-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
      </view>
    </template>
  </Sheet>
</template>

<script setup>
import { computed, inject, ref, shallowRef } from 'vue'
import { api } from '../api'
import { digits, money, stamp } from '../format'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({ quote:Object, materialName:String })
const emit = defineEmits(['close','applied'])
const { rules, apply, history, canUndo, undo, canRefresh, refresh } = inject('materialPricing')
const pieces = ref(props.quote.part.quantity)
const weight = ref('')
const cost = ref('')
const error = ref('')
const busy = ref(false)
const result = shallowRef(null)
const showHistory = ref(false)
const mode = computed(() => showHistory.value ? 'history' : result.value ? 'preview' : 'input')
const title = computed(() => ({history:'材料校准记录',preview:'材料校准预览',input:'材料成本校准'})[mode.value])
const beforePrice = computed(() => props.quote.materialCost?.pricePerKg ?? props.quote.part.pricePerKg)
const beforeLoss = computed(() => props.quote.materialCost?.lossPct ?? props.quote.part.lossPct ?? 0)
const beforeFactor = computed(() => props.quote.materialCost?.weightFactor ?? 1)
const measurement = computed(() => result.value?.measurement)
const adjusted = computed(() => result.value?.quote.materialCost)
const delta = computed(() => {
  if (!result.value) return ''
  const change = result.value.quote.cost.total - result.value.beforeQuote.cost.total
  return (change > 0 ? '+' : change < 0 ? '−' : '') + '¥' + money(Math.abs(change))
})
const spec = stock => [stock.length,stock.width,stock.height].join(' × ') + ' mm'

function back() {
  result.value = null
  showHistory.value = false
  error.value = ''
}
function openHistory() {
  error.value = ''
  showHistory.value = true
}
function collect() {
  const n = String(pieces.value).trim()
  const kg = String(weight.value).trim()
  const amount = String(cost.value).trim()
  if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 10000) throw new Error('实测件数应为 1 至 10000 的整数')
  if (!/^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/.test(kg) || Number(kg) <= 0) {
    throw new Error('实际材料重量应大于 0 kg，最多保留六位小数')
  }
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount)) throw new Error('实际采购成本应为非负金额，最多保留两位小数')
  return {pieces:Number(n),actualWeightKg:Number(kg),purchaseCost:Number(amount)}
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
function preview() {
  return run(async () => {
    const {part,toolpath} = props.quote
    result.value = await api('calibrate-material',{part,toolpath,rules:rules.value,...collect()})
  })
}
function applyPreview() {
  return run(() => {
    apply(result.value)
    emit('applied')
  })
}
function refreshQuote() {
  return run(async () => {
    await refresh()
    emit('applied')
  })
}
function confirmUndo() {
  uni.showModal({
    title:'撤销最近一次材料校准？',
    content:'恢复本次校准前的材料记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer => {
      if (answer.confirm) run(async () => {
        await undo()
        emit('applied')
      })
    }
  })
}
</script>
<style>
.material-sheet,.material-history { overflow-wrap: anywhere; }
.material-part { margin: 4px 0 13px; }
.material-summary { padding: 12px; background: #f0f5ff; border-radius: 10px; gap: 10px; flex-wrap: wrap; font-weight: 550; font-size: 14px; }
.material-summary .caption { margin-bottom: 3px; }
.material-refresh,.material-undo { margin-top: 8px; }
.material-pieces { display: grid; grid-template-columns: minmax(0,1.3fr) minmax(0,1fr); align-items: center; gap: 10px; margin: 18px 0 14px; }
.material-sheet .note,.material-record .note { font-size: 13px; }
.material-pending { pointer-events: none; }
.material-history-entry { width: 100%; gap: 6px; }
.material-totals,.material-record-prices { background: #f0f5ff; border-radius: 10px; color: #405375; font-size: 13px; }
.material-totals { padding: 13px 14px; margin-bottom: 15px; }
.material-totals .fields { margin-top: 8px; }
.material-money { font-size: 19px; font-weight: 650; color: #1b2f52; margin: 1px 0; }
.material-blue,.material-delta { color: #185aee; }
.material-delta { border-top: 1px solid #dbe6fc; margin-top: 10px; padding-top: 9px; }
.material-sheet .material-warning { background: #fff7e7; color: #92540a; padding: 10px; margin-bottom: 12px; border-radius: 8px; }
.material-error.error,.material-footer { margin: 0 0 10px; }
.material-record { margin-top: 12px; padding-top: 12px; border-top: 1px solid #e7eef7; }
.material-record .caption { margin: 4px 0 7px; }
.material-record-prices { padding: 10px; margin-top: 6px; line-height: 1.7; }
@media(max-width:540px) {
  .material-summary { font-size: 13px; gap: 6px; }
  .material-totals { padding: 12px; }
  .material-apply.btn { padding: 0 6px; font-size: 14px; }
}
</style>
