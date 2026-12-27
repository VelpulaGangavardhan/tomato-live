import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
const db=new DatabaseSync(process.env.DB||'tomato.db')
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS actors(id INTEGER PRIMARY KEY,role TEXT,lat REAL,lng REAL,capacity INTEGER,seen INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS geo USING rtree(id,south,north,west,east);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,customer_id INTEGER,restaurant_id INTEGER,total REAL,status TEXT,paid INTEGER DEFAULT 0,rider_id INTEGER,lat REAL,lng REAL,created INTEGER,updated INTEGER,ikey TEXT,fingerprint TEXT,UNIQUE(customer_id,ikey));
CREATE INDEX IF NOT EXISTS loads ON orders(rider_id,status);
CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY,order_id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS jobs(order_id TEXT PRIMARY KEY,due INTEGER);
CREATE INDEX IF NOT EXISTS due ON jobs(due);
CREATE TABLE IF NOT EXISTS offers(offer_id TEXT PRIMARY KEY,order_id TEXT,rider_id INTEGER,expires_at INTEGER,state TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS one_offer ON offers(order_id) WHERE state='open';
CREATE INDEX IF NOT EXISTS inbox ON offers(rider_id,state);
CREATE INDEX IF NOT EXISTS attempts ON offers(order_id,rider_id);
`)
const cache=new Map()
function sql(q){
 if(!cache.has(q))cache.set(q,db.prepare(q))
 return cache.get(q)
}
export const one=(q,...args)=>sql(q).get(...args)
export const all=(q,...args)=>sql(q).all(...args)
export const run=(q,...args)=>sql(q).run(...args)
export function transaction(fn){
 db.exec('BEGIN IMMEDIATE')
 try{const value=fn();db.exec('COMMIT');return value}
 catch(e){db.exec('ROLLBACK');throw e}
}
export function check(ok,status,message){
 if(!ok)throw Object.assign(new Error(message),{status})
}
export const actor=id=>one('SELECT * FROM actors WHERE id=?',id)
export const order=id=>one('SELECT * FROM orders WHERE id=?',id)
export function ping(id,lat,lng){
 run('UPDATE actors SET lat=?,lng=?,seen=? WHERE id=?',lat,lng,Date.now(),id)
 run('INSERT OR REPLACE INTO geo VALUES(?,?,?,?,?)',id,lat,lat,lng,lng)
}
const rad=Math.PI/180
export function distance(a,b){
 const h=Math.sin((a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2
 return 12742*Math.asin(Math.sqrt(Math.min(1,h)))
}
const active="status IN ('READY','PICKED_UP')"
const load=id=>one('SELECT count(*) n FROM orders WHERE rider_id=? AND '+active,id).n
function nearest(o,now){
 const p=actor(o.restaurant_id),dy=5/110,dx=dy/Math.max(0.00001,Math.cos((Math.abs(p.lat)+dy)*rad))
 const candidates=all(`SELECT a.* FROM geo g JOIN actors a ON a.id=g.id
 WHERE south<=? AND north>=? AND west<=? AND east>=? AND seen>?
 AND (SELECT count(*) FROM orders WHERE rider_id=a.id AND ${active})+
 (SELECT count(*) FROM offers WHERE rider_id=a.id AND state='open' AND expires_at>?)<capacity
 ORDER BY a.id`,p.lat+dy,p.lat-dy,p.lng+dx,p.lng-dx,now-60000,now)
 const tried=new Set(all('SELECT rider_id FROM offers WHERE order_id=? AND expires_at>?',o.id,now-60000).map(x=>x.rider_id))
 let best,km=5
 for(const r of candidates){
  if(tried.has(r.id))continue
  const d=distance(p,r)
  if(d<=km){best=r;km=d}
 }
 return best
}
export function dispatch(now=Date.now()){
 const jobs=all('SELECT order_id FROM jobs WHERE due<=? ORDER BY due LIMIT 500',now)
 for(const {order_id:id} of jobs)transaction(()=>{
  const o=order(id)
  if(o.status!=='READY'||o.rider_id)return run('DELETE FROM jobs WHERE order_id=?',id)
  run("UPDATE offers SET state='expired' WHERE order_id=? AND state='open' AND expires_at<=?",id,now)
  if(one("SELECT 1 FROM offers WHERE order_id=? AND state='open'",id))return
  const r=nearest(o,now)
  if(r)run("INSERT INTO offers VALUES(?,?,?,?,'open')",randomUUID(),id,r.id,now+30000)
  run('UPDATE jobs SET due=? WHERE order_id=?',now+(r?30000:1000),id)
 })
}
export function accept(rid,id){
 const now=Date.now(),f=one('SELECT * FROM offers WHERE offer_id=? AND rider_id=?',id,rid)
 check(f,404,'Offer not found')
 check(f.state==='open'&&f.expires_at>now,409,'Offer expired or closed')
 const r=actor(rid)
 check(r.seen>now-60000&&load(rid)<r.capacity,409,'Rider unavailable')
 check(run("UPDATE orders SET rider_id=?,updated=? WHERE id=? AND status='READY' AND rider_id IS NULL",rid,now,f.order_id).changes,409,'Order unavailable')
 run("UPDATE offers SET state='accepted' WHERE offer_id=?",id)
 run('DELETE FROM jobs WHERE order_id=?',f.order_id)
 return order(f.order_id)
}
