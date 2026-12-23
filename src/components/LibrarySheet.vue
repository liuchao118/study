<template>
  <CalibrationLog v-if="historyOpen" @close="historyOpen=false" @reverted="reverted"/>
  <Sheet v-else :key="draft?'editor':'rules'" :title="draft ? (original ? '编辑规则' : '新增规则') : '工艺参数库'"
    :locked="busy" @close="dismiss">
    <view v-if="!operation" class="note">{{busy ? '正在读取工艺参数…' : '未能读取工艺参数'}}</view>
    <view v-else-if="draft">
      <view class="row between rule-heading">
        <view class="strong">{{materials[materialIndex].name}} · {{operation.name}}</view>
        <button v-if="original && group.length>1" class="minor rule-remove" @tap="remove">
          <UiIcon name="trash" :size="15" color="#c54733"/>删除
        </button>
      </view>
      <view class="fields two">
        <view v-for="field in fields" :key="field.key" class="field" :class="'rule-'+field.key">
          <view class="label">{{field.name}} <text class="label-unit">{{field.unit}}</text></view>
          <NumBox :model-value="draft[field.key]" @update:model-value="draft[field.key]=$event"/>
        </view>
      </view>
      <view v-if="!isHole" class="row between rule-choice">
        <view>
          <view class="strong">固定使用此刀径</view>
          <view v-if="preferred && (!original || !original.preferred)" class="caption">开启后替换已固定的 Ø{{preferred.diameterMm}} mm 刀具</view>
          <view v-else class="caption">仅对当前材料和工序生效</view>
        </view>
        <switch class="rule-preferred" color="#2163f4" :checked="draft.preferred===true" @change="togglePreferred"/>
      </view>
      <view class="note tip">
        <view v-if="original && (original.calibration || original.auxCalibration)">更换{{diameterLabel}}会重置本条规则的全部实测累计值。单独修改换刀或快移秒数只重置该项。</view>
        <view v-if="!original && group.length">初始值取自 Ø{{group[0].diameterMm}} mm 规则，请按实际刀具调整。</view>
        <view v-if="original && group.length===1">每种材料的各道工序至少保留一条规则。</view>
        <view>换刀和快移分别按单件每道工步计秒。没有分项记录时，原辅助时间各按一半预估。装卸及装夹调机另计。</view>
      </view>
    </view>
    <view v-else class="library-list">
      <view class="row between library-status">
        <text>{{dirty?'有未保存的修改':current?'本机自定义':'系统默认'}} · 刀具规则 {{rules.length}} 条</text>
        <button class="minor library-reset" :disabled="busy || (!current && !dirty)" @tap="restore">
          <UiIcon name="reset" :size="15"/>恢复默认
        </button>
      </view>
      <button v-if="calibrations.length && !dirty" class="cal-log-entry row" @tap="historyOpen=true">
        <UiIcon name="history" color="#146e65" :size="17"/>
        实测校准记录 · {{calibrations.length}} 次<view class="spacer"/><UiIcon name="right" color="#146e65" :size="15"/>
      </button>
      <view class="fields two">
        <view class="field">
          <view class="label">加工材料</view>
          <picker class="library-material" :range="materials" range-key="name" :value="materialIndex"
            :disabled="busy" @change="materialIndex=Number($event.detail.value);error=''">
            <view class="control row between">{{materials[materialIndex].name}}<UiIcon name="down" :size="15"/></view>
          </picker>
        </view>
        <view class="field">
          <view class="label">加工工序</view>
          <picker class="library-operation" :range="operations" range-key="name" :value="operationIndex"
            :disabled="busy" @change="operationIndex=Number($event.detail.value);error=''">
            <view class="control row between">{{operation.name}}<UiIcon name="down" :size="15"/></view>
          </picker>
        </view>
      </view>
      <view class="note tip library-guide">
        {{selectionHint}}
        <text v-if="!preferred">同径优先，无同径时就近匹配，等距取较小值。</text>
      </view>
      <view class="row between rule-toolbar">
        <view class="strong">{{diameterLabel}}规则 · {{group.length}} 条</view>
        <button class="link rule-add" :disabled="busy" @tap="edit()"><UiIcon name="plus" :size="16" color="#2163f4"/>新增{{diameterLabel}}</button>
      </view>
      <button v-for="rule in group" :key="rule.diameterMm" class="rule-edit row" :disabled="busy" @tap="edit(rule)"
        :aria-label="'编辑 Ø'+rule.diameterMm+' mm 规则'">
        <view class="rule-info">
          <view class="row between">
            <view class="row">
              <text class="strong">Ø{{rule.diameterMm}} mm</text>
              <text v-if="rule.preferred" class="rule-fixed">已固定</text>
            </view>
            <text class="rule-feed">进给 {{digits(rule.feedMmMin,3)}} mm/min</text>
          </view>
          <view class="rule-cuts">
            <text v-if="rule.stepdownMm!=null">切深 {{rule.stepdownMm}} mm</text>
            <text v-if="rule.stepoverMm!=null">步距 {{rule.stepoverMm}} mm</text>
            <text v-if="rule.finishAllowanceMm!=null">精留量 {{rule.finishAllowanceMm}} mm</text>
            <text class="rule-change">换刀 {{splitAux(rule).toolChangeSec}} s</text>
            <text class="rule-rapid">快移 {{splitAux(rule).rapidSec}} s</text>
            <text v-if="rule.calibration" class="rule-samples">进给实测 · {{rule.calibration.samples}} 条</text>
            <text v-if="rule.auxCalibration && rule.auxCalibration.toolChange" class="rule-samples">换刀实测 · {{rule.auxCalibration.toolChange.samples}} 条</text>
            <text v-if="rule.auxCalibration && rule.auxCalibration.rapid" class="rule-samples">快移实测 · {{rule.auxCalibration.rapid.samples}} 条</text>
          </view>
        </view>
        <UiIcon name="right" :size="16" color="#8092ad"/>
      </button>
      <view v-if="materialOverheads.length" class="rule-overheads">
        <view class="strong">装卸与装夹调机</view>
        <view class="note">同一材料、装夹次数和精度共用校准系数。装卸按件计，装夹调机按批计。</view>
        <view class="overhead-row" v-for="row in materialOverheads" :key="row.setups+'-'+row.precision">
          <view>{{row.setups}} 次装夹 · {{precisionName(row.precision)}}</view>
          <view v-if="row.handling" class="rule-samples">装卸 × {{digits(row.handling.actualMin / row.handling.baseMin,4)}} · {{row.handling.samples}} 条实测</view>
          <view v-if="row.setup" class="rule-samples">装夹调机 × {{digits(row.setup.actualMin / row.setup.baseMin,4)}} · {{row.setup.samples}} 条实测</view>
        </view>
      </view>
      <view v-if="programming.length" class="rule-programming">
        <view class="strong">编程工时 · {{programming.length}} 条</view>
        <view class="note">每批只计一次。复杂度、工序数、装夹次数和精度都相同时，各材料共用同一编程系数。</view>
        <view class="programming-row" v-for="row in programming" :key="row.complexity+'-'+row.operationCount+'-'+row.setups+'-'+row.precision">
          <view>{{complexityNames[row.complexity]}} · {{row.operationCount}} 道工序 · {{row.setups}} 次装夹 · {{precisionName(row.precision)}}</view>
          <view class="rule-samples">编程 × {{digits(row.actualMin / row.baseMin,4)}} · 累计 {{row.samples}} 批</view>
          <view class="caption">累计基准 {{digits(row.baseMin,4)}} 分钟 · 实测 {{digits(row.actualMin,4)}} 分钟</view>
        </view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error library-error">{{error}}</view>
      <button v-if="!operation && !busy" class="btn primary" @tap="load">重新读取</button>
      <view v-else-if="draft" class="button-row">
        <button class="btn line" @tap="cancelEdit">取消</button>
        <button class="btn primary rule-apply" @tap="apply">暂存规则</button>
      </view>
      <view v-else-if="operation">
        <view class="caption library-note" v-if="dirty">保存后用于本机新编程，已有刀路与报价保持原值。</view>
        <view class="caption library-note" v-else-if="canRematch">重新匹配会替换当前刀路的切削参数，含人工校准值。历史记录保持原值，无需调用千问。</view>
        <view class="caption library-note" v-else>新生成的刀路将使用更新后的参数，已保存的报价保持原值。</view>
        <view class="button-row">
          <button class="btn line" :disabled="busy" @tap="dismiss">{{dirty?'取消':'完成'}}</button>
          <button v-if="dirty" class="btn primary library-save" :disabled="busy" @tap="saveRules">{{busy?'保存中…':'保存参数库'}}</button>
          <button v-else-if="canRematch" class="btn primary library-rematch" :disabled="busy" @tap="reprice">{{busy?'正在重算…':'按库重算当前报价'}}</button>
        </view>
      </view>
    </template>
  </Sheet>
</template>
<script setup>
import { computed, inject, ref, shallowRef } from 'vue'
import { api } from '../api'
import { digits } from '../format'
import CalibrationLog from './CalibrationLog.vue'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const emit = defineEmits(['close', 'matched'])
const { current, save, rematch, catalog, material, canRematch, calibrations } = inject('processLibrary')
const historyOpen = ref(false)
const materials = catalog.value.materials
const materialIndex = ref(Math.max(0, materials.findIndex(item => item.id === material.value?.id)))
const operationIndex = ref(0)
const operations = ref([])
const operation = computed(() => operations.value[operationIndex.value])
const defaults = shallowRef([])
const saved = computed(() => current.value?.rules || defaults.value)
// 规则集合按次替换。编辑、删除和恢复默认都只改变工作副本，保存前不影响报价。
const rules = shallowRef([])
const resetting = ref(false)
const overheads = computed(() => resetting.value ? [] : current.value?.overheads || [])
const materialOverheads = computed(() => overheads.value.filter(row => row.material === materials[materialIndex.value].id))
const programming = computed(() => resetting.value ? [] : current.value?.programming || [])
const complexityNames = { simple:'简单', medium:'中等', complex:'复杂' }
function precisionName(id) { return catalog.value.precisions.find(p => p.id === id)?.name || id }
const dirty = computed(() => rules.value !== saved.value)
const draft = ref(null)
const original = ref(null)
const busy = ref(false)
const error = ref('')
let limits
const group = computed(() => rules.value.filter(row =>
  row.material === materials[materialIndex.value].id && row.operation === operation.value.id
).sort((a,b) => a.diameterMm - b.diameterMm))
const isHole = computed(() => ['drill','bore','counterbore'].includes(operation.value.id))
const diameterLabel = computed(() => isHole.value ? '孔径' : '刀径')
const preferred = computed(() => !isHole.value && group.value.find(rule => rule.preferred === true))
const selectionHint = computed(() => {
  const id = operation.value.id
  if (preferred.value) return '该材料与工序固定使用 Ø' + preferred.value.diameterMm + ' mm 刀具。关闭固定后恢复自动匹配。'
  if (isHole.value) return '按本级孔径选参数，图纸孔径保持原值。'
  if (id.startsWith('face')) return '面铣目标刀径取成品短边的一半。'
  if (id.startsWith('profile')) return '外轮廓目标刀径取成品高度的一半。'
  return id === 'chamfer' ? '倒角目标刀径为 Ø10 mm。' : '通用铣削目标刀径为 Ø12 mm。'
})
const auxNames = { toolChangeSec:'换刀时间', rapidSec:'快移时间' }
const fields = computed(() => ['diameterMm', ...operation.value.fields.filter(key => key !== 'auxSec'), ...Object.keys(auxNames)].map(key => ({
  key, name:key === 'diameterMm' ? diameterLabel.value : auxNames[key] || limits[key].name,
  unit:key === 'feedMmMin' ? 'mm/min' : auxNames[key] ? 's' : 'mm'
})))
function splitAux(rule) {
  const total = Math.round(rule.auxSec * 1e6)
  const change = Math.round(total / 2)
  return { toolChangeSec:rule.toolChangeSec ?? change / 1e6, rapidSec:rule.rapidSec ?? (total - change) / 1e6 }
}

async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = e.message } finally { busy.value = false }
}
function load() {
  return run(async () => {
    const data = await api('process-library')
    limits = data.limits
    defaults.value = data.rules
    rules.value = saved.value
    operations.value = data.operations
  })
}
load()
function edit(row) {
  original.value = row || null
  draft.value = row ? { ...row } : { ...group.value[0], diameterMm:'' }
  Object.assign(draft.value,splitAux(draft.value))
  if (!row) {
    delete draft.value.calibration
    delete draft.value.auxCalibration
  }
  if (!row || isHole.value) delete draft.value.preferred
  error.value = ''
}
function togglePreferred(event) {
  if (event.detail.value && !isHole.value) draft.value.preferred = true
  else delete draft.value.preferred
}
function cancelEdit() { draft.value = null; error.value = '' }
function apply() {
  const row = { material:materials[materialIndex.value].id, operation:operation.value.id }
  for (const { key, name } of fields.value) {
    const raw = String(draft.value[key] ?? '').trim()
    const { min, max } = limits[key] || limits.auxSec
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || Number(raw) < min || Number(raw) > max) {
      error.value = name + '应在 ' + min + ' 至 ' + max + ' 之间'
      return
    }
    if (/\.\d{7}/.test(raw)) { error.value = name + '最多保留六位小数'; return }
    row[key] = Number(raw)
  }
  if (group.value.some(item => item.diameterMm === row.diameterMm && item.diameterMm !== original.value?.diameterMm)) {
    error.value = '该材料和工序已存在相同' + diameterLabel.value + '的规则'
    return
  }
  if (row.stepoverMm > row.diameterMm) { error.value = '步距不能超过刀径'; return }
  if (row.operation === 'bore' && row.stepoverMm > row.diameterMm / 2) { error.value = '镗削径向步距不能超过孔半径'; return }
  if (!isHole.value && draft.value.preferred === true) row.preferred = true
  row.auxSec = Math.round((row.toolChangeSec + row.rapidSec) * 1e6) / 1e6
  if (row.auxSec > limits.auxSec.max) { error.value = '换刀与快移合计不能超过 ' + limits.auxSec.max + ' 秒'; return }
  const prior = original.value
  if (prior?.diameterMm === row.diameterMm) {
    if (prior.calibration && fields.value.every(({key}) => auxNames[key] || row[key] === prior[key])) {
      row.calibration = prior.calibration
    }
    const stats = {}
    for (const kind of ['toolChange','rapid']) {
      if (prior.auxCalibration?.[kind] && row[kind+'Sec'] === prior[kind+'Sec']) stats[kind] = prior.auxCalibration[kind]
    }
    if (Object.keys(stats).length) row.auxCalibration = stats
  }
  // 旧版规则没有分项时，未编辑辅助秒数不改变原始格式和版本号。
  const source = prior || group.value[0]
  const before = splitAux(source)
  if (source.toolChangeSec == null && row.toolChangeSec === before.toolChangeSec && row.rapidSec === before.rapidSec) {
    delete row.toolChangeSec
    delete row.rapidSec
  }
  const next = rules.value.map(item => {
    if (!row.preferred || item.material !== row.material || item.operation !== row.operation || !item.preferred) return item
    const { preferred, ...automatic } = item
    return automatic
  })
  if (original.value) next.splice(indexOfOriginal(), 1, row)
  else next.push(row)
  rules.value = next
  cancelEdit()
}
function indexOfOriginal() {
  const { material, operation, diameterMm } = original.value
  return rules.value.findIndex(r => r.material === material && r.operation === operation && r.diameterMm === diameterMm)
}
function remove() {
  if (group.value.length <= 1) return
  uni.showModal({
    title:'删除当前规则？', content:materials[materialIndex.value].name + ' · ' + operation.value.name + ' · Ø' + original.value.diameterMm + ' mm',
    confirmText:'删除', confirmColor:'#c54733',
    success: result => {
      if (!result.confirm) return
      const next = rules.value.slice()
      next.splice(indexOfOriginal(), 1)
      rules.value = next
      cancelEdit()
    }
  })
}
function restore() {
  uni.showModal({
    title:'恢复全部默认规则？', content:'将重置编程、所有工序、装卸和装夹调机的参数与实测累计值，保留校准记录。点击「保存参数库」后在本机生效。',
    confirmText:'恢复',
    success: result => {
      if (!result.confirm) return
      rules.value = defaults.value
      resetting.value = true
      error.value = ''
    }
  })
}
function reverted() {
  historyOpen.value = false
  resetting.value = false
  rules.value = saved.value
}
function dismiss() {
  if (draft.value) return cancelEdit()
  if (!dirty.value) return emit('close')
  uni.showModal({
    title:'放弃修改？', content:'暂存的规则尚未保存，退出后将丢失本次修改。', confirmText:'放弃',
    success: result => { if (result.confirm) emit('close') }
  })
}
function saveRules() {
  return run(async () => {
    const body = { rules:rules.value }
    if (overheads.value.length) body.overheads = overheads.value
    if (programming.value.length) body.programming = programming.value
    const data = await api('process-library', body)
    const useDefault = !data.overheads?.length && !data.programming?.length && JSON.stringify(data.rules) === JSON.stringify(defaults.value)
    const library = { rules:data.rules }
    if (data.overheads?.length) library.overheads = data.overheads
    if (data.programming?.length) library.programming = data.programming
    if (!save(useDefault ? null : library)) return
    resetting.value = false
    rules.value = saved.value
    uni.showToast({ title:useDefault ? '已恢复默认参数' : '已保存参数库', icon:'none' })
    if (!canRematch.value) emit('close')
  })
}
function reprice() {
  return run(async () => {
    await rematch()
    emit('matched')
    uni.showToast({ title:'已按参数库更新报价', icon:'none' })
  })
}
</script>
<style>
.library-status { margin-bottom: 12px; font-size: 13px; color: #61718d; }
.cal-log-entry { width: 100%; padding: 10px; margin: 0 0 14px; gap: 6px; background: #eaf8f5; border-radius: 9px; color: #146e65; font-size: 14px; }
.rule-samples { color: #146e65; }
.rule-overheads,.rule-programming { margin: 16px 0 4px; font-size: 14px; }
.rule-overheads .note,.rule-programming .note { font-size: 13px; margin: 6px 0; }
.overhead-row,.programming-row { padding: 9px 0; border-top: 1px solid #e9eff7; line-height: 1.7; }
.overhead-row .rule-samples,.programming-row .rule-samples { font-size: 13px; }
.library-guide.note { font-size: 13px; padding: 9px 12px; }
.rule-heading { margin-bottom: 18px; }
.rule-remove { color: #c54733; }
.rule-choice { margin-top: 17px; gap: 10px; }
.rule-choice .caption { margin-top: 3px; }
.rule-preferred { flex-shrink: 0; }
.rule-fixed { background: #e6f7f2; border-radius: 5px; padding: 2px 6px; font-size: 12px; color: #146e65; }
.rule-toolbar { border-bottom: 1px solid #e9eff7; padding-bottom: 6px; }
.rule-edit { width: 100%; gap: 12px; padding: 13px 0; border-bottom: 1px solid #e9eff7; }
.rule-info { min-width: 0; flex: 1; }
.rule-info .row { flex-wrap: wrap; gap: 3px 8px; }
.rule-feed { font-size: 13px; color: #245bcc; }
.rule-cuts { display: flex; flex-wrap: wrap; gap: 3px 13px; font-weight: 400; color: #61718d; margin-top: 5px; font-size: 13px; }
.library-note,.library-error { margin: 0 0 10px; }
@media (max-width: 380px) {
  .rule-edit { gap: 6px; }
  .rule-feed,.rule-cuts { font-size: 12px; }
  .rule-cuts { gap: 3px 8px; }
  .library-rematch { font-size: 14px; padding: 0 7px; }
}
@media (hover:hover) {
  .rule-edit:hover { background: #f7faff; }
}
</style>
