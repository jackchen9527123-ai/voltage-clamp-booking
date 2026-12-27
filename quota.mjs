const hour=3600000
const limit=200
// The connected free plan renews on the 27th. All UI dates use Beijing time.
const resetDay=27
export const beijingDay=(ms=Date.now())=>new Date(ms+8*hour).toISOString().slice(0,10)
function period(){
 const day=beijingDay()
 const [year,month,date]=day.split('-').map(Number)
 const index=month-1-(date<resetDay?1:0)
 const anchor=offset=>new Date(Date.UTC(year,index+offset,resetDay)).toISOString().slice(0,10)
 return {day,monthStart:day.slice(0,8)+'01',cycleStart:anchor(0),resetAt:anchor(1)}
}

export function createQuota(db,transaction){
 db.exec(`
  CREATE TABLE IF NOT EXISTS mail_usage (
   day TEXT PRIMARY KEY, used INTEGER NOT NULL CHECK(used>=0)
  );
  CREATE TABLE IF NOT EXISTS mail_quota_state (
   id INTEGER PRIMARY KEY, since TEXT NOT NULL, synced INTEGER, attempted INTEGER
  );
 `)
 const get=(sql,...args)=>db.prepare(sql).get(...args)
 const run=(sql,...args)=>db.prepare(sql).run(...args)
 const meta=()=>get('SELECT * FROM mail_quota_state WHERE id=1')
 run('INSERT OR IGNORE INTO mail_quota_state(id,since) VALUES(1,?)',beijingDay())
 function status(){
  const {day,cycleStart,monthStart,resetAt}=period()
  const total=from=>get('SELECT coalesce(sum(used),0) AS n FROM mail_usage WHERE day BETWEEN ? AND ?',from,day).n
  const used=total(cycleStart),remaining=Math.max(0,limit-used)
  const {synced,since}=meta()
  return {limit,used,remaining,monthUsed:total(monthStart),cycleStart,resetAt,
   level:!remaining?'exhausted':remaining<=10?'critical':remaining<=40?'warning':'ok',
   syncedAt:synced,partial:since>cycleStart||(!synced&&since===cycleStart)}
 }
 function record(){
  // Count an accepted delivery once, never a queued, canceled or failed attempt.
  run('INSERT INTO mail_usage VALUES(?,1) ON CONFLICT(day) DO UPDATE SET used=used+1',beijingDay())
 }
 let syncing=null
 async function refresh(service,manual=false){
  if(!service?.status().ready||!service.history){
   if(manual)throw Error('请先配置 EmailJS 发件服务')
   return
  }
  if(syncing)return syncing
  const {attempted,synced}=meta()
  const delay=manual?60000:synced&&synced>=attempted?6*hour:hour/4
  if(attempted&&Date.now()-attempted<delay){
   if(manual)throw Error('同步操作间隔为 60 秒，请稍后再试')
   return
  }
  run('UPDATE mail_quota_state SET attempted=? WHERE id=1',Date.now())
  syncing=(async()=>{
   const days=await service.history()
   transaction(()=>{
    // Daily maxima reconcile this app's sends with EmailJS without adding
    // the same send twice. Expired history never decreases an earlier total.
    for(const [day,count] of days){
     run('INSERT INTO mail_usage VALUES(?,?) ON CONFLICT(day) DO UPDATE SET used=max(used,excluded.used)',day,count)
    }
    run('UPDATE mail_quota_state SET synced=?,since=min(since,?) WHERE id=1',Date.now(),beijingDay(Date.now()-6*24*hour))
   })
   const summary=status()
   console.log('MAIL_QUOTA_SYNC_OK USED='+summary.used+' REMAINING='+summary.remaining)
  })()
  try{await syncing}finally{syncing=null}
 }

 return {status,record,refresh}
}
