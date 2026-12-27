// One local, in-memory XLSX. Only the columns below are included in the file.
function bookingWorkbook(rows,title){
 const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
 const pkg='http://schemas.openxmlformats.org/package/2006'
 const mime='application/vnd.openxmlformats-officedocument.spreadsheetml'
 const escape=value=>String(value??'')
  .replace(/\r\n?/g,'\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\ufffe\uffff]/g,'')
  .replace(/_(?=x[\da-f]{4}_)/gi,'_x005F_') // Keep literal Excel escape sequences.
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')

 // Inline strings preserve international phone prefixes and keep formula-like text inert.
 function textCell(ref,style,value){
  const content=escape(value)
  if(!content)return `<c r="${ref}" s="${style}"/>`
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${content}</t></is></c>`
 }
 function numberCell(ref,style,value){
  if(!Number.isFinite(value))throw new Error('预约日期或时间无效')
  return `<c r="${ref}" s="${style}"><v>${value}</v></c>`
 }
 const headings=['申请编号','预约人','手机号码','预约日期','开始时间','结束时间','预约状态','仪器状态','情况说明']
 const header=headings.map((name,i)=>textCell('ABCDEFGHI'[i]+'1',1,name)).join('')
 const area='A1:I'+(rows.length+1)
 const widths=[16,20,22,18,15,15,16,16,46]
 const widthOf=value=>value.replace(/[^\x00-\x7f]/gu,'xx').length
 const body=rows.map(({id,person,phone,day,start,end,status,instrumentStatus,feedbackNote=''},i)=>{
  const n=i+2, style=i%2?7:2
  widths[1]=Math.max(widths[1],Math.min(56,4+widthOf(person)))
  const lines=feedbackNote.split(/\r\n?|\n/).reduce((sum,line)=>sum+Math.max(1,Math.ceil(widthOf(line)/38)),0)
  const height=Math.min(408,lines*18+4)
  // ISO date-only strings are UTC. Excel's 1900 date system starts Unix time on day 25569.
  const date=Date.parse(day+'T00:00:00Z')/86400000+25569
  return `<row r="${n}" ht="${height}" customHeight="1">`+
   textCell('A'+n,style,'#'+id)+textCell('B'+n,style,person)+textCell('C'+n,style,phone)+
   numberCell('D'+n,style+1,date)+numberCell('E'+n,style+2,start/1440)+
   numberCell('F'+n,style+2,end/1440)+textCell('G'+n,style,status)+
   textCell('H'+n,instrumentStatus==='异常'?style+3:style,instrumentStatus)+
   textCell('I'+n,style+4,feedbackNote)+'</row>'
 }).join('')
 const sheet=`<worksheet xmlns="${main}">
  <dimension ref="${area}"/>
  <sheetViews><sheetView workbookViewId="0" showGridLines="0">
   <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
  </sheetView></sheetViews>
  <cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
  <sheetData><row r="1" ht="27" customHeight="1">${header}</row>${body}</sheetData>
  <autoFilter ref="${area}"/>
 </worksheet>`

 // Each row fill has text, date, time, abnormal status and wrapped note styles.
 const bands=[0,3].map(fill=>[49,164,165,49,49].map((format,i)=>
  `<xf xfId="0" fontId="${i===3?2:0}" fillId="${fill}" borderId="0" numFmtId="${format}" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1">
    <alignment vertical="center" horizontal="${i===4?'left':'center'}" wrapText="${i===4?1:0}"/>
   </xf>`
 ).join('')).join('')
 const styles=`<styleSheet xmlns="${main}">
  <numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="hh:mm"/></numFmts>
  <fonts count="3">
   <font><sz val="11"/><color rgb="FF1E3550"/><name val="Arial"/></font>
   <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
   <font><b/><sz val="11"/><color rgb="FFBD2723"/><name val="Arial"/></font>
  </fonts>
  <fills count="4">
   <fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
   <fill><patternFill patternType="solid"><fgColor rgb="FF185AA8"/></patternFill></fill>
   <fill><patternFill patternType="solid"><fgColor rgb="FFF0F6FF"/></patternFill></fill>
  </fills>
  <borders count="2"><border/><border><right style="thin"><color rgb="FFFFFFFF"/></right></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="12">
   <xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0"/>
   <xf xfId="0" numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
    <alignment vertical="center" horizontal="center"/>
   </xf>${bands}
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
 </styleSheet>`
 return zip({
  '[Content_Types].xml':`<Types xmlns="${pkg}/content-types">
   <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
   <Default Extension="xml" ContentType="application/xml"/>
   <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
   <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
   <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
  </Types>`,
  '_rels/.rels':`<Relationships xmlns="${pkg}/relationships">
   <Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>
  </Relationships>`,
  'xl/workbook.xml':`<workbook xmlns="${main}" xmlns:r="${rel}">
   <bookViews><workbookView/></bookViews>
   <sheets><sheet name="${escape(title)}" sheetId="1" r:id="rId1"/></sheets>
  </workbook>`,
  'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${pkg}/relationships">
   <Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
   <Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/>
  </Relationships>`,
  'xl/styles.xml':styles,
  'xl/worksheets/sheet1.xml':sheet
 })

 // ZIP "store" method, with a local header and a central directory entry per XML file.
 function zip(files){
  const encoder=new TextEncoder()
  const crcTable=Uint32Array.from({length:256},(_,c)=>{
   for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)
   return c
  })
  const entries=Object.entries(files).map(([path,xml])=>{
   const name=encoder.encode(path), data=encoder.encode(xml)
   let crc=-1
   for(const byte of data)crc=(crc>>>8)^crcTable[(crc^byte)&255]
   return {name,data,crc:~crc}
  })
  const directory=entries.reduce((size,e)=>size+30+e.name.length+e.data.length,0)
  const length=entries.reduce((size,e)=>size+46+e.name.length,0)
  const bytes=new Uint8Array(directory+length+22)
  const view=new DataView(bytes.buffer)
  const u16=(at,value)=>view.setUint16(at,value,true)
  const u32=(at,value)=>view.setUint32(at,value,true)
  let offset=0, index=directory
  for(const {name,data,crc} of entries){
   u32(offset,0x04034b50)
   u16(offset+4,20)
   u16(offset+12,33) // 1980-01-01, the ZIP epoch
   u32(offset+14,crc)
   u32(offset+18,data.length)
   u32(offset+22,data.length)
   u16(offset+26,name.length)
   bytes.set(name,offset+30)
   bytes.set(data,offset+30+name.length)
   u32(index,0x02014b50)
   u16(index+4,20)
   bytes.set(bytes.subarray(offset+4,offset+30),index+6)
   u32(index+42,offset)
   bytes.set(name,index+46)
   offset+=30+name.length+data.length
   index+=46+name.length
  }
  u32(index,0x06054b50)
  u16(index+8,entries.length)
  u16(index+10,entries.length)
  u32(index+12,length)
  u32(index+16,directory)
  return bytes
 }
}
