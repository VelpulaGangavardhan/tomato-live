import {createHmac,randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
export const base=process.env.BASE_URL||'http://localhost:3000'
export const near={lat:17.385,lng:78.4867}
export async function api(path,user,body,headers={},expected=200){
 const res=await fetch(base+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(user?{Authorization:'Bearer '+user.token}:{}),...headers},body:body?JSON.stringify(body):undefined})
 const out=await res.json()
 assert.equal(res.status,expected,path+' '+JSON.stringify(out.error))
 return out
}
export function pay(o,expected=200,secret=process.env.WEBHOOK_SECRET,t=Math.floor(Date.now()/1000)){
 const b={id:'event-'+o.id,type:'payment.succeeded',data:{order_id:o.id,amount:o.total}}
 const sig=createHmac('sha256',secret).update(t+'.'+JSON.stringify(b)).digest('hex')
 return api('payments/webhook',null,b,{'X-Signature':'t='+t+',v1='+sig},expected)
}
async function batch(arr,fn){
 for(let i=0;i<arr.length;i+=25)await Promise.all(arr.slice(i,i+25).map(fn))
}
async function simulate(){
 const start=Date.now(),n=Number(process.argv[2]||200)
 const {riders,restaurants:[shop],customers:[buyer]}=await api('eval/actors',null,{riders:100,restaurants:1,customers:1,near,rider_capacity:2})
 const orders=new Set(),taken=new Set(),loads=new Map()
 let last=0,pings=0
 async function move(){
  last=Date.now()
  await batch(riders,r=>api('riders/'+r.id+'/location',r,{lat:near.lat+0.01*Math.sin(r.id+pings),lng:near.lng+0.01*Math.cos(r.id+pings)}))
  pings++
 }
 await move()
 await batch(Array.from({length:n}),async()=>{
  const o=await api('orders',buyer,{restaurant_id:shop.id,total:120,delivery_location:near},{'Idempotency-Key':randomUUID()})
  orders.add(o.id)
  await pay(o)
  for(const status of ['ACCEPTED','READY'])await api('orders/'+o.id+'/status',shop,{status})
 })
 while(taken.size<n&&Date.now()-start<120000){
  if(Date.now()-last>=5000||pings===1)await move()
  await batch(riders,async r=>{
   const path='riders/'+r.id+'/offers'
   const {offers}=await api(path,r)
   await Promise.all(offers.filter(f=>orders.has(f.order_id)).map(async f=>{
    const o=await api(path+'/'+f.offer_id+'/accept',r,{})
    assert.equal(o.rider_id,r.id)
    assert(!taken.has(o.id))
    taken.add(o.id)
    loads.set(r.id,(loads.get(r.id)||0)+1)
    assert(loads.get(r.id)<=2)
    for(const status of ['PICKED_UP','DELIVERED'])await api('orders/'+o.id+'/status',r,{status})
    loads.set(r.id,loads.get(r.id)-1)
   }))
  })
  await wait(200)
 }
 console.log({orders:orders.size,claimed:taken.size,pingsPerRider:pings,ms:Date.now()-start})
 assert.equal(taken.size,n)
}
if(import.meta.main)await simulate()

