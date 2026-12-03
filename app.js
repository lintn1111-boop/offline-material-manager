const DB_NAME="offline-material-manager", DB_VERSION=1;
let db, editingId=null, quickMoveItemId=null, items=[], moves=[], cameraStream=null, scanFrame=null, scanBusy=false;
const $=id=>document.getElementById(id);
const uid=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
function toast(msg){const t=$("toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2400)}
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains("items")){const s=d.createObjectStore("items",{keyPath:"id"});s.createIndex("code","code",{unique:true})}if(!d.objectStoreNames.contains("moves")){const s=d.createObjectStore("moves",{keyPath:"id"});s.createIndex("itemId","itemId")}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function all(store){return new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function put(store,value){return new Promise((resolve,reject)=>{const tx=db.transaction(store,"readwrite");tx.objectStore(store).put(value);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})}
function del(store,id){return new Promise((resolve,reject)=>{const tx=db.transaction(store,"readwrite");tx.objectStore(store).delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})}
function qtyFor(itemId){return moves.filter(m=>m.itemId===itemId).reduce((n,m)=>n+(m.type==="IN"?m.qty:-m.qty),0)}
function escapeHTML(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function refresh(){items=await all("items");moves=await all("moves");items.sort((a,b)=>a.code.localeCompare(b.code));moves.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));render()}
function render(){
 $("totalItems").textContent=items.length;$("totalQty").textContent=items.reduce((n,i)=>n+qtyFor(i.id),0);$("totalMoves").textContent=moves.length;
 const q=$("search").value.trim().toLowerCase();const shown=items.filter(i=>[i.code,i.name,i.model,i.location].join(" ").toLowerCase().includes(q));
 $("itemsList").innerHTML=shown.map(i=>`<article class="item"><div><h3>${escapeHTML(i.name)}</h3><p>${escapeHTML(i.code)} · ${escapeHTML(i.model||"未填型號")}</p><p>${escapeHTML(i.brand||"")} ${escapeHTML(i.location||"")}</p><p>單位：${escapeHTML(i.unit||"個")}</p><button class="secondary edit" data-id="${i.id}">編輯</button></div><div class="qty">${qtyFor(i.id)}<small>目前庫存</small></div></article>`).join("");
 $("emptyItems").classList.toggle("hidden",shown.length!==0);
 $("moveItem").innerHTML=items.map(i=>`<option value="${i.id}">${escapeHTML(i.code)}｜${escapeHTML(i.name)}（庫存 ${qtyFor(i.id)}）</option>`).join("");
 $("historyCount").textContent=`共 ${moves.length} 筆`;
 $("historyList").innerHTML=moves.slice(0,200).map(m=>{const i=items.find(x=>x.id===m.itemId);return `<div class="move"><div><strong>${escapeHTML(i?.name||"已不存在的物料")}</strong><p>${escapeHTML(i?.code||"")} · ${new Date(m.createdAt).toLocaleString()} · ${escapeHTML(m.operator||"未填人員")}</p><p>${escapeHTML(m.note||"")}</p></div><strong class="${m.type==="IN"?"in":"out"}">${m.type==="IN"?"+":"−"}${m.qty}</strong></div>`}).join("");
 $("emptyHistory").classList.toggle("hidden",moves.length!==0);
}
function showTab(name){document.querySelectorAll(".panel").forEach(p=>p.classList.toggle("hidden",p.id!==name));document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===name))}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>{if(b.dataset.tab!=="scanner")stopScanner();showTab(b.dataset.tab)}));

// QR 掃描：使用 jsQR 在本機解析相機影像，掃描資料不會上傳伺服器。
const video=$("cameraVideo"), scanCanvas=document.createElement("canvas"), scanCtx=scanCanvas.getContext("2d",{willReadFrequently:true});
function stopScanner(){if(scanFrame)cancelAnimationFrame(scanFrame);scanFrame=null;scanBusy=false;if(cameraStream){cameraStream.getTracks().forEach(t=>t.stop());cameraStream=null}if(video)video.srcObject=null}
async function startScanner(){
  if(!navigator.mediaDevices?.getUserMedia){$("scannerStatus").textContent="此瀏覽器無法開啟相機，請使用手動輸入物料編號。";return}
  if(typeof window.jsQR!=="function"){$("scannerStatus").textContent="QR 解碼模組尚未載入。請先連上網路重新開啟系統，再離線使用。";return}
  try{
    stopScanner();
    cameraStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}}});
    video.srcObject=cameraStream;await video.play();$("scannerStatus").textContent="相機已啟動，請將 QR Code 對準畫面中央。";scanLoop();
  }catch(err){console.error(err);$("scannerStatus").textContent=err.name==="NotAllowedError"?"相機權限被拒絕，請到 iPhone 設定允許相機權限。":"無法啟動相機，請確認使用 HTTPS 並允許相機權限。"}
}
function scanLoop(){
  if(!cameraStream||video.readyState!==video.HAVE_ENOUGH_DATA){scanFrame=requestAnimationFrame(scanLoop);return}
  if(!scanBusy){scanBusy=true;try{scanCanvas.width=video.videoWidth;scanCanvas.height=video.videoHeight;scanCtx.drawImage(video,0,0,scanCanvas.width,scanCanvas.height);const frame=scanCtx.getImageData(0,0,scanCanvas.width,scanCanvas.height);const result=window.jsQR(frame.data,frame.width,frame.height,{inversionAttempts:"dontInvert"});if(result?.data){stopScanner();handleScannedCode(result.data)}}catch(e){console.warn("QR scan frame error",e)}finally{scanBusy=false}}
  if(cameraStream)scanFrame=requestAnimationFrame(scanLoop);
}
function openQuickMove(item){
  quickMoveItemId=item.id;
  $("quickItemName").textContent=item.name;
  $("quickItemCode").textContent=item.code;
  $("quickItemStock").textContent=qtyFor(item.id);
  $("quickItemUnit").textContent=item.unit||"個";
  $("quickMoveType").value="IN";
  $("quickMoveQty").value="";
  $("quickMoveDialog").showModal();
  setTimeout(()=>$("quickMoveQty").focus(),80);
}
function handleScannedCode(raw){const code=String(raw||"").trim();if(!code){toast("QR Code 沒有內容");return}const item=items.find(i=>String(i.code).trim().toLowerCase()===code.toLowerCase());if(item){openQuickMove(item)}else{openItemDialog();$("itemCode").value=code;$("itemCode").disabled=false;toast(`尚未建立物料 ${code}，請填寫物料資料`)} }
$("openScanner").onclick=()=>{showTab("scanner");$("scannerStatus").textContent="按下啟動相機，允許使用相機權限。";$("scanner").scrollIntoView({behavior:"smooth",block:"start"});};
$("closeScanner").onclick=()=>{stopScanner();showTab("inventory")};
$("startScanner").onclick=startScanner;
$("manualLookup").onclick=()=>handleScannedCode($("manualCode").value);

$("search").addEventListener("input",render);
$("showAdd").onclick=()=>openItemDialog();
$("closeDialog").onclick=()=>$("itemDialog").close();

$("closeQuickMove").onclick=()=>$("quickMoveDialog").close();
$("cancelQuickMove").onclick=()=>$("quickMoveDialog").close();
$("quickMoveForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const item=items.find(i=>i.id===quickMoveItemId);
  const type=$("quickMoveType").value;
  const qty=Number($("quickMoveQty").value);
  if(!item){toast("找不到這筆物料，請重新掃描");$("quickMoveDialog").close();return}
  if(!Number.isInteger(qty)||qty<=0){toast("請輸入大於 0 的整數數量");return}
  const current=qtyFor(item.id);
  if(type==="OUT"&&qty>current){toast(`庫存不足，目前只有 ${current} ${item.unit||"個"}`);return}
  try{
    await put("moves",{id:uid(),itemId:item.id,type,qty,operator:$("operator").value.trim(),note:"QR Code 掃碼快速異動",createdAt:now()});
    $("quickMoveDialog").close();
    quickMoveItemId=null;
    await refresh();
    toast(`${type==="IN"?"入庫":"出庫"}成功：${item.code} × ${qty}`);
  }catch(err){toast("異動記錄失敗："+err.message)}
});

function openItemDialog(item=null){editingId=item?.id||null;$("dialogTitle").textContent=item?"編輯物料":"新增物料";$("itemCode").value=item?.code||"";$("itemCode").disabled=!!item;$("itemName").value=item?.name||"";$("itemModel").value=item?.model||"";$("itemBrand").value=item?.brand||"";$("itemUnit").value=item?.unit||"個";$("itemOpening").value=item?0:0;$("itemOpening").disabled=!!item;$("itemLocation").value=item?.location||"";$("itemNote").value=item?.note||"";$("itemDialog").showModal()}
$("itemsList").addEventListener("click",e=>{const b=e.target.closest(".edit");if(b){const item=items.find(i=>i.id===b.dataset.id);if(item)openItemDialog(item)}});
$("itemForm").addEventListener("submit",async e=>{e.preventDefault();const code=$("itemCode").value.trim();const duplicate=items.find(i=>i.code.toLowerCase()===code.toLowerCase()&&i.id!==editingId);if(duplicate){toast("物料編號已存在");return}
 const item={id:editingId||uid(),code,name:$("itemName").value.trim(),model:$("itemModel").value.trim(),brand:$("itemBrand").value.trim(),unit:$("itemUnit").value.trim()||"個",location:$("itemLocation").value.trim(),note:$("itemNote").value.trim(),updatedAt:now()};
 try{await put("items",item);if(!editingId){const opening=Number($("itemOpening").value);if(opening>0)await put("moves",{id:uid(),itemId:item.id,type:"IN",qty:opening,operator:"初始庫存",note:"建立物料時設定的初始庫存",createdAt:now()})}$("itemDialog").close();await refresh();toast("物料已儲存")}catch(err){toast("儲存失敗："+err.message)}
});
$("movementForm").addEventListener("submit",async e=>{e.preventDefault();const itemId=$("moveItem").value,type=$("moveType").value,qty=Number($("moveQty").value);if(!itemId||!Number.isInteger(qty)||qty<=0){toast("請選擇物料並輸入正整數");return}const current=qtyFor(itemId);if(type==="OUT"&&qty>current){toast(`庫存不足，目前只有 ${current}`);return}await put("moves",{id:uid(),itemId,type,qty,operator:$("operator").value.trim(),note:$("moveNote").value.trim(),createdAt:now()});$("moveQty").value="";$("moveNote").value="";await refresh();toast("異動已記錄")});
function download(name,content,type){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$("exportBackup").onclick=async()=>{const payload={format:"offline-material-manager",version:1,exportedAt:now(),items:await all("items"),moves:await all("moves")};download(`物料管理備份_${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(payload,null,2),"application/json");toast("備份檔已產生")};
$("importBackup").onchange=async e=>{const file=e.target.files[0];if(!file)return;try{const data=JSON.parse(await file.text());if(data.format!=="offline-material-manager"||!Array.isArray(data.items)||!Array.isArray(data.moves))throw Error("檔案格式不正確");if(!confirm(`準備合併 ${data.items.length} 筆物料及 ${data.moves.length} 筆異動，繼續？`))return;for(const i of data.items)await put("items",i);for(const m of data.moves)await put("moves",m);await refresh();toast("資料合併完成（相同 ID 不重複新增）")}catch(err){alert("匯入失敗："+err.message)}finally{e.target.value=""}};
function csv(rows){return "\uFEFF"+rows.map(r=>r.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\r\n")}
$("exportStockView").onclick=()=>{
 const rows=items.map(i=>`<tr><td>${escapeHTML(i.code)}</td><td>${escapeHTML(i.name)}</td><td>${escapeHTML(i.model||"")}</td><td>${escapeHTML(i.brand||"")}</td><td>${escapeHTML(i.unit||"個")}</td><td class="num">${qtyFor(i.id)}</td><td>${escapeHTML(i.location||"")}</td></tr>`).join("");
 const html=`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>目前庫存清單</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:18px;color:#182433}h1{font-size:22px}p{color:#667788;font-size:13px}.wrap{overflow:auto}table{border-collapse:collapse;width:100%;min-width:650px}th,td{border:1px solid #dce3e9;padding:9px;text-align:left;font-size:13px}th{background:#edf2f6}.num{text-align:right;font-weight:700}@media print{body{padding:0}table{min-width:0}th,td{font-size:10px;padding:5px}}</style></head><body><h1>目前庫存清單</h1><p>匯出時間：${new Date().toLocaleString()}　物料種類：${items.length}</p><div class="wrap"><table><thead><tr><th>物料編號</th><th>品名</th><th>型號</th><th>品牌</th><th>單位</th><th>庫存</th><th>存放位置</th></tr></thead><tbody>${rows||'<tr><td colspan="7">目前沒有物料資料</td></tr>'}</tbody></table></div></body></html>`;
 download(`目前庫存清單_${new Date().toISOString().slice(0,10)}.html`,html,"text/html;charset=utf-8");toast("可閱讀庫存清單已匯出");
};
$("exportStock").onclick=()=>{const rows=[["物料編號","品名","型號","品牌","單位","庫存","存放位置"],...items.map(i=>[i.code,i.name,i.model,i.brand,i.unit,qtyFor(i.id),i.location])];download("目前庫存.csv",csv(rows),"text/csv;charset=utf-8")};
$("exportHistory").onclick=()=>{const rows=[["時間","物料編號","品名","類型","數量","操作人員","備註"],...moves.map(m=>{const i=items.find(x=>x.id===m.itemId);return[m.createdAt,i?.code,i?.name,m.type==="IN"?"入庫":"出庫",m.qty,m.operator,m.note]})];download("進出庫紀錄.csv",csv(rows),"text/csv;charset=utf-8")};
async function init(){db=await openDB();await refresh();if("serviceWorker"in navigator&&location.protocol!=="file:"){try{await navigator.serviceWorker.register("./sw.js")}catch(e){console.warn("SW registration failed",e)}}$("connection").textContent=navigator.onLine?"可離線使用":"目前離線";window.addEventListener("online",()=>$("connection").textContent="可離線使用");window.addEventListener("offline",()=>$("connection").textContent="目前離線")}
init().catch(e=>{console.error(e);alert("資料庫啟動失敗，請使用 Safari 或最新版瀏覽器。")});