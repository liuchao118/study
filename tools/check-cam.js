'use strict'

// --live 只提交项目内置的法兰安装板示例。需已启动本机服务，将调用千问识图和编程各一次。
// --sample 只验证示例 JSON 导入及存档。两种方式都会在本机服务生成可回查的示例单据。
const {chromium} = require('playwright')
const {parseArgs} = require('node:util')
const {mkdir,writeFile} = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const {sample} = require('../server/workflow')
const base = 'http://127.0.0.1:8787'
const file = name=>path.resolve(__dirname,'..',name)

async function run() {
  const {values:{live,sample:demo,out}}=parseArgs({options:{live:{type:'boolean'},sample:{type:'boolean'},out:{type:'string'}}})
  if (!out || !!live===!!demo) throw Error('请使用 --live 或 --sample，并用 --out 指定结果目录')
  await mkdir(out,{recursive:true})
  const b=await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome',headless:true})
  try {
    const p=await b.newPage({viewport:{width:390,height:940},isMobile:true,hasTouch:true})
    p.setDefaultTimeout(11000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    const click=s=>p.locator(s).click()
    const button=t=>p.locator('uni-button:visible').filter({hasText:t}).first().click()
    const submit=async(route,action)=>{
      const [r]=await Promise.all([p.waitForResponse(r=>r.url()===base+'/api/'+route,{timeout:195000}),action()])
      const data=await r.json()
      assert.equal(r.status(),200,data.error)
      return data
    }
    const snap=async name=>{
      await p.mouse.move(0,0)
      await p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'})
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        [...document.querySelectorAll('.sheet-scroll')].every(el=>el.scrollWidth<=el.clientWidth)))
    }
    await p.goto(base)
    await p.locator('.cam-entry:not([disabled])').waitFor()
    assert.equal(await p.locator('.amount, .mini-amount').count(),0)
    await snap('home')
    let preview
    if (live) {
      await button('上传图纸')
      const [choice]=await Promise.all([p.waitForEvent('filechooser'),button('选择图片')])
      await choice.setFiles(file('src/static/sample.png'))
      const analyzed=await submit('analyze',()=>button('千问识别'))
      assert.deepEqual(analyzed.fields,sample,'样图识别结果与图纸不符，需要复核')
      await p.getByText('确认填入',{exact:true}).waitFor()
      await snap('drawing')
      await submit('part',()=>button('确认填入'))
      await click('.cam-entry')
      await click('.cam-program')
      await click('uni-switch')
      preview=await submit('cam/preview',async()=>{
        const program=await submit('program',()=>button('使用千问生成'))
        assert.equal(program.source,'qwen')
        assert.ok(program.quote?.toolpath,program.timingIssue)
      })
    } else {
      await click('.cam-entry')
      await click('.cam-import')
      const [choice]=await Promise.all([p.waitForEvent('filechooser'),click('.cam-file')])
      await choice.setFiles(file('docs/cam-sample.json'))
      await p.waitForFunction(()=>document.querySelector('.cam-json textarea')?.value.includes('FLANGE-120'))
      preview=await submit('cam/preview',()=>click('.cam-preview'))
    }
    assert.equal(preview.source,live?'estimate':'sample')
    await p.locator('.cam-time').waitFor()
    await snap('preview')
    const record=await submit('cam/quote',()=>click('.cam-save'))
    assert.equal(record.previewId,preview.previewId)
    await p.locator('.cam-id').filter({hasText:record.id}).waitFor()
    const url=base+'/api/cam/quotes/'+record.id
    assert.deepEqual(await (await fetch(url)).json(),record)
    await writeFile(path.join(out,'quote.json'),JSON.stringify(record,null,2)+'\n')
    await snap('saved')
    for(const [i,name] of ['stock','cost','tools'].entries()) {
      await p.locator('.cam-tabs uni-button').nth(i+1).click()
      await p.locator('.cam-'+name).waitFor()
      await snap(name)
    }
    const [print]=await Promise.all([p.waitForEvent('popup'),click('.cam-print')])
    await print.waitForLoadState('domcontentloaded')
    await print.setViewportSize({width:980,height:1150})
    await print.emulateMedia({media:'print'})
    const body=await print.locator('body').innerText()
    assert.ok(body.includes(record.id) && body.includes(record.programVersion))
    assert.doesNotMatch(body,/成本|加价|费率/)
    await print.pdf({path:path.join(out,'quote.pdf'),preferCSSPageSize:true,printBackground:true})
    await print.screenshot({path:path.join(out,'print.png'),fullPage:true})
    assert.deepEqual(errors,[])
    console.log({url:url+'/print',version:record.programVersion,steps:record.operations.length,
      machineMin:record.time.machineMin,material:record.cost.material,total:record.cost.total})
  } finally {await b.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
