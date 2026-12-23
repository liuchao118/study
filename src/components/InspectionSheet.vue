<template>
  <Sheet :key="page" :title="title" :locked="busy" @close="dismiss">
    <view class="inspection-sheet" :class="{'inspection-pending':busy}">
      <view v-if="page==='history'">
        <view class="caption">本机最近 20 次录入。历史报价保留原质检工时和费用。</view>
        <view v-for="(entry,i) in history" :key="entry.id" class="inspection-record">
          <view class="strong">{{entry.name}} · {{entry.quantity}} 件</view>
          <view class="caption">{{stamp(entry.id)}} · {{itemSummary(entry.measurement.items)}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="note">实检 {{entry.measurement.actualCount}} 件 · {{digits(entry.measurement.actualMin,4)}} 分钟 · ¥{{money(entry.measurement.actualCost)}}</view>
          <view class="inspection-card">
            <view>质检工时　{{digits(entry.oldMin,4)}} → {{digits(entry.newMin,4)}} 分钟</view>
            <view>检测费率　{{digits(entry.oldRate,4)}} → {{digits(entry.newRate,4)}} 元/h</view>
            <view>整批质检费　¥{{money(entry.oldCost)}} → ¥{{money(entry.newCost)}}</view>
            <view>未税报价　¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link inspection-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="page==='settings'">
        <view class="row between inspection-heading">
          <view class="strong">检测项目</view>
          <button class="link inspection-reset" @tap="resetSettings">恢复默认设置</button>
        </view>
        <view class="caption">可多选，每项为单件基准工时。</view>
        <view class="fields two inspection-items">
          <button v-for="item in options" :key="item.id" :class="['inspection-item','inspection-item-'+item.id,{'inspection-selected':item.selected}]"
            @tap="toggleItem(item.id)">
            <view>
              <view>{{item.name}}</view>
              <view class="caption">{{digits(item.minutes,4)}} 分钟</view>
            </view>
            <view class="inspection-check">
              <UiIcon v-if="item.selected" name="check" color="#fff" :size="13"/>
            </view>
          </button>
        </view>
        <view class="fields two">
          <view class="field inspection-sample">
            <view class="label">抽检比例</view>
            <NumBox v-model="config.samplePct" suffix="%"/>
          </view>
          <view class="field inspection-rate">
            <view class="label">{{config.mode==='manual'?'固定检测费率':'预算检测费率'}}</view>
            <NumBox v-model="config.ratePerHour" suffix="元/h"/>
          </view>
        </view>
        <view class="caption inspection-plan">本批 {{quote.part.quantity}} 件，向上取整后计划检测 {{planned}} 件。</view>
        <view class="inspection-modes">
          <button class="inspection-mode-auto" :class="{'inspection-active':config.mode==='auto'}" @tap="config.mode='auto'">优先用实测</button>
          <button class="inspection-mode-manual" :class="{'inspection-active':config.mode==='manual'}" @tap="config.mode='manual'">固定费率</button>
        </view>
        <view class="caption inspection-note">
          <view>{{config.mode==='manual'?'按固定费率计价，质检工时仍用实测记录校准。':'无匹配的实测记录时采用预算费率。'}}</view>
          <view>设置同时用于本单和新订单。机时费率中已含质检费时可关闭单独计费，保留校准记录。</view>
        </view>
        <button v-if="current" class="link inspection-disable" @tap="disable">关闭单独计费并重算</button>
      </view>

      <view v-else-if="page==='preview'" class="inspection-comparison">
        <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
        <view class="inspection-card">
          <view class="caption">整批未税报价</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="inspection-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>质检费 ¥{{money(result.beforeQuote.cost.inspection)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="inspection-money inspection-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>质检费 ¥{{money(result.quote.cost.inspection)}}</view>
            </view>
          </view>
          <view class="inspection-delta">报价变化 {{delta}} · 加工费不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note inspection-warning">{{warning}}</view>
        <view class="strong">本次实检 {{measurement.actualCount}} 件</view>
        <view class="line-item"><text>预估 → 实际工时</text><text>{{digits(measurement.estimatedMin,4)}} → {{digits(measurement.actualMin,4)}} 分钟</text></view>
        <view class="line-item"><text>预估 → 实际费用</text><text>¥{{money(measurement.estimatedCost)}} → ¥{{money(measurement.actualCost)}}</text></view>
        <view class="strong gap-top">本单计划检测 {{adjusted.sampleCount}} 件 · 累计 {{adjusted.samples}} 批</view>
        <view class="line-item"><text>质检工时</text><text>{{digits(original.minutes,4)}} → {{digits(adjusted.minutes,4)}} 分钟</text></view>
        <view class="line-item"><text>检测费率</text><text>{{digits(original.ratePerHour,4)}} → {{digits(adjusted.ratePerHour,4)}} 元/h</text></view>
      </view>

      <view v-else>
        <view class="row between inspection-heading">
          <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
          <button v-if="history.length" class="link inspection-history-entry" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view v-if="current" class="caption">{{current.complexityName}}复杂度 · {{current.precisionName}}精度 · {{itemNames}}</view>
        <view class="inspection-card">
          <view v-if="current">
            <view class="row between">
              <text>抽检 {{digits(current.samplePct)}}% · {{current.sampleCount}} 件</text>
              <text class="strong">质检费 ¥{{money(quote.cost.inspection)}}</text>
            </view>
            <view class="row between">
              <text>合计 {{digits(current.minutes,4)}} 分钟</text>
              <text>{{source}} {{digits(current.ratePerHour,4)}} 元/h</text>
            </view>
          </view>
          <view v-else>本单未单独计入质检工时和费用。</view>
          <button class="row between inspection-settings" @tap="openSettings">
            {{current?'修改检测项目、抽检比例和费率':'设置检测项目并开启单独计费'}}<UiIcon name="right" color="#2163f4" :size="15"/>
          </button>
        </view>
        <button v-if="canRefresh" class="link inspection-refresh" @tap="refreshQuote">按本机最新质检记录重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        <view v-if="current">
          <view class="fields two inspection-fields">
            <view class="field inspection-count">
              <view class="label">实际检测件数</view>
              <NumBox v-model="draft.count" integer suffix="件"/>
            </view>
            <view class="field">
              <view class="label">折算检测费率</view>
              <view class="inspection-derived">{{actualRate}} 元/h</view>
            </view>
            <view class="field inspection-min">
              <view class="label">实际质检工时</view>
              <NumBox v-model="draft.minutes" suffix="分钟"/>
            </view>
            <view class="field inspection-cost">
              <view class="label">实际质检费用</view>
              <NumBox v-model="draft.cost" suffix="元"/>
            </view>
          </view>
          <view class="note tip">请填本批实检件的总工时和未税总费用。每批只录一次，实检件数不改变报价的抽检比例。</view>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error inspection-error">{{error}}</view>
      <button v-if="page==='history'" class="btn line" :disabled="busy" @tap="back">返回质检校准</button>
      <view v-else-if="page==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary inspection-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在保存…':'保存并重算'}}</button>
      </view>
      <view v-else-if="page==='preview'">
        <view class="caption inspection-footer">应用后，相同复杂度、精度和检测项目的订单将优先采用累计实测工时和费率。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary inspection-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">关闭</button>
        <button v-if="current" class="btn primary inspection-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
      </view>
    </template>
  </Sheet>
</template>

<script setup>
import { computed, inject, nextTick, ref, shallowRef } from 'vue'
import { api } from '../api'
import { digits, money, stamp } from '../format'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({quote:Object})
const emit = defineEmits(['close','applied'])
const {catalog,settings,rules,history,canUndo,canRefresh,configure,apply,undo,refresh} = inject('inspectionPricing')
const page = ref('input')
const titles = {input:'质检工时与费用校准',settings:'质检设置',preview:'质检校准预览',history:'质检校准记录'}
const title = computed(()=>titles[page.value])
const busy = ref(false)
const error = ref('')
const current = computed(()=>props.quote.inspectionCost)
const itemNames = computed(()=>current.value?.items.map(item=>item.name).join('、'))
function itemSummary(ids) {
  return catalog.value.inspection.items.filter(item=>ids?.includes(item.id)).map(item=>item.name).join('、')
}
const source = computed(()=>{
  if (current.value.source==='actual') return '实测 '+current.value.samples+' 批'
  return current.value.source==='manual'?'固定费率':'预算费率'
})
const draft = ref({count:current.value?.sampleCount,minutes:'',cost:''})
const actualRate = computed(()=>{
  const {minutes,cost} = draft.value
  return Number(minutes)>0 && Number(cost)>0 ? digits(60*Number(cost)/Number(minutes),4) : '—'
})
const config = ref({items:[]})
const options = computed(()=>catalog.value.inspection.items.map(item=>({...item,selected:config.value.items.includes(item.id)})))
const planned = computed(()=>{
  const pct = Number(config.value.samplePct)
  return pct>=0.01 && pct<=100 ? Math.ceil(props.quote.part.quantity*Math.round(100*pct)/10000) : '—'
})
const result = shallowRef(null)
const measurement = computed(()=>result.value?.measurement)
const original = computed(()=>result.value?.beforeQuote.inspectionCost)
const adjusted = computed(()=>result.value?.quote.inspectionCost)
const delta = computed(()=>{
  const change = result.value.quote.cost.total-result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})
function numeric(raw,label,places) {
  const text = String(raw ?? '').trim()
  const n = Number(text)
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || !Number.isFinite(n) || n<=0 || (text.split('.')[1] || '').length>places) {
    throw new Error(label+'应大于 0，最多保留 '+places+' 位小数')
  }
  return n
}
function open(next) {
  error.value = ''
  page.value = next
}
function back() {
  open('input')
  result.value = null
}
function dismiss() {
  if (page.value==='input') emit('close')
  else back()
}
function openSettings() {
  const initial = props.quote.part.inspection || settings.value
  config.value = {...initial,items:[...initial.items]}
  open('settings')
}
function resetSettings() {
  const defaults = catalog.value.inspection.defaults
  config.value = {...defaults,items:[...defaults.items]}
  error.value = ''
}
function toggleItem(id) {
  const {items} = config.value
  config.value.items = items.includes(id) ? items.filter(item=>item!==id) : [...items,id]
  error.value = ''
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
async function update(settings) {
  await configure(settings)
  await nextTick()
  // 变更方案后清空原实测草稿，避免串用其他项目的工时。
  draft.value = {count:current.value?.sampleCount,minutes:'',cost:''}
  back()
}
function disable() {
  return run(()=>update(null))
}
function saveSettings() {
  return run(()=>{
    const {items,mode} = config.value
    if (!items.length) throw new Error('请至少选择一项检测项目')
    const samplePct = numeric(config.value.samplePct,'抽检比例',2)
    if (samplePct>100) throw new Error('抽检比例不能超过 100%')
    const ratePerHour = numeric(config.value.ratePerHour,'检测费率',2)
    if (ratePerHour<1 || ratePerHour>10000) throw new Error('检测费率应在 1 至 10,000 元/h 之间')
    return update({items,mode,samplePct,ratePerHour})
  })
}
function preview() {
  return run(async()=>{
    const {part,toolpath} = props.quote
    const {count,minutes,cost} = draft.value
    const actualCount = Number(count)
    if (!/^\d+$/.test(String(count)) || actualCount<1 || actualCount>part.quantity) {
      throw new Error('实际检测件数应为 1 至 '+part.quantity+' 之间的整数')
    }
    const actualMin = numeric(minutes,'实际质检工时',4)
    const actualCost = numeric(cost,'实际质检费用',2)
    result.value = await api('calibrate-inspection',{part,toolpath,rules:rules.value,actualCount,actualMin,actualCost})
    open('preview')
  })
}
function finish(action) {
  return run(async()=>{
    await action()
    emit('applied')
  })
}
function applyPreview() { return finish(()=>apply(result.value)) }
function refreshQuote() { return finish(refresh) }
function confirmUndo() {
  uni.showModal({
    title:'撤销最近一次质检校准？',
    content:'恢复校准前的质检记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer=>{ if (answer.confirm) finish(undo) }
  })
}
</script>

<style>
.inspection-sheet { overflow-wrap: anywhere; }
.inspection-sheet .note { font-size: 13px; }
.inspection-pending { pointer-events: none; }
.inspection-heading,.inspection-card .row { flex-wrap: wrap; gap: 2px 8px; }
.inspection-heading { margin-bottom: 4px; }
.inspection-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 14px; color: #405375; font-size: 13px; line-height: 1.7; }
.inspection-card .strong { color: #1b2f52; }
.inspection-settings,.inspection-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; color: #185aee; }
.inspection-settings { width: 100%; font-size: 13px; }
.inspection-refresh { margin: -5px 0 12px; }
.inspection-fields { row-gap: 11px; }
.inspection-derived { min-height: 41px; display: flex; align-items: center; color: #185aee; font-weight: 600; font-size: 15px; }
.inspection-items { gap: 8px; margin: 10px 0 14px; }
.inspection-item { border: 1px solid #dde5ef; border-radius: 9px; padding: 8px 11px; font-size: 14px; gap: 3px; justify-content: space-between; }
.inspection-check { flex-shrink: 0; border: 1px solid #c9d5e6; border-radius: 5px; width: 17px; height: 17px; display: flex; align-items: center; justify-content: center; }
.inspection-selected { border-color: #729cfe; color: #185aee; background: #f3f7ff; }
.inspection-selected .inspection-check { border-color: #2163f4; background: #2163f4; }
.inspection-plan { margin: 7px 0 13px; }
.inspection-modes { display: flex; background: #f1f4f9; padding: 3px; gap: 3px; border-radius: 9px; }
.inspection-modes button { flex: 1; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; text-align: center; }
.inspection-modes .inspection-active { color: #1d5ef0; background: #fff; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.inspection-note { margin: 8px 0; line-height: 1.6; }
.inspection-comparison .fields { margin-top: 7px; }
.inspection-comparison .line-item { padding: 7px 0; }
.inspection-comparison .gap-top { margin-top: 14px; }
.inspection-money { font-size: 19px; line-height: 1.4; font-weight: 650; }
.inspection-blue { color: #185aee; }
.inspection-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.inspection-error.error,.inspection-footer { margin: 0 0 10px; }
.inspection-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.inspection-record .note { margin: 4px 0; }
.inspection-record .inspection-card { margin-bottom: 5px; }
@media(max-width:540px) {
  .inspection-item { padding: 7px 9px; font-size: 13px; }
  .inspection-apply.btn { padding: 0 6px; font-size: 14px; }
  .inspection-comparison .fields { font-size: 12px; }
}
</style>
