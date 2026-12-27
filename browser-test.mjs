import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright-core')
const server=spawn(process.execPath,['server.mjs'],{env:{...process.env,ENABLE_EVAL:'true',WEBHOOK_SECRET:randomUUID(),JWT_SECRET:randomUUID(),PORT:32789,DB:':memory:'},stdio:['ignore','pipe','inherit']})
let browser
try{
 await once(server.stdout,'data')
 browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true})
 const page=await browser.newPage({viewport:{width:1360,height:1050}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:32789/')
 const click=name=>page.getByRole('button',{name}).click({timeout:4000})
 await click('Start demo')
 await click('Accept at kitchen')
 await click('Mark ready')
 await page.waitForTimeout(600)
 await click('Accept rider offer')
 await click('Pick up order')
 await page.waitForFunction(()=>Number(document.querySelector('#bike').getAttribute('cx'))>80,null,{timeout:8000})
 await click('Ask support')
 await page.locator('#answer').filter({hasText:'PICKED_UP'}).waitFor({timeout:4000})
 await page.waitForFunction(()=>Number(document.querySelector('#bike').getAttribute('cx'))>80,null,{timeout:8000})
 for(const [width,height,name] of [[1360,1050,'desktop'],[390,844,'mobile']]){
  await page.setViewportSize({width,height})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
  await page.screenshot({path:name+'.jpg',fullPage:true,quality:88})
 }
 await click('Complete delivery')
 await page.locator('#badge').filter({hasText:'DELIVERED'}).waitFor({timeout:4000})
 assert.deepEqual(errors,[])
 console.log('Browser checkout, SSE movement, support, responsive widths and delivery passed')
}finally{await browser?.close();server.kill()}

