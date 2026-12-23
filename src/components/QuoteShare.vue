<template>
  <Sheet title="分享报价单" :locked="!!busy" @close="emit('close')">
    <view v-if="quote" class="share-panel">
      <view class="share-summary">
        <view class="row between">
          <text>{{source[0]}}</text>
          <text class="share-badge">客户版</text>
        </view>
        <view class="share-name">{{quote.part.name}}</view>
        <view>{{quote.materialName}} · {{size}}</view>
        <view class="share-price row between">
          <view>
            <view>整批报价 · 未税</view>
            <view class="share-total">¥{{money(quote.cost.total)}}</view>
          </view>
          <view class="share-qty">{{quote.part.quantity}} 件<view>¥{{money(quote.cost.unit)}} / 件</view></view>
        </view>
        <view class="share-meta">
          <text>程序版本 {{quote.programVersion}}</text>
          <text>预计 {{digits(quote.time.machineMin)}} 分钟</text>
        </view>
      </view>
      <view class="caption share-private">已隐藏内部单号、成本、费率和刀路明细。</view>
      <view class="fields two share-options">
        <button class="btn line share-image" :disabled="!!busy" @tap="image">
          <UiIcon name="picture" color="#2163f4" :size="17"/>
          <!-- #ifdef H5 -->
          保存报价图片
          <!-- #endif -->
          <!-- #ifdef MP-WEIXIN -->
          预览报价图片
          <!-- #endif -->
        </button>
        <button class="btn line share-copy-text" :disabled="!!busy" @tap="copyText"><UiIcon name="copy" color="#2163f4" :size="16"/>复制客户文本</button>
      </view>

      <view v-if="link" class="share-section">
        <view class="row between share-state">
          <view class="row"><UiIcon name="check" color="#087960" :size="16"/>分享中 · {{stamp(link.expiresAt)}} 到期</view>
          <button v-if="!confirm" class="link share-stop" :disabled="!!busy" @tap="confirm=true">停止分享</button>
        </view>
        <view class="caption">分享编号 {{link.reference}}</view>
        <view v-if="!confirm" class="caption">持有链接的人都能查看，可随时停止分享。</view>
      </view>
    </view>
    <view v-else-if="busy" class="caption">{{busy}}</view>
    <canvas canvas-id="quotePoster" style="position:fixed;left:-2000px;top:0;width:750px;height:1700px;pointer-events:none"/>
    <template #actions>
      <view v-if="error" class="error share-error">{{error}}</view>
      <view v-if="confirm" class="share-alert">停止后原链接和微信卡片将失效，已保存的图片、文字和 PDF 仍会保留。</view>
      <view v-else-if="quote && localOnly && origin" class="share-alert">链接仅本机可用。跨设备发送请用图片或文字。</view>
      <view v-if="busy && quote" class="caption">{{busy}}</view>
      <button v-else-if="!quote && !busy" class="btn line" @tap="load">重新读取</button>
      <view v-else-if="confirm" class="button-row">
        <button class="btn line" @tap="confirm=false">取消</button>
        <button class="btn primary share-confirm" @tap="stop">确认停止</button>
      </view>
      <button v-else-if="quote && !link" class="btn primary share-create" @tap="create"><UiIcon name="share" color="#fff" :size="17"/>生成分享链接</button>
      <view v-else-if="link" class="button-row share-actions">
        <!-- #ifdef MP-WEIXIN -->
        <button class="btn line share-copy-link" :disabled="!origin" @tap="copy(url)">复制链接</button>
        <button class="btn primary" open-type="share" :disabled="localOnly">发给微信好友</button>
        <!-- #endif -->
        <!-- #ifdef H5 -->
        <button class="btn line share-open" :disabled="!origin" @tap="open">查看客户版</button>
        <button class="btn primary share-copy-link" :disabled="!origin" @tap="copy(url)"><UiIcon name="copy" color="#fff" :size="16"/>复制分享链接</button>
        <!-- #endif -->
      </view>
      <!-- #ifdef H5 -->
      <button v-if="canShare && link && !confirm && !busy" class="link centered" @tap="send">通过系统分享</button>
      <!-- #endif -->
    </template>
  </Sheet>
</template>

<script setup>
import { ref, shallowRef, computed, getCurrentInstance, inject, onMounted, onUnmounted } from 'vue'
import Sheet from './Sheet.vue'
import UiIcon from './UiIcon.vue'
import { api, shareOrigin } from '../api'
import { digits, money, stamp } from '../format'
import { labels, makePoster } from '../quotePoster'

const props = defineProps({ orderId: { type:String, required:true } })
const emit = defineEmits(['close'])
const vm = getCurrentInstance().proxy
const setCard = inject('setQuoteShare',()=>{})
const base = 'cam/quotes/'+encodeURIComponent(props.orderId)
const quote = shallowRef(null)
const link = shallowRef(null)
const busy = ref('')
const error = ref('')
const confirm = ref(false)
const source = computed(()=>labels[quote.value.source])
const size = computed(()=>{
  const p = quote.value.part
  return [p.length,p.width,p.height].join(' × ')+' mm'
})
const title = computed(()=>source.value[0]+' · '+quote.value.part.name)
let origin = ''
try { origin = shareOrigin() } catch { /* 域名配置错误时仍允许离线导出和撤销。 */ }
const localOnly = !origin || /^https?:\/\/(localhost|127\.[\d.]+|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(origin)
const url = computed(()=>link.value && origin+'/s/'+link.value.token)
let timer
let disposed = false
function showLink(status) {
  clearTimeout(timer)
  confirm.value = false
  link.value = null
  setCard(null)
  if (!status.active) return
  const remaining = Date.parse(status.expiresAt)-Date.now()
  if (!(remaining>0)) {
    error.value = '分享链接已到期，请重新生成。'
    return
  }
  link.value = status
  if (!localOnly) setCard({token:status.token,expiresAt:status.expiresAt,title:title.value})
  function checkExpiry() {
    const left = Date.parse(status.expiresAt)-Date.now()
    if (left>0) timer = setTimeout(checkExpiry,Math.min(left,86400000))
    else showLink(status)
  }
  timer = setTimeout(checkExpiry,Math.min(remaining,86400000))
}
async function run(message,task) {
  if (busy.value) return
  busy.value = message
  error.value = ''
  try { await task() }
  catch (e) { error.value = e.message || '操作失败，请稍后重试' }
  finally { busy.value = '' }
}
function load() {
  return run('正在读取客户版报价单…',async()=>{
    const [q,status] = await Promise.all([api(base+'/customer'),api(base+'/share')])
    if (disposed) return
    quote.value = q
    showLink(status)
    if (!origin) error.value = '请检查分享域名配置，仍可使用图片或文字。'
  })
}
function create() {
  return run('正在生成分享链接…',async()=>{
    if (!origin) throw new Error('请先配置有效的分享域名')
    const status = await api(base+'/share',{})
    if (!disposed) showLink(status)
  })
}
function stop() {
  return run('正在停止分享…',async()=>{
    const status = await api(base+'/share/revoke',{})
    if (!disposed) showLink(status)
  })
}
onMounted(load)
onUnmounted(()=>{
  disposed = true
  clearTimeout(timer)
  setCard(null)
})

function copy(data) {
  error.value = ''
  uni.setClipboardData({data,fail:()=>{error.value='复制失败，请检查剪贴板权限'}})
}
function copyText() {
  const q = quote.value
  copy([
    title.value,
    q.materialName+' · '+size.value+' · '+q.precisionName+' · '+q.finishName,
    q.part.quantity+' 件 · 参考单价 ¥'+money(q.cost.unit)+' / 件',
    '整批报价 ¥'+money(q.cost.total)+'（人民币未税）',
    '程序 '+q.programId+' · 版本 '+q.programVersion,
    '整批预计机时 '+digits(q.time.machineMin)+' 分钟',
    '开单日期 '+stamp(q.createdAt).slice(0,10),
    source.value[2],
    '按整批金额结算。图纸、程序或数量变更后需重新报价。'
  ].join('\n'))
}
function image() {
  return run('正在生成报价图片…',async()=>{
    const path = await makePoster(quote.value,vm)
    // #ifdef H5
    const a = document.createElement('a')
    a.href = path
    a.download = source.value[0]+'-'+stamp(quote.value.createdAt).slice(0,10)+'.png'
    document.body.appendChild(a)
    a.click()
    a.remove()
    // #endif
    // #ifdef MP-WEIXIN
    uni.previewImage({urls:[path],fail:()=>{error.value='无法预览图片，请重试'}})
    // #endif
  })
}
// #ifdef H5
const canShare = !localOnly && typeof navigator.share==='function'
function open() {
  window.open(url.value,'_blank','noopener,noreferrer')
}
async function send() {
  try { await navigator.share({title:title.value,url:url.value}) }
  catch (e) { if (e.name!=='AbortError') error.value='系统分享失败，请复制链接发送' }
}
// #endif
</script>

<style>
.share-panel { overflow-wrap:anywhere; }
.share-summary { padding:16px 18px; border-radius:14px; background:linear-gradient(115deg,#123775,#2055b4); color:#e1ecff; font-size:13px; }
.share-badge { font-size:12px; color:white; background:rgba(255,255,255,.15); border-radius:5px; padding:2px 9px; }
.share-name { margin:10px 0 2px; font-weight:650; color:white; font-size:18px; }
.share-price { border-top:1px solid rgba(255,255,255,.2); margin:13px 0 6px; padding-top:12px; gap:10px; flex-wrap:wrap; }
.share-total { font-size:26px; color:white; font-weight:700; }
.share-qty { text-align:right; color:white; line-height:1.7; }
.share-meta { display:flex; flex-wrap:wrap; gap:2px 16px; }
.share-meta text { min-width:0; overflow-wrap:anywhere; }
.share-private { margin:10px 0 14px; }
.share-options { gap:10px; }
.share-options .btn { font-size:14px; gap:6px; padding:0 3px; }
.share-section { margin-top:20px; padding-top:17px; border-top:1px solid #e8edf4; }
.share-state { flex-wrap:wrap; gap:4px 8px; margin-bottom:4px; }
.share-state .row { gap:5px; color:#087960; font-size:13px; }
.share-stop { color:#b7412f; }
.share-alert { margin:0 0 12px; border-radius:8px; background:#fff6e5; color:#89521c; padding:9px 11px; font-size:13px; }
.btn.primary.share-confirm { background:#b7412f; }
.share-error { margin:0 0 10px; }
@media(max-width:370px) {
  .share-summary { padding:13px; }
  .share-actions .btn { padding:0 4px; font-size:14px; }
  .share-options .btn { font-size:13px; }
}
</style>
