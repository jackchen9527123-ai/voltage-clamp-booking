const $ = q => document.querySelector(q)
const dlg=$('dialog'), main=$('main')
const paths = {
 mail:'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M3 6l9 7 9-7',
 calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M7 14h1m4 0h1m4 0h.2M7 17h1m4 0h1',
 list:'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6m-6 4h5',
 history:'M3 12a9 9 0 1 1 2 5M3 6v6h5m4-5v5l3 2',
 review:'M4 5h4m8 0h4v16H4V5m4-2h8v4H8zM8 14l3 3 5-6',
 user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17h.1',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.1',
 plus:'M5 12h14M12 5v14',left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',close:'M6 6l12 12M6 18L18 6',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',check:'M5 12l5 5L20 7',
 morning:'M2 18h20M6 21h12M6 17a6 6 0 0 1 12 0M12 8V3m-2 2 2-2 2 2M3 10l2 2m16-2-2 2M2 15h1m18 0h1',
 sun:'M12 7a5 5 0 1 1 0 10 5 5 0 1 1 0-10M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.6 1.6M18.4 18.4 20 20M20 4l-1.6 1.6M4 20l1.6-1.6',
 moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11ZM17 4v5m-2.5-2.5h5',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
 refresh:'M20 11a8 8 0 1 0-2 7M20 5v6h-6',edit:'M14 5l5 5M3 21l5-1 13-13-4-4L4 16Z'
}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('')
const iso=d=>d.toISOString().slice(0,10), add=(s,n)=>iso(new Date(+new Date(s)+n*86400000))
const week='一二三四五六日', weekday=s=>(new Date(s).getUTCDay()+6)%7,monday=s=>add(s,-weekday(s))
const cn=s=>+s.slice(5,7)+'月'+ +s.slice(8)+'日',ym=s=>s.slice(0,4)+'年'+ +s.slice(5,7)+'月'
const clock=()=>new Date(Date.now()+28800000),today=()=>iso(clock()),minute=()=>clock().getUTCHours()*60+clock().getUTCMinutes()
const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
const past=(s,m)=>s<today()||(s===today()&&m<=minute())
const btn=(fn,t,c='',attr='')=>'<button type="button" class="'+c+'" onclick="'+fn+'" '+attr+'>'+t+'</button>'
const arrow=(fn,dir,label)=>btn(fn,icon(dir),'arrow','aria-label="'+label+'"')
const tokenKey='clamp.applicant.v1'
function getKey(){
 const bytes=crypto.getRandomValues(new Uint8Array(16))
 bytes[6]=bytes[6]&15|64
 bytes[8]=bytes[8]&63|128
 const uuid=Array.from(bytes,(n,i)=>([4,6,8,10].includes(i)?'-':'')+n.toString(16).padStart(2,'0')).join('')
 try{
   if(!localStorage.getItem(tokenKey))localStorage.setItem(tokenKey,uuid)
   return localStorage.getItem(tokenKey)
 }catch{return uuid}
}
const key=getKey(), headers={'X-Booking-Key':key}
let date=today(), month=date.slice(0,7)+'-01', tab=0,mode=0,state, timer,query='', filter='全部'
let range=null, saving=false, requestId=0, lastMinute=-1
const device=()=>state.devices[0], find=id=>state.bookings.find(b=>b.id===id)
const approved=b=>!b.canceled&&b.review==='approved'
const status=b=>b.canceled?'已取消':b.review==='rejected'?'已驳回':b.review==='pending'?(past(b.day,b.start)?'已过期':'待审批'):past(b.day,b.end)?'已结束':past(b.day,b.start)?'使用中':'已批准'
const pending=b=>status(b)==='待审批'
const occupied=(s,a,b)=>state.bookings.find(r=>approved(r)&&r.day===s&&r.start<b&&a<r.end)
const conflicts=(s,a,b)=>state.bookings.filter(r=>pending(r)&&r.day===s&&r.start<b&&a<r.end)
const duration=(a,b)=>(b-a<60?b-a+' 分钟':(b-a)/60+' 小时')
const times=b=>time(b.start)+' – '+time(b.end)
const dateLabel=s=>cn(s)+' 周'+week[weekday(s)]
function toast(msg){
 clearTimeout(timer)
 $('output').textContent=msg
 $('output').hidden=false
 timer=setTimeout(()=>$('output').hidden=true,3300)
}
async function refresh(force=true){
 const request=++requestId
 try{
  const r=await fetch('/api',{headers,cache:'no-store'})
  if(!r.ok)throw Error()
  const next=await r.json()
  if(request!==requestId)return
  const same=JSON.stringify(state)===JSON.stringify(next)
  state=next
  if(!state.admin&&tab===3){tab=0;filter='全部'}
  if(range&&(!device().active||past(date,range.start)||occupied(date,range.start,range.end)))range=null
  if(force||!same||lastMinute!==minute())draw()
  lastMinute=minute()
 }catch{
  if(!state)main.innerHTML='<p class="loading">暂时无法加载排期 '+btn('refresh()','重试','link')+'</p>'
  toast('连接失败，请刷新后重试')
 }
}
async function requestAction(data){
 const r=await fetch('/api',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)})
 const body=await r.json()
 if(!r.ok)throw Error(body)
 return body
}
async function post(data,msg,done){
 if(saving)return
 saving=true
 const error=$('#error')
 if(error)error.textContent=''
 const controls=Array.from(dlg.querySelectorAll('button:not(:disabled)'))
 controls.forEach(el=>el.disabled=true)
 try{
  const body=await requestAction(data)
  dlg.close()
  range=null
  done?.(body)
  await refresh()
  toast(typeof msg==='function'?msg(body):msg)
  return true
 }catch(e){
  if(dlg.open&&error)error.textContent=e.message
  else toast(e.message)
  await refresh()
 }finally{
  saving=false
  controls.forEach(el=>el.disabled=false)
 }
}
function go(i){
 if(!state)return
 tab=i;query='';filter=i===3?'待审批':'全部';range=null
 draw(); window.scrollTo(0,0)
 refresh(false)
}
function choose(s,view=mode){
 date=s;month=s.slice(0,7)+'-01';range=null;mode=view
 draw()
}
function shiftMonth(n,mini=false){
 const d=new Date(month)
 d.setUTCMonth(d.getUTCMonth()+n)
 month=iso(d)
 if(mini&&mode!==2)draw()
 else choose(month,mode)
}
function move(n){
 if(mode===2)return shiftMonth(n)
 choose(add(date,n*(mode===1?7:1)))
}
function draw(){
 const titles=['仪器预约','我的申请','预约记录','申请审批']
 const count=state.bookings.filter(pending).length
 $('nav').innerHTML=titles.slice(0,state.admin?4:3).map((t,i)=>btn('go('+i+')',
  icon(['calendar','list','history','review'][i])+t+(i===3&&count?'<em>'+count+'</em>':''),i===tab?'on':'',i===tab?'aria-current="page"':'')).join('')
 $('#help').innerHTML=icon('help')
 $('#admin').innerHTML=icon('user')+(state.admin?'管理员':'管理员登录')
 const title=['预约日历',...titles.slice(1)][tab]
 const switcher='<div class="switch">'+['日','周','月'].map((t,i)=>btn("choose(date,"+i+")",t,mode===i?'selected':'','aria-pressed="'+(i===mode)+'"')).join('')+'</div>'
 const action=tab===3?btn('refresh()',icon('refresh')+'刷新','link'):btn('book()',icon('plus')+(state.admin?'新建预约':'申请预约'),'primary')
 const focused=$('#query')&&document.activeElement===$('#query')
 const cursor=focused?$('#query').selectionStart:null
 main.innerHTML=(state.usingDefault?'<div class="reminder">请尽快修改默认管理员密码。'+btn("account('password')",'修改密码','link')+'</div>':'')+
  '<div class="title"><h1>'+title+'</h1>'+(!tab?switcher:action)+'</div>'+
  (tab===0?'<div class="layout"><aside>'+instrument()+mini()+guide()+'</aside><section class="schedule">'+calendar()+'</section></div>':records())
 if(tab!==0)list()
 if(focused&&$('#query')){$('#query').focus({preventScroll:true});$('#query').setSelectionRange(cursor,cursor)}
}
function instrument(){
 const d=device()
 return '<section class="summary">'+$('#instrument').innerHTML+'<div><div class="availability '+(d.active?'':'paused')+'">'+(d.active?'开放预约':'暂停预约')+'</div><h2>'+esc(d.name)+'</h2>'+(d.model?'<small>'+esc(d.model)+'</small>':'')+'<div class="hours">'+icon('clock')+'08:00 – 22:00</div></div>'+(state.admin?btn('equipment()',icon('edit'),'edit','aria-label="仪器设置"'):'')+'</section>'
}
function guide(){
 return '<div class="guide"><b>'+icon('info')+'预约须知</b><p>每格 30 分钟，按北京时间显示。点击首尾两格，选择连续时段。</p><p>'+(state.admin?'管理员新建预约直接生效。':'获批后生效，进度见「我的申请」。')+'</p></div>'
}
function mini(){
 const first=monday(month)
 const length=add(first,35).slice(0,7)===month.slice(0,7)?42:35
 return '<section class="mini"><div class="bar"><b>'+ym(month)+'</b>'+arrow('shiftMonth(-1,true)','left','上个月')+arrow('shiftMonth(1,true)','right','下个月')+'</div><div class="dates">'+seq(7,i=>'<small>'+week[i]+'</small>')+seq(length,i=>{
  const s=add(first,i),busy=state.bookings.some(b=>approved(b)&&b.day===s)
  return btn("choose('"+s+"',0)",'<span>'+ +s.slice(8)+'</span>',[s===date?'chosen':s===today()?'today':s.slice(0,7)!==month.slice(0,7)?'dim':'',busy?'has':''].join(' '),'aria-label="'+s+'"')
 })+'</div></section>'
}
function calendar(){
 const start=monday(date),end=add(start,6)
 const title=mode===2?ym(month):mode?cn(start)+' – '+cn(end):cn(date)+'<span>周'+week[weekday(date)]+'</span>'
 const bar='<div class="calbar"><h2>'+title+'</h2>'+btn('choose(today())','今天','today-btn')+
  '<div class="arrows">'+arrow('move(-1)','left','上一'+['天','周','月'][mode])+arrow('move(1)','right','下一'+['天','周','月'][mode])+'</div></div>'
 if(mode===2){
  const first=monday(month)
  return bar+'<div class="month">'+seq(7,i=>'<small>周'+week[i]+'</small>')+seq(42,i=>{
   const s=add(first,i),n=state.bookings.filter(b=>approved(b)&&b.day===s).length
   return btn("choose('"+s+"',0)",'<b>'+ +s.slice(8)+'</b><small>'+(n?n+' 条':'')+'</small>',s===today()?'today':s.slice(0,7)!==month.slice(0,7)?'dim':'')
  })+'</div><p class="caption">点击日期选择时段，数字表示已批准的预约数。</p>'
 }
 if(mode===1){
  return bar+'<div class="week">'+seq(7,i=>{
   const s=add(start,i),rows=state.bookings.filter(b=>approved(b)&&b.day===s).sort((a,b)=>a.start-b.start)
   return '<div class="weekrow">'+btn("choose('"+s+"',0)",'<small>周'+week[i]+'</small><b>'+ +s.slice(8)+'</b>',s===today()?'today':'')+
    '<div>'+(rows.length?rows.map(b=>btn('detail('+b.id+')',esc(b.person)+'　'+times(b),'event')).join(''):'<small>暂无预约</small>')+'</div>'+
    btn("choose('"+s+"',0)",'查看'+icon('right'),'link')+'</div>'
  })+'</div>'
 }
 const strip='<div class="strip">'+seq(7,i=>{
  const s=add(start,i)
  return btn("choose('"+s+"')",'<small>周'+week[i]+'</small><b>'+ +s.slice(8)+'</b>',s===date?'chosen':'')
 })+'</div>'
 return bar+strip+'<div class="legend"><b>选择时段</b><span>可选</span><span>已选</span><span>已预约</span><span>不可选</span></div>'+
 [[480,8,'上午','morning'],[720,12,'下午','sun'],[1080,8,'晚上','moon']].map(([base,n,name,k])=>
  '<div class="group"><h3 class="'+k+'">'+icon(k)+name+'</h3><div class="slots">'+seq(n,i=>slot(base+i*30))+'</div></div>').join('')+
  '<div class="selection">'+selection()+'</div>'
}
function slot(m){
 const b=occupied(date,m,m+30),disabled=past(date,m)||!device().active
 const selected=range&&m>=range.start&&m<range.end
 const label=time(m)+' – '+time(m+30)
 return btn(b?'detail('+b.id+')':'pick('+m+')',time(m)+'<span> – '+time(m+30)+'</span>',
  b?'taken':disabled?'unavailable':selected?'picked':'free',
  'data-slot="'+m+'" aria-label="'+label+(b?' 已预约':'')+'" '+(b?'title="'+esc(b.person)+' · 查看预约"':disabled?'disabled':'aria-pressed="'+!!selected+'"'))
}
function pick(m){
 if(past(date,m)||!device().active||occupied(date,m,m+30))return refresh()
 if(!range||range.end-range.start>30)range={start:m,end:m+30}
 else if(m===range.start)range=null
 else{
  const start=Math.min(range.start,m),end=Math.max(range.end,m+30)
  if(occupied(date,start,end))return toast('所选时段内已有预约，请选择连续空闲时段')
  range={start,end}
 }
 paintSelection()
}
function paintSelection(){
 document.querySelectorAll('.slots button[aria-pressed]').forEach(el=>{
  const m=Number(el.dataset.slot)
  const hit=!!range&&m>=range.start&&m<range.end
  el.className=hit?'picked':'free'
  el.setAttribute('aria-pressed',hit)
 })
 $('.selection').innerHTML=selection()
}
function selection(){
 let line=device().active?'请选择预约时段':'仪器暂停预约'
 if(past(date,1290))line='当天已无可选时段'
 if(range)line='<b>'+times(range)+'</b><small>共 '+duration(range.start,range.end)+'</small>'+btn('range=null;paintSelection()','清空','link')
 return '<div>'+(range?line:'<span>'+line+'</span><small class="slot-tip">每格 30 分钟，点击首尾可连选</small>')+'</div>'+btn('book()',icon('plus')+(state.admin?'新建预约':'申请预约'),'primary',device().active?'':'disabled')
}
function modal(title,html,submit,save='确认'){
 dlg.innerHTML='<form><div class="bar"><h2 id="dialog-title">'+title+'</h2>'+btn('dlg.close()',icon('close'),'close','aria-label="关闭"')+'</div>'+html+
  '<div id="error" role="alert"></div>'+(submit?'<footer>'+btn('dlg.close()','取消','secondary')+'<button class="primary">'+save+'</button></footer>':'')+'</form>'
 const f=dlg.querySelector('form')
 f.onsubmit=e=>{e.preventDefault();submit?.(Object.fromEntries(new FormData(f)))}
 if(!dlg.open)dlg.showModal()
 dlg.scrollTop=0
}
function field(label,key,val='',type='text',extra='required maxlength="128"'){
 return '<label>'+label+'<input name="'+key+'" value="'+esc(val)+'" type="'+type+'" '+extra+'></label>'
}
function options(a,v){return a.map(([key,label])=>'<option value="'+key+'" '+(key==v?'selected':'')+'>'+esc(label)+'</option>').join('')}
function book(b){
 if(!device().active)return toast('仪器已暂停预约')
 let day=b?.day||date,start=b?.start??range?.start,end=b?.end??range?.end
 if(start==null){
  if(day<today())day=today()
  start=day===today()?Math.max(480,Math.ceil((minute()+1)/30)*30):480
  while(start<1320&&occupied(day,start,start+30))start+=30
  while(start>=1320){
   day=add(day,1);start=480
   while(start<1320&&occupied(day,start,start+30))start+=30
  }
  end=start+30
 }
 const slots=Array.from({length:29},(_,i)=>[480+i*30,time(480+i*30)])
 const label=b?'修改预约':state.admin?'新建预约':'申请预约'
 modal(label,
  '<div class="formdevice">'+icon('calendar')+esc(device().name)+'<small>北京时间</small></div>'+
  field('预约日期','day',day,'date','required min="'+today()+'" max="9999-12-31"')+
  '<div class="pair"><label>开始时间<select name="start" onchange="this.form.elements.end.value=+this.value+30">'+options(slots.slice(0,-1),start)+'</select></label><label>结束时间<select name="end">'+options(slots.slice(1),end)+'</select></label></div>'+
  field('申请人姓名','person',b?.person,'text','required maxlength="24" placeholder="请输入真实姓名" autocomplete="name"')+
  field('备注（选填）','note',b?.note,'text','maxlength="200" placeholder="填写实验用途或其他说明"')+
  '<p class="hint">'+(state.admin?'管理员提交后直接生效，同时段的待审批申请将自动驳回。':'管理员批准后生效。'+(state.mail?.ready?(state.mail.applicant?'审批结果将通知 '+esc(maskAddress(state.mail.applicant))+'。':'可在「我的申请」绑定邮箱，接收审批结果。'):'请在本浏览器的「我的申请」查看进度。'))+'</p>',
  x=>{
   const data={...x,action:'book',device:device().id,start:+x.start,end:+x.end,id:b?.id}
   if(data.end<=data.start)return $('#error').textContent='结束时间必须晚于开始时间'
   if(past(data.day,data.start))return $('#error').textContent='请选择尚未开始的时段'
   if(state.admin&&conflicts(data.day,data.start,data.end).length&&!confirm('这个时段还有待审批申请，继续后会自动驳回。确定保存吗？'))return
   post(data,result=>result.review==='pending'?'申请已提交，等待管理员审批':b?'修改成功':'预约已生效',result=>{
    date=x.day;month=date.slice(0,7)+'-01';mode=0;filter='全部';query=''
    tab=result.review==='pending'?1:0
    window.scrollTo(0,0)
   })
  },b?'保存修改':state.admin?'确认预约':'提交申请')
}
function records(){
 const choices=tab===2?['全部','已批准','使用中','已结束']:['全部','待审批','已批准','已驳回','已过期','已取消']
 const caption=tab===1?'这里显示本浏览器提交的申请，清除浏览器数据后将无法在此查看。':tab===3?'请在开始时间前处理申请。批准后，相同时段的其他申请会自动驳回。':'日历和预约记录只展示已获批准的预约。'
 return (tab===1||tab===3?mailBanner():'')+'<section class="records"><div class="controls"><div class="search">'+icon('search')+'<input type="search" id="query" value="'+esc(query)+'" oninput="query=this.value;list()" placeholder="姓名、日期或 #编号"></div><select aria-label="筛选状态" onchange="filter=this.value;list()">'+options(choices.map(v=>[v,v==='全部'?'全部状态':v]),filter)+'</select></div><p class="caption">'+caption+'</p><div id="list"></div></section>'
}
function badge(b){
 const label=status(b)
 return '<span class="badge '+(pending(b)?'waiting':label==='已驳回'?'rejected':['已批准','使用中'].includes(label)?'approved':'')+'">'+label+'</span>'
}
function list(){
 const q=query.toLowerCase().trim()
 const rows=state.bookings.filter(b=>tab===1?b.mine:tab===2?approved(b):state.admin)
 .filter(b=>filter==='全部'||(filter==='已批准'&&tab!==2?approved(b):status(b)===filter))
 .filter(b=>q.startsWith('#')?q==='#'+b.id:[b.person,b.day,cn(b.day),times(b)].join(' ').toLowerCase().includes(q))
 .sort((a,b)=>tab===1?b.id-a.id:tab===3&&filter==='待审批'?a.day.localeCompare(b.day)||a.start-b.start||a.id-b.id:b.day.localeCompare(a.day)||b.start-a.start||b.id-a.id)
 const zero=q?'没有匹配的申请':tab===3&&filter==='待审批'?'暂无待审批申请':tab===1&&filter==='全部'?'还没有提交申请':'暂无记录'
 $('#list').innerHTML=rows.map(b=>btn('detail('+b.id+')',
  '<div class="who"><b>'+esc(b.person)+'</b><small>'+esc(device().name)+' · #'+b.id+'</small></div>'+
  '<div class="when">'+b.day+' 周'+week[weekday(b.day)]+'<small>'+times(b)+'</small></div>'+badge(b)+icon('right'),'record')).join('')||
  '<div class="empty">'+icon(tab===3?'review':'calendar')+'<h3>'+zero+'</h3>'+(tab===1&&!q?btn('go(0)','查看预约日历','link'):'')+'</div>'
}
function detail(id){
 const b=find(id)
 if(!b)return toast('记录已更新，请刷新后查看')
 let extra='',actions=''
 if(state.admin&&pending(b)){
  const other=conflicts(b.day,b.start,b.end).length-1
  if(other>0)extra='<p class="warning">批准将自动驳回另外 '+other+' 条时间冲突的申请。</p>'
  if(!device().active)extra='<p class="warning">仪器暂停预约，请先开放预约再批准。</p>'
  actions=btn('reject('+id+')','驳回','danger')+btn("post({action:'approve',id:"+id+"},'已批准预约')",icon('check')+'批准','primary',device().active?'':'disabled')
 }else if(state.admin&&approved(b)&&!past(b.day,b.end)){
  actions=btn('cancelBooking('+id+')','取消预约','danger')+(!past(b.day,b.start)?btn('book(find('+id+'))','修改预约','primary'):'')
 }else if(pending(b))extra='<p class="hint">正在等待管理员审批，尚未占用此时段。</p>'
 else if(status(b)==='已过期')extra='<p class="hint">开始前未获批准，请重新申请。</p>'
 const pairs=[['申请编号','#'+b.id],['仪器',device().name],['申请人',b.person],['预约日期',b.day+' 周'+week[weekday(b.day)]],['使用时间',times(b)]]
 if(b.mine||state.admin)pairs.push(['备注',b.note||'无'])
 if(b.reason)pairs.push(['驳回原因',b.reason])
 modal('申请详情','<dl><div><dt>状态</dt><dd>'+badge(b)+'</dd></div>'+pairs.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>'+extra+(actions?'<footer>'+actions+'</footer>':''))
}
function reject(id){
 modal('驳回申请',field('驳回原因（选填）','reason','','text','maxlength="120" placeholder="申请人可查看驳回原因"'),x=>post({...x,action:'reject',id},'申请已驳回'),'确认驳回')
}
function cancelBooking(id){
 modal('取消预约','<p>取消后该时段将重新开放预约。</p>',()=>post({action:'cancel',id},'预约已取消'),'确认取消')
}
function equipment(){
 if(!state.admin)return account()
 const d=device()
 modal('仪器设置',field('仪器名称','name',d.name,'text','required maxlength="30"')+field('型号（选填）','model',d.model,'text','maxlength="50"')+
  '<label>预约状态<select name="active">'+options([[1,'开放预约'],[0,'暂停预约（保留已有预约）']],+d.active)+'</select></label>',
  x=>post({...x,color:0,active:!!+x.active,id:d.id,action:'device'},'仪器已保存'),'保存')
}
function account(action='login',onLogin){
 if(state.admin&&action==='login'){
  return modal('管理员',btn('dlg.close();go(3)',icon('review')+'申请审批'+icon('right'),'menu')+
   btn("mailPanel('admin')",icon('mail')+'邮件通知'+icon('right'),'menu')+
   btn('equipment()',icon('edit')+'仪器设置'+icon('right'),'menu')+
   btn("account('password')",icon('user')+'修改密码'+icon('right'),'menu')+
   btn("post({action:'logout'},'已退出登录',()=>{tab=0;query=''})",'退出登录','signout'))
 }
 const reset=action==='reset',change=action==='password'
 const password=field(reset?'重置口令':change?'原密码':'管理员密码',reset?'phrase':'password','','password','required maxlength="128" autocomplete="'+(reset?'off':'current-password')+'"')
 const input=(label,k)=>field(label,k,'','password','required minlength="8" maxlength="128" autocomplete="new-password"')
 const extra=change||reset?input('新密码（至少 8 位）','newpass')+input('确认新密码','repeat'):btn("account('reset')",'忘记密码？','link forgot')
 modal(reset?'重置管理员密码':change?'修改密码':'管理员登录',password+extra,x=>{
  if(x.newpass!==x.repeat)return $('#error').textContent='两次输入的密码不一致'
  post({action,password:x.password,phrase:x.phrase,newpass:x.newpass},reset?'密码已重置，请使用新密码登录':change?'密码已修改':'登录成功',()=>{
   if(action==='login'){tab=3;filter='待审批';query='';window.scrollTo(0,0)}
   if(reset){tab=0;query=''}
  }).then(ok=>{
   if(ok&&action==='login'&&state.admin)onLogin?.()
  })
 },reset?'重置密码':change?'保存密码':'登录')
}
const mailScope=()=>tab===3?'admin':'applicant'
function mailBanner(){
 const scope=mailScope(),admin=scope==='admin',m=state.mail||{}
 const address=m[scope]
 const label=admin?'新申请提醒':'审批结果通知'
 const desc=!m.ready?(admin?'配置发件服务后可绑定收件邮箱':'邮件暂未开启，审批结果可在本页查看'):
   address?'已绑定 '+maskAddress(address):admin?'绑定邮箱，有新申请时自动提醒':'绑定邮箱，批准或驳回时自动提醒'
 const action=admin&&!m.ready?'配置发信':!m.ready?'了解详情':address?'管理':'绑定邮箱'
 const status=admin&&m.failed?' · '+m.failed+' 封待重试':''
 return '<section class="mail-banner"><i>'+icon('mail')+'</i><div><b>'+label+'</b><small>'+esc(desc)+status+'</small></div>'+
  btn(admin&&!m.ready?'setupSender()':m.ready&&!address?'bindEmail(mailScope())':'mailPanel(mailScope())',action,'link')+'</section>'
}
function maskAddress(address){
 const [name,domain]=address.split('@')
 return name.slice(0,2)+'•••@'+domain
}
function mailPanel(scope){
 const admin=scope==='admin',m=state.mail||{}
 if(admin&&!state.admin)return account()
 const address=m[scope]
 const summary=admin?'申请人提交预约申请后，系统会向这个邮箱发送待审批提醒。':'绑定后，本浏览器提交的申请获批或被驳回时，你会收到邮件。请勿在公共电脑上绑定个人邮箱。'
 let body='<p class="hint">'+summary+'</p>'
 if(!m.ready)body+='<p class="warning">管理员尚未配置发件服务。预约与审批可正常进行。</p>'
 if(address)body+='<div class="bound">'+icon('check')+esc(address)+'</div>'
 if(m.ready)body+=btn("bindEmail('"+scope+"')",address?'更换邮箱':'绑定邮箱','primary wide')
 if(address)body+=btn("removeEmail('"+scope+"')",'解除绑定','link wide')
 if(admin){
  body+='<div class="mail-service"><b>发件服务</b><p class="hint">EmailJS · '+(m.ready?'已启用':'尚未启用')+'</p>'+
   (m.configurable?btn('setupSender()',m.ready?'更换发件配置':'配置发件服务','link'):'')+'</div>'
  if(m.ready)body+='<p class="hint">等待发送 '+m.pending+' 封　发送失败 '+m.failed+' 封</p>'
  if(m.failed&&m.ready)body+=btn("post({action:'mailRetry'},'已重新加入发送队列')",'重试失败邮件','secondary wide')
 }
 modal(admin?'管理员邮件通知':'审批结果通知',body)
}
function verificationFields(scope,notice){
 return '<div class="code-line">'+field('邮箱验证码','code','','text','required inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6 位验证码"')+
  btn("sendCode('"+scope+"')",'获取验证码','secondary','id="getCode"')+'</div>'+
  '<p class="hint" id="codeHint" role="status">'+notice+'</p>'
}
function setupRequest(x,action){
 return {action,provider:'emailjs',serviceId:x.serviceId.trim(),templateId:x.templateId.trim(),
  publicKey:x.publicKey.trim(),privateKey:x.privateKey.trim(),email:x.email.trim(),code:x.code?.trim()}
}
function setupSender(){
 if(!state.admin)return account()
 if(!state.mail?.configurable)return mailPanel('admin')
 const link=(path,text)=>'<a href="https://dashboard.emailjs.com/'+path+'" rel="noreferrer" target="_blank">'+text+'</a>'
 const secret='required minlength="8" maxlength="256" autocomplete="new-password" placeholder="粘贴密钥"'
 const setup=(state.usingDefault?'<p class="warning">建议先到「管理员 → 修改密码」更改公开的默认密码，再配置发信。</p>':'')+
  '<details class="setup-guide"><summary>如何设置 EmailJS 免费版？</summary><ol class="mail-steps">'+
  '<li>'+link('sign-up','注册免费账号')+'，在 '+link('admin','Email Services')+' 连接发件邮箱，复制 Service ID。</li>'+
  '<li>在 '+link('admin/templates','Email Templates')+' 新建模板，按下表替换内容，保存后复制 Template ID。不要填固定收件人，清空抄送、密送和自动回复。</li></ol>'+
  '<div class="template-vars">'+[['To Email','to_email'],['Subject','subject'],['Content','message']].map(([label,v])=>
   '<div><span>'+label+'</span><code>{{'+v+'}}</code>'+btn('copyVariable(this)','复制','link')+'</div>').join('')+'</div>'+
  '<ol class="mail-steps" start="3"><li>在 '+link('admin/account/security','Security')+' 选择 Server-side，允许服务器通过私钥发信。从 '+link('admin/account','Account')+' 复制两项密钥。请勿在聊天中分享。</li>'+
  '<li>填写下方设置，用管理员邮箱收取验证码。输入后点击「验证并启用」。</li></ol></details>'+
  '<div class="setup-fields">'+
  field('Service ID','serviceId','','text','required maxlength="100" autocomplete="off" placeholder="service_…"')+
  field('Template ID','templateId','','text','required maxlength="100" autocomplete="off" placeholder="template_…"')+
  field('Public Key','publicKey','','password',secret)+field('Private Key','privateKey','','password',secret)+'</div>'+
  field('管理员收件邮箱','email',state.mail.admin,'email','required maxlength="254" autocomplete="email" placeholder="接收验证码和新申请提醒"')+
  verificationFields('setup','获取验证码会发送一封邮件。验证码 10 分钟有效，验证后加密保存配置并绑定收件邮箱。')
 modal('配置发件服务',setup,x=>post(setupRequest(x,'mailSetup'),'EmailJS 已启用，管理员邮箱已绑定'),'验证并启用')
}
async function copyVariable(button){
 const element=button.previousElementSibling
 try{
  await navigator.clipboard.writeText(element.textContent)
  button.textContent='已复制'
  setTimeout(()=>button.textContent='复制',1800)
 }catch{
  const range=document.createRange()
  range.selectNodeContents(element)
  const selection=window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  button.textContent='请复制'
 }
}
function bindEmail(scope){
 modal(scope==='admin'?'绑定管理员邮箱':'绑定申请人邮箱',
  field('收件邮箱','email','','email','required maxlength="254" autocomplete="email" placeholder="QQ、163 或学校邮箱"')+
  verificationFields(scope,'验证码 10 分钟内有效。邮件由 EmailJS 发送，绑定后可随时解除。'+(scope==='applicant'?'仅关联本浏览器内的申请，请勿在公共电脑绑定。':'')),
  x=>post({action:'mailBind',scope,email:x.email.trim(),code:x.code.trim()},'绑定成功，已开启邮件通知'),'确认绑定')
}
async function sendCode(scope){
 const form=dlg.querySelector('form'),control=form.elements.email,button=$('#getCode')
 const fields=Array.from(form.querySelectorAll('input:not([name=code])'))
 if(saving||!fields.every(el=>el.reportValidity()))return
 saving=true
 const err=$('#error')
 err.textContent=''
 button.disabled=true
 fields.forEach(el=>el.readOnly=true)
 const submit=form.querySelector('footer .primary')
 submit.disabled=true
 button.textContent='发送中…'
 try{
  form.elements.code.value=''
  await requestAction(scope==='setup'?setupRequest(Object.fromEntries(new FormData(form)),'mailSetupCode'):
   {action:'mailCode',scope,email:control.value.trim()})
  if(!form.isConnected||!dlg.open)return
  form.querySelector('#codeHint').textContent='验证码已发出，10 分钟内有效。若未收到，请查看垃圾邮件。'
  form.elements.code.focus()
  let left=60
  const tick=()=>{
   if(!button.isConnected||!dlg.open)return
   button.disabled=left>0
   button.textContent=left>0?left+' 秒后重发':'重新发送'
   if(left>0){left--;setTimeout(tick,1000)}
  }
  tick()
 }catch(e){
  err.textContent=e.message
  button.disabled=false
  button.textContent='重新发送'
 }finally{
  fields.forEach(el=>el.readOnly=false)
  submit.disabled=false
  saving=false
 }
}
function removeEmail(scope,token){
 modal('停止邮件通知','<p>确认解除此邮箱的通知绑定吗？已有申请和预约将保留。</p>',
  ()=>post(token?{action:'mailUnsubscribe',token}:{action:'mailUnbind',scope},'已解除邮箱绑定'),'确认解绑')
}
function mailRoute(){
 const route=location.hash.slice(1)
 if(!state||!route)return
 history.replaceState(null,'',location.pathname+location.search)
 if(route==='mine')go(1)
 else if(route==='review')state.admin?go(3):account()
 else if(route==='notifications'){
  const openSettings=()=>state.mail?.ready?mailPanel('admin'):setupSender()
  state.admin?openSettings():account('login',openSettings)
 }
 else if(/^unsubscribe=[0-9a-f-]{36}$/i.test(route))removeEmail(null,route.slice('unsubscribe='.length))
}
function help(){
 modal('预约帮助','<p>开放时段为北京时间 08:00 至 22:00。点击第一格和最后一格，即可选择连续时段。也可在申请表中调整时间。</p><p>个人申请获批后才会出现在日历上。管理员批准一份申请后，系统会驳回同时段的其他申请。开始前未获批准的申请会过期。</p><p>请使用提交申请时的浏览器查看「我的申请」。清除网站数据会丢失查询凭据。公共电脑上请勿填写敏感信息。</p><p>如需取消或修改，请联系管理员。管理员登录后可审批申请、设置仪器或修改密码。</p><p>在「我的申请」绑定收件邮箱可接收审批结果。管理员在「邮件通知」配置发件服务，并单独绑定新申请提醒邮箱。</p>')
}
dlg.addEventListener('cancel',e=>{if(saving)e.preventDefault()})
dlg.addEventListener('close',()=>{if(!dlg.open)dlg.replaceChildren()})
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!dlg.open)refresh()})
window.addEventListener('hashchange',mailRoute)
refresh().then(mailRoute)
setInterval(()=>{if(!document.hidden&&!dlg.open&&!saving)refresh(false)},30000)
