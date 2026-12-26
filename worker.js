const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),i=>i.toString(16).padStart(2,'0')).join('')
async function hash(s,salt){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(s),'PBKDF2',false,['deriveBits'])
 return Array.from(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256))).join('-')
}
function check(v,msg='数据无效'){if(!v)throw Error(msg)}
export default {async fetch(req,env){
 if(new URL(req.url).pathname!='/api')return new Response(page,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}})
 const headers={'Cache-Control':'no-store'}
 const send=(res,status=200)=>Response.json(res,{status,headers})
 try{
 const db=env.DB
 const row=await db.prepare('SELECT * FROM state WHERE id=1').first()
 const s=row?JSON.parse(row.data):{devices:['MultiClamp 700B','Axopatch 200B','EPC 10 USB','TEV-200A'].map((model,i)=>({id:i+1,name:'电压钳 0'+(i+1)+' 号',model,color:i,active:true})),bookings:[],sessions:{},fails:0}
 const token=await digest((req.headers.get('Cookie')||'').match(/(?:^|; *)clamp=([^;]+)/)?.[1]||'')
 const admin=s.sessions[token]>Date.now()
 if(req.method==='GET')return send({admin,usingDefault:admin&&!s.pass,devices:s.devices,bookings:admin?s.bookings:s.bookings.filter(b=>!b.canceled).map(b=>({...b,person:Array.from(b.person)[0]+'**',note:''}))})
 check(req.method==='POST'&&req.headers.get('Content-Type')==='application/json'&&Number(req.headers.get('content-length')||0)<12000)
 const x=await req.json(),a=x.action
 let error=''
 function field(k,n,required=true){check(typeof x[k]==='string'&&x[k].length<=n&&(!required||x[k].trim()));return x[k].trim()}
 if(a==='login'||a==='password'){
  check(!s.lock||Date.now()>s.lock,'尝试次数过多，请稍后再试')
  if(a==='password')check(admin)
  const password=field('password',128)
  const valid=s.pass?await hash(password,s.salt)===s.pass:password==='admin'
  if(!valid){
   if(++s.fails>=8){s.lock=Date.now()+60000;s.fails=0}
   error='密码不正确'
  }else{
   s.fails=0
   if(a==='password'){
    const p=field('newpass',128)
    check(p.length>=8&&p!==password,'新密码至少 8 位，且需不同于原密码')
    s.salt=crypto.randomUUID()
    s.pass=await hash(p,s.salt)
    s.sessions={}
   }
   const cookie=crypto.randomUUID()
   s.sessions=Object.fromEntries(Object.entries(s.sessions).filter(([,v])=>v>Date.now()).slice(-9))
   s.sessions[await digest(cookie)]=Date.now()+28800000
   headers['Set-Cookie']='clamp='+cookie+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'
  }
 }else if(a==='logout'){
  delete s.sessions[token]
  headers['Set-Cookie']='clamp=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'
 }
 else{
  check(admin||(a==='book'&&!x.id),'请先登录管理员账号')
  const dev=s.devices.find(d=>d.id===x.device)
  const b=s.bookings.find(b=>b.id===x.id)
  const now=new Date(Date.now()+28800000),today=now.toISOString().slice(0,10),min=now.getUTCHours()*60+now.getUTCMinutes()
  if(a==='device'){
   const d={name:field('name',30),model:field('model',50,false),active:!!x.active,color:x.color}
   check(Number.isInteger(d.color)&&d.color>=0&&d.color<6)
   check(!s.devices.some(v=>v.name===d.name&&v.id!==x.id),'仪器名重复')
   if(x.id)Object.assign(s.devices.find(v=>v.id===x.id),d)
   else s.devices.push({...d,id:s.devices.length+1})
  }else{
   if(x.id)check(b&&!b.canceled&&(b.day>today||b.day===today&&b.end>min),'预约已结束或已取消')
   if(a==='cancel'&&b)b.canceled=true
   else{
    const {day,start,end,device}=x
    check(a==='book'&&dev?.active,'请选择开放预约的仪器')
    check(/^\d{4}-\d\d-\d\d$/.test(day)&&new Date(day).toISOString().startsWith(day))
    check(Number.isInteger(start)&&Number.isInteger(end)&&480<=start&&start<end&&end<=1320&&start%30===0&&end%30===0,'请选择有效时间')
    check(day>today||day===today&&start>=min,'不能预约过去的时段')
    check(!s.bookings.some(r=>!r.canceled&&r!==b&&r.device===device&&day===r.day&&start<r.end&&end>r.start),'该仪器在所选时段已有预约，请更换时间或仪器')
    const data={device,day,start,end,person:field('person',24),note:field('note',200,false)}
    if(b)Object.assign(b,data)
    else s.bookings.push({...data,id:s.bookings.length+1})
   }
  }
 }
 const result=await db.prepare('INSERT INTO state VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,rev=excluded.rev WHERE state.rev=?').bind((row?.rev||0)+1,JSON.stringify(s),row?.rev||0).run()
 check(result.meta.changes,'排期刚刚发生变更，请刷新重试')
 return error?send(error,403):send({})
 }catch(e){return send(/[\u4e00-\u9fa5]/.test(e.message)?e.message:'无法处理请求，请检查输入后重试',400)}
}}
