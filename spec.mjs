const point={lat:17.385,lng:78.4867}
const paths={}
const headers={
 'Idempotency-Key':'Unique per customer and checkout',
 'X-Signature':'t=unixSeconds,v1=hex HMAC-SHA256 of timestamp + dot + raw JSON',
 'X-Admin-Key':'Deployment admin key'
}
function route(method,path,summary,example,header,secure=true){
 const parameters=Array.from(path.matchAll(/\{(\w+)\}/g),m=>({in:'path',name:m[1],required:true,schema:{type:'string'}}))
 if(header)parameters.push({in:'header',name:header,required:true,description:headers[header],schema:{type:'string'}})
 paths['/api/'+path]={[method]:{summary,security:secure?[{bearer:[]}]:[],parameters,
 requestBody:example?{required:true,content:{'application/json':{schema:{type:'object'},example}}}:undefined,
 responses:{200:{description:'Success',content:{[path.endsWith('track')?'text/event-stream':'application/json']:{schema:{type:path.endsWith('track')?'string':'object'}}}},default:{description:'Error with error.code and error.message'}}}}
}
route('post','eval/actors','Issue sandbox JWTs',{riders:1,customers:1,restaurants:1,near:point,rider_capacity:2},null,false)
route('post','admin/token','Issue admin JWT',null,'X-Admin-Key',false)
route('post','orders','Customer checkout',{restaurant_id:1,total:250,delivery_location:point},'Idempotency-Key')
route('get','orders/{id}','Read order')
route('post','orders/{id}/status','Restaurant accepts or marks ready. Rider picks up or delivers. Cancellation before READY.',{status:'ACCEPTED'})
route('post','payments/webhook','Mock payment confirmation',{id:'evt_1',type:'payment.succeeded',data:{order_id:'uuid',amount:250}},'X-Signature',false)
route('post','riders/{id}/location','Send every five seconds',point)
route('get','riders/{id}/offers','List active offers')
route('post','riders/{id}/offers/{offerId}/accept','Claim within 30 seconds')
route('get','orders/{id}/track','Customer SSE snapshot and updates')
route('post','support/ask','Customer or admin support',{order_id:'uuid',question:'Why is it late?'})
export const spec={openapi:'3.0.3',info:{title:'Tomato Live',version:'1.0.0'},components:{securitySchemes:{bearer:{type:'http',scheme:'bearer',bearerFormat:'JWT'}}},paths}
