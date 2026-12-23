<template>
  <Sheet :key="page" :title="title" :locked="busy" @close="dismiss">
    <view class="logistics-sheet" :class="{'logistics-pending':busy}">
      <view v-if="page==='settings'">
        <view class="row between logistics-heading">
          <view class="strong">包装方式</view>
          <button class="link logistics-reset" @tap="resetSettings">恢复默认设置</button>
        </view>
        <view class="logistics-choices logistics-methods">
          <button v-for="item in methods" :key="item.id"
            :class="['logistics-method-'+item.id,{'logistics-selected':item.id===config.method}]"
            @tap="config.method=item.id">{{item.name}}</button>
        </view>
        <view v-if="selected" class="caption logistics-note">
          <view>标准箱 {{selected.sizeMm.join(' × ')}} mm · 限净重 {{selected.maxNetKg}} kg</view>
          <view>箱体 ¥{{money(selected.boxPrice)}}/箱 · 包材 ¥{{money(selected.areaPrice)}}/m²</view>
        </view>
        <view class="fields logistics-pricing">
          <view class="field logistics-distance">
            <view class="label">运输距离</view>
            <NumBox v-model="config.distanceKm" suffix="km"/>
          </view>
          <view class="field logistics-rate">
            <view class="label">{{config.mode==='manual'?'固定运费单价':'预算运费单价'}}</view>
            <NumBox v-model="config.ratePerKgKm" suffix="元/(kg·km)"/>
          </view>
        </view>
        <view class="caption logistics-note">默认距离和单价是演示值，请按实际订单调整。自提填 0 公里，只计包装费。</view>
        <view class="logistics-choices">
          <button class="logistics-mode-auto" :class="{'logistics-selected':config.mode==='auto'}" @tap="config.mode='auto'">优先用实测</button>
          <button class="logistics-mode-manual" :class="{'logistics-selected':config.mode==='manual'}" @tap="config.mode='manual'">固定运费单价</button>
        </view>
        <view class="caption logistics-note">
          <view>{{config.mode==='auto'?'同包装方式、同里程段有实测记录时优先采用，否则按预算单价计算。':'运费按固定单价计算，包装费仍按实测记录校准。'}}</view>
          <view>保存后本单和新订单都会使用此设置，关闭单独计费会保留校准记录。</view>
        </view>
        <button v-if="current" class="link logistics-disable" @tap="disable">关闭单独计费并重算</button>
      </view>

      <view v-else-if="page==='history'">
        <view class="caption">本机最近 20 次录入。已保存的报价保留原包装费和运费。</view>
        <view v-for="(entry,i) in history" :key="entry.id" class="logistics-record">
          <view class="strong">{{entry.name}} · {{entry.quantity}} 件</view>
          <view class="caption">{{stamp(entry.id)}} · {{entry.measurement.methodName}} · {{routeLabel(entry.measurement)}}{{entry.undone?' · 已撤销':''}}</view>
          <view class="note">{{actualSummary(entry.measurement)}}</view>
          <view class="logistics-card">
            <view class="row between"><text>整批包装费</text><text>¥{{money(entry.oldPackaging)}} → ¥{{money(entry.newPackaging)}}</text></view>
            <view class="row between"><text>整批运费</text><text>¥{{money(entry.oldFreight)}} → ¥{{money(entry.newFreight)}}</text></view>
            <view class="row between"><text>未税报价</text><text>¥{{money(entry.oldTotal)}} → ¥{{money(entry.newTotal)}}</text></view>
          </view>
          <button v-if="i===0 && canUndo && !entry.undone" class="link logistics-undo" :disabled="busy" @tap="confirmUndo">撤销本次校准</button>
        </view>
      </view>

      <view v-else-if="page==='preview'" class="logistics-comparison">
        <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
        <view class="caption">{{original.methodName}} · {{original.boxCount}} 箱 · {{routeLabel(original)}}</view>
        <view class="logistics-card">
          <view class="caption">整批未税报价</view>
          <view class="fields two">
            <view>
              <view class="caption">校准前</view>
              <view class="logistics-money">¥{{money(result.beforeQuote.cost.total)}}</view>
              <view>包装费 ¥{{money(result.beforeQuote.cost.packaging)}}</view>
              <view>运费 ¥{{money(result.beforeQuote.cost.freight)}}</view>
            </view>
            <view>
              <view class="caption">校准后</view>
              <view class="logistics-money logistics-blue">¥{{money(result.quote.cost.total)}}</view>
              <view>包装费 ¥{{money(result.quote.cost.packaging)}}</view>
              <view>运费 ¥{{money(result.quote.cost.freight)}}</view>
            </view>
          </view>
          <view class="logistics-delta">报价变化 {{delta}} · 加工工时不变</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note logistics-warning">{{warning}}</view>
        <view class="strong">本批实付</view>
        <view class="note">{{actualSummary(measurement)}}</view>
        <view v-if="measurement.actualPackaging!=null" class="line-item">
          <text>包装系数 · {{adjusted.packagingSamples}} 批</text>
          <text>{{digits(original.packagingFactor,5)}} → {{digits(adjusted.packagingFactor,5)}}</text>
        </view>
        <view v-if="measurement.actualFreight!=null" class="line-item">
          <text>运费单价 · {{adjusted.freightSamples}} 批</text>
          <text>{{digits(original.ratePerKgKm,8)}} → {{digits(adjusted.ratePerKgKm,8)}} 元/(kg·km)</text>
        </view>
      </view>

      <view v-else>
        <view class="row between logistics-heading">
          <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
          <button v-if="history.length" class="link logistics-history-entry" @tap="open('history')">
            <UiIcon name="history" color="#2163f4" :size="16"/>校准记录 · {{history.length}}
          </button>
        </view>
        <view v-if="current" class="caption">
          {{quote.part.length}} × {{quote.part.width}} × {{quote.part.height}} mm · 整批净重 {{digits(current.netKg,4)}} kg
        </view>
        <view class="logistics-card">
          <view v-if="current">
            <view class="row between">
              <text>{{current.methodName}} · {{current.boxCount}} 箱</text>
              <text class="strong">包装费 ¥{{money(quote.cost.packaging)}}</text>
            </view>
            <view class="row between">
              <text>{{routeLabel(current)}}{{current.distanceKm?' · 计费 '+digits(current.billableKg,3)+' kg':''}}</text>
              <text class="strong">运费 ¥{{money(quote.cost.freight)}}</text>
            </view>
            <view v-if="current.distanceKm" class="caption">{{rateSource}} {{digits(current.ratePerKgKm,8)}} 元/(kg·km)</view>
          </view>
          <view v-else>本单未单独计入包装费和运费。</view>
          <button class="row between logistics-settings" @tap="openSettings">
            {{current?'修改包装方式、距离和运费单价':'设置包装与运输并开启计费'}}<UiIcon name="right" color="#2163f4" :size="15"/>
          </button>
        </view>
        <button v-if="canRefresh" class="link logistics-refresh" @tap="refreshQuote">按本机最新包装和运输记录重算<UiIcon name="right" color="#2163f4" :size="14"/></button>
        <view v-if="current">
          <view v-if="current.oversized" class="note logistics-warning">零件超出常规装箱范围，请核对包装方案和实际运费。</view>
          <view class="fields" :class="{'two':current.distanceKm>0}">
            <view class="field logistics-packaging">
              <view class="label">实际包装费用</view>
              <NumBox v-model="draft.packaging" suffix="元"/>
            </view>
            <view v-if="current.distanceKm" class="field logistics-freight">
              <view class="label">实际运费</view>
              <NumBox v-model="draft.freight" suffix="元"/>
            </view>
          </view>
          <view class="note tip">请填本批未税总额，每项只录一次。{{current.distanceKm?'可单独填一项，留空不校准。':'自提只校准包装费用。'}}免费时填 0。</view>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error logistics-error">{{error}}</view>
      <button v-if="page==='history'" class="btn line" :disabled="busy" @tap="back">返回包装与运输校准</button>
      <view v-else-if="page==='settings'" class="button-row">
        <button class="btn line" :disabled="busy" @tap="back">取消</button>
        <button class="btn primary logistics-save-settings" :disabled="busy" @tap="saveSettings">{{busy?'正在保存…':'保存并重算'}}</button>
      </view>
      <view v-else-if="page==='preview'">
        <view class="caption logistics-footer">
          <view v-if="measurement.actualPackaging!=null">包装费按相同包装方式累计校准。</view>
          <view v-if="measurement.actualFreight!=null">运费按相同包装方式和里程段（{{original.distanceBand}}）累计校准，应用后优先使用实测单价。</view>
        </view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="back">返回修改</button>
          <button class="btn primary logistics-apply" :disabled="busy" @tap="applyPreview">应用校准并重算</button>
        </view>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="dismiss">关闭</button>
        <button v-if="current" class="btn primary logistics-preview" :disabled="busy" @tap="preview">{{busy?'正在计算…':'预览校准'}}</button>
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

const props = defineProps({quote:Object})
const emit = defineEmits(['close','applied'])
const {catalog,settings,rules,history,canUndo,canRefresh,configure,apply,undo,refresh} = inject('logisticsPricing')
const page = ref('input')
const titles = {input:'包装与运输成本校准',settings:'包装与运输设置',preview:'包装与运输校准预览',history:'包装与运输校准记录'}
const title = computed(()=>titles[page.value])
const busy = ref(false)
const error = ref('')
const current = computed(()=>props.quote.logisticsCost)
const methods = computed(()=>catalog.value.logistics.methods)
const config = ref({})
const selected = computed(()=>methods.value.find(item=>item.id===config.value.method))
const draft = ref({packaging:'',freight:''})
const result = shallowRef(null)
const measurement = computed(()=>result.value?.measurement)
const original = computed(()=>result.value?.beforeQuote.logisticsCost)
const adjusted = computed(()=>result.value?.quote.logisticsCost)
const rateSource = computed(()=>{
  if (current.value?.source==='actual') return '实测 '+current.value.freightSamples+' 批 · 运费单价'
  return current.value?.source==='manual'?'固定运费单价':'预算运费单价'
})
const delta = computed(()=>{
  const change = result.value.quote.cost.total-result.value.beforeQuote.cost.total
  return (change>0?'+':change<0?'−':'') + '¥' + money(Math.abs(change))
})
function routeLabel(item) {
  return item.distanceKm ? '运输 '+digits(item.distanceKm)+' km' : '自提'
}
function actualSummary(item) {
  const values = []
  if (item.actualPackaging!=null) values.push('包装费 ¥'+money(item.actualPackaging))
  if (item.actualFreight!=null) values.push('运费 ¥'+money(item.actualFreight))
  return values.join(' · ')
}
function numeric(raw,label,max,places=2) {
  const text = String(raw ?? '').trim()
  const n = Number(text)
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || (text.split('.')[1] || '').length>places) {
    throw new Error(label+'应为非负数，最多保留 '+places+' 位小数')
  }
  if (n>max) throw new Error(label+'不能超过 '+max)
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
  config.value = {...(props.quote.part.logistics || settings.value)}
  open('settings')
}
function resetSettings() {
  config.value = {...catalog.value.logistics.defaults}
  error.value = ''
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
async function update(plan) {
  await configure(plan)
  // 更换包装方式或里程后不能沿用上一方案尚未提交的费用。
  draft.value = {packaging:'',freight:''}
  back()
}
function disable() {
  return run(()=>update(null))
}
function saveSettings() {
  return run(()=>{
    const {method,mode} = config.value
    const distanceKm = numeric(config.value.distanceKm,'运输距离',50000)
    const ratePerKgKm = numeric(config.value.ratePerKgKm,'运费单价',100,6)
    if (ratePerKgKm<0.000001) throw new Error('运费单价至少为 0.000001 元/(kg·km)')
    return update({method,distanceKm,ratePerKgKm,mode})
  })
}
function preview() {
  return run(async()=>{
    const {part,toolpath} = props.quote
    const data = {part,toolpath,rules:rules.value}
    const {packaging,freight} = draft.value
    // 留空与实付 0 元有不同含义，未录入的一项不进入本次校准。
    if (String(packaging).trim()) data.actualPackaging = numeric(packaging,'实际包装费',1e9)
    if (current.value.distanceKm && String(freight).trim()) data.actualFreight = numeric(freight,'实际运费',1e9)
    if (data.actualPackaging==null && data.actualFreight==null) {
      throw new Error(current.value.distanceKm?'请至少填写实际包装费或实际运费中的一项':'请填写实际包装费')
    }
    result.value = await api('calibrate-logistics',data)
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
    title:'撤销最近一次校准？',
    content:'恢复本次录入前的包装与运输记录，已保存的历史报价保持原值。',
    confirmText:'撤销',
    success:answer=>{ if (answer.confirm) finish(undo) }
  })
}
</script>

<style>
.logistics-sheet { overflow-wrap: anywhere; }
.logistics-sheet .note { font-size: 13px; }
.logistics-pending { pointer-events: none; }
.logistics-heading,.logistics-card .row { flex-wrap: wrap; gap: 2px 8px; }
.logistics-heading { margin-bottom: 4px; }
.logistics-card { background: #f0f5ff; border-radius: 10px; padding: 11px 13px; margin: 10px 0 14px; color: #405375; font-size: 13px; line-height: 1.7; }
.logistics-card .strong { color: #1b2f52; }
.logistics-settings,.logistics-delta { border-top: 1px solid #dbe6fc; padding-top: 8px; margin-top: 8px; color: #185aee; }
.logistics-settings { width: 100%; font-size: 13px; }
.logistics-refresh { margin: -5px 0 12px; }
.logistics-choices { display: flex; background: #f1f4f9; padding: 3px; gap: 3px; border-radius: 9px; }
.logistics-methods { margin-top: 9px; }
.logistics-pricing { grid-template-columns: minmax(0,1fr) minmax(0,1.5fr); }
.logistics-choices button { flex: 1; min-width: 0; min-height: 34px; justify-content: center; font-size: 13px; border-radius: 7px; color: #63718b; text-align: center; }
.logistics-choices .logistics-selected { color: #1d5ef0; background: #fff; box-shadow: 0 1px 4px rgba(25,47,93,.11); }
.logistics-note { margin: 8px 0 12px; line-height: 1.6; }
.logistics-comparison .fields { margin-top: 7px; }
.logistics-comparison .note { margin: 4px 0; }
.logistics-comparison .line-item { padding: 7px 0; }
.logistics-money { font-size: 19px; line-height: 1.4; font-weight: 650; }
.logistics-blue { color: #185aee; }
.logistics-sheet .logistics-warning { color: #92540a; background: #fff7e7; border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.logistics-error.error,.logistics-footer { margin: 0 0 10px; }
.logistics-record { padding-top: 12px; margin-top: 12px; border-top: 1px solid #e7eef7; }
.logistics-record .note { margin: 4px 0; }
.logistics-record .logistics-card { margin-bottom: 5px; }
@media(max-width:540px) {
  .logistics-apply.btn { padding: 0 6px; font-size: 14px; }
  .logistics-comparison .fields { font-size: 12px; }
}
</style>
