'use strict'

function invalid(message) {
  const error = new Error(message)
  error.status = 400
  throw error
}

function numberField(label, value, { min, max, integer }) {
  if (typeof value === 'string' && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) {
    value = Number(value)
  }
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    invalid(`${label}应为 ${min} 至 ${max} 之间的${integer ? '整数' : '数值'}`)
  }
  return value
}

function round(value, places) {
  const [digits, exponent = '0'] = String(value).split('e')
  return Math.round(Number(`${digits}e${Number(exponent) + places}`)) / (10 ** places)
}

function operationText(label, value, { min, max }) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length < min || text.length > 2 * max || [...text].length > max ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) {
    invalid(`${label}应为 ${min} 至 ${max} 个字符的单行文本`)
  }
  return text
}

// 费用按整批舍入到分。保留十进制因子和除数的精度，避免用已舍入的每平方分米单价重算。
function fraction(value) {
  const [digits, exponent = '0'] = String(value).split('e')
  const [whole, fractional = ''] = digits.split('.')
  const places = fractional.length - Number(exponent)
  const n = BigInt(whole + fractional)
  return places > 0 ? [n,10n ** BigInt(places)] : [n * 10n ** BigInt(-places),1n]
}

function product(factors, divisor) {
  let [denominator,numerator] = fraction(divisor)
  for (const value of factors) {
    const [n,d] = fraction(value)
    numerator *= n
    denominator *= d
  }
  return [numerator,denominator]
}
function roundedProduct(factors, divisor) {
  const [n,d] = product(factors,divisor)
  return Number((n + d / 2n) / d)
}

// 不同刀具可使用不同的寿命分母。先精确累加最多 40 项，再按整批进位到分。
function roundedSum(terms) {
  let n = 0n, d = 1n
  for (const {factors,divisor} of terms) {
    const [a,b] = product(factors,divisor)
    n = n*b + a*d
    d *= b
  }
  return Number((n + d / 2n) / d)
}

module.exports = { invalid, numberField, round, operationText, roundedProduct, roundedSum }
