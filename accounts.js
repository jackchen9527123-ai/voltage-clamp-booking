// Sessions live in HttpOnly cookies. Notify other tabs of a change without
// copying a password, a phone number or a session token into browser storage.
const accountUpdates=typeof BroadcastChannel==='function'?new BroadcastChannel('clamp-sessions'):null
function clearPrivateView(){
 ++requestId
 clearTimeout(permissionTimer)
 if(dlg.open)dlg.close()
 dlg.replaceChildren()
 state=undefined
 tab=0
 query=''
 range=null
 filter='全部'
 $('output').hidden=true
 main.innerHTML='<p class="loading">正在更新账号信息…</p>'
 $('#booking-tabs').replaceChildren()
 $('#member').hidden=true
 $('#admin').hidden=true
}
function sessionChanged(){
 if(saving)return setTimeout(sessionChanged,500)
 clearPrivateView()
 refresh()
}
if(accountUpdates)accountUpdates.onmessage=sessionChanged
window.addEventListener('pageshow',e=>{if(e.persisted)sessionChanged()})

function drawAccount(){
 const admin=$('#admin'),member=$('#member')
 admin.hidden=!!state.user
 admin.setAttribute('aria-label',state.admin?'管理员':'管理员登录')
 admin.innerHTML=state.admin?icon('user')+'管理员':'管理员<span>登录</span>'
 member.hidden=state.admin
 member.innerHTML=icon('user')+'<span>'+esc(state.user?.username||'登录 / 注册')+'</span>'
 member.title=state.user?'我的账号 · '+state.user.username:'登录 / 注册'
}

function memberAccount(){
 if(!state)return
 if(!state.user)return userAccess()
 modal('我的账号',
  '<div class="member-profile">'+icon('user')+'<div><b>'+esc(state.user.username)+'</b><small>'+esc(state.user.phone)+'</small></div></div>'+
  '<div id="memberPermission">'+permissionNotice()+'</div>'+
  btn('dlg.close();go(1)',icon('list')+'我的申请'+icon('right'),'menu')+
  btn("mailPanel('applicant')",icon('mail')+'审批结果通知'+icon('right'),'menu')+
  btn('userPassword()',icon('edit')+'修改密码'+icon('right'),'menu')+
  btn("post({action:'userLogout'},'已退出登录')",'退出登录','signout'))
}

// A mailed link may be opened while the other role is signed in.
function switchAccount(next){
 const admin=state.admin
 modal('切换账号','<p>此页面需要登录'+(admin?'个人':'管理员')+'账号。是否退出当前账号并继续？</p>',
  async()=>{
   const ok=await post({action:admin?'logout':'userLogout'},'已退出登录')
   if(ok&&state)next()
  },'退出并继续')
}
function userAccess(register=false,onLogin){
 if(!state||saving)return
 if(state.admin)return switchAccount(()=>userAccess(register,onLogin))
 if(state.user)return memberAccount()
 const identity=field(register?'用户名':'用户名或手机号','username','','text',
  'required autocomplete="username" autocapitalize="none" spellcheck="false" '+
  (register?'minlength="2" maxlength="24" placeholder="2–24 位，中文、字母、数字、_ 或 -"':'maxlength="32" placeholder="请输入用户名或手机号"'))
 const phone=field('手机号码','phone','','tel','required maxlength="32" inputmode="tel" autocomplete="tel" placeholder="请输入本人手机号码"')
 const password=field('密码','password','','password','required minlength="8" maxlength="128" autocomplete="'+(register?'new-password':'current-password')+'" placeholder="'+(register?'至少 8 位':'请输入密码')+'"')
 const info=register?'请使用本人手机号。预约获批后，仅本人、管理员和经授权的组内成员可查看姓名及手机号。':'忘记密码请联系管理员。拿到临时密码后，在这里登录并设置新密码。'
 modal('个人账号',
  '<div class="switch access-tabs">'+['登录','注册'].map((t,i)=>
   '<button type="button" aria-label="'+(i===+register?'当前页面 · ':'')+t+'" aria-pressed="'+(i===+register)+'" class="'+(i===+register?'selected':'')+'">'+t+'</button>').join('')+'</div>'+
  identity+(register?phone:'')+password+'<p class="hint">'+info+'</p>',
  async x=>{
   const ok=await post({...x,username:x.username.trim(),action:register?'register':'userLogin'},register?'注册成功，已登录':'登录成功')
   if(ok?.mustChangePassword)return replaceTemporaryPassword(x.username.trim(),x.password,onLogin)
   completeSignIn(ok,onLogin)
  },register?'注册并登录':'登录')
 dlg.querySelectorAll('.access-tabs button').forEach((el,i)=>{
  if(i!==+register)el.onclick=()=>userAccess(!!i,onLogin)
 })
}

function completeSignIn(ok,onLogin){
 if(ok&&state?.user)onLogin?.()
 else if(ok&&state)toast('登录状态未保存，请允许此站点使用 Cookie 后重新登录')
}

// Keep the temporary password inside this form's handler, never in state or an input attribute.
function replaceTemporaryPassword(username,password,onLogin){
 const input=(label,name)=>field(label,name,'','password','required autocomplete="new-password" minlength="8" maxlength="128"')
 modal('设置新密码',
  '<input type="hidden" name="username" autocomplete="username" value="'+esc(username)+'">'+
  '<p class="hint">已验证临时密码。请为 '+esc(username)+' 设置自己的新密码，保存后即可登录。</p>'+
  input('新密码（至少 8 位）','newpass')+input('确认新密码','repeat'),
  async({newpass,repeat})=>{
   if(newpass!==repeat)return $('#error').textContent='两次输入的密码不一致'
   if(newpass===password)return $('#error').textContent='新密码不能与临时密码相同'
   const ok=await post({action:'userLogin',username,password,newpass},'新密码已保存，已登录')
   completeSignIn(ok,onLogin)
  },'保存并登录')
}

function userPassword(){
 if(!state.user)return userAccess()
 const newPassword=(label,key)=>field(label,key,'','password','required autocomplete="new-password" minlength="8" maxlength="128"')
 modal('修改密码',
  '<input type="hidden" name="username" autocomplete="username" value="'+esc(state.user.username)+'">'+
  field('原密码','password','','password','required autocomplete="current-password" maxlength="128"')+
  newPassword('新密码（至少 8 位）','newpass')+newPassword('确认新密码','repeat')+
  '<p class="hint">修改后，其他设备需要重新登录。</p>',
  x=>{
   if(x.newpass!==x.repeat)return $('#error').textContent='两次输入的密码不一致'
   post({action:'userPassword',password:x.password,newpass:x.newpass},'密码已修改')
  },'保存密码')
}

function linkBooking(id){
 if(!state.admin)return account()
 const b=find(id)
 if(!b||b.username)return toast('记录已更新，请刷新后查看')
 modal('关联个人账号',
  feedbackSummary(b)+
  '<p class="warning">请先核实本人身份。关联后，该账号可查看本条预约的备注、反馈及照片，并可补交反馈。此操作不可撤销。</p>'+
  field('申请人用户名','username','','text','required maxlength="24" autocomplete="off" placeholder="请填写已注册的用户名"')+
  (b.phone?'<p class="hint">账号手机号须与此记录中的 '+esc(b.phone)+' 一致。</p>':
   field('补填本人注册手机号','phone','','tel','required maxlength="32" inputmode="tel" autocomplete="off" placeholder="输入申请人注册时的手机号"')+
   '<p class="hint">记录已获批时，经授权的组内成员可点击查看补填的手机号。</p>')+
  '<label class="confirm-owner"><input type="checkbox" required>我已向预约人核实用户名和手机号</label>',
  x=>post({action:'linkBooking',id,username:x.username.trim(),phone:x.phone},'已关联个人账号'),'确认关联')
}
