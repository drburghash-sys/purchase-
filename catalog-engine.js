/* راصد: كتالوج خارجي اختياري، محفوظ مستقلًا في IndexedDB لا في GitHub ولا localStorage. */
(function(){
'use strict';
const DB_NAME='rasid-external-catalog-v1',STORE='products',VERSION=1;
let opened=null;
const clean=(s)=>String(s||'').normalize('NFKC').toLowerCase().replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/[ًٌٍَُِّْـ]/g,'').replace(/[^\u0621-\u064Aa-z0-9]+/g,' ').replace(/\s+/g,' ').trim();
function open(){
 if(opened)return opened;
 opened=new Promise((resolve,reject)=>{
  if(!('indexedDB'in window))return reject(Error('هذا المتصفح لا يدعم تخزين كتالوج كبير'));
  let r=indexedDB.open(DB_NAME,VERSION);
  r.onupgradeneeded=()=>{
   let db=r.result,store=db.objectStoreNames.contains(STORE)?r.transaction.objectStore(STORE):db.createObjectStore(STORE,{keyPath:'id'});
   if(!store.indexNames.contains('tokens'))store.createIndex('tokens','tokens',{multiEntry:true});
   if(!store.indexNames.contains('barcode'))store.createIndex('barcode','barcode',{unique:false});
  };
  r.onsuccess=()=>resolve(r.result);
  r.onerror=()=>{opened=null;reject(r.error||Error('تعذر فتح كتالوج المنتجات'))};
 });
 return opened;
}
function adapt(raw,source){
 if(!raw||typeof raw!=='object')return null;
 const barcode=String(raw.barcode||raw.code||raw.ean||'').replace(/\D/g,'');
 const name=String(raw.name||raw.product_name_ar||raw.product_name||raw.product||'').trim();
 if(!name||name.length>240)return null;
 const brand=String(raw.brand||raw.brands||'').slice(0,100).trim();
 const size=String(raw.size||raw.quantity||raw.package_size||'').slice(0,80).trim();
 const category=String(raw.category||raw.categories||'أخرى').slice(0,120).trim();
 const words=new Set(clean([name,brand,size,barcode].join(' ')).split(' ').filter(x=>x.length>=2));
 const id=(barcode.length>=8?'barcode:'+barcode:'name:'+clean(name)+'|'+clean(brand)+'|'+clean(size)).slice(0,350);
 return {id,barcode,name,brand,size,category,source:String(raw.source||source||'ملف مصرح به').slice(0,120),tokens:[...words]};
}
async function putBatch(rows){
 if(!rows.length)return 0;
 const db=await open();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
  for(const r of rows)store.put(r);
  tx.oncomplete=()=>resolve(rows.length);
  tx.onerror=()=>reject(tx.error||Error('تعذر حفظ مجموعة المنتجات'));
  tx.onabort=()=>reject(tx.error||Error('أُلغي حفظ كتالوج المنتجات'));
 });
}
async function stats(){
 const db=await open();
 return new Promise((resolve,reject)=>{
  const req=db.transaction(STORE,'readonly').objectStore(STORE).count();
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error||Error('تعذر عد المنتجات'));
 });
}
async function search(q,limit=10){
 const query=clean(q),terms=query.split(' ').filter(x=>x.length>=2),key=query.replace(/\s/g,'');
 if(!query||(!terms.length&&key.length<8))return [];
 const db=await open();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readonly'),store=tx.objectStore(STORE);
  const byBarcode=store.index('barcode'),out=[],seen=new Set();
  let req;
  if(/^\d{8,14}$/.test(key))req=byBarcode.openCursor(IDBKeyRange.only(key));
  else req=store.index('tokens').openCursor(IDBKeyRange.bound(terms[0],terms[0]+'\uffff'));
  req.onsuccess=e=>{
   const cur=e.target.result;if(!cur||out.length>=limit)return;
   const x=cur.value,hay=clean(x.name+' '+x.brand+' '+x.size+' '+x.barcode);
   if(!seen.has(x.id)&&terms.every(t=>hay.includes(t))){seen.add(x.id);out.push(x)}
   cur.continue();
  };
  req.onerror=()=>reject(req.error||Error('تعذر البحث في الكتالوج'));
  tx.oncomplete=()=>resolve(out);
  tx.onerror=()=>reject(tx.error||Error('تعذر الوصول إلى الكتالوج'));
 });
}
async function importFile(file,onProgress){
 if(!file)throw Error('اختر ملفًا');
 if(!/\.jsonl$/i.test(file.name)&&!/\.ndjson$/i.test(file.name)&&!/\.json$/i.test(file.name))throw Error('الصيغة المطلوبة JSONL أو JSON');
 let inserted=0,skipped=0,buffer=[];
 const source='ملف '+file.name;
 const consume=async(raw)=>{
  let item=adapt(raw,source);
  if(item)buffer.push(item);else skipped++;
  if(buffer.length>=250){inserted+=await putBatch(buffer);buffer=[];if(onProgress)onProgress(inserted,skipped)}
 };
 if(/\.json$/i.test(file.name)){
  if(file.size>8*1024*1024)throw Error('للملفات الأكبر من 8 ميجابايت استخدم JSONL لتجنب استهلاك ذاكرة الهاتف');
  let parsed=JSON.parse(await file.text()),list=Array.isArray(parsed)?parsed:parsed.products;
  if(!Array.isArray(list))throw Error('ملف JSON يجب أن يحتوي مصفوفة products');
  for(const item of list)await consume(item);
 }else{
  if(!file.stream||!window.TextDecoder)throw Error('هذا المتصفح لا يدعم استيراد JSONL الكبير؛ استخدم متصفح Chrome حديث');
  const reader=file.stream().getReader(),decoder=new TextDecoder(),MAX_LINE=512*1024;let remaining='';
  while(true){
   const {value,done}=await reader.read();
   remaining+=decoder.decode(value||new Uint8Array(),{stream:!done});
   if(remaining.length>MAX_LINE&&remaining.indexOf('\n')<0)throw Error('سطر JSONL كبير بصورة غير طبيعية');
   let i;
   while((i=remaining.indexOf('\n'))>=0){const line=remaining.slice(0,i).trim();remaining=remaining.slice(i+1);if(line){try{await consume(JSON.parse(line))}catch(e){if(e instanceof SyntaxError)skipped++;else throw e}}}
   if(done)break;
  }
  if(remaining.trim()){try{await consume(JSON.parse(remaining))}catch(e){if(e instanceof SyntaxError)skipped++;else throw e}}
 }
 if(buffer.length)inserted+=await putBatch(buffer);
 if(onProgress)onProgress(inserted,skipped);
 return {inserted,skipped,count:await stats()};
}
window.RasidExternalCatalog={search,stats,importFile,adapt};
})();