/* Country-aware public product catalog hosted on the same GitHub Pages origin.
   Source: Open Food Facts (ODbL). This module never calls OFF at user-search time.
   Data is produced by tools/build_catalog.py and catalog/manifest.json.
*/
(function(){
'use strict';
let manifestPromise=null;
const cache=new Map();
const norm=(s)=>String(s||'').normalize('NFKC').toLowerCase()
 .replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d))
 .replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
 .replace(/[أإآٱ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي')
 .replace(/[\u064b-\u065f\u0670ـ]/g,'')
 .replace(/[^\u0621-\u064Aa-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
const shardFor=(s)=>[...s][0]?.codePointAt(0).toString(16).padStart(4,'0')||'';
const tokens=(s)=>norm(s).split(' ').filter(x=>x.length>=2);
const manifestURL='./catalog/manifest.json';
async function readManifest(){
 if(!manifestPromise){
  manifestPromise=fetch(manifestURL,{cache:'no-store'}).then(r=>{
   if(!r.ok)throw new Error('كتالوج المنتجات على الموقع لم يُنشر بعد');
   return r.json();
  }).then(x=>{
   if(!x||!Array.isArray(x.shards))throw new Error('ملف فهرس المنتجات غير صالح');
   return x;
  }).catch(e=>{manifestPromise=null;throw e});
 }
 return manifestPromise;
}
async function loadShard(key,updated){
 const identity=key+'|'+updated;
 if(!cache.has(identity)){
  let url='./catalog/shards/'+encodeURIComponent(key)+'.json?v='+encodeURIComponent(updated);
  let p=fetch(url,{cache:'force-cache'}).then(r=>{
   if(!r.ok)throw new Error('تعذر تحميل جزء الكتالوج المطلوب');
   return r.json();
  }).then(x=>Array.isArray(x)?x:[]).catch(e=>{cache.delete(identity);throw e});
  cache.set(identity,p);
 }
 return cache.get(identity);
}
function score(p,terms){
 const name=norm(p.name),brand=norm(p.brand),size=norm(p.size);
 const hay=name+' '+brand+' '+size+' '+String(p.barcode||'');
 if(!terms.every(term=>hay.includes(term)))return -1;
 let result=0;
 for(const term of terms){
  if(name===term)result+=150;
  else if(name.startsWith(term))result+=65;
  else if((' '+name).includes(' '+term))result+=45;
  else if(brand.includes(term))result+=25;
  else result+=10;
 }
 if(p.countries&&p.countries.includes('saudi'))result+=5;
 return result;
}
async function search(query,limit=25){
 const terms=tokens(query),m=await readManifest();
 if(!m.count)return {products:[],count:0,updatedAt:m.updatedAt||null,status:m.status||'empty'};
 if(!terms.length)return {products:[],count:m.count,updatedAt:m.updatedAt};
 const byBarcode=terms.length===1&&/^\d{8,14}$/.test(terms[0]);
 const keys=[...new Set(terms.map(shardFor))].filter(k=>m.shards.includes(k));
 if(byBarcode){
  // barcode starts with a numeric character; data is indexed by barcode too.
  keys.splice(1);
 }
 if(!keys.length)return {products:[],count:m.count,updatedAt:m.updatedAt};
 const counts=m.shardCounts||{};
 keys.sort((a,b)=>(counts[a]||Infinity)-(counts[b]||Infinity));
 // Every product is replicated in each shard for its searchable tokens. The
 // smallest matching shard is enough to test all search terms.
 const rows=await loadShard(keys[0],m.updatedAt||'0');
 const list=rows.map(p=>({p,score:score(p,terms)})).filter(x=>x.score>=0)
  .sort((a,b)=>b.score-a.score||String(a.p.name).localeCompare(String(b.p.name),'ar'))
  .slice(0,Math.min(40,Math.max(1,limit))).map(x=>x.p);
 return {products:list,count:m.count,updatedAt:m.updatedAt,source:m.source||'Open Food Facts (ODbL)'};
}
window.RasidOnlineCatalog={search,manifest:readManifest};
})();