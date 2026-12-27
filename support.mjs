import {actor,distance,order,one,check} from './store.mjs'
export function snapshot(o){
 const {ikey,fingerprint,...data}=o
 const rider=o.rider_id?actor(o.rider_id):null
 const shop=actor(o.restaurant_id)
 const done=['CANCELLED','DELIVERED'].includes(o.status)
 const km=o.status==='PICKED_UP'?distance(rider,o):distance(shop,o)+(rider?distance(rider,shop):0)
 const online=rider&&Date.now()-rider.seen<60000
 const extra={PLACED:15,ACCEPTED:10,READY:2,PICKED_UP:0}
 return {...data,paid:!!o.paid,rider_location:rider&&!done?{lat:rider.lat,lng:rider.lng,online,seen:rider.seen}:null,
 eta_minutes:done?0:!o.paid||rider&&!online?null:Math.ceil(km*3)+extra[o.status]}
}
function classify_delay(s){
 if(['DELIVERED','CANCELLED'].includes(s.status))return 'CLOSED'
 if(!s.paid)return 'PAYMENT_PENDING'
 if(s.rider_location&&!s.rider_location.online)return 'RIDER_OFFLINE'
 if(s.status==='READY'&&!s.rider_id)return one("SELECT 1 FROM offers WHERE order_id=? AND state='open' AND expires_at>?",s.id,Date.now())?'AWAITING_RIDER_RESPONSE':'SEARCHING_FOR_RIDER'
 if(Date.now()-s.updated<900000)return 'NO_CONFIRMED_DELAY'
 return {PLACED:'WAITING_FOR_RESTAURANT',ACCEPTED:'PREPARATION',READY:'AWAITING_PICKUP',PICKED_UP:'IN_TRANSIT'}[s.status]
}
// Multinomial naive Bayes trained on examples. Only the intent is predicted.
const corpus={
 delay:['why is my food late','what caused the delay','why is it taking so long','still waiting slow delayed stuck overdue reason'],
 location:['where is my order','track my rider','when will it arrive','show status location ETA delivery time']
}
const words=s=>s.toLowerCase().match(/[a-z]+/g)||[]
const train=Object.entries(corpus).map(([intent,text])=>[intent,words(text.join(' '))])
const size=new Set(train.flatMap(x=>x[1])).size
function predict(q){
 return train.map(([intent,t])=>({intent,score:words(q).reduce((v,w)=>v+Math.log((1+t.filter(x=>x===w).length)/(size+t.length)),0)})).sort((a,b)=>b.score-a.score)[0].intent
}
export function ask(user,id,q){
 const calls=[]
 const tools={
  get_order:()=>{
   const o=order(id)
   check(o&&(o.customer_id===user.id||user.role==='admin'),404,'Order not found')
   return snapshot(o)
  },classify_delay
 }
 function call(name,...args){calls.push(name);return tools[name](...args)}
 const intent=predict(q),s=call('get_order'),reason=call('classify_delay',s)
 const loc=s.rider_location
 const position=loc?' Last rider ping at '+loc.lat.toFixed(5)+', '+loc.lng.toFixed(5)+'.':''
 const eta=s.eta_minutes?' Estimated delivery in '+s.eta_minutes+' min.':''
 const explanation=intent==='delay'?' Current evidence: '+reason.toLowerCase().replaceAll('_',' ')+'.':''
 return {answer:'Order status: '+s.status+'.'+position+eta+explanation,intent,delay_reason:reason,tool_calls:calls,order:s}
}

