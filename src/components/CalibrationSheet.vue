<template>
  <Sheet :key="result ? 'compare' : 'measure'" :title="result ? '工时校准预览' : '录入实际工时'" :locked="busy" @close="emit('close')">
    <view class="caption cal-part">{{ quote.part.name }} · {{ materialName }} · {{quote.part.quantity}} 件</view>
    <view v-if="!result" :class="{ 'cal-pending': busy }">
      <view class="cal-programming">
        <view class="cal-program-input">
          <view>
            <view class="cal-label">实际编程时间<text class="label-unit">分钟</text></view>
            <view class="cal-meta">整批一次 · 预估 {{digits(quote.time.programmingMin,4)}}</view>
          </view>
          <NumBox v-model="programming" placeholder="选填"/>
        </view>
        <view v-if="quote.programming" class="cal-meta">{{programScope(quote.programming)}}</view>
        <view v-else class="cal-meta">旧单未记录编程依据，请先按库重算。</view>
      </view>
      <view class="cal-settings">
        <view class="cal-pieces">
          <view class="label">实测件数</view>
          <NumBox v-model="pieces" integer suffix="件"/>
        </view>
        <view>
          <view class="label">工步计时范围</view>
          <view class="cal-toggle">
            <button class="cal-cut" :class="{ active:basis==='cut' }" @tap="basis='cut'">净切削</button>
            <button class="cal-total" :class="{ active:basis==='total' }" @tap="basis='total'">含辅助</button>
          </view>
        </view>
      </view>
      <view class="note tip cal-note">
        <view>只填实测项，未耗时的辅助项填 0。编程与调机分开计时，均不含停机。</view>
        <view v-if="basis==='total'">工步总时含切削、换刀和快移。填总时须同时填该步换刀和快移秒数。</view>
        <view v-else>净切削不含换刀、快移。只填编程或辅助工时不改变进给。</view>
      </view>
      <view class="cal-overheads">
        <view class="cal-handling">
          <view class="cal-label">装卸<text class="label-unit">分钟</text></view>
          <view class="cal-meta">{{pieceLabel}} · 预估 {{estimate(quote.time.handlingMin)}}</view>
          <NumBox v-model="handling" placeholder="选填"/>
        </view>
        <view class="cal-setup">
          <view class="cal-label">装夹调机<text class="label-unit">分钟</text></view>
          <view class="cal-meta">整批合计 · 预估 {{digits(quote.time.setupMin,4)}}</view>
          <NumBox v-model="setup" placeholder="选填"/>
        </view>
      </view>
      <view class="cal-heading row between">
        <text class="strong">分步工时</text><text class="caption">{{pieceLabel}} · 不含编程、装卸和调机</text>
      </view>
      <view class="cal-row" v-for="item in rows" :key="item.index">
        <view class="cal-row-title row between">
          <text class="cal-label">{{item.index+1}}. {{item.title}}</text>
          <text class="cal-meta">装夹 {{item.setup}}{{item.tool}}</text>
        </view>
        <view v-if="!item.reason" class="cal-grid">
          <view class="cal-actual" :key="basis">
            <view>{{basis==='cut'?'切削':'总时'}}<text class="label-unit">分钟</text></view>
            <view class="cal-meta">预估 {{estimate(item.minutes)}}</view>
            <NumBox :model-value="values[item.index][basis]" placeholder="选填" @update:model-value="values[item.index][basis]=$event"/>
          </view>
          <view class="cal-tool-change">
            <view>换刀<text class="label-unit">秒</text></view>
            <view class="cal-meta">预估 {{estimate(item.toolChangeSec)}}</view>
            <NumBox :model-value="values[item.index].toolChangeSec" placeholder="选填" @update:model-value="values[item.index].toolChangeSec=$event"/>
          </view>
          <view class="cal-rapid">
            <view>快移<text class="label-unit">秒</text></view>
            <view class="cal-meta">预估 {{estimate(item.rapidSec)}}</view>
            <NumBox :model-value="values[item.index].rapidSec" placeholder="选填" @update:model-value="values[item.index].rapidSec=$event"/>
          </view>
        </view>
        <view v-else class="cal-meta cal-skip">{{item.reason}}</view>
      </view>
      <view v-if="someMissing" class="note cal-note">未匹配或手动修改的工步请先按库重算。缺少孔径时请附图重新编程。就近取值的孔工序需先添加对应孔径的规则，再按库重算。</view>
    </view>
    <view v-else>
      <view class="cal-comparison">
        <view class="label">整批未税报价 · {{quote.part.quantity}} 件</view>
        <view class="cal-costs">
          <view>
            <view class="caption">校准前</view>
            <view class="cal-money">¥{{money(quote.cost.total)}}</view>
            <view>加工 {{digits(quote.time.totalMin)}} 分钟</view>
          </view>
          <view>
            <view class="caption">校准后</view>
            <view class="cal-money cal-blue">¥{{money(result.quote.cost.total)}}</view>
            <view>加工 {{digits(result.quote.time.totalMin)}} 分钟</view>
          </view>
        </view>
        <view class="cal-delta">整批变化 {{change(result.quote.cost.total - quote.cost.total,true)}} · {{change(result.quote.time.totalMin - quote.time.totalMin,false)}}</view>
      </view>
      <view class="note cal-alert" v-for="(warning,i) in result.warnings" :key="i">{{warning}}</view>
      <view v-if="result.programming" class="cal-program-group">
        <view class="row between cal-group-title">
          <text class="strong">编程工时 · 整批一次（分钟）</text>
          <text class="cal-deviation" :class="{slow:result.programming.deviationPct > 0}">{{difference(result.programming.deviationPct)}}</text>
        </view>
        <view class="cal-meta">{{programScope(result.programming)}}</view>
        <view class="cal-stats">
          <view><view class="caption">原预估</view>{{digits(result.programming.estimated,4)}}</view>
          <view><view class="caption">本次实测</view>{{digits(result.programming.actual,4)}}</view>
          <view><view class="caption">校准后</view>{{digits(result.programming.adjusted,4)}}</view>
        </view>
        <view class="cal-meta">累计 {{result.programming.samples}} 批 · 编程校准系数 × {{digits(result.programming.factor,4)}}</view>
      </view>
      <view v-if="result.auxiliary.length">
        <view class="strong">辅助工时 · {{result.auxiliary.length}} 项</view>
        <view class="caption cal-sub">{{input.pieces}} 件合计，装夹调机按整批计算。{{result.groups.length ? '' : '切削进给保持不变。'}}</view>
        <view v-for="(group,i) in result.auxiliary" :key="i" class="cal-aux-group" :class="'cal-aux-'+group.kind">
          <view class="row between cal-group-title">
            <text class="strong">{{group.name}} · {{group.unit}}</text>
            <text class="cal-deviation" :class="{ slow:group.deviationPct > 0 }">{{difference(group.deviationPct)}}</text>
          </view>
          <view class="cal-meta" v-if="group.operationName">{{group.operationName}} · Ø{{group.diameterMm}} · 第 {{stepNumbers(group.indices)}} 步</view>
          <view class="cal-stats">
            <view><view class="caption">原预估</view>{{digits(group.estimated,4)}}</view>
            <view><view class="caption">本次实测</view>{{digits(group.actual,4)}}</view>
            <view><view class="caption">校准后</view>{{digits(group.adjusted,4)}}</view>
          </view>
          <view class="cal-meta">累计 {{group.samples}} 条实测</view>
        </view>
      </view>
      <view v-if="result.groups.length" :class="{'gap-top':result.auxiliary.length}">
        <view class="strong">净切削工时 · {{result.groups.length}} 条规则</view>
        <view class="caption cal-sub">{{input.pieces}} 件合计 · 单位为分钟{{input.basis==='total'?' · 已扣除实测换刀和快移时间':''}}</view>
        <view v-for="(group,i) in result.groups" :key="i" class="cal-group">
          <view class="row between cal-group-title">
            <text class="strong">{{group.name}} · Ø{{group.diameterMm}}</text>
            <text class="cal-deviation" :class="{ slow:group.deviationPct > 0 }">{{difference(group.deviationPct)}}</text>
          </view>
          <view class="cal-meta">第 {{stepNumbers(group.indices)}} 步 · 累计 {{group.samples}} 条实测</view>
          <view class="cal-stats">
            <view><view class="caption">原预估</view>{{digits(group.estimatedMin,4)}}</view>
            <view><view class="caption">本次实测</view>{{digits(group.actualMin,4)}}</view>
            <view><view class="caption">校准后</view>{{digits(group.adjustedMin,4)}}</view>
          </view>
          <view class="cal-feed">等效进给 {{digits(group.oldFeedMmMin,3)}} → {{digits(group.newFeedMmMin,3)}} mm/min</view>
        </view>
      </view>
      <view class="note tip cal-note">偏差为实测与原预估之差占原预估的百分比。编程与辅助工时分别累计，只有净切削工时用于校准等效进给。切深和步距保持不变。</view>
    </view>
    <template #actions>
      <view v-if="error" class="error cal-error">{{error}}</view>
      <view v-if="result" class="caption cal-footer">应用后更新本机参数库，并重算当前报价。已保存的报价保持原值。</view>
      <view v-else class="caption cal-footer">已填写 {{filled}} 项 · 预览不会修改参数库</view>
      <view v-if="result" class="button-row">
        <button class="btn line cal-back" @tap="back">返回修改</button>
        <button class="btn primary cal-apply" :disabled="busy" @tap="apply">应用校准并重算</button>
      </view>
      <view v-else class="button-row">
        <button class="btn line" :disabled="busy" @tap="emit('close')">取消</button>
        <button class="btn primary cal-preview" :disabled="busy" @tap="preview">{{busy ? '正在计算…' : '预览校准'}}</button>
      </view>
    </template>
  </Sheet>
</template>

<script setup>
import { computed, inject, ref, shallowRef } from 'vue'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'
import { api } from '../api'
import { digits, money, stepTitle } from '../format'

const props = defineProps({ quote:Object })
const emit = defineEmits(['close','applied'])
const { current, catalog, applyCalibration } = inject('processLibrary')
const materialName = computed(() => catalog.value.materials.find(m => m.id === props.quote.part.material)?.name || props.quote.part.material)
const pieces = ref(1)
const programming = ref('')
const handling = ref('')
const setup = ref('')
const basis = ref('cut')
// 两种分钟口径分别保存，切换时不把工步总时当成净切削时间。
const values = ref(props.quote.toolpath.operations.map(() => ({ cut:'', total:'', toolChangeSec:'', rapidSec:'' })))
const error = ref('')
const busy = ref(false)
const input = shallowRef(null)
const result = shallowRef(null)
const count = computed(() => {
  const n = Number(pieces.value)
  return Number.isInteger(n) && n >= 1 && n <= 10000 ? n : 0
})
const pieceLabel = computed(() => count.value ? count.value + ' 件合计' : '实测件合计')
const rows = computed(() => props.quote.toolpath.operations.map((op,index) => {
  const m = op.match
  const hole = op.geometry?.mode === 'hole'
  const diameter = hole ? op.geometry.diameterMm : m?.diameterMm
  const noHoleSize = op.kind === 'drilling' && !op.geometry
  const reason = noHoleSize ? '缺图纸孔径' : !m ? '需按库重算' : hole && m.mode === 'nearest' ? '缺同径规则' : ''
  return { index, setup:op.setup, title:stepTitle(op), reason,
    tool:diameter && !noHoleSize ? ' · ' + (hole ? '孔' : '') + 'Ø' + diameter : '',
    minutes:basis.value==='cut' ? op.cutMin : op.totalMin,
    toolChangeSec:op.toolChangeSec ?? op.auxSec/2, rapidSec:op.rapidSec ?? op.auxSec/2 }
}))
const someMissing = computed(() => rows.value.some(r => r.reason))
const hasInput = value => String(value ?? '').trim() !== ''
const filled = computed(() => {
  const all = [programming.value,handling.value,setup.value]
  for (const item of values.value) all.push(item[basis.value], item.toolChangeSec, item.rapidSec)
  return all.filter(hasInput).length
})

function programScope(p) {
  return '复杂度' + p.complexityName + ' · ' + p.operationCount + ' 道工序 · ' + p.setups + ' 次装夹 · ' + p.precisionName
}
function estimate(value) {
  return count.value ? digits(value * count.value,4) : '—'
}
function difference(n) {
  if (n == null) return '原预估为零'
  const value = Math.abs(n)
  if (value && value < 0.01) return n > 0 ? '偏慢 <0.01%' : '偏快 <0.01%'
  return (n > 0 ? '+' : '') + digits(n) + '%'
}
function change(n,currency) {
  const sign = n > 0 ? '+' : n < 0 ? '−' : ''
  return sign + (currency ? '¥' + money(Math.abs(n)) : digits(Math.abs(n),3) + ' 分钟')
}
function stepNumbers(indices) {
  return indices.map(i => i + 1).join('、')
}
function back() {
  result.value = null
  error.value = ''
}
function read(value, label, positive = false) {
  if (!hasInput(value)) return undefined
  const text = String(value).trim()
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || !Number.isFinite(Number(text)) || (positive && !Number(text))) {
    throw new Error(label + (positive ? '应大于 0' : '应为非负数'))
  }
  return Number(text)
}
function collect() {
  const body = { pieces:count.value || 1, basis:basis.value, measurements:[] }
  if (hasInput(programming.value)) {
    const minutes = read(programming.value,'实际编程分钟数',true)
    if (minutes < 0.0001 || minutes > 10080 || Number(minutes.toFixed(4)) !== minutes) {
      throw new Error('实际编程时间应为 0.0001 至 10080 分钟，最多保留四位小数')
    }
    body.programmingMin = minutes
  }
  if (hasInput(handling.value)) body.handlingMin = read(handling.value,'装卸分钟数')
  if (hasInput(setup.value)) body.setupMin = read(setup.value,'装夹调机分钟数')
  for (const row of rows.value) {
    if (row.reason) continue
    const item = values.value[row.index]
    const label = '第 ' + (row.index+1) + ' 步'
    const actualMin = read(item[basis.value],label + '实测分钟数',true)
    const toolChangeSec = read(item.toolChangeSec,label + '换刀秒数')
    const rapidSec = read(item.rapidSec,label + '快移秒数')
    if (actualMin === undefined && toolChangeSec === undefined && rapidSec === undefined) continue
    if (basis.value === 'total' && actualMin !== undefined) {
      if (toolChangeSec === undefined || rapidSec === undefined) {
        throw new Error(label + '含辅助的总时需同时填写实测换刀和快移秒数，未耗时填 0')
      }
      if (actualMin * 60 <= toolChangeSec + rapidSec) throw new Error(label + '总时须大于实测换刀和快移时间之和')
    }
    const measurement = { index:row.index }
    if (actualMin !== undefined) measurement.actualMin = actualMin
    if (toolChangeSec !== undefined) measurement.toolChangeSec = toolChangeSec
    if (rapidSec !== undefined) measurement.rapidSec = rapidSec
    body.measurements.push(measurement)
  }
  if (!count.value && (hasInput(pieces.value) || body.measurements.length || body.handlingMin !== undefined)) {
    throw new Error('实测件数应为 1 至 10000 的整数')
  }
  if (!body.measurements.length && body.programmingMin === undefined && body.setupMin === undefined && body.handlingMin === undefined) {
    throw new Error('请至少填写一项实测工时')
  }
  return body
}
async function preview() {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    input.value = collect()
    const { part, toolpath } = props.quote
    const body = { part, toolpath, ...input.value }
    if (current.value) body.library = current.value
    result.value = await api('calibrate', body)
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
function apply() {
  if (busy.value || !result.value) return
  busy.value = true
  error.value = ''
  try {
    applyCalibration(result.value, input.value)
    emit('applied')
  } catch (e) {
    error.value = e.message
    busy.value = false
  }
}
</script>

<style>
.cal-part { margin-bottom: 14px; overflow-wrap: anywhere; }
.cal-pending { pointer-events: none; }
.cal-programming,.cal-program-group { padding-bottom: 14px; margin-bottom: 14px; border-bottom: 1px solid #e3e9f3; }
.cal-program-input { display: grid; grid-template-columns: minmax(0,1.4fr) minmax(0,1fr); align-items: center; gap: 12px; margin-bottom: 6px; }
.cal-settings { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.65fr); gap: 14px; }
.cal-toggle { display: flex; padding: 3px; background: #f0f3f9; border-radius: 9px; height: 43px; }
.cal-toggle button { flex: 1; justify-content: center; border-radius: 7px; font-size: 14px; color: #53617b; }
.cal-toggle .active { color: #2163f4; background: #fff; box-shadow: 0 1px 5px rgba(21,49,105,.1); }
.cal-note.note { font-size: 13px; }
.cal-note.tip { padding: 10px 12px; }
.cal-overheads,.cal-grid { display: grid; gap: 12px; overflow-wrap: anywhere; }
.cal-overheads { grid-template-columns: repeat(2,minmax(0,1fr)); }
.cal-grid { grid-template-columns: repeat(3,minmax(0,1fr)); font-size: 13px; color: #52617c; }
.cal-overheads > view,.cal-grid > view { min-width: 0; }
.cal-heading { padding: 17px 0 9px; border-bottom: 1px solid #dfe6f3; flex-wrap: wrap; gap: 4px; }
.cal-row { padding: 12px 0; border-bottom: 1px solid #edf1f7; }
.cal-label { font-weight: 550; }
.cal-meta { font-size: 12px; color: #687892; margin-top: 3px; overflow-wrap: anywhere; }
.cal-overheads .cal-meta,.cal-grid .cal-meta { margin: 2px 0 6px; }
.cal-row-title { gap: 4px; align-items: baseline; margin-bottom: 8px; overflow-wrap: anywhere; }
.cal-row-title .cal-meta { flex-shrink: 0; }
.cal-skip { color: #9d5a14; }
.cal-comparison { background: #f0f5ff; padding: 14px 16px; border-radius: 11px; margin-bottom: 18px; }
.cal-costs,.cal-stats { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; font-size: 13px; color: #405375; overflow-wrap: anywhere; }
.cal-money { font-weight: 650; font-size: 19px; margin: 1px 0; color: #1b2f52; }
.cal-blue { color: #185aee; }
.cal-delta { margin-top: 10px; padding-top: 9px; border-top: 1px solid #dbe6fc; font-size: 13px; color: #245bcc; overflow-wrap: anywhere; }
.cal-alert { color: #92540a; padding: 10px; background: #fff7e7; margin-bottom: 12px; border-radius: 8px; font-size: 13px; }
.cal-sub { margin: 3px 0 5px; }
.cal-group,.cal-aux-group { padding: 14px 0; border-bottom: 1px solid #e3e9f3; overflow-wrap: anywhere; }
.cal-group-title { gap: 6px; flex-wrap: wrap; }
.cal-deviation { padding: 2px 8px; border-radius: 5px; font-size: 13px; font-weight: 600; color: #147364; background: #e6f6f2; }
.cal-deviation.slow { color: #a75210; background: #fff2e3; }
.cal-stats { grid-template-columns: repeat(3,minmax(0,1fr)); color: #1b2f52; font-size: 15px; font-weight: 550; margin: 10px 0; }
.cal-feed { font-size: 13px; color: #245bcc; }
.cal-footer { margin-bottom: 10px; }
.cal-error.error { margin: 0 0 8px; }
@media(max-width:540px) {
  .cal-toggle { height: 41px; }
  .cal-toggle button { font-size: 13px; }
  .cal-overheads,.cal-grid { gap: 8px; }
  .cal-comparison { padding: 12px; }
  .cal-apply.btn { font-size: 14px; padding: 0 6px; }
}
</style>
