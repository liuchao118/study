'use strict'

const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseEnv } = require('node:util')
const { createQwen } = require('./qwen')

// 每次读取都重新解析本地配置，避免已撤销的密钥残留在 process.env 里。
function readSettings(file = resolve(__dirname, '../.env'), env = process.env) {
  let local = {}
  try {
    local = parseEnv(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('无法读取后端 .env 配置，请检查文件格式与权限')
  }
  const get = name => env[name] ?? local[name]
  return {
    host: get('HOST') || '127.0.0.1',
    port: Number(get('PORT') || 8787),
    qwen: createQwen({
      apiKey: get('DASHSCOPE_API_KEY') || '',
      baseUrl: get('QWEN_BASE_URL') || undefined,
      visionModel: get('QWEN_VISION_MODEL') || undefined,
      codeModel: get('QWEN_CODE_MODEL') || undefined,
      timeoutMs: Number(get('QWEN_TIMEOUT_MS') || 45000)
    })
  }
}

module.exports = { readSettings }
