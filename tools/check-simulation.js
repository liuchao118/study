'use strict'

// --live 仅把项目附带的法兰安装板示例图发送给已配置的千问。
// --replay 使用上次实测的两份识别结果，仍会重新编程、仿真、计价并按版本存单。
const {chromium}=require('playwright')
const fs=require('node:fs/promises')
const path=require('node:path')
const {parseArgs}=require('node:util')
const assert=require('node:assert/strict')
const {sample}=require('../server/workflow')
const origin='http://127.0.0.1:8787'

async function main() {
  const {values:{live,replay,out}}=parseArgs({options:{live:{type:'boolean'},replay:{type:'string'},out:{type:'string'}}})
  if (!out || !!live===!!replay) throw new Error('指定 --live 或 --replay 识别结果文件，并用 --out 选择输出目录')
  await fs.mkdir(out,{recursive:true})
  const file=name=>path.join(out,name)
  const save=(name,data)=>fs.writeFile(file(name),JSON.stringify(data,null,2)+'\n')
  const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome',headless:true})
  const p=await browser.newPage({viewport:{width:390,height:930},isMobile:true,hasTouch:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(10000)
  const click=selector=>p.locator(selector).click()
  const button=text=>p.locator('uni-button:visible').filter({hasText:text}).first().click()
  const submit=async(route,action)=>{
    const [response]=await Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/'+route,{timeout:195000}),action()])
    const data=await response.json()
    console.log(route,response.status())
    assert.equal(response.status(),200,data.error)
    return data
  }
  async function snap(name,selector) {
    if (selector) await p.locator(selector).evaluate(el=>el.scrollIntoView({block:'start'}))
    await p.screenshot({path:file(name+'.png'),animations:'disabled'})
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll('.sheet-scroll')].every(s=>s.scrollWidth<=s.clientWidth+1)),name)
  }
  try {
    if (replay) {
      const prev=JSON.parse(await fs.readFile(replay,'utf8'))
      for (const [route,json] of [['analyze',prev.analysis],['cam/geometry',prev.features]]) {
        await p.route(origin+'/api/'+route,r=>r.fulfill({json}))
      }
    }
    await p.goto(origin)
    await p.locator('.cam-entry:not([disabled])').waitFor()
    await button('上传图纸')
    const [picker]=await Promise.all([p.waitForEvent('filechooser'),button('选择图片')])
    await picker.setFiles(path.resolve(__dirname,'../src/static/sample.png'))
    const analysis=await submit('analyze',()=>button('千问识别'))
    assert.deepEqual(analysis.fields,sample)
    await submit('part',()=>button('确认填入'))
    await click('.cam-entry:not([disabled])')
    await snap('start')
    const features=await submit('cam/geometry',()=>click('.cam-generate'))
    await save('source.json',{analysis,features})
    const {geometry:g}=features
    assert.equal(features.source,'qwen')
    assert.equal(g.cornerRadiusMm,12)
    assert.equal(g.chamferMm,1)
    assert.deepEqual(g.holes.map(h=>[h.x,h.y]),[[13,13],[107,13],[60,40],[13,67],[107,67]])
    for (const h of g.holes) assert.deepEqual(h.levels.map(l=>[l.diameterMm,l.depthMm]),
      h.x===60?[[42,24],[54,6],[64,2]]:[[9,24],[16,9]])
    await p.locator('.geometry-drawing').waitFor()
    await p.locator('.geometry-hole').nth(2).click()
    await snap('geometry','.cam-geometry')
    const preview=await submit('cam/preview',()=>click('.cam-simulate'))
    assert.equal(preview.source,'simulated')
    assert.ok(preview.simulation.passed)
    assert.deepEqual(preview.simulation.geometry,g)
    await p.locator('.cam-passed').waitFor()
    await snap('preview')
    await click('.cam-show-simulation')
    await p.locator('.cam-trace').waitFor()
    for(let i=0;i<7;i++) await click('.trace-next')
    await snap('paths','.cam-trace')
    await click('.trace-stock')
    await snap('stock','.cam-trace')
    const [dl]=await Promise.all([p.waitForEvent('download'),click('.cam-export')])
    await dl.saveAs(file('positions.json'))
    const exported=JSON.parse(await fs.readFile(file('positions.json'),'utf8'))
    assert.deepEqual(exported.simulation,preview.simulation)
    const record=await submit('cam/quote',()=>click('.cam-save'))
    const url=origin+'/api/cam/quotes/'+record.id
    assert.equal(preview.previewId,record.previewId)
    assert.deepEqual(await (await fetch(url)).json(),record)
    await save('quote.json',record)
    await p.locator('.cam-saved').waitFor()
    await snap('receipt')
    const print=await browser.newPage()
    await print.goto(url+'/print')
    await print.pdf({path:file('quote.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true})
    assert.deepEqual(errors,[])
    console.log(record.id,record.programVersion,record.simulation.segmentCount,record.time.machineMin,record.cost.material,record.cost.total)
  } catch(error) {
    console.error(errors.slice(0,2))
    await p.screenshot({path:file('error.png')})
    throw error
  } finally { await browser.close() }
}
main().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1})
