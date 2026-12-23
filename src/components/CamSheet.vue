<template>
  <QuoteShare v-if="sharing && receipt" :order-id="receipt.id" @close="sharing=false"/>
  <Sheet v-else :key="page" :title="titles[page]" :locked="!!busy" @close="emit('close')">
    <view class="cam-sheet" :class="{'cam-pending':busy}">
      <view v-if="page==='start'">
        <view class="row between cam-wrap">
          <view class="strong">{{quote.part.name}} · {{quote.part.quantity}} 件</view>
          <button class="link cam-history" @tap="open('history')"><UiIcon name="history" color="#2163f4" :size="15"/>已存报价单</button>
        </view>
        <view class="caption">{{sizeText(quote.part)}} · {{quote.part.setups}} 次装夹</view>
        <view class="cam-lead">
          <view class="strong">三轴板件 CAM · 双面去料仿真</view>
          <view class="note">支持矩形或圆角板、通孔、同心台阶孔和上下倒角。核对几何后生成刀位，检查残料、过切与快移碰料。</view>
          <button v-if="ai && (drawingPath || sample)" class="btn primary cam-generate" @tap="recognize">
            <UiIcon name="spark" color="#fff" :size="17"/>千问读取{{drawingPath?'原图':'示例图'}} · 核对几何
          </button>
          <view v-else class="note">{{ai?'请先在首页上传图纸，或手动输入几何。':'千问未配置，可手动输入图纸几何。'}}</view>
          <view class="row between cam-wrap">
            <button v-if="sample" class="link centered cam-replay" @tap="sampleGeometry">载入已核对的示例孔表</button>
            <button class="link centered cam-manual" @tap="manual">手动填写几何</button>
          </view>
        </view>
        <button v-if="quote.toolpath" class="cam-choice cam-current" @tap="fromCurrent">
          <UiIcon name="code" color="#2163f4" :size="21"/>
          <view><view class="strong">当前刀路估算</view><view class="caption">{{quote.toolpath.operations.length}} 道工步 · 沿用当前进给与辅助工时</view></view>
          <UiIcon name="right" :size="16"/>
        </button>
        <button class="cam-choice cam-import" @tap="open('import')">
          <UiIcon name="upload" color="#2163f4" :size="21"/>
          <view><view class="strong">导入 CAM 编程结果</view><view class="caption">选择 JSON 文件或粘贴结构化报告</view></view>
          <UiIcon name="right" :size="16"/>
        </button>
        <button class="cam-choice cam-sample" @tap="fromSample">
          <UiIcon name="file" color="#2163f4" :size="21"/>
          <view><view class="strong">试算示例图 · 教学刀路</view><view class="caption">法兰安装板 120 × 80 × 24 mm · 6061 铝 · 5 孔、2 次装夹，使用默认设备和夹具</view></view>
          <UiIcon name="right" :size="16"/>
        </button>
      </view>
      <view v-else-if="page==='geometry'">
        <view class="row between cam-wrap">
          <view class="caption">{{recognition}} · {{library?'自定义工艺库':'默认工艺库'}}</view>
          <button v-if="sample || drawingPath" class="link cam-original" @tap="showDrawing">查看原图</button>
        </view>
        <CamGeometry :geometry="geometry" :part="quote.part" :busy="!!busy"
          note="请核对孔中心与对称关系，尤其是由视图推断的坐标。仅支持从正面加工的通孔与同心台阶孔。" @confirm="simulate"/>
      </view>
      <view v-else-if="page==='import'">
        <view class="note">导入与当前零件匹配的 CAM 结构化报告，包含程序版本、仿真记录、毛坯和刀路。请勿上传 NC 代码。</view>
        <button class="btn line cam-file" @tap="choose"><UiIcon name="upload" :size="17"/>选择 JSON 文件</button>
        <view class="row between">
          <view class="label">或粘贴 JSON</view>
          <button class="link cam-template" @tap="copyTemplate">复制教学样例格式</button>
        </view>
        <textarea class="cam-json" :maxlength="-1" :value="json" placeholder="在此粘贴 CAM 报告对象" @input="setJson" @blur="setJson"/>
        <view class="caption">文件上限 512 KiB。预览时将报告提交到计算服务，原报价不变。</view>
      </view>
      <view v-else-if="page==='options'">
        <view class="strong">本次报价 · {{quote.part.quantity}} 件</view>
        <view v-if="quote.part.materialRule" class="note tip">材料费已采用实购重量与采购成本，无需再加利用率或损耗。</view>
        <view v-else>
          <view class="fields two cam-fields">
            <view class="field cam-utilization"><view class="label">材料利用率</view><NumBox v-model="draft.utilizationPct" suffix="%" placeholder="自动"/></view>
            <view class="field cam-loss"><view class="label">额外损耗</view><NumBox v-model="draft.extraLoss" suffix="元/批" placeholder="0"/></view>
          </view>
          <view class="note">采购重量按整批毛坯重量除以利用率计算。留空时沿用当前采购损耗率 {{quote.part.lossPct || 0}}%。</view>
        </view>
        <view class="field cam-fields cam-rate">
          <view class="label">编程费率</view>
          <NumBox v-model="draft.programmingRate" suffix="元/h" :placeholder="'沿用机时费率 '+preview.ratePerHour"/>
        </view>
        <view class="note">编程费整批只计一次，按数量分摊。更改只对本次试算生效。</view>
      </view>
      <view v-else-if="page==='history'">
        <view class="row cam-lookup">
          <input class="control" :value="query" @input="setQuery" @blur="setQuery" placeholder="输入 CQ- 开头的完整单号" :maxlength="48" confirm-type="search" @confirm="lookup" />
          <button class="link cam-find" :disabled="!!busy" @tap="lookup">查单</button>
        </view>
        <view class="caption">本机保留最近 20 笔摘要，点选后从服务端读取原始报价单。</view>
        <view v-if="!history.length" class="cam-lead">本机暂无版本报价记录</view>
        <button v-for="row in history" :key="row.id" class="cam-choice cam-record" @tap="readRecord(row.id)">
          <view>
            <view class="row between cam-wrap"><text class="strong">{{row.name}} · {{row.quantity}} 件</text><text class="cam-amount">¥{{money(row.total)}}</text></view>
            <view class="caption">{{sources[row.source]}} · {{row.version}} · {{stamp(row.createdAt)}}</view>
            <view class="caption">{{row.id}}</view>
          </view>
          <UiIcon name="right" :size="15"/>
        </button>
      </view>

      <view v-else-if="result">
        <view class="row between cam-wrap cam-nav">
          <button v-if="page==='preview'" class="link cam-switch" @tap="open('start')"><UiIcon name="stack" color="#2163f4" :size="15"/>切换来源</button>
          <view v-else class="cam-saved row"><UiIcon name="check" color="#087960" :size="15"/>已保存 · {{stamp(result.createdAt)}}</view>
          <button class="link cam-history" @tap="open('history')"><UiIcon name="history" color="#2163f4" :size="15"/>已存报价单</button>
        </view>
        <view v-if="result.id" class="caption cam-id" user-select>单号 {{result.id}}</view>
        <view class="cam-hero">
          <view class="row between cam-wrap"><view class="strong">{{result.part.name}} · {{result.part.quantity}} 件</view><text class="cam-tag">{{sources[result.source]}}</text></view>
          <view class="cam-version">程序 {{result.programId}}<view v-if="result.simulation">版本 {{result.programVersion}}</view><text v-else> · 版本 {{result.programVersion}}</text></view>
          <view class="row between cam-wrap cam-price">
            <view><view>整批未税报价</view><view class="cam-total">¥{{money(result.cost.total)}}</view></view>
            <view><view>参考单价</view><view class="cam-unit">¥{{money(result.cost.unit)}} / 件</view></view>
          </view>
          <view class="fields two cam-stats">
            <view>整批预计机时<view class="strong">{{digits(result.time.machineMin,3)}} min</view></view>
            <view>整批净材料费<view class="strong">¥{{money(result.cost.material)}}</view></view>
          </view>
        </view>
        <view v-if="result.simulation" class="cam-passed">
          <view class="row between cam-wrap">
            <view class="row"><UiIcon name="check" color="#087960" :size="16"/>去料检查通过 · {{result.simulation.segmentCount}} 段</view>
            <button class="link cam-show-simulation" @tap="tab=4">查看仿真</button>
          </view>
          <view>网格 {{result.simulation.gridMm}} mm · 单件去料 {{digits(result.stock.removedCm3,3)}} cm³</view>
        </view>
        <view class="cam-notice">{{notices[result.source]}}</view>
        <view class="cam-tabs">
          <button v-for="(label,i) in result.simulation ? simTabs : tabs" :key="label" :class="{'cam-active':tab===i}" @tap="tab=i">{{label}}</button>
        </view>
        <view v-if="tab===0" class="cam-time">
          <view class="row between cam-wrap"><view class="strong">单件循环</view><text class="cam-amount">{{minutes(result.time.cycleMin)}}</text></view>
          <view v-for="item in cycleItems" :key="item.key" class="line-item"><text>{{item.label}}</text><text>{{item.value}}</text></view>
          <view class="cam-sub strong">整批机时</view>
          <view class="note">单件循环 × {{result.part.quantity}} 件 ＋ 装夹调机{{result.time.firstArticleMin==null?'':' ＋ 首件调试'}}</view>
          <view v-for="item in batchItems" :key="item.key" class="line-item"><text>{{item.label}}</text><text>{{item.value}}</text></view>
          <view class="cam-sub strong">另计工时 · 整批</view>
          <view class="line-item"><text>编程</text><text>{{minutes(result.time.programmingMin)}}</text></view>
          <view v-if="result.time.inspectionMin!=null" class="line-item"><text>质检</text><text>{{minutes(result.time.inspectionMin)}}</text></view>
        </view>
        <view v-else-if="tab===1" class="cam-stock">
          <view class="strong">{{result.materialName}} · {{sizeText(result.part)}}</view>
          <view v-for="item in stockItems" :key="item.key" class="line-item"><text>{{item.label}}</text><text>{{item.value}}</text></view>
          <view class="note cam-sub">{{result.part.materialRule?'使用匹配毛坯的实购记录。':'采购重量 × 材料单价 ＋ 额外损耗，再抵扣废料回收收益。'}}</view>
        </view>
        <view v-else-if="tab===2" class="cam-cost">
          <view class="strong">{{result.machineName}} · ¥{{money(result.ratePerHour)}} / h</view>
          <view class="note">编程费率 ¥{{money(result.programmingRate)}} / h，分摊 ¥{{money(result.cost.programmingPerPiece)}} / 件。</view>
          <view v-for="item in costItems" :key="item.key" class="line-item"><text>{{item.label}}</text><text>{{item.value}}</text></view>
        </view>
        <view v-else-if="tab===4 && result.simulation">
          <CamTrace :part="result.part" :version="result.programFingerprint"/>
          <view class="line-item"><text>快移速度</text><text>{{result.simulation.rapidMmMin}} mm/min</text></view>
          <view class="row between cam-wrap">
            <button v-if="page==='preview'" class="link cam-edit-geometry" @tap="editGeometry">重新核对几何</button>
            <!-- #ifdef H5 -->
            <button class="link cam-export" @tap="downloadPath">导出刀位与仿真 JSON</button>
            <!-- #endif -->
          </view>
        </view>
        <view v-else class="cam-tools">
          <view class="strong">刀具清单 · {{result.tools.length}} 把</view>
          <view v-for="(tool,i) in result.tools" :key="i" class="cam-tool">
            <view>{{tool.toolNumber || ''}} {{tool.toolName || tool.toolType}} {{tool.diameterMm ? 'Ø'+tool.diameterMm+' mm' : ''}}{{tool.estimated?'（估算刀径）':''}}</view>
            <view class="caption">工步 {{tool.operationNumbers.join('、')}}</view>
          </view>
          <view class="cam-sub strong">单件刀路 · {{result.operations.length}} 道工步</view>
          <view v-for="(op,i) in result.operations" :key="i" class="cam-tool">
            <view>{{i+1}}. {{op.title}} · 装夹 {{op.setup}}</view>
            <view class="caption">{{pathDetail(op)}}切削 {{minutes(op.cutMin)}}</view>
          </view>
        </view>
        <view class="cam-meta">
          <view>{{result.materialName}} · {{result.precisionName}} · {{result.finishName}}</view>
          <view v-if="result.machineId">机床编号 {{result.machineId}}</view>
          <view v-if="result.simulationId">{{result.source==='sample'?'样例记录':'仿真记录'}} {{result.simulationId}}</view>
          <view user-select>程序指纹 {{result.programFingerprint}}</view>
        </view>
        <view v-for="(warning,i) in result.warnings" :key="i" class="note cam-warning">{{warning}}</view>
      </view>
    </view>
    <template #actions>
      <view v-if="error" class="error cam-error">{{error}}</view>
      <view v-if="busy" class="caption cam-loading">{{busy}}</view>
      <view v-else-if="page==='start'" class="button-row cam-actions">
        <button v-if="preview" class="btn line" @tap="open('preview')">返回预览</button>
        <button class="btn line cam-program" @tap="emit('program')"><UiIcon name="spark" color="#2163f4" :size="17"/>千问工艺草稿</button>
      </view>
      <view v-else-if="page==='geometry'" class="row between cam-speed">
        <button class="link" @tap="open('start')">返回</button>
        <text>机床快移</text><NumBox v-model="rapid" suffix="mm/min"/>
      </view>
      <view v-else-if="page==='preview'" class="button-row cam-actions">
        <button class="btn line cam-options" @tap="editOptions">计价设置</button>
        <button class="btn primary cam-save" @tap="save(false)">生成{{documentNames[result.source]}}</button>
      </view>
      <view v-else-if="page==='receipt'" class="cam-actions">
        <view class="button-row">
          <button class="btn line cam-return" @tap="open(cameFrom)">返回</button>
          <button class="btn primary cam-share" @tap="sharing=true"><UiIcon name="share" color="#fff" :size="17"/>分享报价单</button>
        </view>
        <view class="row cam-internal">
          <button class="link cam-copy" @tap="copyReceipt">复制内部记录</button>
          <!-- #ifdef H5 -->
          <button class="link cam-print" @tap="printReceipt">打印内部留档 / PDF</button>
          <!-- #endif -->
        </view>
      </view>
      <view v-else class="button-row cam-actions">
        <button class="btn line" @tap="back">返回</button>
        <button v-if="page==='import'" class="btn primary cam-preview" @tap="fromJson">核算并预览</button>
        <button v-if="page==='options'" class="btn primary cam-reprice" @tap="reprice">重新核算</button>
      </view>
      <button v-if="page==='preview' && !busy" class="link centered cam-save-share" @tap="save(true)"><UiIcon name="share" color="#2163f4" :size="15"/>生成并分享{{documentNames[result.source]}}</button>
    </template>
  </Sheet>
</template>

<script setup>
import { computed, inject, provide, onMounted, ref, shallowRef } from 'vue'
import { api, readSampleImage } from '../api'
import { chooseCamFile } from '../camFile'
import { digits, money, stamp } from '../format'
import QuoteShare from './QuoteShare.vue'
import CamGeometry from './CamGeometry.vue'
import CamTrace from './CamTrace.vue'
import example from '../../docs/simulation-source.json'
import Sheet from './Sheet.vue'
import NumBox from './NumBox.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({ quote: Object, historyOnly: Boolean, sample:Boolean, drawingPath:String, ai:Boolean })
const emit = defineEmits(['close','program'])
const titles = { start:'编程结果与报价', geometry:'核对板件几何', import:'导入 CAM 报告', preview:'机时与报价预览', options:'计价设置', history:'已存报价单', receipt:'版本报价单' }
const tabs = ['工时','材料','费用','刀路']
const simTabs = [...tabs,'仿真']
const sources = { estimate:'刀路估算', sample:'教学样例', cam:'CAM 导入', simulated:'板件 CAM 仿真' }
const documentNames = { estimate:'估算单', sample:'试算单', cam:'报价单', simulated:'报价单' }
const notices = {
  simulated:'仅仿真刀具与毛坯。未验证刀柄、夹具和整机干涉，刀位仅供评审，禁止直接上机。',
  estimate:'当前刀路仅供估算，未经 CAM 仿真。',
  sample:'教学样例仅供试算，未经真实 CAM 仿真。',
  cam:'外部仿真报告由用户导入，系统未核验。报价单不代表 NC 放行。'
}
const sharing = ref(false)
const historyKey = 'xisuan.cam.history.v1'
const page = ref(props.historyOnly ? 'history' : 'start')
const query = ref('')
const cameFrom = ref('preview')
const tab = ref(0)
const error = ref('')
const busy = ref('')
const json = ref('')
const history = shallowRef([])
const preview = shallowRef(null)
const receipt = shallowRef(null)
const result = computed(() => page.value === 'receipt' ? receipt.value : preview.value)
provide('camSimulation',()=>result.value?.simulation)
const {current:library}=inject('processLibrary')
const getDrawing=inject('drawing')
const geometry=shallowRef(null)
const recognition=ref('')
const rapid=ref('12000')
const draft = ref({})
// 预览与出单使用同一份输入。修改设置或更换来源失败时，保留上一份完整预览。
let payload

function sizeText(p) { return [p.length,p.width,p.height].join(' × ')+' mm' }
function minutes(n) { return n == null ? '未单列' : digits(n,3)+' min' }
function currency(n) { return '¥'+money(n) }
function pathDetail(op) {
  return op.lengthMm != null && op.feedMmMin != null ?
    digits(op.lengthMm,3)+' mm ÷ '+digits(op.feedMmMin,3)+' mm/min · ' : ''
}
function rows(values, labels, format) {
  return Object.entries(labels).map(([key,label]) => ({ key, label, value:format(values[key]) }))
}
const cycleItems = computed(() => {
  const t = result.value.time
  return rows(t, {
    roughingMin:'粗加工', finishingMin:'精加工', drillingMin:'孔加工', toolChangeMin:'换刀',
    rapidMin:'空行程 / 快移',
    handlingMin:t.clampingMin==null ? '装卸与装夹合计' : '装卸', clampingMin:'装夹', flipMin:'翻面'
  },minutes)
})
const batchItems = computed(() => rows(result.value.time, {
  setupMin:'装夹调机', firstArticleMin:'首件调试', machineMin:'预计总机时'
},minutes))
const stockItems = computed(() => {
  const {stock:s, cost} = result.value
  return [
    ['毛坯尺寸',sizeText(s)], ['单件毛坯',digits(s.weightKg,5)+' kg'],
    ['单件成品',digits(s.netWeightKg,5)+' kg'], ['单件去除体积',digits(s.removedCm3,3)+' cm³'],
    ['材料利用率',s.utilizationPct == null ? '按实购' : digits(s.utilizationPct,4)+'%'],
    ['整批采购重量',digits(s.purchaseWeightKg,5)+' kg'], ['材料单价',digits(s.pricePerKg,4)+' 元/kg'],
    ['整批额外损耗',currency(s.extraLoss ?? 0)], ['抵扣前材料费',currency(s.grossMaterial)],
    ['废料回收抵扣',currency(s.recovery ?? 0)], ['整批净材料费',currency(cost.material)]
  ].map(([label,value])=>({key:label,label,value}))
})
const costItems = computed(() => {
  const {cost,part} = result.value
  return rows(cost,{
    material:'净材料费', machining:'机时费', programming:'编程费', fixture:'工装夹具',
    inspection:'质检', finish:'表面处理', wear:'刀具损耗', scrap:'报废', rework:'返工',
    packaging:'包装', freight:'运费', subtotal:'成本合计', markup:'加价 '+part.markupPct+'%', total:'整批未税报价'
  }, n=>n==null ? null : currency(n)).filter(item=>item.value!==null)
})

function open(next) {
  page.value = next
  error.value = ''
  tab.value = 0
}
function back() {
  if (props.historyOnly) return emit('close')
  open(page.value==='import' || !preview.value ? 'start' : 'preview')
}
async function run(message, action) {
  if (busy.value) return
  error.value = ''
  busy.value = message
  try { await action() }
  catch (e) { error.value = e.message || '操作失败，请重试' }
  finally { busy.value = '' }
}
async function calculate(next) {
  const response = await api('cam/preview', next)
  payload = next
  preview.value = response
  open('preview')
}
function fromCurrent() {
  const {part,toolpath} = props.quote
  return run('正在核算当前刀路…',()=>calculate({part,toolpath,options:{}}))
}
function showDrawing() {
  uni.previewImage({urls:[props.drawingPath || '/static/sample.png']})
}
// 示例图只复用校对过的尺寸，不携带刀位、机时或价格。上传图纸时隐藏此入口。
function sampleGeometry() {
  if (!props.sample || props.drawingPath) return
  recognition.value='示例图已核对孔表'
  geometry.value=example.features.geometry
  open('geometry')
}
function manual() {
  const p=props.quote.part
  if (p.setups!==2) { error.value='双面板件 CAM 需正、反两次装夹，请先核对装夹次数'; return }
  recognition.value='手动核对'
  geometry.value={cornerRadiusMm:0,chamferMm:0,holes:Array.from({length:p.holes},()=>({
    x:'',y:'',levels:[{diameterMm:'',depthMm:p.height}]
  }))}
  open('geometry')
}
function recognize() {
  return run('千问正在核对图纸轮廓、孔位和各级深度…',async()=>{
    const image=props.sample ? await readSampleImage() : getDrawing()
    if (!image) throw new Error('请重新上传图纸')
    const data=await api('cam/geometry',{part:props.quote.part,image})
    geometry.value=data.geometry
    recognition.value='千问识图'
    open('geometry')
  })
}
function editGeometry() {
  geometry.value=preview.value.simulation.geometry
  rapid.value=String(preview.value.simulation.rapidMmMin)
  open('geometry')
}
function simulate(features) {
  return run('正在生成刀位、仿真去料并核算报价…',async()=>{
    const simulation={geometry:features,confirmed:true,rapidMmMin:rapid.value}
    if (library.value) simulation.library=library.value
    const options=payload?.simulation ? payload.options : {}
    await calculate({part:props.quote.part,simulation,options})
  })
}
// #ifdef H5
function downloadPath() {
  const {programId,programVersion,programFingerprint,simulationId,simulation,stock,part}=result.value
  const file={programId,programVersion,programFingerprint,simulationId,units:'mm',
    frame:'成品面左下角，Z 向外为正，第二装夹绕 X 翻面。圆心为绝对 XY。仅供评审，禁止直接上机。',
    part:{length:part.length,width:part.width,height:part.height,allowance:part.allowance,material:part.material},
    stockSizeMm:[stock.length,stock.width,stock.height],simulation}
  const href=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=href
  a.download=programVersion+'-CAM.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(href),2000)
}
// #endif
function fromSample() {
  return run('正在核算示例图…',async()=>{
    const cam = await api('cam/sample')
    await calculate({part:props.quote.part,cam,options:{}})
  })
}
function setJson(e) {
  if (typeof e.detail.value === 'string') json.value = e.detail.value
}
async function choose() {
  error.value = ''
  try {
    const text = await chooseCamFile()
    if (text !== null && page.value==='import' && !busy.value) json.value = text
  } catch (e) { error.value = e.message }
}
function fromJson() {
  return run('正在检查报告并核算…',async()=>{
    let cam
    try { cam = JSON.parse(json.value.trim()) }
    catch { throw new Error('JSON 格式有误，请检查完整的报告文本') }
    if (!cam || typeof cam !== 'object' || Array.isArray(cam)) throw new Error('请提供单个 CAM 报告对象')
    await calculate({part:props.quote.part,cam,options:{}})
  })
}
function editOptions() {
  draft.value = {...payload.options}
  open('options')
}
function reprice() {
  return run('正在更新报价…',async()=>{
    const options = {}
    function read(key,label,min,max,places) {
      const raw = String(draft.value[key] ?? '').trim()
      if (!raw) return
      const num = Number(raw)
      if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || num<min || num>max || (raw.split('.')[1] || '').length>places) {
        throw new Error(label+'应在 '+min+' 至 '+max+' 之间，最多保留 '+places+' 位小数')
      }
      options[key] = num
    }
    if (!payload.part.materialRule) {
      read('utilizationPct','材料利用率',0.01,100,4)
      read('extraLoss','额外损耗',0,1e9,2)
    }
    read('programmingRate','编程费率',0,10000,2)
    await calculate({...payload,options})
  })
}

function save(andShare = false) {
  return run('正在保存版本报价单…',async()=>{
    const q = await api('cam/quote',{...payload,previewId:preview.value.previewId})
    receipt.value = q
    cameFrom.value = 'preview'
    open('receipt')
    sharing.value = andShare
    const row = {id:q.id,createdAt:q.createdAt,source:q.source,version:q.programVersion,
      name:q.part.name,quantity:q.part.quantity,total:q.cost.total}
    history.value = [row,...history.value.filter(r=>r.id!==q.id)].slice(0,20)
    try { uni.setStorageSync(historyKey, history.value) }
    catch { error.value = '服务端已出单，本机摘要未写入。请复制报价单留存。' }
  })
}
// H5 连续粘贴会节流 input，失焦或键盘确认时以最后的文本为准。
function setQuery(e) {
  if (typeof e?.detail?.value === 'string') query.value = e.detail.value
}
function lookup(e) {
  setQuery(e)
  const id = query.value.trim().toUpperCase()
  if (!/^CQ-[A-F0-9]{24}$/.test(id)) { error.value='请输入 CQ- 开头的完整单号'; return }
  return readRecord(id)
}
function readRecord(id) {
  return run('正在读取原始报价单…',async()=>{
    receipt.value = await api('cam/quotes/'+encodeURIComponent(id))
    cameFrom.value = 'history'
    open('receipt')
  })
}
function copy(data) {
  uni.setClipboardData({ data, fail:()=>{error.value='复制失败，请检查剪贴板权限'} })
}
function copyTemplate() {
  return run('正在获取样例…',async()=>copy(JSON.stringify(await api('cam/sample'),null,2)))
}
function copyReceipt() {
  const q = receipt.value
  const p = q.part
  copy([
    'CNC 加工'+documentNames[q.source]+' · '+p.name,
    '单号 '+q.id+' · '+stamp(q.createdAt),
    sources[q.source]+' · 程序 '+q.programId+' · 版本 '+q.programVersion,
    '程序指纹 '+q.programFingerprint,
    q.materialName+' · '+sizeText(p)+' · '+q.precisionName+' · '+q.finishName,
    '毛坯 '+sizeText(q.stock)+' · '+q.machineName+' · 整批预计机时 '+minutes(q.time.machineMin),
    p.quantity+' 件 · 参考单价 '+currency(q.cost.unit)+' / 件',
    '整批未税报价 '+currency(q.cost.total),
    notices[q.source]
  ].join('\n'))
}
// #ifdef H5
function printReceipt() {
  const id = encodeURIComponent(receipt.value.id)
  if (!window.open('/api/cam/quotes/'+id+'/print','_blank')) error.value = '打印窗口未打开，请允许浏览器弹窗'
}
// #endif
onMounted(()=>{
  try {
    const rows = uni.getStorageSync(historyKey)
    if (Array.isArray(rows)) history.value = rows.filter(r=>r?.id && Number.isFinite(r.total)).slice(0,20)
  } catch { error.value = '无法读取本机历史记录' }
  if (!props.historyOnly && props.quote.toolpath) fromCurrent()
})
</script>

<style>
.cam-internal { justify-content:space-evenly; margin:8px 0 -4px; }
.cam-internal .link { color:#5e738e; font-size:13px; }
.cam-save-share { margin-top:9px; }
.cam-lookup { margin-bottom:14px; gap:14px; }
.cam-lookup .control { min-width:0; flex:1; font-size:13px; }
.cam-sheet,.cam-error { overflow-wrap: anywhere; word-break: break-word; }
.cam-sheet .note { font-size: 13px; }
.cam-pending { pointer-events: none; }
.cam-wrap { flex-wrap: wrap; gap: 4px 10px; }
.cam-nav { margin-bottom: 8px; }
.cam-lead { margin: 14px 0 4px; border-radius: 11px; background: #eff5ff; padding: 13px 15px; color: #1b50ac; }
.cam-lead .note { margin-top: 4px; color: #486189; }
.cam-generate { margin-top:12px; }
.cam-speed { gap:9px; color:#536787; font-size:13px; white-space:nowrap; }
.cam-speed .link { margin-right:auto; }
.cam-speed .num-field { width:146px; height:36px; padding:0 8px; }
.cam-passed { background:#eaf7f3; color:#0a6d57; padding:8px 12px; border-radius:9px; margin-top:10px; font-size:13px; }
.cam-passed .row { gap:4px; font-weight:600; }
.cam-passed .link { color:#087960; }
.cam-choice { width: 100%; gap: 12px; border-bottom: 1px solid #e8eef8; padding: 15px 0; }
.cam-choice > view { flex: 1; min-width: 0; }
.cam-choice .caption { margin-top: 4px; line-height: 1.5; }
.cam-file { margin: 14px 0; }
.cam-json { box-sizing: border-box; display: block; width: 100%; height: 170px; border: 1px solid #d9e2f1; border-radius: 9px; padding: 10px; margin: 5px 0 9px; background: #f7f9fc; color: #19315a; font: 13px/1.6 monospace; }
.cam-fields { margin: 15px 0 8px; }
.cam-saved { color: #087960; gap: 4px; font-size: 12px; }
.cam-id { margin: 0 0 8px; }
.cam-hero { background: #eef4ff; padding: 14px 16px; color: #44618e; border: 1px solid #dfe9fc; border-radius: 12px; font-size: 13px; }
.cam-hero .strong { color: #173768; }
.cam-tag { color: #1957c3; background: #dce9ff; padding: 3px 7px; font-size: 12px; border-radius: 6px; }
.cam-version { margin-top: 3px; }
.cam-price { margin: 15px 0 10px; align-items: baseline; }
.cam-price > view { min-width: 0; }
.cam-total { color: #1559de; font-size: 26px; font-weight: 700; line-height: 1.35; }
.cam-unit { padding-top: 5px; color: #173768; font-size: 15px; font-weight: 600; }
.cam-stats { border-top: 1px solid #d6e3fa; padding-top: 10px; }
.cam-stats .strong { margin-top: 2px; font-size: 16px; }
.cam-notice { color: #865316; margin-top: 8px; font-size: 12px; }
.cam-tabs { display: flex; gap: 3px; background: #f2f5fa; padding: 4px; margin: 14px 0; border-radius: 9px; }
.cam-tabs button { flex: 1; min-height: 32px; justify-content: center; border-radius: 7px; color: #5b6d8a; }
.cam-tabs .cam-active { color: #195fef; background: #fff; font-weight: 600; box-shadow: 0 1px 4px rgba(25,47,93,.10); }
.cam-amount { color: #185aea; font-size: 15px; font-weight: 600; }
.cam-sheet .line-item { padding: 7px 0; }
.cam-sub { margin-top: 13px; }
.cam-tool { border-bottom: 1px solid #e8eef8; padding: 8px 0; }
.cam-meta { margin-top: 15px; background: #f5f7fb; padding: 10px 12px; border-radius: 8px; font-size: 12px; color: #5c7093; line-height: 1.7; }
.cam-warning.note { font-size: 12px; margin-top: 6px; }
.cam-error { margin: 0 0 9px; }
.cam-loading { text-align: center; padding: 12px 0; }
.cam-actions .cam-return { flex: .7; }
@media(max-width: 420px) {
  .cam-actions { gap: 6px; }
  .cam-actions .btn { font-size: 14px; padding: 0 4px; }
  .cam-hero { padding: 12px; font-size: 12px; }
  .cam-stats .strong,.cam-unit { font-size: 14px; }
  .cam-total { font-size: 22px; }
  .cam-choice { gap: 8px; }
}
</style>
