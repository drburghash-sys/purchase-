/* Rasid Purchases — optional deliberate Open Food Facts lookup.
   No background requests, no price scraping, and no search-as-you-type.
   Open Food Facts: ODbL data / CC BY-SA images.
*/
(function(){
'use strict';
const HOST='https://world.openfoodfacts.org',MAX_PER_WINDOW={text:9,barcode:14},WINDOW_MS=60000;
const requests={text:[],barcode:[]},cache=new Map();
function normalizeBarcode(q){return String(q||'').trim().replace(/[^0-9]/g,'')}
function error(message,code){const e=new Error(message);e.code=code;return e}
function throttle(kind){
 const now=Date.now();requests[kind]=requests[kind].filter(t=>now-t<WINDOW_MS);
 if(requests[kind].length>=MAX_PER_WINDOW[kind])throw error('تم الوصول إلى الحد الآمن للبحث. استخدم الأصناف المحفوظة ثم أعد البحث لاحقًا.','RATE_LIMIT_LOCAL');
 requests[kind].push(now);
}
function adapt(row){
 if(!row||typeof row!=='object')return null;
 const barcode=normalizeBarcode(row.code||row.barcode);
 if(barcode.length<8||barcode.length>14)return null;
 const name=String(row.product_name_ar||row.product_name||row.product_name_en||'').trim();
 if(!name)return null;
 const sourceUrl=HOST+'/product/'+encodeURIComponent(barcode);
 const image=String(row.image_front_small_url||'');
 return {
  id:'barcode:'+barcode,name:name.slice(0,240),barcode,
  brand:String(row.brands||'').slice(0,120),
  size:String(row.quantity||'').slice(0,80),
  category:String(row.categories||'أخرى').slice(0,120),
  imageUrl:/^https:\/\/(?:images\.openfoodfacts\.org|static\.openfoodfacts\.org)\//.test(image)?image:'',
  source:'Open Food Facts (ODbL)',sourceUrl,license:'ODbL',
 };
}
async function request(url,kind){
 throttle(kind);
 let response;
 try{response=await fetch(url,{method:'GET',mode:'cors',cache:'no-store',credentials:'omit',headers:{'Accept':'application/json','X-User-Agent':'RasidPurchases/1.0 (https://github.com/drburghash-sys/purchase-)'}})}
 catch(e){throw error('تعذر الاتصال بخدمة Open Food Facts من المتصفح. يمكن الاستمرار بالأصناف المحفوظة أو استيراد ملف مرخّص.','NETWORK_OR_CORS')}
 if(response.status===429||response.status===503)throw error('خدمة المنتجات مشغولة أو حدّدت الطلبات مؤقتًا. حاول لاحقًا.','REMOTE_LIMIT');
 if(!response.ok)throw error('لم تكتمل استجابة مصدر المنتجات (رمز '+response.status+').','HTTP_ERROR');
 try{return await response.json()}catch(e){throw error('رد خدمة المنتجات لم يكن بصيغة مفهومة.','INVALID_RESPONSE')}
}
async function byBarcode(query){
 const barcode=normalizeBarcode(query);
 if(!/^\d{8,14}$/.test(barcode))throw error('الباركود يجب أن يتكون من 8 إلى 14 رقمًا.','BAD_BARCODE');
 const key='barcode:'+barcode;if(cache.has(key))return cache.get(key);
 const url=HOST+'/api/v2/product/'+encodeURIComponent(barcode)+'.json?'+new URLSearchParams({
  fields:'code,product_name,product_name_ar,product_name_en,brands,quantity,categories,image_front_small_url',
  app_name:'RasidPurchases',app_version:'1.0',app_platform:'web'
 });
 const data=await request(url,'barcode');
 const product=data.status===0?null:adapt(data.product);
 const results=product?[product]:[];cache.set(key,results);return results;
}
async function byText(query){
 const q=String(query||'').trim();
 if(q.length<3)throw error('أدخل ثلاثة أحرف على الأقل للبحث النصي.','SHORT_QUERY');
 if(q.length>100)throw error('عبارة البحث طويلة؛ اختصر اسم الصنف.','LONG_QUERY');
 const key='text:'+q.toLowerCase();if(cache.has(key))return cache.get(key);
 // The official legacy v1 endpoint supports full text; v2 /api/v2/search does not.
 const url=HOST+'/cgi/search.pl?'+new URLSearchParams({
  search_terms:q,search_simple:'1',action:'process',json:'1',
  page_size:'12',page:'1',
  fields:'code,product_name,product_name_ar,product_name_en,brands,quantity,categories,image_front_small_url',
  app_name:'RasidPurchases',app_version:'1.0'
 });
 const json=await request(url,'text');
 const results=[],seen=new Set();
 for(const row of Array.isArray(json.products)?json.products:[]){
  const item=adapt(row);
  if(item&&!seen.has(item.barcode)){seen.add(item.barcode);results.push(item)}
 }
 cache.set(key,results);return results;
}
window.RasidOpenFoodFacts={byBarcode,byText,adapt,sourceUrl:'https://world.openfoodfacts.org',licenseUrl:'https://opendatacommons.org/licenses/odbl/1-0/'};
})();