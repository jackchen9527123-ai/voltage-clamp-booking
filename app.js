const $=q=>document.querySelector(q),dlg=$('dialog'),main=$('main')
const paths={calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M7 14h1m4 0h1m4 0h.2M7 17h1m4 0h1',list:'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6m-6 4h5',device:'M4 4h16q2 0 2 2v10H2V6q0-2 2-2M12 16v4m-5 0h10M5 10h3l2-3 3 6 2-3h4',user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2',help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17h.1',plus:'M5 12h14M12 5v14',left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',close:'M6 6l12 12M6 18L18 6',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',check:'M5 12l5 5L20 7'}
const icon=k=>'<svg viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>'
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('')
const iso=d=>d.toISOString().slice(0,10),add=(s,n)=>iso(new Date(+new Date(s)+n*86400000)),weekday=s=>(new Date(s).getUTCDay()+6)%7,monday=s=>add(s,-weekday(s)),cn=s=>+s.slice(5,7)+'月'+ +s.slice(8)+'日',ym=s=>s.slice(0,4)+'年'+ +s.slice(5,7)+'月'
const clock=()=>new Date(Date.now()+28800000),today=()=>iso(clock()),minute=()=>clock().getUTCHours()*60+clock().getUTCMinutes(),time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
const colors=['#3676ed','#0aa486','#8957df','#eb8a28','#db5493','#43869c'],week='一二三四五六日',titles=['预约日历','预约记录','仪器管理']
let date=today(),month=date.slice(0,7)+'-01',tab=0,mode=1,state,hidden=new Set(),timer,query='',demo=false
const dev=id=>state.devices.find(d=>d.id===id),btn=(fn,t,c='')=>'<button type="button" class="'+c+'" onclick="'+fn+'">'+t+'</button>'
function toast(t){clearTimeout(timer);$('output').hidden=false;$('output').textContent=t;timer=setTimeout(()=>$('output').hidden=true,3500)}
async function refresh(){
 try{const r=await fetch('/api');if(!r.ok)throw Error();let first=!state;state=await r.json();if(first&&!state.bookings.length&&!state.admin&&!localStorage.noDemo)demo=true;if(state.bookings.length)demo=false;draw()}catch(e){toast('加载失败，请刷新页面重试');console.error(e)}
}
async function post(data,msg,done){
 const el=dlg.open?$('#error'):null
 try{
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 const body=await r.json()
 if(!r.ok)throw Error(body)
 dlg.close();demo=false;done?.();await refresh();toast(msg)
 }catch(e){if(el)el.textContent=e.message;else toast(e.message)}
}
function go(i){tab=i;query='';demo=false;draw()}
function select(s){date=s;month=s.slice(0,7)+'-01';draw()}
function shift(n){let d=new Date(month);d.setUTCMonth(d.getUTCMonth()+n);month=iso(d);if(mode===2)date=month;draw()}
function changeMode(i){mode=i;month=date.slice(0,7)+'-01';draw()}
function move(n){mode===2?shift(n):select(add(date,n*(mode?7:1)))}
function draw(){
 $('nav').innerHTML=titles.map((t,i)=>btn('go('+i+')',icon(['calendar','list','device'][i])+t,i===tab?'on':'')).join('')
 $('#help').innerHTML=icon('help')
 $('#admin').innerHTML='<i>'+icon('user')+'</i>'+(state.admin?'管理员':'管理员登录')
 main.innerHTML='<div class="title"><h1>'+titles[tab]+'</h1>'+ (tab===2?btn('equipment()',icon('plus')+'添加仪器','primary'):btn('book()',icon('plus')+'新建预约','primary'))+'</div>'+(tab===0?'<div class="layout"><aside>'+mini()+filters()+'</aside><section class="sheet">'+schedule()+'</section></div>':tab===1?records():equipmentList())
 if(state.usingDefault)main.insertAdjacentHTML('afterbegin','<div class="reminder">正在使用默认管理员密码，请尽快修改。'+btn('account(true)','修改密码','link')+'</div>')
 if(tab===1)list()
}
function mini(){
 let first=monday(month)
 return '<section class="mini"><div class="bar"><b>'+ym(month)+'</b>'+btn('shift(-1)',icon('left'))+btn('shift(1)',icon('right'))+'</div><div class="dates">'+seq(7,i=>'<small>'+week[i]+'</small>')+seq(add(first,35).slice(0,7)===month.slice(0,7)?42:35,i=>{
 let s=add(first,i)
 return btn("select('"+s+"')",+s.slice(8),[s===date?'chosen':s===today()?'today':s.slice(0,7)!==month.slice(0,7)?'dim':'',mode===1&&monday(date)===monday(s)?'range':''].join(' '))
 })+'</div></section>'
}
function toggle(id){hidden.has(id)?hidden.delete(id):hidden.add(id);draw()}
function filters(){return '<section class="filters"><div class="bar"><b>仪器筛选</b>'+btn('allDevices()',hidden.size?'全选':'取消全选','link')+'</div>'+state.devices.map(d=>btn('toggle('+d.id+')','<i style="--c:'+colors[d.color]+'" class="'+(hidden.has(d.id)?'off':'')+'">'+icon('check')+'</i><div>'+esc(d.name)+'<small>'+esc(d.model)+(d.active?'':' · 已暂停')+'</small></div>','filter')).join('')+'</section>'}
function allDevices(){hidden=hidden.size?new Set():new Set(state.devices.map(d=>d.id));draw()}
function sample(){
 return [[0,9,2,1],[0,14,2,3],[1,10,2,2],[1,15,2,4],[2,8,2,3],[2,13,3,1],[3,9,2,4],[3,12,2,2],[3,16,2,3],[4,10,3,1],[4,14,2,4],[5,9,2,2],[5,14,2,3],[6,11,2,1]].map(([k,a,l,n],i)=>({day:add(monday(today()),k),start:a*60,end:(a+l)*60,device:n,person:'张明 李婷 王浩 陈思远 林晓 周洋 刘欣 赵晨 孙悦 吴宇 黄静 徐可 赵明 唐琪'.split(' ')[i]}))
}
function schedule(){
 const start=mode===2?monday(month):mode?monday(date):date,end=add(start,6)
 let title=mode===2?ym(month):start.slice(0,4)+'年'+cn(start)+(mode?' – '+(start.slice(0,4)===end.slice(0,4)?'':end.slice(0,4)+'年')+cn(end):'')
 let rows=(demo?sample():state.bookings).filter(b=>!b.canceled&&!hidden.has(b.device))
 let top='<div class="toolbar">'+btn("select(today())",'今天','border')+btn('move(-1)',icon('left'))+btn('move(1)',icon('right'))+'<b>'+title+'</b><div class="switch">'+['日','周','月'].map((v,i)=>btn('changeMode('+i+')',v,i===mode?'selected':'')).join('')+'</div></div>'
 if(demo)top+='<div class="sample">暂无预约，当前展示示例排期 · 可直接新建预约 '+btn('localStorage.noDemo=1;demo=false;draw()','退出示例','link')+'</div>'
 if(mode===2)return top+'<div class="month">'+seq(7,i=>'<small>周'+week[i]+'</small>')+seq(42,i=>{
 const s=add(start,i)
 return btn("date='"+s+"';changeMode(0)",+s.slice(8)+rows.filter(b=>b.day===s).map(b=>'<small style="color:'+colors[dev(b.device).color]+'">'+time(b.start)+' '+esc(dev(b.device).name)+'</small>').join(''),s===today()?'today':s.slice(0,7)!==month.slice(0,7)?'dim':'')
 })+'</div>'
 let n=mode?7:1
 return top+'<div class="scroll"><div class="grid" style="--days:'+n+'"><div class="axis">'+icon('clock')+'</div>'+seq(n,i=>{
 const s=add(start,i)
 return btn("date='"+s+"';changeMode(0)",'周'+week[weekday(s)]+'<strong>'+ +s.slice(8)+'</strong>','day '+(s===today()?'current':''))
 })+'<div class="hours">'+seq(15,i=>'<span>'+time(480+i*60)+'</span>')+'</div>'+seq(n,i=>{
 const s=add(start,i),events=rows.filter(b=>b.day===s).sort((a,b)=>a.start-b.start)
 let groups=[]
 for(let b of events){let g=groups.at(-1);if(!g||g.end<=b.start)groups.push(g={end:0,lanes:[]});g.end=Math.max(g.end,b.end);let lane=g.lanes.find(l=>l.at(-1).end<=b.start);if(!lane)g.lanes.push(lane=[]);lane.push(b)}
 return '<div class="column '+(s===today()?'now':'')+'">'+seq(28,j=>'<button title="'+s+' '+time(480+j*30)+'" onclick="book(\''+s+'\','+(480+j*30)+')"></button>')+groups.map(g=>g.lanes.map((lane,k)=>lane.map(b=>{
 const d=dev(b.device),w=100/g.lanes.length
 return '<button onclick="'+(demo?'toast(\'这是示例预约\')':'detail('+b.id+')')+'" class="event" style="--c:'+colors[d.color]+';top:calc(var(--h)*'+((b.start-480)/60)+' + 3px);height:calc(var(--h)*'+((b.end-b.start)/60)+' - 6px);left:calc('+k*w+'% + 3px);width:calc('+w+'% - 6px)"><b>'+esc(d.name)+'</b><span>'+time(b.start)+' - '+time(b.end)+'</span><span>'+icon('user')+esc(b.person)+'</span></button>'
 }).join('')).join('')).join('')+(s===today()&&minute()>=480&&minute()<1320?'<hr style="top:'+((minute()-480)/8.4)+'%">':'')+'</div>'
 })+'</div></div>'
}
function modal(title,html,submit,save='确认'){
 dlg.innerHTML='<form><div class="bar"><h2>'+title+'</h2><button type="button" onclick="dlg.close()">'+icon('close')+'</button></div>'+html+'<div id="error"></div>'+(submit?'<footer><button type="button" class="border" onclick="dlg.close()">返回</button><button class="primary">'+save+'</button></footer>':'')+'</form>'
 $('form').onsubmit=e=>{e.preventDefault();submit?.(Object.fromEntries(new FormData(e.target)))}
 if(!dlg.open)dlg.showModal()
}
function field(label,key,val='',type='text',extra='required maxlength="128"'){return '<label>'+label+'<input name="'+key+'" value="'+esc(val)+'" type="'+type+'" '+extra+'></label>'}
function options(a,v){return a.map(([key,label])=>'<option value="'+key+'" '+(key==v?'selected':'')+'>'+esc(label)+'</option>').join('')}
function book(day=date,start,b){
 let ds=state.devices.filter(d=>d.active)
 if(!ds.length)return toast('暂无开放预约的仪器')
 if(start==null){
  if(day<today())day=today()
  start=day===today()?Math.max(480,Math.ceil((minute()+1)/30)*30):540
  if(start>=1320){day=add(day,1);start=540}
 }
 let slots=Array.from({length:29},(_,i)=>[480+i*30,time(480+i*30)])
 modal(b?'修改预约':'新建预约','<label>预约仪器<select name="device">'+options(ds.map(d=>[d.id,d.name+'  '+d.model]),b?.device||ds.find(d=>!hidden.has(d.id))?.id)+'</select></label>'+field('预约日期','day',day,'date','required min="'+today()+'"')+'<div class="pair"><label>开始时间<select name="start" onchange="this.form.elements.end.value=Math.min(+this.value+120,1320)">'+options(slots.slice(0,-1),start)+'</select></label><label>结束时间<select name="end">'+options(slots.slice(1),b?.end||Math.min(1320,start+120))+'</select></label></div>'+field('预约人','person',b?.person,'text','required maxlength="24" placeholder="请输入姓名"')+field('备注（选填）','note',b?.note,'text','maxlength="200"')+'<small>北京时间 · 公开排期仅显示姓名首字，备注仅管理员可见。</small>',x=>post({...x,action:'book',device:+x.device,start:+x.start,end:+x.end,id:b?.id},b?'修改成功':'预约成功',()=>{date=x.day;month=date.slice(0,7)+'-01';hidden.delete(+x.device);tab=0}),b?'保存修改':'确认预约')
}
const status=b=>b.canceled?'已取消':b.day<today()||b.day===today()&&b.end<=minute()?'已结束':b.day===today()&&b.start<=minute()?'使用中':'已预约'
const find=id=>state.bookings.find(b=>b.id===id)
function detail(id){
 const b=find(id),d=dev(b.device)
 modal('预约详情','<h3>'+esc(d.name)+'</h3><p>'+b.day+'　'+time(b.start)+' – '+time(b.end)+'</p><p>预约人　'+esc(b.person)+'</p><p>状态　'+status(b)+'</p>'+(state.admin?'<p>备注　'+esc(b.note||'无')+'</p>':'<small>如需更改或取消，请联系管理员。</small>')+(state.admin&&['已预约','使用中'].includes(status(b))?'<footer>'+btn('cancelBooking('+id+')','取消预约','danger')+(status(b)==='已预约'?btn('book(find('+id+').day,find('+id+').start,find('+id+'))','修改预约','primary'):'')+'</footer>':''))
}
function cancelBooking(id){modal('确认取消预约？','<p>取消后该时段将重新开放预约。</p>',()=>post({action:'cancel',id},'预约已取消'),'确认取消')}
function records(){return '<section class="panel"><input placeholder="搜索仪器、预约人或日期" oninput="query=this.value;list()" value="'+esc(query)+'"><div id="list"></div></section>'}
function list(){
 $('#list').innerHTML=state.bookings.filter(b=>[dev(b.device).name,b.day,b.person].join(' ').includes(query.trim())).sort((a,b)=>b.day.localeCompare(a.day)||a.start-b.start).map(b=>btn('detail('+b.id+')','<b style="color:'+colors[dev(b.device).color]+'">'+esc(dev(b.device).name)+'</b><span>'+b.day+'　'+time(b.start)+' – '+time(b.end)+'</span><span>'+esc(b.person)+'</span><span>'+status(b)+'</span>'+icon('right'),'row')).join('')||'<p>暂无匹配的预约记录</p>'
}
function equipmentList(){return '<section class="panel">'+state.devices.map(d=>'<div class="row"><b style="color:'+colors[d.color]+'">'+esc(d.name)+'</b><span>'+esc(d.model)+'</span><span>'+(d.active?'开放预约':'暂停预约')+'</span>'+btn('equipment('+d.id+')','编辑','link')+'</div>').join('')+'</section>'}
function equipment(id){
 if(!state.admin)return account()
 let d=dev(id)
 modal(id?'编辑仪器':'添加仪器',field('仪器名称','name',d?.name,'text','required maxlength="30"')+field('型号','model',d?.model,'text','maxlength="50"')+'<label>日历颜色<select name="color">'+options(['蓝色','绿色','紫色','橙色','粉色','青色'].map((c,i)=>[i,c]),d?.color)+'</select></label><label>预约状态<select name="active">'+options([[1,'开放预约'],[0,'暂停预约（保留已有预约）']],d?+d.active:1)+'</select></label>',x=>post({...x,color:+x.color,active:!!+x.active,id,action:'device'},'仪器已保存'),'保存')
}
function account(change=false){
 if(state.admin&&!change)return modal('管理员',(state.usingDefault?'<p>当前使用默认密码。为保护预约数据，请尽快修改密码。</p>':'')+'<footer>'+btn('logout()','退出登录','border')+btn('account(true)','修改密码','primary')+'</footer>')
 const password=field(change?'原密码':'管理员密码','password','','password','required maxlength="128" autocomplete="current-password"')
 const newPassword=label=>field(label,label==='确认新密码'?'repeat':'newpass','','password','required minlength="8" maxlength="128" autocomplete="new-password"')
 modal(change?'修改密码':'管理员登录',password+(change?newPassword('新密码（至少 8 位）')+newPassword('确认新密码'):''),x=>{
  if(change&&x.newpass!==x.repeat)return $('#error').textContent='两次输入的密码不一致'
  post({action:change?'password':'login',password:x.password,newpass:x.newpass},change?'密码已修改':'登录成功')
 },change?'保存密码':'登录')
}
function logout(){post({action:'logout'},'已退出登录')}
function help(){modal('使用帮助','<p>选择日历空白时段或点击「新建预约」，填写仪器、时间和姓名即可预约。每天 08:00 至 22:00 开放，以北京时间为准。</p><p>同一仪器不能重复预约。点击预约查看详情，修改或取消请联系管理员。</p><p>管理员登录后可管理仪器和预约，点击右上角「管理员」可修改密码。</p>'+btn("dlg.close();demo=true;tab=0;mode=1;hidden.clear();select(today())",'查看示例排期','border'))}
refresh()
setInterval(()=>{if(!dlg.open&&tab===0)refresh()},30000)
