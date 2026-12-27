import http from 'node:http'
import {createHmac,timingSafeEqual,randomUUID,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {one,all,run,order,actor,transaction,ping,accept,dispatch,check} from './store.mjs'
import {snapshot,ask} from './support.mjs'
import {spec} from './spec.mjs'
const {JWT_SECRET,WEBHOOK_SECRET,ADMIN_KEY,ENABLE_EVAL,PORT=3000}=process.env
check(JWT_SECRET?.length>=32&&WEBHOOK_SECRET,500,'Configure JWT_SECRET (32+ characters) and WEBHOOK_SECRET')
const mac=(key,data,encoding='base64url')=>createHmac('sha256',key).update(data).digest(encoding)
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
const encode=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url')
const seconds=()=>Math.floor(Date.now()/1000)
function token(id,role){
 const data=encode({alg:'HS256',typ:'JWT'})+'.'+encode({id,role,exp:seconds()+86400})
 return data+'.'+mac(JWT_SECRET,data)
}
function authenticate(h){
 const m=/^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/i.exec(h||'')
 check(m&&equal(m[3],mac(JWT_SECRET,m[1]+'.'+m[2])),401,'Invalid bearer token')
 const u=JSON.parse(Buffer.from(m[2],'base64url'))
 check(u.exp>seconds()&&(u.role==='admin'||actor(u.id)?.role===u.role),401,'Expired or unknown account')
 return u
}
function coords(p){
 check(Number.isFinite(p?.lat)&&Math.abs(p.lat)<=90&&Number.isFinite(p.lng)&&Math.abs(p.lng)<=180,400,'Invalid lat/lng')
 return [p.lat,p.lng]
}
function seed(b){
 check(ENABLE_EVAL==='true',404,'Evaluation disabled')
 const [lat,lng]=coords(b.near),capacity=b.rider_capacity??2
 check(Number.isInteger(capacity)&&capacity>=1&&capacity<=100,400,'Invalid capacity')
 const out={}
 for(const role of ['rider','customer','restaurant']){
  const n=b[role+'s']??0
  check(Number.isInteger(n)&&n>=0&&n<=500,400,'Invalid actor count')
  out[role+'s']=Array.from({length:n},()=>{
   const id=run('INSERT INTO actors(role,lat,lng,capacity) VALUES(?,?,?,?)',role,lat,lng,capacity).lastInsertRowid
   if(role==='rider')ping(id,lat,lng)
   return {id,token:token(id,role),capacity:role==='rider'?capacity:undefined}
  })
 }
 return out
}
const validId=id=>check(typeof id==='string'&&id.length>0&&id.length<=128,400,'Invalid identifier')
function payment(h,raw,b){
 const m=/^t=(\d+),\s*v1=([a-f\d]{64})$/i.exec(h||'')
 check(m&&Math.abs(seconds()-Number(m[1]))<=300&&equal(mac(WEBHOOK_SECRET,m[1]+'.'+raw,'hex'),m[2].toLowerCase()),401,'Invalid or stale signature')
 validId(b.id);validId(b.data?.order_id)
 check(b.type==='payment.succeeded',400,'Unknown event')
 const o=order(b.data.order_id)
 check(o,404,'Unknown order')
 check(!o.paid&&o.status==='PLACED'&&!one('SELECT 1 FROM payments WHERE id=?',b.id),409,'Duplicate or closed payment')
 check(o.total===b.data.amount,400,'Amount mismatch')
 run('INSERT INTO payments VALUES(?,?)',b.id,o.id)
 run('UPDATE orders SET paid=1,updated=? WHERE id=?',Date.now(),o.id)
 return snapshot(order(o.id))
}
function create(u,b,key){
 validId(key)
 const shop=Number(b.restaurant_id)
 check(u.role==='customer',403,'Customer only')
 check(Number.isSafeInteger(shop)&&actor(shop)?.role==='restaurant',400,'Invalid restaurant')
 const total=b.total??b.amount
 check(Number.isFinite(total)&&total>0&&total<=1e9,400,'Positive total required')
 const [lat,lng]=coords(b.delivery_location??b.dropoff??b.delivery??b.location??(b.lat!=null?b:actor(shop)))
 const hash=createHash('sha256').update(JSON.stringify([shop,total,lat,lng])).digest('hex')
 const old=one('SELECT * FROM orders WHERE customer_id=? AND ikey=?',u.id,key)
 if(old){check(old.fingerprint===hash,409,'Key already used with different order');return snapshot(old)}
 const id=randomUUID(),now=Date.now()
 run("INSERT INTO orders(id,customer_id,restaurant_id,total,status,lat,lng,created,updated,ikey,fingerprint) VALUES(?,?,?,?,'PLACED',?,?,?,?,?,?)",id,u.id,shop,total,lat,lng,now,now,key,hash)
 return snapshot(order(id))
}
function transition(o,u,next){
 const cancel=next==='CANCELLED'
 const who=cancel?['customer','restaurant']:['ACCEPTED','READY'].includes(next)?['restaurant']:['rider']
 check(u.role==='admin'||who.includes(u.role),403,'Role cannot make this change')
 const legal={PLACED:['ACCEPTED','CANCELLED'],ACCEPTED:['READY','CANCELLED'],READY:['PICKED_UP'],PICKED_UP:['DELIVERED']}
 check(legal[o.status]?.includes(next)&&(cancel||o.paid)&&(next!=='PICKED_UP'||o.rider_id),409,'Illegal transition, missing payment or missing rider')
 run('UPDATE orders SET status=?,updated=? WHERE id=?',next,Date.now(),o.id)
 if(next==='READY')run('INSERT INTO jobs VALUES(?,?)',o.id,Date.now())
 return snapshot(order(o.id))
}
function api(req,path,b,raw){
 const h=req.headers,post=req.method==='POST'
 if(post&&path==='/api/demo'){
  const near={lat:13+Math.random()*8,lng:74+Math.random()*5}
  const {customers:[customer],restaurants:[shop],riders:[rider]}=seed({near,riders:1,customers:1,restaurants:1})
  const o=create({...customer,role:'customer'},{restaurant_id:shop.id,total:320,delivery_location:{lat:near.lat+0.021,lng:near.lng+0.019}},randomUUID())
  const event={id:randomUUID(),type:'payment.succeeded',data:{order_id:o.id,amount:o.total}}
  const t=seconds(),payload=JSON.stringify(event)
  const paid=payment('t='+t+',v1='+mac(WEBHOOK_SECRET,t+'.'+payload,'hex'),payload,event)
  return {customer,shop,rider,near,order:paid}
 }
 if(post&&path==='/api/eval/actors')return seed(b)
 if(post&&path==='/api/payments/webhook')return payment(h['x-signature'],raw,b)
 if(post&&path==='/api/admin/token'){
  check(ADMIN_KEY&&equal(h['x-admin-key'],ADMIN_KEY),401,'Invalid admin key')
  return {token:token(0,'admin')}
 }
 const u=authenticate(h.authorization)
 if(post&&path==='/api/orders')return create(u,b,h['idempotency-key'])
 if(post&&path==='/api/support/ask'){
  validId(b.order_id)
  const q=b.question??b.message
  check(typeof q==='string'&&q.trim()&&q.length<=500,400,'Question required')
  return ask(u,b.order_id,q)
 }
 const r=/^\/api\/riders\/(\d+)\/(location|offers|offers\/([\w-]+)\/accept)$/.exec(path)
 if(r){
  check(u.role==='rider'&&u.id===+r[1],403,'Rider only')
  if(post&&r[2]==='location'){ping(u.id,...coords(b));return {online:true}}
  if(post&&r[3])return snapshot(accept(u.id,r[3]))
  if(!post&&r[2]==='offers')return {offers:all("SELECT offer_id,order_id,expires_at FROM offers WHERE rider_id=? AND state='open' AND expires_at>?",u.id,Date.now())}
 }
 const m=/^\/api\/orders\/([\w-]+)(?:\/(status|track))?$/.exec(path)
 if(m){
  const o=order(m[1])
  check(o,404,'Unknown order')
  check(u.role==='admin'||o[u.role+'_id']===u.id,403,'Access denied')
  if(post&&m[2]==='status')return transition(o,u,b.status)
  if(!post&&!m[2])return snapshot(o)
  if(!post&&m[2]==='track'){
   check(['customer','admin'].includes(u.role),403,'Customer only')
   return {stream:o.id,exp:u.exp}
  }
 }
 check(false,404,'Route not found')
}
function stream(res,{stream:id,exp}){
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'})
 let last='',ticks=0
 function send(){
  if(seconds()>=exp||res.writableLength>65536)return res.end()
  const data=JSON.stringify(snapshot(order(id)))
  if(data!==last){res.write('data: '+data+'\n\n');last=data}
  else if(++ticks%20===0)res.write(': ping\n\n')
 }
 const timer=setInterval(send,500)
 res.on('close',()=>clearInterval(timer))
 send()
}
const limits=new Map()
setInterval(()=>limits.clear(),60000).unref()
const server=http.createServer(async(req,res)=>{
 function json(status,value){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
 try{
  const path=req.url.split('?')[0]
  if(path==='/health')return json(200,{ok:!!one('SELECT 1')})
  if(path==='/openapi.json')return json(200,spec)
  if(path==='/'||path==='/docs'){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
   return res.end(readFileSync(path==='/'?'index.html':'docs.html'))
  }
  check(['GET','POST'].includes(req.method),405,'Method not allowed')
  const key=path==='/api/support/ask'?req.headers.authorization||'anonymous':['/api/eval/actors','/api/demo'].includes(path)?'seed':null
  if(key){
   const count=(limits.get(key)||0)+1
   limits.set(key,count)
   check(count<=(key==='seed'?600:60),429,'Rate limit reached')
  }
  let raw=''
  req.setEncoding('utf8')
  for await(const chunk of req){raw+=chunk;check(raw.length<=65536,413,'Payload too large')}
  let body
  try{body=JSON.parse(raw||'{}')}catch{check(false,400,'Malformed JSON')}
  check(body&&typeof body==='object'&&!Array.isArray(body),400,'Object required')
  const invoke=()=>api(req,path,body,raw)
  const result=req.method==='POST'?transaction(invoke):invoke()
  if(result.stream)return stream(res,result)
  json(200,result)
 }catch(e){
  if(!e.status)console.error(e)
  if(!res.headersSent)json(e.status||500,{error:{code:e.status||500,message:e.status?e.message:'Internal error'}})
  else res.end()
 }
})
setInterval(()=>{try{dispatch()}catch(e){console.error(e)}},200)
server.listen(Number(PORT),()=>console.log('Listening on',server.address().port))
