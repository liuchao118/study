<template>
  <FinishSettings v-if="editing" :quote="quote" :detail="detail" @close="editing=false"/>
  <Sheet v-else :key="mode" :title="title" :locked="busy" @close="emit('close')">
    <view v-if="showHistory" class="finish-history">
      <view class="caption">本机记录按录入时间排列。已保存的报价保留原外协费率。</view>
      <view class="finish-record" v-for="(entry,i) in history" :key="entry.id">
        <view class="strong">{{entry.materialName}} · {{entry.finishName}}</view>
        <view class="caption">{{entry.name}} · {{stamp(entry.id)}}{{entry.undone?' · 已撤销':''}}</view>
        <view class="note">{{entry.measurement.pieces}} 件 · {{digits(entry.measurement.totalAreaDm2,6)}} dm² · {{billing(entry.measurement.billedBy)}}</view>
        <view class="note">实际外协费 ¥{{money(entry.measurement.actualCost)}}</view>
        <view class="finish-record-cost">
          <view>订单表面处理费　¥{{money(entry.oldFinish)}} → ¥{{money(entry.newFinish)}}</view>
          <view>整批未税报价　¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</view>
        </view>
        <button v-if="i===0 && canUndo && !entry.undone" class="link finish-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
      </view>
    </view>
    <view v-else class="finish-sheet">
      <view class="strong">{{materialName}} · {{finishName}}</view>
      <view class="caption finish-part">{{quote.part.name}} · 订单 {{quote.part.quantity}} 件 · {{digits(detail.totalAreaDm2,6)}} dm²</view>
      <view v-if="!result" :class="{'finish-pending':busy}">
        <view class="finish-summary">
          <view class="row between">
            <view class="caption">{{detail.customArea?'指定面积':'六面估算'}} / 件</view>
            <text>{{digits(detail.areaDm2,6)}} dm²</text>
          </view>
          <view class="row between"><view class="caption">处理单价</view><text>¥{{digits(detail.pricePerDm2,6)}}/dm²</text></view>
          <view class="row between"><view class="caption">每批最低收费</view><text>¥{{money(detail.minimum)}}</text></view>
          <view class="row between finish-current">
            <view>订单费用 · {{billing(detail.billedBy)}}</view>
            <text>¥{{money(quote.cost.finish)}}</text>
          </view>
        </view>
        <button class="link finish-settings" :disabled="busy" @tap="error='';editing=true">
          修改处理面积、单价和最低收费<UiIcon name="right" color="#2163f4" :size="14"/>
        </button>
        <view v-if="canRefresh" class="finish-refresh-note">
          <view class="note">当前报价使用本单费率。按最新记录重算会清除手填单价和最低收费，保留指定的处理面积。</view>
          <button class="link finish-refresh" :disabled="busy" @tap="refreshQuote">按最新外协记录重算</button>
        </view>
        <view class="fields two finish-fields">
          <view class="field finish-pieces">
            <view class="label">本批外协件数</view>
            <NumBox v-model="pieces" integer suffix="件"/>
          </view>
          <view class="field finish-cost-input">
            <view class="label">实际外协费</view>
            <NumBox v-model="cost" suffix="元" placeholder="未税合计"/>
          </view>
        </view>
        <view class="caption finish-area">本批处理面积 {{batchArea}} · 费用不含税和运费</view>
        <view class="label">外协账单计费方式</view>
        <view class="finish-choice">
          <button v-for="item in choices" :key="item.id" :class="['finish-basis-'+item.id,{'finish-selected':basis===item.id}]"
            :disabled="busy" @tap="basis=item.id">{{item.name}}</button>
        </view>
        <view class="note tip">
          <view v-if="basis==='auto'">按本批外协件数和当前费率自动判断。请在预览中核对，若与账单不符可返回手选。</view>
          <view v-else-if="basis==='area'">这笔费用只校准每平方分米单价，最低收费不变。</view>
          <view v-else>这笔费用按整批最低收费计一次，不计入面积单价。</view>
        </view>
        <button v-if="history.length" class="link finish-history-entry" :disabled="busy" @tap="openHistory">
          <UiIcon name="history" color="#2163f4" :size="16"/>外协校准记录 · {{history.length}} 次
          <view class="spacer"/><UiIcon name="right" color="#2163f4" :size="15"/>
        </button>
      </view>
      <view v-else class="finish-comparison">
        <view class="finish-totals">
          <view class="caption">整批未税报价 · {{quote.part.quantity}} 件</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="finish-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>表面处理 ¥{{money(result.beforeQuote.cost.finish)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="finish-money finish-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>表面处理 ¥{{money(result.quote.cost.finish)}}</view>
            </view>
          </view>
          <view class="finish-delta">报价变化 {{delta}} · 工时不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note finish-warning">{{warning}}</view>
        <view class="strong">本批外协 · {{measurement.pieces}} 件</view>
        <view class="line-item"><text>处理面积</text><text>{{digits(measurement.totalAreaDm2,6)}} dm²</text></view>
        <view class="line-item"><text>预估 → 实际</text><text>¥{{money(measurement.estimatedCost)}} → ¥{{money(measurement.actualCost)}}</text></view>
        <view class="line-item finish-method">
          <text>{{basis==='auto'?'自动判断':'账单计费'}}</text>
          <text>{{billing(measurement.billedBy)}} · 累计 {{measurement.samples}} 批</text>
        </view>
        <view class="strong gap-top">{{measurement.billedBy==='area'?'校准面积单价':'校准每批最低收费'}}</view>
        <view class="line-item"><text>单价（元/dm²）</text><text>{{digits(detail.pricePerDm2,6)}} → {{digits(adjusted.pricePerDm2,6)}}</text></view>
        <view class="line-item"><text>最低收费</text><text>¥{{money(detail.minimum)}} → ¥{{money(adjusted.minimum)}}</text></view>
        <view v-if="measurement.pieces!==quote.part.quantity || adjusted.billedBy!==measurement.billedBy" class="line-item"><text>当前订单</text><text>{{billing(adjusted.billedBy)}} · ¥{{money(result.quote.cost.finish)}}</text></view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error finish-error">{{error}}</view>
      <button v-if="showHistory" class="btn line" :disabled="busy" @tap="back">返回表面处理校准</button>
      <view v-else-if="result">
        <view class="caption finish-footer">应用后重算当前报价，同材料、同工艺的新订单可复用。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary finish-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="emit('close')">取消</button>
        <button class="btn primary finish-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
      </view>
    </template>
  </Sheet>
</template>

<script setup>
import { computed, inject, ref, shallowRef } from 'vue'
import { api } from '../api'
import { digits, money, stamp } from '../format'
import Sheet from './Sheet.vue'
import FinishSettings from './FinishSettings.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({quote:Object, materialName:String, finishName:String, detail:Object})
const emit = defineEmits(['close','applied'])
const editing = ref(false)
const {rules,apply,history,canUndo,undo,canRefresh,refresh} = inject('finishPricing')
const choices = [{id:'auto',name:'自动'},{id:'area',name:'按面积'},{id:'minimum',name:'最低收费'}]
const billing = id => id === 'minimum' ? '最低收费' : '按面积'
const pieces = ref(props.quote.part.quantity)
const cost = ref('')
const basis = ref('auto')
const busy = ref(false)
const error = ref('')
const showHistory = ref(false)
const result = shallowRef(null)
const mode = computed(() => showHistory.value ? 'history' : result.value ? 'preview' : 'input')
const title = computed(() => ({history:'外协校准记录',preview:'表面处理校准预览',input:'表面处理成本校准'})[mode.value])
const validPieces = computed(() => {
  const text = String(pieces.value).trim()
  return /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 10000
})
const batchArea = computed(() => validPieces.value ? digits(props.detail.areaDm2 * Number(pieces.value),6) + ' dm²' : '—')
const measurement = computed(() => result.value?.measurement)
const adjusted = computed(() => result.value?.quote.finishCost)
const delta = computed(() => {
  if (!result.value) return ''
  const change = result.value.quote.cost.total - result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})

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
  const amount = String(cost.value).trim()
  if (!validPieces.value) throw new Error('本批外协件数应为 1 至 10000 的整数')
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount) || Number(amount) <= 0) {
    throw new Error('实际外协费应大于 0 元，最多保留两位小数')
  }
  return {pieces:Number(pieces.value),actualCost:Number(amount),basis:basis.value}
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
    result.value = await api('calibrate-finish',{part,toolpath,rules:rules.value,...collect()})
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
    title:'撤销最近一次外协校准？',
    content:'恢复校准前的外协记录，已保存的历史报价保持原值。',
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
.finish-sheet,.finish-history { overflow-wrap: anywhere; }
.finish-part { margin: 4px 0 12px; }
.finish-summary,.finish-totals,.finish-record-cost { background: #f0f5ff; border-radius: 10px; color: #405375; font-size: 13px; }
.finish-summary { padding: 9px 13px; }
.finish-summary .row { flex-wrap: wrap; gap: 2px 10px; line-height: 1.8; }
.finish-summary text { font-weight: 550; color: #1b2f52; }
.finish-current { border-top: 1px solid #dbe6fc; margin-top: 6px; padding-top: 6px; }
.finish-settings { margin: 5px 0 12px; }
.finish-refresh-note { margin-bottom: 12px; }
.finish-area { margin: 7px 0 14px; }
.finish-choice { display: flex; padding: 3px; border-radius: 9px; background: #f1f4f9; }
.finish-choice button { flex: 1; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; }
.finish-choice .finish-selected { background: white; color: #1d5ef0; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.finish-sheet .note,.finish-record .note { font-size: 13px; }
.finish-pending { pointer-events: none; }
.finish-history-entry { width: 100%; gap: 6px; }
.finish-totals { padding: 12px; margin-bottom: 14px; }
.finish-comparison .line-item { padding: 7px 0; }
.finish-comparison .gap-top { margin-top: 14px; }
.finish-totals .fields { margin-top: 7px; }
.finish-money { font-size: 19px; font-weight: 650; color: #1b2f52; margin: 1px 0; }
.finish-blue,.finish-delta { color: #185aee; }
.finish-delta { border-top: 1px solid #dbe6fc; margin-top: 10px; padding-top: 9px; }
.finish-sheet .finish-warning { background: #fff7e7; color: #92540a; padding: 10px; margin-bottom: 12px; border-radius: 8px; }
.finish-error.error,.finish-footer { margin: 0 0 10px; }
.finish-record { margin-top: 12px; padding-top: 12px; border-top: 1px solid #e7eef7; }
.finish-record .caption { margin: 4px 0 7px; }
.finish-record-cost { padding: 10px; margin-top: 6px; line-height: 1.7; }
.finish-undo { margin-top: 8px; }
@media(max-width:540px) {
  .finish-apply.btn { padding: 0 6px; font-size: 14px; }
  .finish-totals .fields { font-size: 12px; }
}
</style>
