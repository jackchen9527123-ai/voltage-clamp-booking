// Images stay in this dialog until the applicant explicitly submits a report.
async function feedbackRequest(body){
 const response=await fetch('/api/feedback',{
  method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
  body:JSON.stringify(body),signal:AbortSignal.timeout(45000)
 })
 const data=await response.json()
 if(!response.ok)throw Error(typeof data==='string'?data:'暂时无法处理反馈，请稍后重试')
 return data
}
function feedbackSummary(b){
 return '<div class="feedback-summary">'+icon('calendar')+'<div><b>'+esc(device().name)+' · #'+b.id+
  '</b><small>'+esc(b.day)+'　'+times(b)+'</small></div><span>'+esc(b.person)+'</span></div>'
}
async function feedbackImage(file){
 if(!file.size||file.size>25*1024*1024)throw Error('请选择不超过 25 MB 的照片')
 const type=file.type||'image/'+file.name.split('.').pop()
 if(!/^image\/(?:jpe?g|png|webp|heic|heif|avif)$/i.test(type))throw Error('请选用 JPG、PNG 或手机相机照片')
 const url=URL.createObjectURL(file)
 const img=new Image(),canvas=document.createElement('canvas')
 try{
  // The browser applies EXIF orientation when decoding. Drawing onto a new
  // canvas bakes it into the pixels and omits the source file's GPS and EXIF.
  img.src=url
  await img.decode()
  const w=img.naturalWidth,h=img.naturalHeight
  if(!w||!h||w*h>64000000)throw Error('照片分辨率过高，请选择较小的照片')
  const ctx=canvas.getContext('2d',{alpha:false})
  for(let edge=1440;edge>=360;edge=Math.floor(edge*.75)){
   const scale=Math.min(1,edge/Math.max(w,h))
   canvas.width=Math.max(1,Math.round(w*scale))
   canvas.height=Math.max(1,Math.round(h*scale))
   ctx.fillStyle='#fff'
   ctx.fillRect(0,0,canvas.width,canvas.height)
   ctx.drawImage(img,0,0,canvas.width,canvas.height)
   for(const quality of [.84,.72,.6]){
    const photo=canvas.toDataURL('image/jpeg',quality)
    if(photo.startsWith('data:image/jpeg;base64,')&&photo.length<=320*1024*4/3)return photo
   }
  }
  throw Error('无法压缩照片，请换一张重试')
 }finally{
  canvas.width=canvas.height=0
  URL.revokeObjectURL(url)
 }
}
function feedbackForm(id){
 const b=find(id)
 if(!b?.mine||!approved(b)||!(b.feedbackDue||b.feedback))return toast('请在预约结束后登录申请账号填写反馈')
 if(b.feedback)return feedbackView(id)
 const camera='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Z"/><circle cx="12" cy="13" r="4"/></svg>'
 const gallery='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="m4 18 5-5 3 3 5-6 4 4"/></svg>'
 modal('使用反馈','<div class="feedback-form">'+feedbackSummary(b)+
  '<fieldset><legend>本次使用仪器是否正常？</legend><div class="feedback-choice">'+
  '<label><input type="radio" name="condition" value="normal" required><span>正常</span></label>'+
  '<label><input type="radio" name="condition" value="abnormal" required><span>异常</span></label></div></fieldset>'+
  '<label class="feedback-note"><span>使用说明（选填）</span><textarea name="note" rows="2" maxlength="300" placeholder="可补充使用情况，最多 300 字"></textarea></label>'+
  '<fieldset><legend>使用后照片（选填，限 1 张）</legend>'+
  '<div class="feedback-preview" hidden><img id="feedbackPreview" alt="待提交的仪器照片"><button type="button" aria-label="移除照片">'+icon('close')+'</button></div>'+
  '<div class="feedback-pickers"><button type="button">'+camera+'拍照</button><button type="button">'+gallery+'选择照片</button></div>'+
  '<input type="file" id="feedbackCamera" accept="image/*" capture="environment" hidden>'+
  '<input type="file" id="feedbackFile" accept="image/*" hidden>'+
  '<div class="feedback-message" role="status"></div>'+
  '<div class="feedback-invalid" hidden><span role="alert"></span><button type="button" class="link">不附照片</button></div></fieldset>'+
  '<small>反馈和照片仅本人及管理员可见。如需上传照片，请避开个人信息。</small></div>',submit,'提交反馈')

 const form=dlg.querySelector('form'),error=$('#error')
 const note=form.elements.note,preview=$('#feedbackPreview'),box=preview.parentElement
 const status=form.querySelector('.feedback-message'),send=form.querySelector('footer .primary')
 const pickers=form.querySelectorAll('.feedback-pickers button'),invalid=form.querySelector('.feedback-invalid')
 let photo='',processing=false
 function fail(message){
  error.textContent=message
  error.scrollIntoView({block:'nearest'})
 }
 form.querySelectorAll('input[name=condition]').forEach(input=>input.onchange=()=>{
  note.required=input.value==='abnormal'
  note.previousElementSibling.textContent=note.required?'异常说明（必填）':'使用说明（选填）'
  note.placeholder=note.required?'请描述异常现象，最多 300 字':'可补充使用情况，最多 300 字'
  note.setCustomValidity('')
  error.textContent=''
 })
 note.oninput=()=>note.setCustomValidity('')
 function clear(){
  photo=''
  preview.removeAttribute('src')
  box.hidden=invalid.hidden=true
  send.disabled=false
  status.textContent=error.textContent=''
 }
 box.querySelector('button').onclick=invalid.querySelector('button').onclick=clear
 form.querySelectorAll('input[type=file]').forEach((input,i)=>{
  pickers[i].onclick=()=>input.click()
  input.onchange=async()=>{
   const file=input.files[0]
   if(!file||processing||saving)return
   input.value=''
   clear()
   processing=send.disabled=true
   pickers.forEach(button=>button.disabled=true)
   status.textContent='正在处理照片…'
   try{
    photo=await feedbackImage(file)
    if(!form.isConnected||!dlg.open)return
    preview.src=photo
    box.hidden=false
    status.textContent='照片已就绪，可重新拍摄或选择照片。'
    send.scrollIntoView({block:'nearest'})
   }catch(e){
    status.textContent=''
    if(!form.isConnected||!dlg.open)return
    invalid.hidden=false
    const reason=/[\u4e00-\u9fa5]/.test(e.message)?e.message:'无法读取照片，请换用 JPG 或 PNG 格式'
    invalid.querySelector('span').textContent=reason+'。请重新选择或点击“不附照片”。'
    invalid.scrollIntoView({block:'nearest'})
   }finally{
    processing=false
    send.disabled=!invalid.hidden
    pickers.forEach(button=>button.disabled=false)
   }
  }
 })
 async function submit(data){
  if(saving||processing||!invalid.hidden)return
  if(!data.condition)return fail('请选择仪器是否正常')
  const normal=data.condition==='normal',text=data.note.trim()
  if(!normal&&!text){
   note.setCustomValidity('请描述仪器异常现象')
   note.reportValidity()
   return
  }
  saving=true
  error.textContent=''
  const controls=form.querySelectorAll('button,input,textarea')
  controls.forEach(el=>el.disabled=true)
  send.textContent='提交中…'
  try{
   await feedbackRequest({action:'submitFeedback',id,normal,note:text,photo})
   if(form.isConnected)dlg.close()
   await refresh()
   const left=dueFeedback().length
   toast(left?'提交成功，还有 '+left+' 条反馈待补交':state.user?.disabled?'反馈已提交，预约权限仍由管理员管理':'反馈已提交，可以再次预约')
  }catch(e){
   if(form.isConnected)fail(/[\u4e00-\u9fa5]/.test(e.message)?e.message:'提交未确认，请检查网络后重试')
  }finally{
   saving=false
   controls.forEach(el=>el.disabled=false)
   send.textContent='提交反馈'
  }
 }
}

async function feedbackView(id){
 const b=find(id)
 if(!b?.feedback||!(b.mine||state.admin))return toast('暂无可查看的使用反馈')
 modal('使用反馈',feedbackSummary(b)+'<div class="feedback-view" role="status">正在加载反馈…</div>')
 const view=dlg.querySelector('.feedback-view')
 try{
  const data=await feedbackRequest({action:'readFeedback',id})
  if(!view.isConnected||!dlg.open)return
  const sent=new Date(data.submittedAt+28800000).toISOString().slice(0,16).replace('T',' ')
  view.innerHTML='<div class="feedback-result"><span class="badge '+(data.normal?'approved':'rejected')+'">'+
   (data.normal?'仪器正常':'仪器异常')+'</span><small>'+sent+' 提交</small></div>'+
   (data.note?'<p class="feedback-text">'+esc(data.note)+'</p>':'')+
   (data.photo===''?'<small>未上传照片</small>':'<button type="button" class="feedback-zoom" aria-label="放大查看"><span><img class="feedback-photo" alt="使用后仪器照片"></span><b>放大查看</b></button>')
  if(data.photo==='')return
  if(!data.photo?.startsWith('data:image/jpeg;base64,'))throw Error()
  const zoom=view.querySelector('.feedback-zoom')
  view.querySelector('img').src=data.photo
  zoom.onclick=()=>feedbackViewer(zoom)
 }catch(e){
  if(!view.isConnected||!dlg.open)return
  view.textContent=/[\u4e00-\u9fa5]/.test(e.message)?e.message:'反馈加载失败，请稍后重试'
  view.appendChild(document.createElement('button'))
  const retry=view.lastChild
  retry.type='button'
  retry.className='link'
  retry.textContent='重试'
  retry.onclick=()=>feedbackView(id)
 }
}

// Reuse the private image already loaded for this report. Nothing is saved to a URL or browser storage.
function feedbackViewer(trigger){
 const form=trigger.closest('form'),scroll=dlg.scrollTop
 const viewer=document.createElement('div')
 viewer.className='feedback-viewer'
 viewer.innerHTML=
  '<div class="photo-head"><h2 id="photo-title">使用后照片</h2><button type="button" class="photo-close" aria-label="关闭照片">'+icon('close')+'</button></div>'+
  '<div class="photo-stage" tabindex="0" role="group" aria-label="照片，方向键移动，加减键缩放，数字 0 还原">'+
  '<img alt="使用后仪器照片" draggable="false"></div>'+
  '<div class="photo-controls">'+
  '<button type="button" class="photo-out" aria-label="缩小照片">−</button>'+
  '<span class="photo-scale" aria-live="polite">100%</span>'+
  '<button type="button" class="photo-in" aria-label="放大照片">+</button>'+
  '<button type="button" class="photo-reset">还原</button></div>'+
  '<small class="photo-hint">双指或滚轮缩放，拖动查看，双击放大或还原</small>'
 const stage=viewer.querySelector('.photo-stage'),image=stage.querySelector('img')
 const plus=viewer.querySelector('.photo-in'),minus=viewer.querySelector('.photo-out')
 const scaleText=viewer.querySelector('.photo-scale'),close=viewer.querySelector('.photo-close')
 const pointers=new Map()
 let scale=1,x=0,y=0,tap=null,lastTap=null
 form.hidden=true
 dlg.append(viewer)
 dlg.setAttribute('aria-labelledby','photo-title')
 function leave(event){
  event?.preventDefault()
  resize.disconnect()
  removed.disconnect()
  dlg.removeEventListener('cancel',leave)
  dlg.setAttribute('aria-labelledby','dialog-title')
  viewer.remove()
  if(!form.isConnected)return
  form.hidden=false
  dlg.scrollTop=scroll
  if(dlg.open)trigger.focus({preventScroll:true})
 }
 // An unrelated navigation can replace the dialog while the viewer is open.
 const removed=new MutationObserver(()=>{if(!viewer.isConnected)leave()})
 removed.observe(dlg,{childList:true})
 dlg.addEventListener('cancel',leave)
 close.onclick=leave
 close.focus({preventScroll:true})
 function paint(){
  // At fit the picture stays centered. At higher scales keep its edges reachable.
  const limit=(v,size)=>Math.sign(v)*Math.min(Math.abs(v),Math.max(0,scale-1)*size/2)
  x=limit(x,image.offsetWidth)
  y=limit(y,image.offsetHeight)
  image.style.transform='translate(-50%,-50%) translate('+x+'px,'+y+'px) scale('+scale+')'
  const percent=Math.round(scale*100)+'%'
  if(scaleText.textContent!==percent)scaleText.textContent=percent
  minus.disabled=scale<=.25
  plus.disabled=scale>=8
 }
 function fit(){
  if(!image.naturalWidth)return
  const unit=Math.min(stage.clientWidth/image.naturalWidth,stage.clientHeight/image.naturalHeight)
  image.style.width=image.naturalWidth*unit+'px'
  image.style.height=image.naturalHeight*unit+'px'
  paint()
 }
 const resize=new ResizeObserver(fit)
 resize.observe(stage)
 image.onload=fit
 image.src=trigger.querySelector('img').src
 function point(event){
  const rect=stage.getBoundingClientRect()
  return {x:event.clientX-rect.left-rect.width/2,y:event.clientY-rect.top-rect.height/2}
 }
 // Move the image point under the old pointer or pinch midpoint to the new one.
 function zoom(next,from={x:0,y:0},to=from){
  next=Math.max(.25,Math.min(8,next))
  x=to.x+(x-from.x)*next/scale
  y=to.y+(y-from.y)*next/scale
  scale=next
  paint()
 }
 const reset=()=>zoom(1)
 viewer.querySelector('.photo-reset').onclick=reset
 plus.onclick=()=>zoom(scale*1.25)
 minus.onclick=()=>zoom(scale/1.25)
 viewer.onkeydown=e=>{
  if(e.altKey||e.ctrlKey||e.metaKey)return
  switch(e.key){
   case '+':case '=':plus.click();break
   case '-':minus.click();break
   case '0':reset();break
   case 'ArrowLeft':x+=50;paint();break
   case 'ArrowRight':x-=50;paint();break
   case 'ArrowUp':y+=50;paint();break
   case 'ArrowDown':y-=50;paint();break
   default:return
  }
  e.preventDefault()
 }
 stage.addEventListener('wheel',e=>{
  e.preventDefault()
  const unit=e.deltaMode===1?16:e.deltaMode===2?stage.clientHeight:1
  zoom(scale*Math.exp(-e.deltaY*unit*.0025),point(e))
 },{passive:false})
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
 const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
 stage.onpointerdown=e=>{
  if(e.button!==0||pointers.size>=2)return
  const p=point(e)
  if(e.isTrusted)stage.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,p)
  tap=pointers.size===1?{...p,time:performance.now()}:null
  if(!tap)lastTap=null
 }
 stage.onpointermove=e=>{
  const old=pointers.get(e.pointerId)
  if(!old)return
  const p=point(e)
  pointers.set(e.pointerId,p)
  if(tap&&distance(tap,p)>8)tap=null
  if(pointers.size===1)zoom(scale,old,p)
  else{
   const other=[...pointers.values()].find(v=>v!==p)
   const before=distance(old,other)
   if(before>1)zoom(scale*distance(p,other)/before,midpoint(old,other),midpoint(p,other))
  }
 }
 stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
  if(!pointers.delete(e.pointerId))return
  const now=performance.now(),p=point(e)
  if(e.type==='pointerup'&&tap&&now-tap.time<350&&distance(p,tap)<8){
   if(lastTap&&now-lastTap.time<350&&distance(lastTap,p)<28){
    if(scale>1)reset()
    else zoom(2.5,p)
    lastTap=null
   }else lastTap={...p,time:now}
  }else lastTap=null
  tap=null
 }
}
