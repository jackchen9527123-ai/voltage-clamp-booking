import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {crc32} from 'node:zlib'

const source=readFileSync(new URL('./export.js',import.meta.url),'utf8')
const bookingWorkbook=runInNewContext(source+'\nbookingWorkbook',{TextEncoder})

// Read the stored ZIP entries through the central directory, like a workbook reader.
function unpack(bytes){
 assert.equal(Object.prototype.toString.call(bytes),'[object Uint8Array]')
 const buf=Buffer.from(bytes)
 const end=buf.length-22
 assert.equal(buf.readUInt32LE(end),0x06054b50)
 const files={}
 let index=buf.readUInt32LE(end+16)
 assert.equal(index+buf.readUInt32LE(end+12),end)
 for(let i=0;i<buf.readUInt16LE(end+10);i++){
  assert.equal(buf.readUInt32LE(index),0x02014b50)
  const offset=buf.readUInt32LE(index+42)
  const length=buf.readUInt16LE(index+28)
  const name=buf.toString('utf8',index+46,index+46+length)
  assert.equal(buf.readUInt32LE(offset),0x04034b50)
  assert.equal(buf.readUInt16LE(offset+8),0)
  assert.equal(buf.toString('utf8',offset+30,offset+30+length),name)
  const start=offset+30+length
  const data=buf.subarray(start,start+buf.readUInt32LE(index+24))
  assert.equal(crc32(data),buf.readUInt32LE(index+16))
  files[name]=data.toString('utf8')
  index+=46+length
 }
 assert.equal(index,end)
 return files
}

const row={id:41,person:'张三',phone:'01234567890',day:'2028-02-29',start:510,end:720,status:'待审批',
 note:'PRIVATE_NOTE',reason:'PRIVATE_REASON',owner:'PRIVATE_OWNER'}
const files=unpack(bookingWorkbook([
 row,
 {...row,id:33,person:'=2+2\u0000\u000b&</t><f>1</f>',phone:'+123456789012345',status:'已批准'},
 {...row,id:52,person:'李𠮷',phone:'',status:'已取消'}
],'预约记录'))
const sheet=files['xl/worksheets/sheet1.xml']
assert.match(files['xl/workbook.xml'],/sheet name="预约记录"/)
assert.doesNotMatch(Object.values(files).join(''),/PRIVATE_|<f[ >]|TargetMode="External"/)
assert.match(sheet,/state="frozen"/)
assert.match(sheet,/autoFilter ref="A1:I4"/)
assert.match(sheet,/申请编号.*预约人.*手机号码.*预约日期.*开始时间.*结束时间.*预约状态.*仪器状态.*情况说明/)
assert.match(sheet,/#41.*张三.*待审批.*#33.*已批准.*#52.*李𠮷.*已取消/)
assert.match(sheet,/r="B3" [^>]*t="inlineStr"><is><t [^>]*>=2\+2&amp;&lt;\/t&gt;&lt;f&gt;1&lt;\/f&gt;</)
assert.match(sheet,/r="C2" [^>]*t="inlineStr"><is><t [^>]*>01234567890</)
assert.match(sheet,/r="C3" [^>]*t="inlineStr"><is><t [^>]*>\+123456789012345</)
assert.match(sheet,/r="C4" [^>]*\/>/)
assert.match(sheet,/r="D2" [^>]*><v>46812</)
assert.equal(Number(sheet.match(/r="E2" [^>]*><v>([^<]+)/)[1])*1440,510)
assert.match(sheet,/r="F2" [^>]*><v>0\.5</)
assert.match(files['xl/styles.xml'],/formatCode="yyyy-mm-dd".*formatCode="hh:mm"/)

const empty=unpack(bookingWorkbook([],'我的申请'))
assert.match(empty['xl/workbook.xml'],/sheet name="我的申请"/)
assert.match(empty['xl/worksheets/sheet1.xml'],/autoFilter ref="A1:I1"/)

const reported={...row,status:'已结束',instrumentStatus:'异常',feedbackNote:'=1+2<&>\r\n异常\n_x0011_',
 photo:'PRIVATE_IMAGE',hasPhoto:true,submittedAt:12345678999}
const exported=unpack(bookingWorkbook([
 reported,{...row,id:42,instrumentStatus:'待反馈'},{...row,id:43,instrumentStatus:'正常',feedbackNote:'一切正常'}
],'我的申请'))
const text=exported['xl/worksheets/sheet1.xml']
assert.match(text,/r="H2"[^>]*>.*异常.*r="I2"[^>]*t="inlineStr".*>=1\+2&lt;&amp;&gt;\n异常\n_x005F_x0011_</)
assert.match(text,/#42.*待反馈.*r="I3" [^>]*\/>.*#43.*正常.*一切正常/)
assert.match(exported['xl/styles.xml'],/wrapText="1"/)
assert.doesNotMatch(Object.values(exported).join(''),/PRIVATE_|<f[ >]|TargetMode="External"|drawing|image\/jpeg|照片|反馈时间|上传|12345678999/)
console.log('Booking workbook export passed')
