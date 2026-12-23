<template>
  <view class="shared-page" :style="{ paddingTop: statusTop + 'px' }">
    <view class="shared-brand row">
      <image src="/static/brand.svg" class="shared-logo" mode="aspectFit" />
      <text>铣算 CNC</text>
    </view>
    <view v-if="record" class="shared-paper">
      <view class="row between shared-heading">
        <view class="shared-title">{{source.title}}</view>
        <view class="shared-source" :class="{'shared-demo':record.source === 'sample' || record.source === 'estimate'}">{{source.label}}</view>
      </view>
      <view class="caption">开单时间 {{stamp(record.createdAt)}}</view>
      <view class="shared-summary">
        <view>整批报价 · 人民币未税</view>
        <view class="shared-total">¥{{money(record.cost.total)}}</view>
        <view class="shared-units">
          <view>加工数量<view class="strong">{{record.part.quantity}} 件</view></view>
          <view>参考单价<view class="strong">¥{{money(record.cost.unit)}} / 件</view></view>
        </view>
      </view>
      <view class="shared-part">{{record.part.name}}</view>
      <view class="line-item"><text>材料</text><text>{{record.materialName}}</text></view>
      <view class="line-item"><text>成品尺寸</text><text>{{record.part.length}} × {{record.part.width}} × {{record.part.height}} mm</text></view>
      <view class="line-item"><text>加工精度</text><text>{{record.precisionName}}</text></view>
      <view class="line-item"><text>表面处理</text><text>{{record.finishName}}</text></view>
      <view class="shared-part">报价依据</view>
      <view class="line-item"><text>程序编号</text><text>{{record.programId}}</text></view>
      <view class="line-item"><text>程序版本</text><text>{{record.programVersion}}</text></view>
      <view class="line-item"><text>整批预计机时</text><text>{{digits(record.time.machineMin)}} 分钟</text></view>
      <view class="shared-note">{{source.note}} 按整批金额结算。若图纸、程序或数量变更，请联系报价方重新核算。</view>
      <view class="shared-meta">分享编号 <text user-select>{{record.id}}</text></view>
      <view class="shared-meta">链接有效至 {{stamp(record.expiresAt)}}</view>
    </view>
    <view v-else class="shared-paper shared-status">
      <UiIcon :name="state==='loading' ? 'timer' : 'file'" color="#2163f4" :size="36"/>
      <view class="subheading">{{messages[state]}}</view>
      <view v-if="state==='expired'" class="note">链接可能已过期、已撤销或不完整。请联系报价方重新分享。</view>
      <button v-if="state==='error'" class="btn line" @tap="refresh">重新加载</button>
    </view>
  </view>
</template>

<script setup>
import {computed, ref, shallowRef} from 'vue'
import {onLoad, onShow, onHide, onUnload} from '@dcloudio/uni-app'
import {api} from '../../api'
import {digits, money, stamp} from '../../format'
import UiIcon from '../../components/UiIcon.vue'

const sources = {
  simulated: {title:'CNC 加工报价单',label:'板件 CAM 仿真',note:'按双面去料仿真报价，未验证整机、夹具与刀柄干涉。'},
  cam: {title:'CNC 加工报价单',label:'CAM 导入',note:'报价依据为导入的 CAM 报告，外部仿真尚未核验。'},
  estimate: {title:'刀路估算单',label:'刀路估算',note:'本单按规划刀路估算，尚未通过 CAM 仿真核验。'},
  sample: {title:'样例试算单',label:'教学样例',note:'本单仅用于演示报价流程。'}
}
const messages = {loading:'正在读取报价单…',expired:'分享已失效或不存在',error:'暂时无法读取报价单'}
const state = ref('loading')
const record = shallowRef(null)
const source = computed(()=>sources[record.value?.source])
let statusTop = 0
// #ifdef MP-WEIXIN
statusTop = (wx.getWindowInfo?.() || wx.getSystemInfoSync()).statusBarHeight || 0
// #endif

// 不将分享凭证或单据写入本机历史。每次回到前台都重新向服务端校验。
let token = ''
let generation = 0
let timer
function clear() {
  generation++
  clearTimeout(timer)
  record.value = null
  state.value = 'loading'
}
function checkExpiry() {
  const remaining = Date.parse(record.value.expiresAt) - Date.now()
  if (!(remaining > 0)) {
    clear()
    state.value = 'expired'
    return
  }
  // 30 天有效期可能超过单次定时器上限。
  timer = setTimeout(checkExpiry,Math.min(remaining,86400000))
}
async function refresh() {
  clear()
  if (!token) {
    state.value = 'expired'
    return
  }
  const current = generation
  try {
    const data = await api('cam/shared/'+token)
    if (current !== generation) return
    record.value = data
    checkExpiry()
  } catch (e) {
    if (current !== generation) return
    state.value = e.message === messages.expired ? 'expired' : 'error'
  }
}
onLoad(query=>{
  if (typeof query?.token === 'string' && /^[a-f0-9]{64}$/.test(query.token)) token = query.token
})
onShow(()=>{
  // #ifdef MP-WEIXIN
  wx.hideHomeButton?.()
  wx.hideShareMenu?.({menus:['shareAppMessage','shareTimeline']})
  // #endif
  refresh()
})
onHide(clear)
onUnload(clear)
</script>

<style>
.shared-page { width:calc(100% - 32px); max-width:660px; margin:auto; padding-bottom:calc(30px + env(safe-area-inset-bottom)); overflow-wrap:anywhere; }
.shared-brand { height:58px; font-size:18px; font-weight:700; gap:8px; }
.shared-logo { width:26px; height:28px; }
.shared-paper { padding:26px; border:1px solid #e3e9f3; border-radius:16px; background:#fff; box-shadow:0 4px 18px rgba(25,47,93,.04); }
.shared-heading { margin-bottom:4px; gap:10px; flex-wrap:wrap; }
.shared-title { font-size:22px; font-weight:700; }
.shared-source { color:#245cca; background:#edf4ff; font-size:12px; padding:4px 8px; border-radius:6px; }
.shared-demo { color:#925319; background:#fff4e1; }
.shared-summary { padding:17px 20px; border-radius:12px; margin-top:18px; color:#49638d; background:#eef4ff; font-size:13px; }
.shared-total { font-size:30px; line-height:1.5; color:#1559de; font-weight:700; }
.shared-units { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.5fr); gap:8px; border-top:1px solid #d2dff6; padding-top:11px; margin-top:10px; }
.shared-units .strong { color:#173768; margin-top:2px; }
.shared-part { margin:22px 0 4px; font-weight:650; font-size:17px; }
.shared-paper .line-item text:first-child { flex-shrink:0; }
.shared-note { margin:18px 0 12px; line-height:1.7; font-size:13px; color:#526787; }
.shared-meta { font-size:12px; color:#627490; margin-top:3px; }
.shared-status { margin-top:12vh; text-align:center; display:flex; flex-direction:column; align-items:center; gap:16px; }
.shared-status .btn { max-width:180px; }
@media (max-width:420px) {
  .shared-page { width:calc(100% - 24px); }
  .shared-paper { padding:18px 16px; }
  .shared-summary { padding:14px; }
  .shared-title { font-size:19px; }
  .shared-total { font-size:26px; }
}
</style>
