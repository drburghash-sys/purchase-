/* Country-aware public product catalog hosted on the same GitHub Pages origin.
   Source: Open Food Facts (ODbL). This module never calls OFF at user-search time.
   Data is produced by tools/build_catalog.py and catalog/manifest.json.
*/
(function(){
'use strict';
let manifestPromise=null;
const cache=new Map();
let verifiedPromise=null;
async function readVerified(){
 if(!verifiedPromise){
  verifiedPromise=fetch('./catalog/verified-products.json',{cache:'no-store'}).then(r=>{
   if(!r.ok)throw new Error('تعذر تحميل المنتجات الموثقة');
   return r.json();
  }).then(rows=>Array.isArray(rows)?rows:[]).catch(e=>{verifiedPromise=null;throw e});
 }
 return verifiedPromise;
}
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
const SYNONYMS={
 'تونه':['tuna'], 'tuna':['تونه'],
 'حليب':['milk'], 'milk':['حليب'],
 'ارز':['rice'], 'rice':['ارز'],
 'جبنه':['cheese'], 'cheese':['جبنه'],
 'زبادي':['yogurt'], 'yogurt':['زبادي'],
 'المراعي':['almarai','al marai'], 'almarai':['المراعي'],
 'قودي':['goody'], 'goody':['قودي'],
 'نادك':['nadec'], 'nadec':['نادك'],
 'اندومي':['indomie'], 'indomie':['اندومي'],
 'لوزين':['lusine'], 'lusine':['لوزين'],
 'ساديا':['sadia'], 'sadia':['ساديا'],
 'ماء':['water'], 'water':['ماء'],
 'عصير':['juice'], 'juice':['عصير'],
 'قهوه':['coffee'], 'coffee':['قهوه'],
 'بسكويت':['biscuits'], 'biscuits':['بسكويت']
};
function alternatives(term){
 return [term,...(SYNONYMS[term]||[])];
}
function score(p,groups,original){
 const name=norm(p.name),brand=norm(p.brand),size=norm(p.size);
 const hay=name+' '+brand+' '+size+' '+String(p.barcode||'');
 if(!groups.every(opts=>opts.some(term=>hay.includes(term))))return -1;
 let points=0;
 for(const group of groups){
  const term=group.find(x=>hay.includes(x));
  if(!term)continue;
  if(name===term)points+=150;
  else if(name.startsWith(term))points+=70;
  else if((' '+name).includes(' '+term))points+=45;
  else if(brand.includes(term))points+=25;
  else points+=10;
 }
 // Exact-language results first; bilingual alternatives are still discoverable.
 for(const term of original)if(hay.includes(term))points+=12;
 if(p.countries==='saudi')points+=3;
 return points;
}
async function search(query,limit=25){
 const original=tokens(query);
 // Load the public OFF catalog and independently verified product records from
 // our own GitHub Pages origin. If one source fails the other remains usable.
 const [main,extra]=await Promise.allSettled([readManifest(),readVerified()]);
 if(main.status==='rejected'&&extra.status==='rejected')throw new Error('تعذر تحميل كتالوج المنتجات المنشور');
 const m=main.status==='fulfilled'?main.value:{count:0,shards:[],shardCounts:{}};
 const curated=extra.status==='fulfilled'?extra.value:[];
 const total=(m.count||0)+curated.length; // Count of records before de-duplication.
 if(!original.length)return {products:[],count:total,updatedAt:m.updatedAt||null,verifiedCount:curated.length};
 const groups=original.map(alternatives);
 const candidates=new Map();
 const shards=Array.isArray(m.shards)?m.shards:[];
 const counts=m.shardCounts||{};
 if(shards.length&&m.count){
  const indexedGroups=groups.map(opts=>{
   const keys=[...new Set(opts.map(shardFor))].filter(k=>shards.includes(k));
   return {keys,estimated:keys.reduce((n,k)=>n+(counts[k]||100000),0)};
  }).filter(g=>g.keys.length).sort((a,b)=>a.estimated-b.estimated);
  if(indexedGroups.length){
   const parts=await Promise.allSettled(indexedGroups[0].keys.map(k=>loadShard(k,m.updatedAt||'0')));
   for(const part of parts)if(part.status==='fulfilled')
    for(const item of part.value)if(item&&item.id)candidates.set(item.id,item);
  }
 }
 // Verified records override equivalent barcodes returned by other sources,
 // preserving one stable product identity and an Arabic display name.
 for(const product of curated)if(product&&product.id)candidates.set(product.id,product);
 const list=[...candidates.values()]
  .map(p=>({p,points:score(p,groups,original)})).filter(x=>x.points>=0)
  .sort((a,b)=>b.points-a.points||String(a.p.name).localeCompare(String(b.p.name),'ar'))
  .slice(0,Math.min(40,Math.max(1,limit))).map(x=>x.p);
 return {
  products:list,count:total,verifiedCount:curated.length,
  updatedAt:m.updatedAt||null,source:'كتالوج منتجات مفتوح + سجلات منتجات موثقة',
  status:main.status==='rejected'||extra.status==='rejected'?'partial':'ready'
 };
}
window.RasidOnlineCatalog={search,manifest:readManifest};
})();