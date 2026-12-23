<template>
  <LibrarySheet v-if="libraryOpen" @close="libraryOpen=false" @matched="matched"/>
  <CalibrationSheet v-else-if="measuring" :quote="quote" @close="measuring=false" @applied="applied"/>
  <Sheet v-else :key="mode" :title="mode==='edit' ? '校准刀路参数' : 'AI 工艺编程'" :locked="busy" @close="$emit('close')">
    <view class="part-info">{{ quote.part.name }} · {{ quote.part.length }} × {{ quote.part.width }} × {{ quote.part.height }} mm · {{quote.part.quantity}} 件</view>
    <button v-if="(mode==='intro' && ai) || mode==='timing'" class="program-library row" :disabled="busy" @tap="libraryOpen=true">
      <UiIcon name="tools" :size="17" color="#2163f4"/>
      <text>工艺参数库</text>
      <view class="spacer"/>
      <text class="caption">{{library?'本机自定义':'系统默认'}}{{mode==='timing' && quote.toolpath ? ' · 可重新匹配' : ''}}</text>
      <UiIcon name="right" :size="15"/>
    </button>
    <view v-if="mode==='intro'">
      <view v-if="ai">
        <view class="program-flow">
          <view v-for="(item, i) in flow" :key="i" class="operation">
            <view class="op-no">{{i+1}}</view>
            <view><view class="strong">{{item.title}}</view><view class="note">{{item.detail}}</view></view>
          </view>
        </view>
        <view v-if="attached || sample" class="line-item" :class="{ 'sample-toggle':sample }">
          <text>{{sample?'同时将示例图发送给千问':'同时将原图发送给千问'}}</text>
          <switch color="#2163f4" :checked="include" @change="include=$event.detail.value" :disabled="busy" />
        </view>
        <view class="note tip">只发送加工参数和选中的图纸，费率与金额留在后端。刀路和进给用于预算，请按 CAM 数据校准。程序草稿禁止直接上机。</view>
      </view>
      <view v-else class="note tip">后端未配置千问密钥。本地工艺模板仅供查看。请导入 CAM 编程结果，或配置千问后生成刀路再报价。</view>
    </view>
    <PathEditor v-else-if="mode==='edit'" :rows="rows" :height="quote.part.height" :allowance="quote.part.allowance" :repair="!!previous.timingIssue" @add="addStep" @remove="removeStep" />
    <view v-else-if="previous">
      <view v-if="previous.timingIssue" class="issue">
        <view class="strong">刀路待补全</view>
        <view>{{previous.timingIssue}}。请补齐工步后再核算报价。</view>
      </view>
      <view v-if="priced" class="result-info">
        <view class="caption">刀路报价 · 整批未税</view>
        <view class="program-total">¥{{money(quote.cost.total)}}</view>
        <view class="program-math">整批加工 {{digits(quote.time.totalMin,2)}} 分钟 · 加工费 ¥{{money(quote.cost.machining)}} · 单价 ¥{{money(quote.cost.unit)}}</view>
      </view>
      <view class="program-tabs" v-if="priced && previous.code">
        <button :class="{selected:mode==='timing'}" @tap="mode='timing'">工时明细</button>
        <button :class="{selected:mode==='draft'}" @tap="mode='draft'">工序与草稿</button>
      </view>
      <view v-if="mode==='timing' && priced">
        <button class="measure-entry row" @tap="measuring=true">
          <UiIcon name="timer" color="#146e65" :size="18"/>
          <text>录入实际工时</text><view class="spacer"/>
          <text class="measure-hint">编程、切削与辅助</text><UiIcon name="right" color="#146e65" :size="15"/>
        </button>
        <view v-if="quote.programming" class="program-estimate">
          <view class="row between">
            <text class="strong">整批编程 · 计一次</text>
            <text class="strong">{{digits(quote.time.programmingMin,4)}} 分钟</text>
          </view>
          <view class="caption">复杂度{{quote.programming.complexityName}} · {{quote.programming.operationCount}} 道工序 · {{quote.programming.setups}} 次装夹 · {{quote.programming.precisionName}}精度</view>
          <view class="caption" v-if="quote.programming.samples">基准 {{digits(quote.programming.baseMin,4)}} 分钟 × {{digits(quote.programming.factor,4)}} · 已校准 {{quote.programming.samples}} 批</view>
        </view>
        <PathSummary :quote="quote"/>
        <view class="note tip">每件另计装卸 {{digits(quote.time.handlingMin,3)}} 分钟，单件节拍 {{digits(quote.time.cycleMin,3)}} 分钟。整批另计<text v-if="!quote.programming">编程 {{digits(quote.time.programmingMin)}} 分钟、</text>装夹调机 {{digits(quote.time.setupMin)}} 分钟。</view>
        <view class="note" v-if="previous.source==='saved'">已载入历史报价的单件刀路。程序和图纸未随报价保存。</view>
        <view v-else-if="previous.warnings && previous.warnings.length>1" class="program-cautions">
          <view class="strong">千问原始说明与待核项</view>
          <view class="note">实际计时以工时明细为准。孔表中的底孔、台阶和沉孔分别计时。</view>
          <view class="note" v-for="(warning,i) in previous.warnings.slice(1)" :key="i">· {{warning}}</view>
        </view>
      </view>
      <view v-if="mode==='draft'">
        <view class="note tip">{{ previous.source === 'qwen' ? '通义千问生成' : '本地规则模板' }} · {{ previous.warnings[0] }}</view>
        <view class="note tip" v-if="previous.calibrated">这里展示千问原始工序。参数库匹配与人工校准的结果请查看工时明细。</view>
        <view class="operation" v-for="(op,i) in previous.operations" :key="i">
          <view class="op-no">{{i + 1}}</view>
          <view><view class="strong">{{op.title}}</view><view class="note">{{op.detail}}</view></view>
        </view>
        <view class="subheading">伪 NC 草稿</view>
        <text class="program" selectable>{{previous.code}}</text>
        <view v-for="(item,i) in previous.warnings.slice(1)" :key="i" class="note">· {{item}}</view>
      </view>
    </view>
    <template #actions>
      <view v-if="err" class="error program-error">{{err}}</view>
      <view class="button-row" v-if="mode==='intro'">
        <button v-if="previous" class="btn line" @tap="back" :disabled="busy">返回</button>
        <button class="btn primary" @tap="generate" :disabled="busy">{{busy?'正在生成工序…':ai?'使用千问生成并报价':'预览工艺模板'}}</button>
      </view>
      <view v-else-if="mode==='edit'" class="button-row">
        <button class="btn line" @tap="back" :disabled="busy">取消</button>
        <button class="btn primary" @tap="saveEdits" :disabled="busy">{{busy?'正在重算…':'更新报价'}}</button>
      </view>
      <view v-else-if="previous && (priced || previous.timingIssue)">
        <view v-if="priced" class="button-row">
          <button class="btn line" :disabled="busy" @tap="edit">校准参数</button>
          <button class="btn primary" :disabled="busy" @tap="$emit('priced')">查看报价</button>
        </view>
        <button v-else class="btn primary" :disabled="busy" @tap="edit">补全工步</button>
        <button v-if="priced" class="link centered" :disabled="busy" @tap="emit('versions')">核算工时与材料，生成版本报价单</button>
        <button v-if="ai" class="link centered" :disabled="busy" @tap="mode='intro';err='';include=false">重新生成工序</button>
      </view>
      <button v-else class="btn primary" @tap="$emit('close')">完成</button>
    </template>
  </Sheet>
</template>
<script setup>
import { computed, inject, ref } from 'vue'
import Sheet from './Sheet.vue'
import PathSummary from './PathSummary.vue'
import PathEditor from './PathEditor.vue'
import LibrarySheet from './LibrarySheet.vue'
import CalibrationSheet from './CalibrationSheet.vue'
import UiIcon from './UiIcon.vue'
import { api, readSampleImage } from '../api'
import { digits, money, stepTitle } from '../format'

const props = defineProps({ ai: Boolean, quote: Object, attached: Boolean, sample: Boolean, previous: Object, forCam: Boolean })
const emit = defineEmits(['close','priced','versions'])
const getDrawing = inject('drawing')
const applyProgram = inject('applyProgram')
const { current: library } = inject('processLibrary')
const libraryOpen = ref(false)
const measuring = ref(false)
const include = ref(false)
const busy = ref(false)
const err = ref('')
const priced = computed(() => !!(props.quote.toolpath?.operations?.length && props.quote.time && props.quote.cost))
const mode = ref(props.previous?.timingIssue ? 'draft' : props.forCam || !props.previous ? 'intro' : priced.value ? 'timing' : 'draft')
const rows = ref([])
const flow = [
  { title:'千问编排工序', detail:'按材料、工序和刀径从参数库匹配切深、步距和进给。附图后，台阶孔分级计时，上下边倒角分别计算。' },
  { title:'按刀路计算工时', detail:'单步切削分钟数 = 刀路长度 ÷ 等效进给。再计入快移、换刀、装卸、编程与调机时间。' },
  { title:'核算材料并报价', detail:'刀路完整后，按毛坯重量和采购单价核算材料费，汇总整批报价。修改批量或费率可直接重算。' }
]

function back() { mode.value = props.previous.toolpath ? 'timing' : 'draft'; err.value = '' }
function matched() { libraryOpen.value = false; mode.value = 'timing'; err.value = '' }
function applied() {
  measuring.value = false
  err.value = ''
  uni.showToast({title:'已校准并更新报价',icon:'none'})
}
async function run(action) {
  if (busy.value) return
  busy.value = true
  err.value = ''
  try { await action() } catch (e) { err.value = e.message } finally { busy.value = false }
}
function generate() {
  return run(async () => {
    const payload = { part: props.quote.part }
    if (library.value) payload.library = library.value
    if (include.value) payload.image = props.sample ? await readSampleImage() : getDrawing()
    const {quote, ...draft} = await api('program', payload)
    if (!quote?.toolpath && props.previous?.toolpath) {
      throw new Error((draft.timingIssue || '未生成有效刀路') + '。已保留原报价，请重试。')
    }
    applyProgram(draft, quote)
    if (props.forCam && quote?.toolpath) return emit('versions')
    mode.value = quote?.toolpath ? 'timing' : 'draft'
  })
}
function edit() {
  // 校准稿不能共享报价快照中的几何参数，取消或校验失败时保持原值。
  rows.value = (props.previous.toolpath?.operations || props.previous.operations).map(row =>
    row.geometry ? { ...row, geometry:{ ...row.geometry }, manual:false } : { ...row })
  err.value = ''
  mode.value = 'edit'
}
function addStep() {
  if (rows.value.length < 40) rows.value.push({added:true, title:'', basis:'', setup:'', kind:'', lengthMm:'', feedMmMin:'', toolChangeSec:'', rapidSec:''})
}
function removeStep(i) { if (rows.value[i]?.added) rows.value.splice(i,1) }
// 仅发送可编辑的几何参数。复算时由后端重新推导各层圈数和周长。
function geometryInputs(g) {
  if (g.mode === 'profile') {
    const { mode, radiusMm, finishAllowanceMm, toolDiameterMm, stepdownMm, stepoverMm } = g
    return { mode, radiusMm, finishAllowanceMm, toolDiameterMm, stepdownMm, stepoverMm }
  }
  if (g.mode === 'chamfer') {
    const { mode, edge, radiusMm, chamferMm, edgeLengthMm } = g
    const inputs = { mode, edge, radiusMm, chamferMm }
    if (edgeLengthMm != null && String(edgeLengthMm).trim() !== '') inputs.edgeLengthMm = edgeLengthMm
    return inputs
  }
  const { passes, passesPerLayer, passLengthMm, fromDiameterMm, ...inputs } = g
  if (inputs.method !== 'boring') delete inputs.radialStepMm
  if (inputs.through) inputs.depthMm = props.quote.part.height
  return inputs
}
// 输入组件返回字符串。等值的数字和未编辑的几何字段仍沿用原来的匹配记录。
function differs(before, after, keys = Object.keys({ ...before, ...after })) {
  return keys.some(key =>
    typeof before[key] === 'number' ? Number(after[key]) !== before[key] : after[key] !== before[key])
}
function saveEdits() {
  return run(async () => {
    const { timingIssue, spec, ...draft } = props.previous
    const original = draft.toolpath?.operations || draft.operations
    const operations = rows.value.map((row, i) => {
      if (row.toolChangeSec != null) {
        row = {...row,auxSec:Math.round((Number(row.toolChangeSec)+Number(row.rapidSec))*1e6)/1e6}
      }
      const { manual, geometry, match, ...next } = row
      const source = original[i]
      const changed = source && differs(source, row, ['title','kind','setup','feedMmMin','auxSec','toolChangeSec','rapidSec'])
      if (geometry && !manual) {
        const { title, setup, kind, feedMmMin, auxSec } = row
        const step = { title, setup, kind, feedMmMin, auxSec, geometry:geometryInputs(geometry) }
        if (row.toolChangeSec != null) Object.assign(step,{toolChangeSec:row.toolChangeSec,rapidSec:row.rapidSec})
        if (match && !changed && !differs(geometryInputs(source.geometry), step.geometry)) step.match = match
        return step
      }
      if (manual) return { ...next, title:stepTitle(row), basis:'已按单件累计刀路长度手动校准。' }
      if (!source) return next
      if (row.basis === source.basis && Number(row.lengthMm) !== Number(source.lengthMm)) {
        next.basis = '已人工校准单件累计刀路长度。'
      } else if (changed && row.basis && row.basis === source.basis && !row.basis.startsWith('已人工校准')) {
        next.basis = Array.from('已人工校准，原依据为 ' + row.basis).slice(0,300).join('')
      } else if (match && !changed && row.basis === source.basis) {
        next.match = match
      }
      return next
    })
    const toolpath = { operations, spec: draft.toolpath?.spec || spec }
    if (draft.toolpath?.overhead) toolpath.overhead = draft.toolpath.overhead
    const updated = await api('quote', { ...props.quote.part, toolpath, programmingRules:library.value?.programming || [] })
    applyProgram({ ...draft, calibrated:true }, updated)
    if (props.forCam && updated.toolpath) return emit('versions')
    mode.value = 'timing'
  })
}
</script>
<style>
.part-info { color: #647694; font-size: 13px; margin-bottom: 12px; overflow-wrap: anywhere; }
.program-library { gap: 6px; border: 1px solid #dee8fa; color: #2163f4; border-radius: 9px; width: 100%; padding: 10px; margin: 0 0 12px; font-size: 14px; }
.measure-entry { width: 100%; padding: 11px; margin: 0 0 16px; gap: 6px; font-size: 14px; color: #146e65; font-weight: 600; border-radius: 9px; background: #eaf8f5; }
.measure-hint { font-size: 12px; font-weight: 400; }
.program-estimate { margin: 0 0 14px; padding: 0 0 12px; border-bottom: 1px solid #e3e9f3; font-size: 14px; }
.program-estimate .caption { margin-top: 5px; line-height: 1.6; }
.program-flow { margin-top: 20px; }
.operation { display: flex; align-items: flex-start; gap: 12px; padding-bottom: 16px; overflow-wrap: anywhere; }
.op-no { background: #eaf1ff; color: #2163f4; font-weight: 600; display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 26px; height: 26px; border-radius: 7px; }
.program { font: 12px/1.85 Menlo, Consolas, monospace; display: block; color: #d1eaff; background: #152546; padding: 16px; border-radius: 10px; white-space: pre-wrap; word-break: break-all; margin: 12px 0; }
.issue { padding: 12px; color: #955317; background: #fff7e8; line-height: 1.7; border-radius: 9px; }
.result-info { margin: 8px 0 16px; padding: 14px; border-radius: 12px; background: linear-gradient(120deg,#eef6ff,#eff2ff); }
.program-total { font-size: 26px; font-weight: 700; color: #1257e7; overflow-wrap: anywhere; }
.program-math { font-size: 13px; color: #374e77; line-height: 1.7; }
.program-tabs { display:flex; border-bottom:1px solid #e5ecf8; margin:0 0 17px; gap:25px; }
.program-tabs button { color:#6f7c96; font-weight:600; padding:0 2px 10px; border-bottom:2px solid transparent; }
.program-tabs .selected { color:#205df3; border-color:#205df3; }
.program-error { margin: 0 0 12px; }
.program-cautions { padding-top: 8px; }
</style>
