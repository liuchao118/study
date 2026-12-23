<template>
  <Sheet :title="recognized ? '核对识图结果' : sampleMode ? '示例图纸' : '上传图纸'" :locked="waiting || reading" @close="close">
    <view v-if="sampleMode">
      <image src="/static/sample.png" class="drawing" mode="widthFix" @tap="preview('/static/sample.png')" />
      <view class="note">法兰安装板 · 6061 铝合金 · 10 件。点击图纸可放大。载入示例会替换当前参数，保留你的费率设置。</view>
      <view v-if="ai" class="note">载入后打开「AI 工艺编程」，可勾选发送示例图，让千问按图拆分台阶孔。</view>
    </view>
    <view v-else>
      <image v-if="path" class="drawing" :src="path" mode="widthFix" @tap="preview(path)" />
      <button v-else class="drop" @tap="choose">
        <UiIcon name="upload" color="#2362ee" :size="30" />
        <view class="subheading">选择零件图纸</view>
        <view class="note">JPG、PNG 或 WebP，最大 5 MiB</view>
      </button>
      <view v-if="recognized">
        <view class="note tip">请对照原图核实以下数据。应用后会替换当前零件，未识别的尺寸和去除率需手填。</view>
        <view class="line-item" v-for="item in extracted" :key="item.key">
          <text>{{ item.label }}</text><text>{{ item.value }}</text>
        </view>
        <view v-for="(note,i) in recognized.notes" :key="i" class="note">· {{ note }}</view>
        <view class="note">缺省采用 1 件、0 孔、2 次装夹、标准精度和无表面处理，请按实际情况修改。</view>
      </view>
      <view v-else-if="ai" class="note tip">点击识别后，图纸将通过后端发送给阿里云百炼千问。请确认有权提交该图纸。识别后可以核对再填入。</view>
      <view v-else class="note tip">当前为本地试算模式。后端尚未配置千问密钥，你可以选图后对照手动录入，也可以直接载入示例。</view>
      <view v-if="err" class="error">{{ err }}</view>
    </view>
    <template #actions>
      <button v-if="sampleMode" class="btn primary" @tap="$emit('sample')">载入示例参数</button>
      <view v-else-if="reading || waiting" class="note">{{ reading ? '正在读取图纸…' : '千问正在分析图纸，请稍候…' }}</view>
      <view v-else class="button-row">
        <button v-if="path" class="btn line" @tap="choose">重新选择</button>
        <button v-else class="btn line" @tap="$emit('sample')">载入示例</button>
        <button v-if="recognized" class="btn primary" @tap="accept">确认填入</button>
        <button v-else-if="!path" class="btn primary" @tap="choose">选择图片</button>
        <button v-else-if="ai" class="btn primary" @tap="recognize">千问识别</button>
        <button v-else class="btn primary" @tap="accept">对照录入</button>
      </view>
      <button v-if="path && ai && !recognized && !waiting && !reading" class="link centered" @tap="accept">跳过识别，手动录入</button>
    </template>
  </Sheet>
</template>
<script setup>
import { computed, inject, ref } from 'vue'
import { chooseDrawing, releaseDrawing, api } from '../api'
import { labels } from '../format'
import Sheet from './Sheet.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({ ai: Boolean, catalog: Object, sampleMode: Boolean })
const emit = defineEmits(['close', 'sample'])
const acceptDrawing = inject('acceptDrawing')
const path = ref('')
const waiting = ref(false)
const reading = ref(false)
const recognized = ref(null)
const err = ref('')
let drawing = null

const extracted = computed(() => {
  const groups = { material: 'materials', precision: 'precisions', finish: 'finishes' }
  return Object.entries(recognized.value?.fields || {}).map(([key, raw]) => {
    const value = groups[key] ? props.catalog[groups[key]].find(i => i.id === raw)?.name : raw
    return { key, value, label: labels[key] }
  })
})
function preview(url) { uni.previewImage({ urls: [url] }) }
function close() { releaseDrawing(path.value); emit('close') }
async function choose() {
  if (reading.value || waiting.value) return
  err.value = ''
  try {
    const next = await chooseDrawing(() => { reading.value = true })
    if (!next) return
    releaseDrawing(path.value)
    drawing = next
    path.value = next.path
    recognized.value = null
  } catch (e) { err.value = e.message } finally { reading.value = false }
}
function accept() { acceptDrawing({ drawing, fields: recognized.value?.fields || {} }) }
async function recognize() {
  if (reading.value || waiting.value) return
  err.value = ''
  waiting.value = true
  try { recognized.value = await api('analyze', { image: drawing.image }) }
  catch (e) { err.value = e.message } finally { waiting.value = false }
}
</script>
<style>
.drawing { display: block; width: 100%; margin-bottom: 12px; border-radius: 8px; }
.drop { display: flex; flex-direction: column; align-items: center; width: 100%; background: #f6f9ff; border: 1px dashed #b4caff; border-radius: 12px; gap: 9px; padding: 32px 8px; }
</style>
