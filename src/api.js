let base = ''
// #ifdef MP-WEIXIN
base = (import.meta.env.VITE_WX_API_BASE || 'http://127.0.0.1:8787').replace(/\/+$/, '')
// #endif

// 公开分享地址可单独指向只读服务。千问、计价与原单数据始终走内部后端。
const publicOrigin = (import.meta.env.VITE_SHARE_BASE || '').trim().replace(/\/+$/, '')
export function shareOrigin() {
  if (publicOrigin) {
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(publicOrigin)) throw new Error('请检查 VITE_SHARE_BASE 分享域名')
    return publicOrigin
  }
  // #ifdef H5
  return window.location.origin
  // #endif
  // #ifdef MP-WEIXIN
  return base
  // #endif
}

export function api(endpoint, data) {
  const ai = ['analyze', 'program', 'cam/geometry'].includes(endpoint)
  let origin = base
  // #ifdef MP-WEIXIN
  if (endpoint.startsWith('cam/shared/')) origin = shareOrigin()
  // #endif
  return new Promise((resolve, reject) => {
    uni.request({
      url: origin + '/api/' + endpoint,
      method: data ? 'POST' : 'GET',
      header: { 'content-type': 'application/json' }, data,
      timeout: ai ? 190000 : 10000,
      success: res => {
        if (res.statusCode === 200 && typeof res.data === 'object' && res.data) resolve(res.data)
        else reject(new Error(res.data?.error || '计算服务返回异常，请稍后重试'))
      },
      fail: () => reject(new Error('无法连接计算服务，请检查网络和后端地址'))
    })
  })
}

const maxBytes = 5 * 1024 * 1024

// 仅在用户主动勾选并开始编程时读取本地样图。读取失败时不要静默改成无图报价。
export function readSampleImage() {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('示例图读取失败，请重新载入示例或上传图纸'))
    const accept = value => value?.startsWith('iVBORw0K') ? resolve('data:image/png;base64,' + value) : fail()
    // #ifdef MP-WEIXIN
    function read(filePath) {
      wx.getFileSystemManager().readFile({
        filePath, encoding: 'base64', success: result => accept(result.data),
        fail: () => filePath.startsWith('/') ? read(filePath.slice(1)) : fail()
      })
    }
    read('/static/sample.png')
    // #endif
    // #ifdef H5
    fetch('/static/sample.png').then(response => response.blob()).then(blob => {
      const reader = new FileReader()
      reader.onerror = reader.onabort = fail
      reader.onload = () => accept(reader.result.split(',')[1])
      reader.readAsDataURL(blob)
    }).catch(fail)
    // #endif
  })
}

export function chooseDrawing(onRead) {
  return new Promise((resolve, reject) => {
    function fail(error) {
      if (error.errMsg?.includes('cancel')) resolve(null)
      else reject(new Error('无法读取图片，请重新选择'))
    }
    function check(file) {
      if (!file) { resolve(null); return false }
      onRead()
      if (file.size <= maxBytes) return true
      reject(new Error('图片过大，请选择不超过 5 MiB 的图片'))
      return false
    }
    function parse(path, content) {
      const type = content.startsWith('/9j/') ? 'jpeg' :
        content.startsWith('iVBORw0K') ? 'png' : content.startsWith('UklGR') ? 'webp' : ''
      if (type) resolve({ path, image: 'data:image/' + type + ';base64,' + content })
      else reject(new Error('仅支持 PNG、JPG 或 WebP 图片'))
    }
    // #ifdef MP-WEIXIN
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sizeType: ['original'], fail,
      success({ tempFiles }) {
        const file = tempFiles?.[0]
        if (!check(file)) return
        wx.getFileSystemManager().readFile({
          filePath: file.tempFilePath, encoding: 'base64', fail,
          success: result => parse(file.tempFilePath, result.data)
        })
      }
    })
    // #endif
    // #ifdef H5
    uni.chooseImage({
      count: 1, sizeType: ['original'], fail,
      success({ tempFiles, tempFilePaths }) {
        const file = tempFiles?.[0]
        if (!check(file)) return
        const reader = new FileReader()
        reader.onerror = reader.onabort = fail
        reader.onload = () => parse(tempFilePaths[0], reader.result.split(',')[1])
        reader.readAsDataURL(file)
      }
    })
    // #endif
  })
}

export function releaseDrawing(path) {
  // #ifdef H5
  if (path && path.startsWith('blob:')) URL.revokeObjectURL(path)
  // #endif
}
