import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
process.env.BASE_URL='http://127.0.0.1:31487'
process.env.WEBHOOK_SECRET=randomUUID()
process.env.DB=':memory:'
const {api,pay,near,base}=await import('./simulate.mjs')
test('checkout to delivery with races and SSE',async t=>{
 const server=spawn(process.execPath,['server.mjs'],{env:{...process.env,JWT_SECRET:randomUUID(),ENABLE_EVAL:'true',PORT:31487},stdio:['ignore','pipe','inherit']})
 t.after(()=>server.kill())
 await once(server.stdout,'data')
 const {customers:[c,other],restaurants:[s],riders:[r]}=await api('eval/actors',null,{customers:2,restaurants:1,riders:1,near,rider_capacity:1})
 const body={restaurant_id:s.id,total:90,delivery_location:{...near,lat:17.41}}
 const key={'Idempotency-Key':'first'}
 await api('orders',null,body,key,401)
 await api('orders',c,{...body,total:-1},key,400)
 const os=await Promise.all(Array.from({length:12},()=>api('orders',c,body,key)))
 const o=os[0],path='orders/'+o.id
 assert(os.every(x=>x.id===o.id))
 await api('orders',c,{...body,total:95},key,409)
 await api(path,other,null,{},403)
 const status=(u,status,code)=>api(path+'/status',u,{status},{},code)
 await status(s,'ACCEPTED',409)
 await pay(o,401,'forged')
 await pay(o,401,undefined,1)
 await pay(o)
 await pay(o,409)
 await status(s,'READY',409)
 await status(c,'ACCEPTED',403)
 await status(s,'ACCEPTED')
 await status(s,'READY')
 const second=await api('orders',c,body,{'Idempotency-Key':'second'})
 await pay(second)
 for(const state of ['ACCEPTED','READY'])await api('orders/'+second.id+'/status',s,{status:state})
 await wait(500)
 const inbox='riders/'+r.id+'/offers'
 const {offers}=await api(inbox,r)
 assert.equal(offers.length,1)
 assert.equal(offers[0].order_id,o.id)
 const url=base+'/api/'+inbox+'/'+offers[0].offer_id+'/accept'
 const headers={Authorization:'Bearer '+r.token}
 const results=await Promise.all(Array.from({length:20},async()=>{const res=await fetch(url,{method:'POST',headers});await res.text();return res.status}))
 assert.equal(results.filter(x=>x===200).length,1)
 assert.equal(results.filter(x=>x===409).length,19)
 await status(r,'PICKED_UP')
 const stream=await fetch(base+'/api/'+path+'/track',{headers:{Authorization:'Bearer '+c.token},signal:AbortSignal.timeout(4000)})
 const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader()
 const read=async()=>JSON.parse((await reader.read()).value.slice(6))
 const before=await read()
 await api('riders/'+r.id+'/location',r,{lat:17.409,lng:near.lng})
 assert((await read()).eta_minutes<before.eta_minutes)
 await reader.cancel()
 const q={order_id:o.id,question:'Why is my order late?'}
 await api('support/ask',other,q,{},404)
 const answer=await api('support/ask',c,q)
 assert.equal(answer.intent,'delay')
 assert.match(answer.answer,/PICKED_UP/)
 await status(r,'DELIVERED')
 await status(r,'PICKED_UP',409)
})
test('nearest, expiry, reassignment and offline cutoff',async()=>{
 const {run,dispatch,accept,ping,one}=await import('./store.mjs')
 const now=Date.now()
 for(const id of [1,2,3,4])run('INSERT INTO actors VALUES(?,?,?,?,?,?)',id,id===1?'restaurant':'rider',0,0,1,now)
 ping(2,0.001,0);ping(3,0.01,0);ping(4,0,0)
 run('UPDATE actors SET seen=? WHERE id=4',now-60000)
 run("INSERT INTO orders(id,restaurant_id,status) VALUES('a',1,'READY')")
 run("INSERT INTO jobs VALUES('a',0)")
 const current=()=>one("SELECT * FROM offers WHERE state='open'")
 dispatch(now)
 assert.equal(current().rider_id,2)
 const id=current().offer_id
 dispatch(now+30001)
 assert.equal(current().rider_id,3)
 assert.throws(()=>accept(2,id),/expired/)
})
