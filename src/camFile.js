// 只把用户选定的 JSON 文本交给预览页，不上传文件路径或聊天信息。
export function chooseCamFile() {
  return new Promise((resolve, reject) => {
    function fail(error) {
      if (error?.errMsg?.includes('cancel')) resolve(null)
      else reject(new Error('无法读取文件，请重新选择或粘贴 JSON 文本'))
    }
    function success({ tempFiles }) {
      const file = tempFiles?.[0]
      if (!file) return resolve(null)
      if (file.size > 512 * 1024) return reject(new Error('请选择不超过 512 KiB 的 JSON 文件'))
      // #ifdef MP-WEIXIN
      wx.getFileSystemManager().readFile({
        filePath: file.path, encoding: 'utf8', fail,
        success: result => resolve(result.data)
      })
      // #endif
      // #ifdef H5
      const reader = new FileReader()
      reader.onerror = reader.onabort = fail
      reader.onload = () => resolve(reader.result)
      reader.readAsText(file)
      // #endif
    }
    // #ifdef MP-WEIXIN
    wx.chooseMessageFile({ count: 1, type: 'file', extension: ['json'], success, fail })
    // #endif
    // #ifdef H5
    uni.chooseFile({ count: 1, type: 'all', extension: ['.json'], success, fail })
    // #endif
  })
}
