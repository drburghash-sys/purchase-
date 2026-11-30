/* راصد المشتريات — الإدخال اليدوي ودليل الأصناف. لا يحتاج تصوير الفاتورة. */
'use strict';
var MANUAL_DRAFT_KEY='rasid-manual-inprogress-v1',entry=null,activeLine=null,editLine=-1,entryPinned=false,externalSearchSeq=0,externalSearchTimer=null,externalSearchResults=new Map(),offResults=new Map(),offSearchToken=0,onlineResults=new Map(),onlineSearchSeq=0,onlineTimer=null;
var UNITS=['حبة','عبوة','كجم','جرام','لتر','مل','متر','دزينة'];
function downloadFile(filename,content,type){
 var blob=new Blob([content],{type:type||'application/json;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();setTimeout(function(){URL.revokeObjectURL(url)},1200)
}
function downloadBackup(){downloadFile('rasid-full-backup-'+today()+'.json',JSON.stringify(db,null,2));notify('تم طلب تنزيل النسخة الاحتياطية بكل الفواتير والمسميات')}
function csvExport(){
 var rows=[['التاريخ','الوقت','المتجر','رقم الفاتورة','الصنف المعتمد','اسم السطر الأصلي','الكمية','الوحدة','سعر الوحدة','الإجمالي شامل الضريبة','ضريبة الفاتورة','إجمالي الفاتورة']];
 receipts().forEach(function(r){(r.items||[]).forEach(function(i){rows.push([r.date,r.time||'',r.store,r.invoiceNo,itemName(i),i.name,i.quantity,i.unit||'',i.unitPrice,i.total,r.vat,r.total])})});
 downloadFile('rasid-purchases-'+today()+'.csv','\ufeff'+rows.map(function(row){return row.map(function(v){return '"'+String(v==null?'':v).replace(/"/g,'""')+'"'}).join(',')}).join('\r\n'),'text/csv;charset=utf-8')
}
function distinctInvoice(r){return r.invoiceNo?norm(r.store)+'|'+r.date+'|'+String(r.invoiceNo):'id:'+r.id}
function mergeBackup(raw){
 var data=JSON.parse(raw);if(!data||!Array.isArray(data.receipts))throw Error('ملف النسخة الاحتياطية غير صالح');
 var before=copy(db),added=0,known=new Set(receipts().map(distinctInvoice)),remap={};
 if(Array.isArray(data.catalog))data.catalog.forEach(function(p){
  var current=(db.catalog||[]).find(function(x){return norm(x.name)===norm(p.name)});
  if(current)remap[p.id]=current.id;
  else if(p.name&&!(db.catalog||[]).some(function(x){return x.id===p.id})){var cp=copy(p);cp.id='p-'+rid();db.catalog.push(cp);remap[p.id]=cp.id}
 });
 data.receipts.forEach(function(r){
  if(!r||!Array.isArray(r.items)||!/^\d{4}-\d{2}-\d{2}$/.test(r.date||''))return;
  if(known.has(distinctInvoice(r)))return;
  var cp=copy(r);cp.id=rid();cp.items.forEach(function(i){i.id=i.id||rid();if(i.productId&&remap[i.productId])i.productId=remap[i.productId]});
  db.receipts.push(cp);known.add(distinctInvoice(r));added++;
 });
 if(!added){db=before;notify('جميع الفواتير الموجودة في الملف مسجلة بالفعل');return}
 if(!confirm('سيُضاف '+added+' فاتورة دون حذف الموجود، هل توافق؟')){db=before;return}
 ensureCatalog();if(!persist()){db=before;return}page='receipts';draw();notify('أضيفت '+added+' فاتورة دون فقد الفواتير السابقة')
}
function exportOne(id){var r=receipts().find(function(x){return x.id===id});if(r)downloadFile('receipt-'+(r.invoiceNo||r.date)+'.json',JSON.stringify(r,null,2))}
function undoLast(){var old=localStorage.getItem(SNAP_KEY);if(!old)return alert('لا تتوفر نسخة محلية سابقة');if(!confirm('استعادة الحالة السابقة؟ يُفضّل تنزيل نسخة احتياطية أولًا.'))return;try{var previous=JSON.parse(old);if(!Array.isArray(previous.receipts))throw Error('صيغة النسخة غير صحيحة');var current=copy(db);db=previous;ensureCatalog();if(!persist()){db=current;return}draw();notify('استعيدت الحالة السابقة')}catch(e){alert(e.message)}}
function emptyLine(){return {id:rid(),productId:'',name:'',category:'أخرى',barcode:'',quantity:1,unit:'حبة',unitPrice:0,total:0}}
function nowTime(){return new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date())}
function emptyPurchase(){return {id:rid(),store:'',branch:'',date:today(),time:nowTime(),invoiceNo:'',subtotal:0,vat:0,total:0,notes:'',source:'إدخال يدوي',review:false,items:[]}}
function persistManualDraft(){if(!entry)return;try{localStorage.setItem(MANUAL_DRAFT_KEY,JSON.stringify({entry:entry,activeLine:activeLine,editLine:editLine,pinned:entryPinned}))}catch(e){}}
function restoreManualDraft(){
 try{var data=JSON.parse(localStorage.getItem(MANUAL_DRAFT_KEY)||'null');return data&&data.entry&&Array.isArray(data.entry.items)?data:null}catch(e){return null}
}
function openManualNew(){
 var saved=restoreManualDraft();
 if(saved&&confirm('وجدت عملية شراء غير مكتملة. هل تريد مواصلة إدخالها؟')){entry=saved.entry;activeLine=saved.activeLine||emptyLine();editLine=Number.isInteger(saved.editLine)?saved.editLine:-1;entryPinned=!!saved.pinned}
 else {entry=emptyPurchase();activeLine=emptyLine();editLine=-1;entryPinned=false;persistManualDraft()}
 openManualDrawer()
}
function openManualEdit(r){
 if(!r)return;entry=copy(r);entry.time=entry.time||'';activeLine=emptyLine();editLine=-1;entryPinned=true;persistManualDraft();openManualDrawer()
}
function openEditor(r){openManualEdit(r)}
function openImport(){openManualNew()}
function closeManual(){offSearchToken++;onlineSearchSeq++;clearTimeout(onlineTimer);drawer.hidden=true;drawer.innerHTML='';document.body.style.overflow='';entry=null;activeLine=null;editLine=-1}
function openManualDrawer(){drawer.hidden=false;document.body.style.overflow='hidden';renderManual();drawer.scrollTop=0}
function manualHead(){var knownStores=shops();return '<div class="twocol">'+
 field('اسم المتجر','store',entry.store,'text','data-purchase="store" list="knownStores" placeholder="اختر متجرًا سابقًا أو اكتب متجرًا جديدًا"')+
 '<datalist id="knownStores">'+knownStores.map(function(s){return '<option value="'+h(s)+'"></option>'}).join('')+'</datalist>'+
 field('الفرع (اختياري)','branch',entry.branch,'text','data-purchase="branch"')+
 field('التاريخ','date',entry.date,'date','data-purchase="date"')+
 field('الوقت','time',entry.time||'','time','data-purchase="time"')+
 field('رقم الفاتورة (اختياري)','invoiceNo',entry.invoiceNo,'text','data-purchase="invoiceNo"')+'</div>'}
function suggestions(text){
 var q=norm(text),all=canonicalList(),filtered=q?
  all.filter(function(x){return norm(x.name+' '+(x.brand||'')+' '+(x.size||'')+' '+(x.barcode||'')).includes(q)}):
  all.slice(0,8);
 var cards=filtered.slice(0,16).map(function(p){
  return '<button type="button" class="manual-option" data-pickproduct="'+h(p.id)+'"><strong>'+h(p.name)+'</strong>'+
   '<small>'+h([p.brand,p.size,p.unit].filter(Boolean).join(' • '))+'</small></button>';
 }).join('');
 if(cards)return cards;
 return '<div class="manual-empty-hint">هذا الصنف غير موجود في قائمة مشترياتك بعد. تابع إدخاله بالاسم الذي كتبته، وأضف الكمية والسعر؛ سيُحفظ تلقائيًا للمرات القادمة.</div>';
}
function purchasePriceHistory(item){
 var code=String(item.barcode||'').replace(/\D/g,''),id=item.productId;
 if(code.length<8&&!id)return '';
 var group=function(unit){return ['حبة','عبوة'].includes(unit||'حبة')?'قطعة':unit};
 var past=[];
 receipts().forEach(function(r){(r.items||[]).forEach(function(i){
  if(group(i.unit)!==group(item.unit))return;
  var barcode=String(i.barcode||'').replace(/\D/g,'');
  // Barcode is the authoritative package identity. Do not borrow a price
  // from another barcode even if both records share a historic productId.
  var matched=code.length>=8?barcode===code:(!!id&&i.productId===id);
  if(!matched||val(i.quantity)<=0)return;
  past.push({price:round3(val(i.total)/val(i.quantity)),store:r.store,date:r.date,time:r.time||''});
 })});
 if(!past.length)return '';
 past.sort(function(a,b){return (b.date+' '+b.time).localeCompare(a.date+' '+a.time)});
 var last=past[0],cheapest=Math.min.apply(null,past.map(function(x){return x.price}));
 return '<div class="manual-price-history"><div><strong>آخر سعر دفعته: '+fmt(last.price,3)+' ر.س</strong><small>'+h(last.store)+' • '+h(last.date)+'</small></div>'+
 '<div><strong>الأقل سابقًا: '+fmt(cheapest,3)+' ر.س</strong><small>من مشترياتك المسجلة فقط</small></div></div>';
}
function selectedProductCard(){
 return '<div class="manual-selected-product" role="status">'+
 '<div class="between"><strong>المنتج المحدد</strong>'+btn('تغيير المنتج','changeProduct','secondary small')+'</div>'+
 '<div class="manual-selected-name">'+h(activeLine.name)+'</div>'+
 '<div class="manual-selected-meta">'+h([activeLine.brand,activeLine.size].filter(Boolean).join(' • '))+'</div>'+
 (activeLine.barcode?'<div class="manual-selected-barcode">باركود: <b dir="ltr">'+h(activeLine.barcode)+'</b></div>':'')+
 '<p class="hint">اختير من الكتالوج. أدخل الكمية والسعر الذي دفعته، وليس سعرًا مفترضًا من الإنترنت.</p>'+
 purchasePriceHistory(activeLine)+'</div>';
}
function productChosen(){
 ++onlineSearchSeq;clearTimeout(onlineTimer);
 ++externalSearchSeq;clearTimeout(externalSearchTimer);
 persistManualDraft();renderManual();
 var price=drawer.querySelector('input[data-line="unitPrice"]');
 if(price)price.scrollIntoView({block:'center'});
}
function chooseStoredProduct(p){
 activeLine.productId=p.id;activeLine.name=p.name;activeLine.unit=p.unit||'حبة';
 activeLine.category=p.category||'أخرى';activeLine.brand=p.brand||'';
 activeLine.size=p.size||'';activeLine.barcode=p.barcode||'';
 activeLine.selectedFromCatalog='saved';
 productChosen();
}
function changeSelectedProduct(){
 // Reset the details of the former product rather than silently attaching
 // a different name or barcode to the previous product identity.
 activeLine.name='';activeLine.productId='';activeLine.barcode='';
 activeLine.brand='';activeLine.size='';activeLine.category='أخرى';
 activeLine.catalogSource='';activeLine.sourceUrl='';
 activeLine.selectedFromCatalog='';
 activeLine.unit='حبة';activeLine.quantity=1;activeLine.unitPrice=0;activeLine.total=0;
 persistManualDraft();renderManual();
 var name=drawer.querySelector('#activeProductName');
 if(name){name.focus();name.scrollIntoView({block:'center'})}
}
function itemInput(){
 return '<div class="manual-item-form">'+
 (activeLine.selectedFromCatalog?selectedProductCard():
 '<div class="manual-name-first">'+
 '<div class="field"><label for="activeProductName">ابحث عن المنتج على الإنترنت بالاسم</label>'+
 '<input id="activeProductName" type="search" name="productName" autocomplete="off" spellcheck="false" enterkeyhint="search" '+
 'value="'+h(activeLine.name)+'" placeholder="مثلاً: تونة، حليب المراعي، أرز..." data-line="name"></div>'+
 '<div class="manual-online-panel"><div class="between"><strong>كتالوج المنتجات على الإنترنت</strong><span class="pill">بيانات منشورة على GitHub Pages</span></div>'+
 '<p class="hint">ابحث بالعربية أو الإنجليزية؛ النتائج من قاعدة منتجات عالمية مفتوحة منشورة في راصد، وليست من مشترياتك. وجود المنتج لا يعني توفره في متجر سعودي، والأسعار لا تُجلب من الإنترنت.</p>'+
 '<div class="mini-toolbar">'+btn('بحث في منتجات الإنترنت','onlineSearch','primary small')+'</div>'+
 '<div id="onlineCatalogMessage" class="hint">ابدأ بكتابة اسم منتج ليظهر من كتالوج الإنترنت عند توفره.</div>'+
 '<div id="onlineCatalogResults" class="manual-online-results"></div>'+
 '<div class="hint">المصادر: Open Food Facts (بيانات مفتوحة) وسجلات وصفية صغيرة موثقة بروابط صفحات المنتجات. الأسعار التي تقارنها في راصد من فواتيرك وليست أسعار متاجر حية.</div></div>'+
 '<div class="manual-local-panel"><div class="between"><strong>أصنافي المحفوظة (خيار إضافي)</strong><span class="pill">دون إنترنت</span></div>'+
 '<div id="manualSuggestions" class="manual-suggestions">'+suggestions(activeLine.name)+'</div>'+
 '<p class="hint">لا يلزم الباركود أو الاتصال بالإنترنت. إذا لم تجد الصنف، أكمل الاسم الذي كتبته ثم أضفه.</p></div>'+
 '<div id="externalSuggestions" class="manual-suggestions manual-external-results" hidden></div>'+
 '</div>')+
 (activeLine.selectedFromCatalog?'':'<details class="manual-advanced"><summary>خيارات إضافية: إدخال باركود (غير مطلوب)</summary>'+
 '<div class="field"><label for="activeBarcode">الباركود لمن يرغب في حفظه</label>'+
 '<input id="activeBarcode" type="text" inputmode="numeric" autocomplete="off" data-line="barcode" value="'+h(activeLine.barcode||'')+'" placeholder="اتركه فارغًا إن لم يتوفر"></div></details>')+
 '<div class="grid cols2">'+
 options('unit','نوع الكمية أو الوزن',activeLine.unit,UNITS.map(function(x){return [x,x]})).replace('name="unit"','name="unit" data-line="unit"')+
 field('عدد الحبات أو الوزن','quantity',activeLine.quantity,'number','data-line="quantity" min="0.001" step="any"')+
 field('سعر الوحدة / الكيلو','unitPrice',activeLine.unitPrice,'number','data-line="unitPrice" min="0" step="any"')+
 field('الإجمالي لهذا الصنف','total',activeLine.total,'number','data-line="total" min="0" step="any"')+
 '</div><p class="hint">إذا غيّرت الكمية أو السعر يُحسب الإجمالي تلقائيًا. يمكنك تصحيح الإجمالي المكتوب على الفاتورة.</p>'+
 '<div class="between">'+(editLine>=0?btn('إلغاء تعديل الصنف','cancelLine','secondary'):'<span></span>')+
 btn(editLine>=0?'تحديث الصنف':'إضافة الصنف ثم التالي ＋','commitLine','primary')+'</div></div>';
}
function manualRows(){return entry.items.length?entry.items.map(function(i,n){return '<div class="manual-line"><div class="between"><div><strong>'+(n+1)+'. '+h(i.productId&&catalogById(i.productId)?catalogById(i.productId).name:i.name)+'</strong><div class="hint">'+fmt(i.quantity,3)+' '+h(i.unit||'حبة')+' × '+fmt(i.unitPrice,3)+' ر.س</div></div><strong class="money">'+fmt(i.total,3)+' ر.س</strong></div><div class="mini-toolbar">'+btn('تعديل','editLine','secondary small','data-index="'+n+'"')+btn('إزالة','removeLine','danger small','data-index="'+n+'"')+'</div></div>'}).join(''):'<div class="empty">لم تضف أصنافًا بعد. ابدأ بالصنف الأول أعلاه.</div>'}
function totalsPanel(){var lines=add(entry.items,function(i){return i.total});return '<div class="manual-totalbar"><div class="between"><span>مجموع الأصناف</span><strong id="sumOfLines">'+fmt(lines,3)+' ر.س</strong></div>'+
 '<div class="grid cols2">'+field('إجمالي الفاتورة شامل الضريبة','total',entry.total,'number','data-purchase="total" step="any" min="0"')+
 field('ضريبة الفاتورة (من الإيصال)','vat',entry.vat,'number','data-purchase="vat" step="any" min="0"')+'</div>'+
 '<div class="between"><span>قبل الضريبة (محسوب من الإجمالي والضريبة)</span><strong id="withoutVat">'+fmt(Math.max(0,val(entry.total)-val(entry.vat)),3)+' ر.س</strong></div>'+
 '<p id="totalDifference" class="hint">فرق مجموع الأصناف والإجمالي: '+fmt(round3(lines-val(entry.total)),3)+' ر.س</p></div>'+
 '<div class="field pull"><label>ملاحظات (اختياري)</label><textarea data-purchase="notes">'+h(entry.notes||'')+'</textarea></div>'}
function renderManual(){
 if(!entry)return;
 drawer.innerHTML='<div class="sheet manual-sheet"><div class="sheet-head"><div class="between"><div><h2>شراء جديد — إدخال يدوي</h2><p>الأصناف تُضاف واحدة بعد الأخرى، وتُحفظ مسمياتها للاستخدام القادم.</p></div>'+btn('إغلاق','manualClose','secondary small')+'</div></div>'+
 '<div class="sheet-body">'+
 box('<h3>1. معلومات الشراء</h3>'+manualHead())+
 '<div class="space"></div>'+box('<h3>2. '+(editLine>=0?'تعديل صنف':'إضافة صنف')+'</h3>'+itemInput())+
 '<div class="space"></div>'+box('<h3>3. الأصناف المسجلة ('+entry.items.length+')</h3><div id="manualLines">'+manualRows()+'</div>')+
 '<div class="space"></div>'+box('<h3>4. إجمالي الفاتورة وضريبتها</h3>'+totalsPanel())+
 '<div class="alert info">لا نضيف الضريبة على الأسعار مرة ثانية؛ أسعار الأصناف تُسجل شاملة للضريبة كما في الفاتورة.</div></div>'+
 '<div class="sheet-foot">'+btn('حفظ الشراء كاملًا','manualSave','primary')+btn('إغلاق مع حفظ المسودة','manualClose','secondary')+'</div></div>'
}
function externalSearch(q){
 var seq=++externalSearchSeq;clearTimeout(externalSearchTimer);
 var node=drawer.querySelector('#externalSuggestions');
 if(!node||!window.RasidExternalCatalog)return;
 node.hidden=true;
 if(String(q||'').trim().length<2)return;
 externalSearchTimer=setTimeout(async function(){
  try{
   var rows=await window.RasidExternalCatalog.search(q,9);
   if(seq!==externalSearchSeq)return;
   externalSearchResults=new Map(rows.map(function(p){return [p.id,p]}));
   var el=drawer.querySelector('#externalSuggestions');if(!el)return;
   el.innerHTML=rows.map(function(p){
    return '<button type="button" class="manual-option" data-external-product="'+h(p.id)+'"><strong>'+h(p.name)+'</strong><small>'+h([p.brand,p.size,p.barcode].filter(Boolean).join(' • '))+'</small></button>';
   }).join('');
   el.hidden=!rows.length;
  }catch(error){var el=drawer.querySelector('#externalSuggestions');if(el)el.hidden=true}
 },200);
}
function queueOnlineSearch(){
 var q=String(activeLine&&activeLine.name||'').trim();
 clearTimeout(onlineTimer);
 ++onlineSearchSeq;
 var panel=drawer.querySelector('#onlineCatalogResults'),message=drawer.querySelector('#onlineCatalogMessage');
 if(panel)panel.innerHTML='';
 if(q.length<2){if(message)message.textContent='اكتب حرفين أو أكثر من اسم المنتج.';return}
 onlineTimer=setTimeout(function(){findOnlineProducts(q)},350);
}
async function findOnlineProducts(nameOverride){
 var source=window.RasidOnlineCatalog;
 var field=drawer.querySelector('#activeProductName');
 var q=String(nameOverride!=null?nameOverride:field?field.value:activeLine.name||'').trim();
 var panel=drawer.querySelector('#onlineCatalogResults'),message=drawer.querySelector('#onlineCatalogMessage');
 if(!panel||!message)return;
 if(q.length<2){message.textContent='اكتب حرفين على الأقل للبحث بالاسم.';return}
 if(!source){message.textContent='لم تُحمّل وحدة كتالوج الإنترنت في هذا الإصدار.';return}
 var seq=++onlineSearchSeq;message.textContent='البحث في الكتالوج المنشور على الإنترنت: '+q+' ...';
 panel.innerHTML='';
 try{
  var result=await source.search(q,30);
  if(seq!==onlineSearchSeq||!entry)return;
  var products=result.products||[];
  onlineResults=new Map(products.map(function(p){return [p.id,p]}));
  if(!result.count){
   message.textContent='كتالوج الإنترنت لم تكتمل تعبئته بعد. يمكن إدخال الصنف يدويًا، وستظهر المنتجات هنا بعد نجاح نشر الكتالوج.';
   return;
  }
  message.textContent=products.length?
   'عُثر على '+products.length+' نتيجة. اختر العبوة المناسبة، ومرّر داخل القائمة لعرض بقية النتائج.':
   'لا توجد نتيجة لهذا الاسم ضمن '+result.count+' منتج. يمكنك إدخال الصنف يدويًا.';
  panel.innerHTML=products.map(function(p){
   return '<button type="button" class="manual-online-result" data-online-product="'+h(p.id)+'" aria-label="اختيار '+h(p.name)+'">'+
    '<span class="online-result-content">'+
      '<strong class="online-result-name">'+h(p.name)+'</strong>'+
      '<span class="online-result-details">'+h([p.brand,p.size].filter(Boolean).join(' • '))+'</span>'+
      (p.barcode?'<span class="online-result-barcode">الباركود: <b dir="ltr">'+h(p.barcode)+'</b></span>':'')+
    '</span><span class="online-result-pick">اختيار</span></button>';
  }).join('');
 }catch(e){
  if(seq!==onlineSearchSeq)return;
  message.textContent='تعذر تحميل بيانات كتالوج الموقع الآن. يمكنك متابعة الإدخال اليدوي دون فقد بياناتك.';
 }
}
function renderSuggestionList(){
 var node=drawer.querySelector('#manualSuggestions');if(node)node.innerHTML=suggestions(activeLine.name);
 externalSearch(activeLine.name);
 queueOnlineSearch();
}
function searchSavedOnly(){
 var nameField=drawer.querySelector('#activeProductName');
 var query=String(nameField?nameField.value:activeLine.name||'').trim();
 var matched=manualLocalMatches(query,'');
 var items=drawer.querySelector('#manualSuggestions'),message=drawer.querySelector('#localSearchNotice');
 if(items){
  items.innerHTML=matched.length?matched.map(function(p){
   return '<button type="button" class="manual-option" data-pickproduct="'+h(p.id)+'"><strong>'+h(p.name)+'</strong><small>'+h([p.brand,p.size,p.barcode,p.unit].filter(Boolean).join(' • '))+'</small></button>';
  }).join(''):'<p class="hint">الصنف غير مسجل بعد. اكتب اسمه أعلاه ثم أكمل الكمية والسعر واضغط «إضافة الصنف ثم التالي»؛ وسيُحفظ للاستخدام القادم.</p>';
 }
 if(message)message.textContent=matched.length?'تم العثور على '+matched.length+' صنف محفوظ. اختر أحدها.':'لا تحتاج إلى الإنترنت لإضافة هذا الصنف.';
 return matched;
}
function updateTotalPreview(){if(!entry)return;var v=document.getElementById('withoutVat'),d=document.getElementById('totalDifference'),lines=add(entry.items,function(i){return i.total});if(v)v.textContent=fmt(Math.max(0,val(entry.total)-val(entry.vat)),3)+' ر.س';if(d)d.textContent='فرق مجموع الأصناف والإجمالي: '+fmt(round3(lines-val(entry.total)),3)+' ر.س'}
function manualChangeField(node){
 var k=node.dataset.purchase,l=node.dataset.line;
 if(k){entry[k]=['total','vat'].includes(k)?round3(val(node.value)):node.value;if(k==='total')entryPinned=true;updateTotalPreview()}
 if(l){activeLine[l]=['total','quantity','unitPrice'].includes(l)?round3(val(node.value)):node.value;
  if(l==='name'){var old=activeLine.productId&&catalogById(activeLine.productId);if(old&&norm(old.name)!==norm(activeLine.name))activeLine.productId='';renderSuggestionList()}if(l==='barcode')renderSuggestionList()
  if(l==='quantity'||l==='unitPrice'){activeLine.total=round3(val(activeLine.quantity)*val(activeLine.unitPrice));var totalInput=drawer.querySelector('input[data-line="total"]');if(totalInput)totalInput.value=activeLine.total}
 }
 persistManualDraft()
}

function manualLocalMatches(name,barcode){
 var n=norm(name||''),bc=String(barcode||'').replace(/\D/g,'');
 return canonicalList().filter(function(p){
  var pBarcode=String(p.barcode||'').replace(/\D/g,'');
  if(bc.length>=8)return pBarcode===bc;
  return n.length>=2&&(norm(p.name+' '+(p.brand||'')+' '+(p.size||'')).includes(n)||n.split(' ').every(function(word){return word.length>=2&&norm(p.name+' '+(p.brand||'')).includes(word)}));
 }).slice(0,15);
}
function localResultCards(items){
 return items.map(function(p){
  return '<button type="button" class="manual-off-result" data-pickproduct="'+h(p.id)+'"><span><strong>'+h(p.name)+'</strong><small>'+h([p.brand,p.size,p.barcode].filter(Boolean).join(' • '))+'</small></span><span class="pill">محفوظ</span></button>';
 }).join('');
}
async function findOffProducts(mode){
 var target=drawer.querySelector('#offResults');if(!target)return;
 var nameElement=drawer.querySelector('#activeProductName'),barcodeElement=drawer.querySelector('#activeBarcode');
 var name=String(nameElement?nameElement.value:activeLine.name||'').trim(),barcode=String(barcodeElement?barcodeElement.value:activeLine.barcode||'').replace(/\D/g,'');
 var isBarcode=mode==='barcode';
 if(isBarcode&&!/^\d{8,14}$/.test(barcode)){target.textContent='أدخل باركودًا يتكون من 8 إلى 14 رقمًا في الحقل الاختياري.';return}
 if(!isBarcode&&name.length<2){target.textContent='اكتب اسم الصنف في الحقل أعلاه، مثل تونة أو حليب.';return}
 var token=++offSearchToken;
 var saved=manualLocalMatches(isBarcode?'':name,isBarcode?barcode:'');
 var localPanel=saved.length?
  '<div class="manual-search-heading">الأصناف المحفوظة لديك ('+saved.length+')</div>'+localResultCards(saved):
  '<div class="hint">لم يُسجل هذا الاسم لديك بعد؛ يمكنك إضافته يدويًا.</div>';
 // Render local matches immediately. An external outage must never hide them.
 target.innerHTML=localPanel+'<div class="manual-search-heading">مصدر المنتجات الخارجي (اختياري)</div><div class="hint" id="remoteSearchStatus">يجري التحقق من المصدر الخارجي...</div>';
 var source=window.RasidOpenFoodFacts;
 if(!source){
  var status=drawer.querySelector('#remoteSearchStatus');if(status)status.textContent='البحث الخارجي غير متاح، لكن يمكنك اختيار المنتج المحلي أو تسجيل اسم جديد.';
  return;
 }
 try{
  var rows=isBarcode?await source.byBarcode(barcode):await source.byText(name);
  if(token!==offSearchToken||!entry)return;
  offResults=new Map(rows.map(function(p){return [p.id,p]}));
  var status=drawer.querySelector('#remoteSearchStatus');if(!status)return;
  status.outerHTML=rows.length?rows.map(function(p){
   var image=/^https:\/\/images\.openfoodfacts\.org\//.test(p.imageUrl||'')?
    '<img src="'+h(p.imageUrl)+'" alt="صورة '+h(p.name)+'" loading="lazy" width="48" height="48" referrerpolicy="no-referrer">':'';
   return '<button type="button" class="manual-off-result" data-off-product="'+h(p.id)+'">'+image+
    '<span><strong>'+h(p.name)+'</strong><small>'+h([p.brand,p.size,p.barcode].filter(Boolean).join(' • '))+'</small></span><span class="pill">اختيار</span></button>';
  }).join(''):'<div class="hint">لم تظهر نتائج خارجية لهذا البحث؛ استخدم الأصناف المحلية أو أضف المنتج يدويًا.</div>';
 }catch(err){
  if(token!==offSearchToken)return;
  var status=drawer.querySelector('#remoteSearchStatus');
  if(status)status.textContent='الخدمة الخارجية غير متاحة حاليًا. الأصناف المحفوظة بالأعلى تعمل دون إنترنت؛ ويمكن إضافة منتج جديد مباشرة.';
 }
}
function selectExternal(p){
 activeLine.productId='';activeLine.name=p.name;activeLine.brand=p.brand||'';activeLine.size=p.size||'';
 activeLine.barcode=p.barcode||'';activeLine.category=p.category||'أخرى';
 activeLine.catalogSource=p.source||'كتالوج خارجي';activeLine.sourceUrl=p.sourceUrl||'';
 activeLine.unit='عبوة';activeLine.selectedFromCatalog='online';
 productChosen();
}
function productMatch(item){
 if(item.productId&&catalogById(item.productId))return catalogById(item.productId);
 var barcode=String(item.barcode||'').replace(/\D/g,'');
 if(barcode.length>=8){var exact=(db.catalog||[]).find(function(p){return String(p.barcode||'').replace(/\D/g,'')===barcode});if(exact)return exact}
 return (db.catalog||[]).find(function(p){return norm(p.name)===norm(item.name)&&(!barcode||!p.barcode||p.barcode===barcode)&&(!item.size||!p.size||norm(p.size)===norm(item.size))});
}
function commitLine(){
 var name=String(activeLine.name||'').trim();if(!name){alert('اكتب اسم الصنف أو اختره من القائمة');return false;}
 if(!Number.isFinite(val(activeLine.quantity))||val(activeLine.quantity)<=0){alert('الكمية أو الوزن يجب أن يكون أكبر من صفر');return false;}
 if(val(activeLine.unitPrice)<0||val(activeLine.total)<0){alert('أدخل سعرًا صالحًا');return false;}if(!val(activeLine.unitPrice)&&val(activeLine.total)>0){activeLine.unitPrice=round3(val(activeLine.total)/val(activeLine.quantity))}
 var match=productMatch(activeLine);if(match){activeLine.productId=match.id;activeLine.name=match.name;activeLine.category=match.category||'أخرى'}
 var line=copy(activeLine);
 if(editLine>=0)entry.items[editLine]=line;else entry.items.push(line);
 if(!entryPinned)entry.total=add(entry.items,function(i){return i.total});
 entry.subtotal=round3(val(entry.total)-val(entry.vat));
 activeLine=emptyLine();editLine=-1;persistManualDraft();renderManual();
 var node=drawer.querySelector('#activeProductName');if(node){node.focus();node.scrollIntoView({block:'center'})}
 notify('أضيف الصنف؛ يمكنك إدخال الصنف التالي');return true
}
function doSave(){
 if(activeLine&&activeLine.name&&activeLine.name.trim()){if(commitLine()===false)return}
 if(!entry.store.trim())return alert('أدخل اسم المتجر أولًا');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(entry.date))return alert('التاريخ غير صالح');
 if(entry.time&&!/^\d{2}:\d{2}$/.test(entry.time))return alert('وقت الشراء غير صالح');
 if(!entry.items.length)return alert('أضف صنفًا واحدًا على الأقل');
 if(!entry.items.every(function(i){return i.name.trim()&&val(i.quantity)>0&&val(i.total)>=0}))return alert('أكمل أسماء الأصناف والكميات');
 if(entry.total<=0)return alert('إجمالي الفاتورة يجب أن يكون أكبر من صفر');
 if(entry.vat<0||entry.vat>entry.total)return alert('الضريبة أكبر من الإجمالي أو غير صالحة');
 var gap=round3(add(entry.items,function(i){return i.total})-val(entry.total));
 if(Math.abs(gap)>=.01&&!confirm('مجموع الأصناف يختلف عن إجمالي الفاتورة بـ '+fmt(gap,3)+' ريال. هل تريد الحفظ مع إبقاء الفرق للمراجعة؟'))return;
 var old=copy(db),out=copy(entry),idx=receipts().findIndex(function(r){return r.id===entry.id});
 var duplicate=receipts().some(function(r){return r.id!==out.id&&out.invoiceNo&&r.invoiceNo&&norm(r.store)===norm(out.store)&&r.date===out.date&&String(r.invoiceNo)===String(out.invoiceNo)});
 if(duplicate)return alert('هذه الفاتورة مسجلة بالفعل برقمها وتاريخها ومتجرها');
 out.items.forEach(function(i){
  var p=productMatch(i);
  if(!p){p={id:'p-'+rid(),name:i.name.trim(),unit:i.unit||'حبة',category:i.category||'أخرى',brand:i.brand||'',size:i.size||'',barcode:i.barcode||'',source:i.catalogSource||'إدخال المستخدم',sourceUrl:i.sourceUrl||''};db.catalog.push(p)}else if(i.barcode&&!p.barcode){p.barcode=i.barcode;p.brand=p.brand||i.brand||'';p.size=p.size||i.size||''}
  i.productId=p.id;i.name=p.name;i.category=p.category||'أخرى';i.manualCanonical=true;
 });
 out.subtotal=round3(val(out.total)-val(out.vat));out.source=out.source||'إدخال يدوي';out.review=Math.abs(gap)>=.01;
 if(idx<0)db.receipts.push(out);else db.receipts[idx]=out;
 if(!persist()){db=old;return}
 try{localStorage.removeItem(MANUAL_DRAFT_KEY)}catch(e){}
 closeManual();page='receipts';draw();notify('تم حفظ '+out.items.length+' صنفًا مع الفاتورة وإضافتها للمقارنات')
}
function renameCatalog(id){
 var p=catalogById(id);if(!p)return;var name=prompt('الاسم الموحد لهذا الصنف:',p.name);if(name==null)return;name=name.trim();if(!name)return alert('الاسم لا يمكن أن يكون فارغًا');
 if((db.catalog||[]).some(function(x){return x.id!==id&&norm(x.name)===norm(name)}))return alert('الاسم موجود بالفعل؛ استخدم دمج مع صنف');
 var before=copy(db);p.name=name;receipts().forEach(function(r){(r.items||[]).forEach(function(i){if(i.productId===id)i.manualCanonical=true})});if(!persist()){db=before;return}draw();notify('تم تعديل الاسم، والربط بالفواتير بقي محفوظًا')
}
function mergeCatalog(sourceId){
 var src=catalogById(sourceId);if(!src)return;var targetName=prompt('اكتب اسم الصنف الآخر الذي تريد الدمج معه. سيبقى الاسم الآخر معتمدًا:',src.name);if(targetName===null)return;
 var target=db.catalog.find(function(p){return p.id!==src.id&&norm(p.name)===norm(targetName)});
 if(!target)return alert('الصنف الهدف غير موجود. اختر اسمًا مسجلًا في دليل الأصناف');
 if(!confirm('دمج «'+src.name+'» في «'+target.name+'»؟ سيُحافظ على الفواتير وأسعارها وتُجمع سجلات المقارنة تحت الاسم المعتمد.'))return;
 var before=copy(db);receipts().forEach(function(r){(r.items||[]).forEach(function(i){if(i.productId===src.id||i.productId===target.id){i.productId=target.id;i.manualCanonical=true}})});db.catalog=db.catalog.filter(function(p){return p.id!==src.id});
 if(!persist()){db=before;return}draw();notify('تم دمج المسميات دون حذف أي فاتورة')
}
root.addEventListener('input',function(e){
 if(e.target.id==='invoiceSearch'){searchText=e.target.value;receiptResults()}
 if(e.target.id==='catalogSearch'){catalogSearch=e.target.value;var node=document.getElementById('catalogResults');if(node)node.innerHTML=catalogRows(canonicalList().filter(function(p){return norm(p.name).includes(norm(catalogSearch))}))}
});
root.addEventListener('change',function(e){
 if(e.target.name==='monthFilter'){monthFilter=e.target.value;draw()}
 if(e.target.name==='productSelect'){selectedProduct=e.target.value;draw()}
 if(e.target.id==='searchProducts'){prodSearch=e.target.value;selectedProduct='';draw()}
 if(e.target.id==='restoreFile'&&e.target.files&&e.target.files[0]){e.target.files[0].text().then(mergeBackup).catch(function(err){alert('تعذر الاستعادة: '+err.message)})}
 if(e.target.id==='externalCatalogFile'&&e.target.files&&e.target.files[0]){
  var file=e.target.files[0],accepted=document.getElementById('catalogImportRights');
  if(!accepted||!accepted.checked){alert('يجب تأكيد حق استخدام ملف الكتالوج قبل استيراده');e.target.value='';return}
  if(!window.RasidExternalCatalog){alert('وحدة الكتالوج غير متاحة');return}
  var status=document.getElementById('externalCatalogProgress');if(status)status.textContent='جارٍ استيراد بيانات المنتجات...';
  window.RasidExternalCatalog.importFile(file,function(added,skipped){
   var el=document.getElementById('externalCatalogProgress');if(el)el.textContent='تم تجهيز '+added+' منتج، وتجاوز '+skipped+' سجل غير صالح';
  }).then(function(done){
   var el=document.getElementById('externalCatalogProgress');if(el)el.textContent='اكتمل: '+done.inserted+' سجل، والعدد النهائي للكتالوج '+done.count;
   notify('اكتمل حفظ الكتالوج في متصفحك');
  }).catch(function(err){var el=document.getElementById('externalCatalogProgress');if(el)el.textContent=err.message;alert('تعذر استيراد الكتالوج: '+err.message)});
  e.target.value='';
 }
});
function saveCarryForMonth(m,raw){
 if(!/^\d{4}-\d{2}$/.test(m||'')||!budgetLedger().some(function(row){return row.month===m}))return alert('الشهر المطلوب غير موجود في كشف الميزانية');
 var entered=String(raw==null?'':raw).trim(),number=Number(entered);
 if(!entered||!Number.isFinite(number))return alert('أدخل رصيدًا مرحّلًا صحيحًا. يمكن إدخال رصيد سالب إذا كان هناك عجز.');
 var amount=round3(number),before=copy(db);
 if(!db.carryOverrides||typeof db.carryOverrides!=='object')db.carryOverrides={};
 db.carryOverrides[m]=amount;
 if(!persist()){db=before;return}
 draw();notify('تم حفظ رصيد '+mtitle(m)+' المرحّل، دون تعديل المشتريات');
}
function saveClosingForMonth(m,raw){
 var row=budgetLedger().find(function(x){return x.month===m});
 if(!row)return alert('الشهر المطلوب غير موجود في الميزانية');
 var input=String(raw==null?'':raw).trim(),desired=Number(input);
 if(!input||!Number.isFinite(desired))return alert('أدخل رقمًا صحيحًا للمتبقي الحالي');
 var newCarry=round3(round3(desired)-row.base+row.spent);
 if(!confirm('سيُضبط المتبقي آخر '+mtitle(m)+' على '+sar(desired)+' عن طريق تعديل الرصيد المرحّل إلى '+sar(newCarry)+'. لن تتغير أي فاتورة أو ميزانية. هل توافق؟'))return;
 saveCarryForMonth(m,String(newCarry));
}
function resetCarryForMonth(m){
 if(!db.carryOverrides||!Object.prototype.hasOwnProperty.call(db.carryOverrides,m))return;
 if(!confirm('إلغاء تعديل الرصيد المرحّل لشهر '+mtitle(m)+' والعودة إلى المبلغ المحسوب تلقائيًا؟'))return;
 var before=copy(db);delete db.carryOverrides[m];
 if(!persist()){db=before;return}
 draw();notify('عاد رصيد '+mtitle(m)+' إلى الترحيل التلقائي');
}
root.addEventListener('click',function(e){
 var b=e.target.closest('[data-action]');if(!b)return;var act=b.dataset.action,id=b.dataset.id;
 if(act==='saveClosing'){var m=b.dataset.month;var field=document.getElementById('closingInput');if(field)saveClosingForMonth(m,field.value)}
 else if(act==='saveCarry'){var m=b.dataset.month;var field=document.getElementById('carryInput');if(field)saveCarryForMonth(m,field.value)}
 else if(act==='resetCarry')resetCarryForMonth(b.dataset.month);
 else if(act==='editCarryMonth'){monthFilter=b.dataset.month;page='months';draw();var input=document.getElementById('carryInput');if(input){input.focus();input.scrollIntoView({block:'center',behavior:'smooth'})}}
 else if(act==='manualNew'||act==='import')openManualNew();
 else if(act==='edit'){var r=receipts().find(function(x){return x.id===id});if(r)openManualEdit(r)}
 else if(act==='oneExport')exportOne(id);
 else if(act==='backup')downloadBackup();
 else if(act==='csv')csvExport();
 else if(act==='saveBudget'){var old=db.monthlyBudget;db.monthlyBudget=round3(val(document.getElementById('monthlyBudget').value));if(!persist()){db.monthlyBudget=old;return}draw();notify('تم حفظ الميزانية المرحّلة')}
 else if(act==='undo')undoLast();
 else if(act==='catalogCount'){if(!window.RasidExternalCatalog)return alert('وحدة الكتالوج غير متاحة');window.RasidExternalCatalog.stats().then(function(n){var el=document.getElementById('externalCatalogCount');if(el)el.textContent=n+' منتج متاح في الكتالوج الخارجي'}).catch(function(err){alert(err.message)})}
 else if(act==='catalogAdd'){var name=prompt('اسم الصنف المعتمد الجديد:');if(!name||!name.trim())return;name=name.trim();if((db.catalog||[]).some(function(x){return norm(x.name)===norm(name)}))return alert('هذا الصنف مسجل بالفعل');var before=copy(db);db.catalog.push({id:'p-'+rid(),name:name,unit:'حبة',category:'أخرى'});if(!persist()){db=before;return}draw();notify('أُضيف الصنف إلى القائمة')}
 else if(act==='catalogRename')renameCatalog(id);
 else if(act==='catalogMerge')mergeCatalog(id);
});
drawer.addEventListener('input',function(e){if(!entry)return;var n=e.target;if(n.dataset.purchase||n.dataset.line)manualChangeField(n)});
drawer.addEventListener('change',function(e){if(!entry)return;var n=e.target;if(n.dataset.purchase||n.dataset.line)manualChangeField(n)});
drawer.addEventListener('click',function(e){
 if(e.target===drawer){closeManual();return}
 var b=e.target.closest('[data-action],[data-pickproduct],[data-external-product],[data-off-product],[data-online-product]');if(!b||!entry)return;
 if(b.hasAttribute('data-online-product')){var product=onlineResults.get(b.dataset.onlineProduct);if(product)selectExternal(product);return}
 if(b.hasAttribute('data-off-product')){var chosen=offResults.get(b.dataset.offProduct);if(chosen)selectExternal(chosen);return}
 if(b.hasAttribute('data-external-product')){
  var product=externalSearchResults.get(b.dataset.externalProduct);if(!product)return;
  selectExternal(product);return;
 }
 if(b.hasAttribute('data-pickproduct')){
  var p=catalogById(b.dataset.pickproduct);if(p)chooseStoredProduct(p);return
 }
 var act=b.dataset.action;
 if(act==='manualClose'){persistManualDraft();closeManual();notify('المسودة محفوظة ويمكن إكمالها من شراء جديد')}
 else if(act==='changeProduct')changeSelectedProduct();
 else if(act==='onlineSearch')findOnlineProducts();
 else if(act==='localSearch')searchSavedOnly();
 else if(act==='offSearchName'||act==='offSearch')findOffProducts('name');
 else if(act==='offSearchBarcode')findOffProducts('barcode');
 else if(act==='commitLine')commitLine();
 else if(act==='cancelLine'){editLine=-1;activeLine=emptyLine();persistManualDraft();renderManual()}
 else if(act==='editLine'){editLine=Number(b.dataset.index);activeLine=copy(entry.items[editLine]);persistManualDraft();renderManual();var n=drawer.querySelector('#activeProductName');if(n)n.scrollIntoView({block:'center'})}
 else if(act==='removeLine'){var index=Number(b.dataset.index);if(confirm('حذف هذا الصنف من المسودة؟')){entry.items.splice(index,1);if(!entryPinned)entry.total=add(entry.items,function(i){return i.total});persistManualDraft();renderManual()}}
 else if(act==='manualSave')doSave();
});
