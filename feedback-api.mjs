import sharp from 'sharp'

// The app only stores recompressed JPEG pixels. Never store the original file
// name, GPS, thumbnail, EXIF or an arbitrary client-supplied data URL.
const prefix='data:image/jpeg;base64,'
const maxBytes=320*1024
const maxEdge=1440
sharp.cache(false)
let processing=0

async function encode(value){
 if(typeof value!=='string'||!value.startsWith(prefix))throw Error('请上传一张使用后的仪器照片')
 const encoded=value.slice(prefix.length)
 if(!encoded||encoded.length>4*Math.ceil(maxBytes/3))throw Error('照片过大或为空，请重新选择')
 const input=Buffer.from(encoded,'base64')
 if(input.length>maxBytes||input.toString('base64')!==encoded||input[0]!==255||input[1]!==216||input[2]!==255)
  throw Error('照片格式不正确，请重新选择')
 if(processing>=2)throw Error('正在处理其他照片，请稍后重试')
 processing++
 try{
  const image=sharp(input,{limitInputPixels:maxEdge*maxEdge,failOn:'warning'})
  const meta=await image.metadata()
  if(meta.format!=='jpeg'||meta.width>maxEdge||meta.height>maxEdge)throw Error()
  // Re-encode after decoding so malformed or truncated images fail closed.
  for(const quality of [84,68,52]){
   const result=await image.clone().autoOrient().jpeg({quality}).toBuffer()
   if(result.length<=maxBytes)return result
  }
  throw Error()
 }catch{
  throw Error('无法处理照片，请重新拍摄或选择较小的照片')
 }finally{processing--}
}

export function ended(b,now=Date.now()){
 const date=new Date(now+28800000)
 const day=date.toISOString().slice(0,10)
 return b.day<day||b.day===day&&b.end<=date.getUTCHours()*60+date.getUTCMinutes()
}

export async function handleFeedback(env,x,booking,rev,owner,admin,active){
 const mine=!!owner&&booking?.ownerHash===owner
 const read=x.action==='readFeedback'
 if(!booking||!(mine||admin&&read))throw Error('请使用申请人账号或管理员账号查看')
 if(!read&&x.action!=='submitFeedback')throw Error('无效的反馈操作')
 if(!ended(booking))throw Error('预约结束后才能填写使用反馈')
 const current=await env.DB.prepare('SELECT rev FROM state WHERE id=1').first()
 if(current?.rev!==rev)throw Error('预约已更新，请刷新重试')
 if(mine&&!active())throw Error('请重新登录个人账号')
 if(read){
  const entry=env.feedback.get(booking.id)
  if(!entry)throw Error('尚未提交使用反馈')
  return {...entry,photo:entry.photo.byteLength?prefix+Buffer.from(entry.photo).toString('base64'):''}
 }
 if(typeof x.normal!=='boolean')throw Error('请选择仪器是否正常')
 const note=x.note===undefined?'':x.note
 if(typeof note!=='string'||note.length>300)throw Error('使用说明限 300 字以内')
 if(!x.normal&&!note.trim())throw Error('请填写仪器异常说明')
 const duplicate='该预约已提交反馈，请刷新查看'
 if(env.feedback.summary().has(booking.id))throw Error(duplicate)
 const photo=x.photo==null||x.photo===''?null:await encode(x.photo)
 // Ownership, the approval and end time were checked against this exact
 // revision. Prevent concurrent changes or a second report from overwriting it.
 if(!active())throw Error('请重新登录个人账号')
 if(!env.feedback.insert(booking.id,x.normal,note.trim(),Date.now(),photo,rev))
  throw Error(env.feedback.summary().has(booking.id)?duplicate:'预约已更新，请重试')
 return {}
}
