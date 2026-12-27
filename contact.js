// Used by both the booking form and the API. Existing reservations may
// predate the contact fields and must remain editable without inventing data.
function bookingContact(input,original){
 const person=typeof input.person==='string'?input.person.trim().normalize('NFC').replace(/[ \u3000]+/gu,' '):''
 if(!person||person!==original?.person){
  const letters=person.match(/\p{L}/gu)
  if(Array.from(person).length>24)return {invalid:'person',message:'真实姓名最多填写 24 个字符'}
  if(!letters||letters.length<2||
     !/^\p{L}[\p{L}\p{M}]*(?:[ ·・'’.-] ?\p{L}[\p{L}\p{M}]*)*\.?$/u.test(person)){
   return {invalid:'person',message:'请填写真实姓名，至少包含两个汉字或字母，不能含数字'}
  }
 }
 const raw=input.phone===undefined&&original?original.phone:input.phone
 if(original&&!original.phone&&(raw==null||raw===''))return {person}
 const result=phoneNumber(raw)
 return result.invalid?result:{person,phone:result.phone}
}
function phoneNumber(raw){
 const value=typeof raw==='string'?raw.normalize('NFKC').trim():''
 if(!value)return {invalid:'phone',message:'请填写手机号码'}
 const compact=value.replace(/[ ()-]/g,'').replace(/^00/,'+')
 const mainland=/^(?:\+86)?1[3-9]\d{9}$/.test(compact)
 const international=/^\+(?!86)[1-9]\d{7,14}$/.test(compact)
 if(value.length>32||(!mainland&&!international)){
  return {invalid:'phone',message:'请填写 11 位手机号码，境外号码请加国际区号'}
 }
 return {phone:mainland?compact.slice(-11):compact}
}
