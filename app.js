// Vaibhav Care — family diabetes, nutrition and routine diary.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, addDoc, doc, updateDoc, deleteDoc, setDoc, query, orderBy, limit, onSnapshot, serverTimestamp, writeBatch, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { parseLibreCsv, mergeDayReadings, lowEpisodes } from "./libre-import.js";
import { buildInsights, parseLabCsv, isLabCsv, labDocId, labCsv, groupResults, guessReportMeta, REPORT_KINDS, PANEL_ORDER } from "./health-insights.js";

const firebaseConfig={apiKey:"AIzaSyDpDY7Io9AHp1CHxVm3s6JE5acc9UkcIxU",authDomain:"vaibhav-care.firebaseapp.com",projectId:"vaibhav-care",storageBucket:"vaibhav-care.firebasestorage.app",messagingSenderId:"393110682354",appId:"1:393110682354:web:e4d2e2c7769941d051ae6b"};
const allowedEmails=["rakeshdubey2one@gmail.com","reenadubey211@gmail.com","vaibhavpdubey@gmail.com","upadhyayshikha2005@gmail.com","drpreetisaxena14@gmail.com","princesshimanshi02@gmail.com","parvati.upadhyay@gmail.com"];
// View-only accounts can see everything but not add, edit or delete (also enforced in firestore.rules).
const viewOnlyEmails=["upadhyayshikha2005@gmail.com","drpreetisaxena14@gmail.com","princesshimanshi02@gmail.com"];
const canEdit=()=>!!currentUser&&!viewOnlyEmails.includes((currentUser.email||"").toLowerCase());
function viewOnlyBlock(){if(currentUser&&!canEdit()){toast("This account is view-only. Ask Rakesh to make changes.");return true}return false}
const configured=!Object.values(firebaseConfig).some(v=>v.startsWith("REPLACE_"));
let auth,db,currentUser=null,unsubscribe=null,unsubscribeFoods=null,entries=[],foodLibrary=[],editingId=null;
// Libre sensor data imported from a LibreView CSV: one "libreDay" doc per day holds that day's readings.
// They are kept apart from diary entries (not editable one by one) and merged in for glucose views.
let sensorDays=[],sensorReadings=[];
const LIBRE_RECENT_DAYS=14; // import only the latest stretch of an export; older feed is skipped
let selectedDate=startOfDay(new Date());
let dayListKind="meal";
const REMINDER_SLOTS=[{t:"07:00",label:"7:00 AM"},{t:"13:00",label:"1:00 PM"},{t:"19:00",label:"7:00 PM"},{t:"22:00",label:"10:00 PM"}];
const LATE_WINDOW_MIN=30; // still ring if the app is opened up to 30 min after a reminder time
const $=id=>document.getElementById(id);
const pad=n=>String(n).padStart(2,"0");
const localInputValue=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
$("todayLabel").textContent=new Date().toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"});
const starterFoods=["Idli","Dosa","Sambar","Coconut chutney","Rice","Chapati","Roti","Dal","Curd","Milk","Bread","Egg","Banana","Apple","Upma","Poha","Oats","Chicken","Fish","Vegetables","Biryani"];
const schemas={
 meal:{title:"Food & meal",eyebrow:"NUTRITION LOG",fields:`<label>Meal<select id="mealType" required><option>Breakfast</option><option>Mid-morning snack</option><option>Lunch</option><option>Evening snack</option><option>Dinner</option><option>Bedtime snack</option></select></label><div class="meal-items-head"><b>Food items</b><span>Add each item separately</span></div><datalist id="foodSuggestions"></datalist><div id="mealItems" class="meal-items"></div><button type="button" id="addMealItem" class="add-item-btn">＋ Add another food item</button><p class="field-hint">Use the microphone for food, portion or notes. Check the recognised text before saving.</p><p class="field-hint">Food names are saved to the shared family food library as you log them. Carbohydrates are optional; enter them only when known.</p>`},
 glucose:{title:"Glucose reading",eyebrow:"GLUCOSE LOG",fields:`<div class="field-row"><label>Glucose (mg/dL)<input id="glucose" type="number" min="20" max="600" required placeholder="e.g. 145"></label><label>Source<select id="source"><option>Libre 2</option><option>Finger-prick meter</option><option>Other</option></select></label></div><label>When was it taken?<select id="glucoseContext"><option>Fasting</option><option>Before meal</option><option>1–2 hours after meal</option><option>Bedtime</option><option>Overnight</option><option>During symptoms</option><option>After treating a low</option><option>Other</option></select></label><p class="field-hint">Enter the value and time shown by Libre 2 or your meter. To bring in Libre sensor history, use “Import Libre CSV” under the weekly chart.</p>`},
 insulin:{title:"Insulin record",eyebrow:"MEDICATION LOG",fields:`<label>Insulin<select id="insulinType"><option>Fiasp</option><option>Tresiba</option><option>Other</option></select></label><div class="field-row"><label>Dose (units)<input id="dose" type="number" min="0" max="200" step="0.5" required placeholder="As prescribed"></label><label>Administration site (optional)<input id="site" placeholder="e.g. abdomen / thigh"></label></div><p class="field-hint">Record the dose actually administered. Use the clinician's instructions for all treatment decisions.</p>`},
 activity:{title:"Activity & sleep",eyebrow:"MOVEMENT & REST",fields:`<label>What are you recording?<select id="activityType"><option>Walking</option><option>Sports</option><option>Workout</option><option>Cycling</option><option>Other activity</option><option>Sleep</option></select></label><div id="activityFields"><div class="field-row"><label>Duration (minutes)<input id="duration" type="number" min="1" placeholder="e.g. 30"></label><label>Intensity<select id="intensity"><option>Light</option><option>Moderate</option><option>Vigorous</option></select></label></div><p class="field-hint">Intensity describes effort level. Add relevant context in notes if useful.</p></div><div id="sleepFields" class="hidden"><div class="field-row"><label>Sleep start<input id="sleepStart" type="datetime-local"></label><label>Sleep end / wake-up<input id="sleepEnd" type="datetime-local"></label></div><label>Sleep duration (calculated)<input id="sleepDuration" type="text" readonly placeholder="Choose start and end times"></label><p class="field-hint">Duration is calculated automatically. No activity intensity is needed for sleep.</p></div>`}
};

/* ---------- Category look: one colour + icon per meal type and per insulin ---------- */
const MEAL_META={
 "Breakfast":{icon:"🍳",cls:"chip-breakfast"},
 "Mid-morning snack":{icon:"🍪",cls:"chip-snack-am"},
 "Lunch":{icon:"🍛",cls:"chip-lunch"},
 "Evening snack":{icon:"🥨",cls:"chip-snack-pm"},
 "Dinner":{icon:"🍽️",cls:"chip-dinner"},
 "Bedtime snack":{icon:"🥛",cls:"chip-bedtime"}
};
const INSULIN_META={
 "Fiasp":{icon:"⚡",cls:"chip-fiasp",sub:"rapid"},
 "Tresiba":{icon:"⏳",cls:"chip-tresiba",sub:"basal"},
 "Other":{icon:"💉",cls:"chip-insulin-other",sub:""}
};
function categoryMeta(x){
 if(x.type==="insulin"){const known=INSULIN_META[x.insulin];const m=known||INSULIN_META.Other;return {label:known&&m.sub?`${x.insulin} · ${m.sub}`:(x.insulin||"Insulin"),icon:m.icon,cls:m.cls};}
 if(x.type==="meal"){const m=MEAL_META[x.meal]||{icon:"🍽️",cls:"chip-meal"};return {label:x.meal||"Meal",icon:m.icon,cls:m.cls};}
 if(x.type==="glucose")return {label:"Glucose",icon:"🩸",cls:"chip-glucose"};
 if(x.activity==="Sleep")return {label:"Sleep",icon:"🌙",cls:"chip-sleep"};
 return {label:x.activity||"Activity",icon:"🏃",cls:"chip-activity"};
}
function categoryChip(x){const m=categoryMeta(x);return `<span class="category-chip ${m.cls}"><span>${m.icon}</span>${escapeHtml(m.label)}</span>`}
function entryTimeChip(x,includeDate=true){const m=categoryMeta(x);const stamp=includeDate?formatDateTime(x.occurredAt):formatClock(x.occurredAt);return `<span class="entry-time-chip ${m.cls}">${escapeHtml(stamp)}</span>`}
function glucoseLevel(v){if(v==null||isNaN(v))return "none";return v<70?"low":v>180?"high":"range"}
const LEVEL_TEXT={low:"Below 70",range:"In range",high:"Above 180",none:"No reading"};

// Replace a <select> with tappable colour chips (the select stays as the source of truth).
function chipPicker(selectId,metaFor){
 const sel=$(selectId);if(!sel)return;
 const host=sel.closest("label")||sel;
 sel.classList.add("hidden");
 const wrap=document.createElement("div");wrap.className="chip-picker";wrap.setAttribute("role","radiogroup");wrap.setAttribute("aria-label",(host.firstChild?.nodeType===3?host.firstChild.textContent.trim():"")||"Choose");
 [...sel.options].forEach(o=>{const m=metaFor(o.value);const b=document.createElement("button");b.type="button";b.className=`category-chip pick-chip ${m.cls}`;b.setAttribute("role","radio");b.dataset.value=o.value;b.innerHTML=`<span>${m.icon}</span>${escapeHtml(m.label)}`;b.onclick=()=>{sel.value=o.value;sel.dispatchEvent(new Event("change"))};wrap.appendChild(b)});
 const sync=()=>wrap.querySelectorAll(".pick-chip").forEach(b=>{const on=b.dataset.value===sel.value;b.classList.toggle("selected",on);b.setAttribute("aria-checked",String(on))});
 sel.addEventListener("change",sync);host.after(wrap);sync();
}
function defaultMealForNow(){const h=new Date().getHours();return h<10?"Breakfast":h<12?"Mid-morning snack":h<15?"Lunch":h<19?"Evening snack":h<22?"Dinner":"Bedtime snack"}

/* ---------- Shared date navigation (every date bar on the page stays in sync) ---------- */
function startOfDay(d){const x=new Date(d);x.setHours(0,0,0,0);return x}
function dateKey(d){const x=new Date(d);return `${x.getFullYear()}-${pad(x.getMonth()+1)}-${pad(x.getDate())}`}
function sameDay(a,b){return dateKey(a)===dateKey(b)}
function isSelectedToday(){return sameDay(selectedDate,new Date())}
function selectedDateText(){return isSelectedToday()?"Today":selectedDate.toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short",year:"numeric"})}
function weekRange(){const end=new Date(selectedDate);end.setHours(23,59,59,999);const start=startOfDay(selectedDate);start.setDate(start.getDate()-6);return {start,end}}
function weekText(){const {start,end}=weekRange();const f=d=>d.toLocaleDateString("en-IN",{day:"numeric",month:"short"});return isSelectedToday()?`Last 7 days`:`${f(start)} – ${f(end)}`}
function setSelectedDate(d){const today=startOfDay(new Date());let x=startOfDay(d);if(x>today)x=today;selectedDate=x;refreshAll()}
function syncDateBars(){
 const isToday=isSelectedToday();
 document.querySelectorAll("[data-datebar]").forEach(bar=>{
  const week=bar.hasAttribute("data-week");
  bar.querySelector("[data-date-label]").textContent=week?weekText():selectedDateText();
  const inp=bar.querySelector("[data-date-input]");inp.value=dateKey(selectedDate);inp.max=dateKey(new Date());
  bar.querySelectorAll("[data-shift]").forEach(b=>{if(Number(b.dataset.shift)>0)b.disabled=isToday});
  bar.querySelector("[data-date-today]").classList.toggle("hidden",isToday);
 });
 $("timelineEyebrow").textContent=isToday?"TODAY":"SELECTED DAY";
 $("overviewEyebrow").textContent=isToday?"TODAY AT A GLANCE":selectedDate.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"}).toUpperCase();
}
document.addEventListener("click",e=>{
 const shift=e.target.closest("[data-datebar] [data-shift]");
 if(shift){const d=new Date(selectedDate);d.setDate(d.getDate()+Number(shift.dataset.shift));setSelectedDate(d);return}
 if(e.target.closest("[data-datebar] [data-date-today]"))setSelectedDate(new Date());
});
document.addEventListener("change",e=>{
 const inp=e.target.closest("[data-datebar] [data-date-input]");
 if(inp&&inp.value){const [y,m,d]=inp.value.split("-").map(Number);setSelectedDate(new Date(y,m-1,d))}
});
function refreshAll(){render();if($("dayListDialog").open)openDayList(dayListKind,false);if($("historyDialog").open)openHistory(false)}

/* ---------- Entry form ---------- */
document.querySelectorAll("[data-open]").forEach(b=>b.addEventListener("click",()=>openEntry(b.dataset.open)));
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");clearTimeout(toast.t);toast.t=setTimeout(()=>$("toast").classList.remove("show"),3000)}
async function deleteEntry(id){if(!currentUser||!id)return;if(!confirm("Delete this record permanently? This cannot be undone."))return;try{await deleteDoc(doc(db,"families","vaibhav-care","entries",id));toast("Entry deleted.");refreshAll()}catch(err){console.error(err);toast("Could not delete this entry. Please try again.")}}

function escapeHtml(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function foodKey(s){return s.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-|-$/g,"").slice(0,100)||"food"}
function refreshFoodSuggestions(){const dl=$("foodSuggestions");if(!dl)return;const all=[...new Set([...foodLibrary.map(x=>x.name),...starterFoods])].sort((a,b)=>a.localeCompare(b));dl.innerHTML=all.map(x=>`<option value="${escapeHtml(x)}"></option>`).join("")}
function addMealItemRow(item={food:"",portion:"",carbs:""}){const wrap=document.createElement("div");wrap.className="meal-item-row";wrap.innerHTML=`<div class="meal-item-main"><label>Food<input class="meal-food" list="foodSuggestions" placeholder="e.g. Idli" value="${escapeHtml(item.food||"")}" required></label><button type="button" class="mic-btn" aria-label="Speak food name" title="Speak food name">🎙</button></div><div class="field-row"><label>Portion<input class="meal-portion" placeholder="e.g. 2 pieces" value="${escapeHtml(item.portion||"")}"></label><label>Carbs (g)<input class="meal-carbs" type="number" min="0" step="0.5" placeholder="Optional" value="${item.carbs??""}"></label></div><button type="button" class="remove-item-btn">Remove item</button><span class="voice-status" aria-live="polite"></span>`;$("mealItems").appendChild(wrap);wrap.querySelector(".mic-btn").addEventListener("click",()=>startDictation(wrap.querySelector(".meal-food"),wrap.querySelector(".voice-status")));wrap.querySelector(".remove-item-btn").addEventListener("click",()=>{if($("mealItems").children.length===1){toast("Keep at least one food item.");return;}wrap.remove();});}
function getMealItems(){return [...document.querySelectorAll(".meal-item-row")].map(row=>({food:row.querySelector(".meal-food").value.trim(),portion:row.querySelector(".meal-portion").value.trim(),carbs:row.querySelector(".meal-carbs").value===""?null:Number(row.querySelector(".meal-carbs").value)})).filter(x=>x.food)}
function startDictation(input,status){const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){status.textContent="Voice input isn't available in this browser. Please type instead.";return;}const rec=new SR();rec.lang=$("voiceLanguage")?.value||localStorage.getItem("vcVoiceLanguage")||"en-IN";rec.interimResults=false;rec.maxAlternatives=1;status.textContent="Listening… speak now.";rec.onresult=e=>{const spoken=e.results?.[0]?.[0]?.transcript||"";if(spoken){input.value=input.value?`${input.value} ${spoken}`:spoken;input.dispatchEvent(new Event("input",{bubbles:true}));}status.textContent=spoken?`Recognised: ${spoken} — please check it.`:"No speech detected.";};rec.onerror=e=>{status.textContent=e.error==="not-allowed"?"Microphone permission denied. Allow microphone access in browser settings.":`Voice input issue (${e.error}). You can type instead.`};rec.onend=()=>{if(status.textContent==="Listening… speak now.")status.textContent="No speech detected. Try again or type."};try{rec.start()}catch(e){status.textContent="Microphone is busy. Try again."}}
function addVoiceControls(root){root.querySelectorAll('input:not([type=number]):not([type=datetime-local]):not([type=date]):not([type=time]):not([readonly]):not([type=hidden]),textarea').forEach(input=>{if(input.classList.contains("meal-food")||input.closest(".voice-input-wrap"))return;const wrap=document.createElement("div");wrap.className="voice-input-wrap";input.parentNode.insertBefore(wrap,input);wrap.appendChild(input);const btn=document.createElement("button");btn.type="button";btn.className="field-mic-btn";btn.textContent="🎙";btn.title="Speak instead of typing";btn.setAttribute("aria-label","Speak into this field");const status=document.createElement("span");status.className="voice-status";status.setAttribute("aria-live","polite");wrap.append(btn);wrap.after(status);btn.addEventListener("click",()=>startDictation(input,status));});}
function autoSizeTextareas(root){root.querySelectorAll("textarea").forEach(t=>{const fit=()=>{t.style.height="auto";t.style.height=Math.max(76,t.scrollHeight)+"px"};t.addEventListener("input",fit);fit()})}
function openEntry(type,entry=null){
 if(viewOnlyBlock())return;
 const s=schemas[type];if(!s)return;
 editingId=entry?.id||null;$("entryType").value=type;$("formTitle").textContent=editingId?`Edit ${s.title.toLowerCase()}`:s.title;$("formEyebrow").textContent=s.eyebrow;$("dynamicFields").innerHTML=s.fields;$("entryNotes").value=entry?.notes||"";$("formError").textContent="";
 if(type==="meal"){refreshFoodSuggestions();if(!entry)$("mealType").value=defaultMealForNow();const items=Array.isArray(entry?.items)&&entry.items.length?entry.items:[{food:entry?.food||"",portion:entry?.portion||"",carbs:entry?.carbs??""}];items.forEach(addMealItemRow);$("addMealItem").onclick=()=>addMealItemRow();}
 // New entries on a past day default to that day (current clock time); today's default to now.
 let when=new Date();if(!entry&&!isSelectedToday()){when=new Date(selectedDate);const now=new Date();when.setHours(now.getHours(),now.getMinutes(),0,0);}
 $("entryTime").value=entry?.occurredAt?localInputValue(new Date(entry.occurredAt)):localInputValue(when);$("entryTimeLabel").classList.remove("hidden");$("entryTime").required=true;
 if(type==="activity"){$("activityType").addEventListener("change",toggleActivityFields);$("sleepStart").addEventListener("change",updateSleepDuration);$("sleepEnd").addEventListener("change",updateSleepDuration);if(entry?.activity==="Sleep"){$("activityType").value="Sleep";$("sleepStart").value=entry.sleepStart?localInputValue(new Date(entry.sleepStart)):"";$("sleepEnd").value=entry.sleepEnd?localInputValue(new Date(entry.sleepEnd)):"";}toggleActivityFields();updateSleepDuration();}
 if(entry)populateEntry(type,entry);
 if(type==="meal")chipPicker("mealType",v=>({label:v,...(MEAL_META[v]||{icon:"🍽️",cls:"chip-meal"})}));
 if(type==="insulin")chipPicker("insulinType",v=>{const m=INSULIN_META[v]||INSULIN_META.Other;return {label:m.sub?`${v} · ${m.sub}`:v,icon:m.icon,cls:m.cls}});
 $("voiceLanguage").value=localStorage.getItem("vcVoiceLanguage")||"en-IN";$("voiceLanguage").onchange=e=>localStorage.setItem("vcVoiceLanguage",e.target.value);addVoiceControls($("dynamicFields"));addVoiceControls($("entryForm"));autoSizeTextareas($("entryForm"));
 if(!$("entryDialog").open)$("entryDialog").showModal();
}
function toggleActivityFields(){const sleeping=$("activityType").value==="Sleep";$("sleepFields").classList.toggle("hidden",!sleeping);$("activityFields").classList.toggle("hidden",sleeping);$("entryTimeLabel").classList.toggle("hidden",sleeping);$("entryTime").required=!sleeping;$("sleepStart").required=sleeping;$("sleepEnd").required=sleeping;}
function updateSleepDuration(){const a=$("sleepStart").value,b=$("sleepEnd").value;if(!a||!b){$("sleepDuration").value="";return;}const mins=Math.round((new Date(b)-new Date(a))/60000);if(mins<=0){$("sleepDuration").value="End must be after start";return;}$("sleepDuration").value=`${Math.floor(mins/60)} hr ${mins%60} min`;}
function populateEntry(type,x){const set=(id,v)=>{const el=$(id);if(el&&v!==undefined&&v!==null)el.value=v};if(type==="meal"){set("mealType",x.meal);$("mealItems").innerHTML="";(x.items?.length?x.items:[{food:x.food||"",portion:x.portion||"",carbs:x.carbs??""}]).forEach(addMealItemRow);}if(type==="glucose"){set("glucose",x.value);set("source",x.source);set("glucoseContext",x.context)}if(type==="insulin"){set("insulinType",x.insulin);set("dose",x.dose);set("site",x.site)}if(type==="activity"){set("activityType",x.activity);if(x.activity==="Sleep"){set("sleepStart",x.sleepStart?localInputValue(new Date(x.sleepStart)):"");set("sleepEnd",x.sleepEnd?localInputValue(new Date(x.sleepEnd)):"");updateSleepDuration()}else{set("duration",x.duration);set("intensity",x.intensity)}toggleActivityFields()}}
$("closeDialog").onclick=()=>{$("entryDialog").close();editingId=null};$("signInBtn").onclick=async()=>{if(!configured){toast("Firebase setup is required before family sign-in.");return}try{await signInWithPopup(auth,new GoogleAuthProvider())}catch(e){toast("Sign-in failed: "+e.message)}};$("signOutBtn").onclick=()=>signOut(auth);
function collectEntry(){const type=$("entryType").value,sleeping=type==="activity"&&$("activityType").value==="Sleep",occurred=sleeping?new Date($("sleepStart").value):new Date($("entryTime").value);const base={type,occurredAt:occurred.toISOString(),notes:$("entryNotes").value.trim(),updatedBy:currentUser.email,updatedAt:serverTimestamp()};if(type==="meal"){const items=getMealItems();if(!items.length)throw new Error("Please add at least one food item.");const carbs=items.reduce((sum,x)=>sum+(Number(x.carbs)||0),0);return {...base,meal:$("mealType").value,items,food:items.map(x=>x.food).join(", "),portion:items.map(x=>x.portion).filter(Boolean).join("; "),carbs:items.some(x=>x.carbs!==null)?carbs:null};}if(type==="glucose")return {...base,value:Number($("glucose").value),unit:"mg/dL",source:$("source").value,context:$("glucoseContext").value};if(type==="insulin")return {...base,insulin:$("insulinType").value,dose:Number($("dose").value),unit:"units",site:$("site").value.trim()};if(sleeping){const start=new Date($("sleepStart").value),end=new Date($("sleepEnd").value),duration=Math.round((end-start)/60000);return {...base,occurredAt:start.toISOString(),activity:"Sleep",sleepStart:start.toISOString(),sleepEnd:end.toISOString(),duration,intensity:null}}return {...base,activity:$("activityType").value,duration:Number($("duration").value||0),intensity:$("intensity").value}}
$("entryForm").addEventListener("submit",async e=>{e.preventDefault();if(!currentUser){$("formError").textContent="Please sign in with an authorised family account first.";return}try{const payload=collectEntry();if(payload.type==="activity"&&payload.activity==="Sleep"&&(!payload.sleepEnd||new Date(payload.sleepEnd)<=new Date(payload.sleepStart)))throw new Error("Please choose an end time later than the sleep start time.");if(editingId){await updateDoc(doc(db,"families","vaibhav-care","entries",editingId),payload);toast("Entry updated for the family.")}else{await addDoc(collection(db,"families","vaibhav-care","entries"),{...payload,createdBy:currentUser.email,createdAt:serverTimestamp()});toast("Entry saved for the family.")}if(payload.type==="meal"){try{await saveFoodLibrary(payload.items)}catch(foodError){console.warn("Meal saved, but food library could not be updated",foodError);toast("Meal saved. Food suggestions could not sync.")}}$("entryDialog").close();editingId=null}catch(err){$("formError").textContent=err.message||"Could not save entry. Please try again.";console.error(err)}});
async function saveFoodLibrary(items){if(!db||!currentUser)return;for(const item of items){const name=item.food.trim();if(!name)continue;await setDoc(doc(db,"families","vaibhav-care","foodLibrary",foodKey(name)),{name,updatedBy:currentUser.email,updatedAt:serverTimestamp()},{merge:true})}}

/* ---------- Shared entry rows (day list + history) ---------- */
function formatClock(v){return v?new Date(v).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}):""}
function formatDateTime(v){return new Date(v).toLocaleString("en-IN",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"})}
function formatDuration(m=0){return `${Math.floor(m/60)} hr ${m%60} min`}
function entryHeadline(x){if(x.type==="meal")return "";if(x.type==="glucose")return `${x.value} mg/dL`;if(x.type==="insulin")return `${x.dose} units`;return x.activity==="Sleep"?formatDuration(x.duration):`${x.duration||0} min`}
function entryDescription(x){if(x.type==="meal")return (x.items?.length?x.items.map(i=>`${i.food}${i.portion?` (${i.portion})`:""}`).join(", "):x.food||"")+(x.carbs!=null?` · ${x.carbs} g carbs`:"");if(x.type==="glucose")return `${x.context||"Reading"} · ${x.source||""}`;if(x.type==="insulin")return x.site?`Site: ${x.site}`:"Dose recorded";return x.activity==="Sleep"?`${formatClock(x.sleepStart)}–${formatClock(x.sleepEnd)}`:`${x.intensity||""} intensity`}
function headlineHtml(x){const h=entryHeadline(x);if(!h)return "";const lvl=x.type==="glucose"?` lvl-${glucoseLevel(x.value)}`:"";return `<b class="entry-headline${lvl}">${escapeHtml(h)}${x.type==="glucose"?` <span class="lvl-tag">${LEVEL_TEXT[glucoseLevel(x.value)]}</span>`:""}</b>`}
function entryRowHtml(x,includeDate){return `<div class="meal-list-item"><div>${categoryChip(x)}${headlineHtml(x)}<p>${escapeHtml(entryDescription(x))}${x.notes?` · <i>${escapeHtml(x.notes)}</i>`:""}</p><small>${entryTimeChip(x,includeDate)}</small></div><div class="entry-actions"><button type="button" class="edit-btn" data-edit="${x.id}">Edit</button><button type="button" class="delete-btn" data-delete="${x.id}">Delete</button></div></div>`}
function bindRowActions(root,dialogId){root.querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>{const item=entries.find(e=>e.id===b.dataset.edit);if(!item)return;if(dialogId&&$(dialogId).open)$(dialogId).close();openEntry(item.type,item)});root.querySelectorAll("[data-delete]").forEach(b=>b.onclick=()=>deleteEntry(b.dataset.delete))}
const byTimeDesc=(a,b)=>new Date(b.occurredAt)-new Date(a.occurredAt);

/* ---------- Day list (meals / glucose / insulin / lows for the selected date) ---------- */
const DAY_KINDS={
 meal:{eyebrow:"FOOD DIARY",title:"Meal entries",empty:"No meals logged for this date.",filter:x=>x.type==="meal"},
 glucose:{eyebrow:"GLUCOSE LOG",title:"Glucose readings",empty:"No glucose readings for this date.",filter:x=>x.type==="glucose"},
 insulin:{eyebrow:"MEDICATION LOG",title:"Insulin doses",empty:"No insulin recorded for this date.",filter:x=>x.type==="insulin"},
 low:{eyebrow:"LOW EVENTS",title:"Readings below 70",empty:"No readings below 70 mg/dL on this date.",filter:x=>x.type==="glucose"&&x.value<70}
};
function openDayList(kind=dayListKind,show=true){
 dayListKind=kind;const k=DAY_KINDS[kind];syncDateBars();
 $("dayListEyebrow").textContent=k.eyebrow;$("dayListTitle").textContent=k.title;
 $("dayListTabs").querySelectorAll("[data-kind]").forEach(b=>{const on=b.dataset.kind===kind;b.classList.toggle("active",on);b.setAttribute("aria-selected",String(on))});
 const items=entries.filter(x=>k.filter(x)&&sameDay(x.occurredAt,selectedDate)).sort(byTimeDesc);
 let summary=`${items.length} ${items.length===1?"entry":"entries"} · ${selectedDateText()}`;
 if(kind==="meal"){const carbs=items.filter(x=>x.carbs!=null).reduce((s,x)=>s+Number(x.carbs),0);if(carbs)summary+=` · ${carbs} g carbs recorded`}
 if(kind==="insulin"&&items.length){const t={};items.forEach(x=>{t[x.insulin]=(t[x.insulin]||0)+Number(x.dose||0)});summary+=" · "+Object.entries(t).map(([n,u])=>`${n} ${u} u`).join(", ")}
 $("dayListSummary").textContent=summary;
 // Imported Libre sensor readings for this day (glucose and lows tabs only).
 let sensorHtml="";
 if(kind==="glucose"||kind==="low"){
  const sr=sensorForDay(selectedDate).filter(r=>kind==="glucose"||r.value<70);
  if(sr.length){
   const s=glucoseSummary(sr);
   summary+=kind==="glucose"?` · ${sr.length} Libre sensor readings`:` · ${lowEpisodes(sr)} low episode(s) on the sensor`;
   const rows=[...sr].sort(byTimeDesc).map(r=>`<li><span>${formatClock(r.occurredAt)}</span><b class="lvl-${glucoseLevel(r.value)}">${r.value}</b><small>${r.kind==="scan"?"scan":"sensor"}</small></li>`).join("");
   sensorHtml=`<div class="sensor-block"><div class="sensor-head"><span class="category-chip chip-glucose"><span>📡</span>Libre sensor · imported</span>${kind==="glucose"?`<button type="button" class="delete-btn" id="removeSensorDay">Remove imported data</button>`:""}</div>${kind==="glucose"?`<p>Average <b>${s.avg}</b> mg/dL · range ${s.min}–${s.max} · <b>${s.inRange}%</b> of sensor readings 70–180</p>`:""}<details><summary>Show all ${sr.length} readings</summary><ul class="sensor-list">${rows}</ul></details></div>`;
  }
 }
 $("dayListSummary").textContent=summary;
 $("dayList").innerHTML=sensorHtml+(items.length?items.map(x=>entryRowHtml(x,false)).join(""):(sensorHtml?"":`<p class="empty-state">${k.empty}</p>`));
 bindRowActions($("dayList"),"dayListDialog");
 if($("removeSensorDay"))$("removeSensorDay").onclick=()=>removeSensorDay(selectedDate);
 if(show&&!$("dayListDialog").open)$("dayListDialog").showModal();
}
$("dayListTabs").addEventListener("click",e=>{const b=e.target.closest("[data-kind]");if(b)openDayList(b.dataset.kind,false)});
$("mealMetric").addEventListener("click",()=>openDayList("meal"));
$("glucoseMetric").addEventListener("click",()=>openDayList("glucose"));
$("lowMetric").addEventListener("click",()=>openDayList("low"));
$("closeDayList").onclick=()=>$("dayListDialog").close();

/* ---------- History ---------- */
function openHistory(show=true){
 syncDateBars();
 const all=$("historyAllDates").checked;
 $("historyDateBar").classList.toggle("is-disabled",all);
 const list=entries.filter(x=>all||sameDay(x.occurredAt,selectedDate)).sort(byTimeDesc);
 $("historyList").innerHTML=list.length?list.map(x=>entryRowHtml(x,true)).join(""):`<p class="empty-state">${all?"No saved entries yet.":"No entries for this date."}</p>`;
 bindRowActions($("historyList"),"historyDialog");
 if(show&&!$("historyDialog").open)$("historyDialog").showModal();
}
$("historyBtn").addEventListener("click",()=>openHistory());$("historyAllDates").addEventListener("change",()=>openHistory(false));$("closeHistory").onclick=()=>$("historyDialog").close();

/* ---------- Main render ---------- */
/* ---------- Libre sensor helpers ---------- */
function flattenSensorDays(){
 sensorReadings=[];
 sensorDays.forEach(d=>{const [y,m,dd]=(d.day||"").split("-").map(Number);if(!y)return;(d.readings||[]).forEach(r=>{const [h,mi]=r.t.split(":").map(Number);sensorReadings.push({type:"glucose",value:r.v,occurredAt:new Date(y,m-1,dd,h,mi).toISOString(),kind:r.k==="s"?"scan":"historic",source:"Libre 2 (imported)",context:r.k==="s"?"Sensor scan":"Sensor (every 15 min)",imported:true})})});
 sensorReadings.sort((a,b)=>new Date(a.occurredAt)-new Date(b.occurredAt));
}
function sensorForDay(d){return sensorReadings.filter(r=>sameDay(r.occurredAt,d))}
function glucoseSummary(rs){const v=rs.map(r=>r.value);return {avg:Math.round(v.reduce((a,b)=>a+b,0)/v.length),min:Math.min(...v),max:Math.max(...v),inRange:Math.round(v.filter(x=>x>=70&&x<=180).length/v.length*100)}}
async function removeSensorDay(d){
 const id=`libre-${dateKey(d)}`;if(!currentUser||!sensorDays.some(x=>x.id===id))return;
 if(!confirm(`Remove the imported Libre sensor readings for ${d.toLocaleDateString("en-IN",{day:"numeric",month:"short"})}? Readings logged by hand stay. You can import the CSV again later.`))return;
 try{await deleteDoc(doc(db,"families","vaibhav-care","entries",id));toast("Imported sensor readings removed for this day.")}catch(err){console.error(err);toast("Could not remove the sensor readings. Please try again.")}
}
async function importLibreFile(file){
 if(!currentUser||!db){toast("Please sign in with a family account before importing.");return}
 let parsed;
 try{parsed=parseLibreCsv(await file.text(),{recentDays:LIBRE_RECENT_DAYS})}catch(err){alert(err.message);return}
 if(!parsed.counts.total){alert("No glucose readings were found in this file.");return}
 const plan=Object.entries(parsed.days).map(([day,rs])=>{const existing=sensorDays.find(x=>x.id===`libre-${day}`);const m=mergeDayReadings(existing?.readings||[],rs);return {day,existing,...m}});
 const added=plan.reduce((s,p)=>s+p.added,0);
 const f=s=>{const [y,m,d]=s.split(" ")[0].split("-").map(Number);return new Date(y,m-1,d).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"})};
 const sk=parsed.skipped,skipBits=[sk.older&&`${sk.older} older readings (more than ${LIBRE_RECENT_DAYS} days before the latest)`,sk.insulin&&`${sk.insulin} insulin note(s)`,sk.food&&`${sk.food} food note(s)`,sk.notes&&`${sk.notes} other notes/events`,sk.unreadable&&`${sk.unreadable} unreadable row(s)`].filter(Boolean);
 const msg=`LibreView export · ${parsed.device}\n\n${parsed.counts.total} glucose readings (${parsed.counts.historic} sensor, ${parsed.counts.scan} scans)\n${f(parsed.first)} – ${f(parsed.last)} · ${plan.length} day(s)\n\nNew to the app: ${added}\nAlready imported: ${parsed.counts.total-added}${skipBits.length?`\n\nNot imported: ${skipBits.join(", ")}.`:""}\n\nInsulin from LibreLink is not copied; keep logging doses in this app.`;
 if(!added){alert(msg+"\n\nNothing new to import.");return}
 if(!confirm(msg+"\n\nImport now?"))return;
 try{
  const batch=writeBatch(db),now=serverTimestamp();
  plan.filter(p=>p.added).forEach(p=>{
   const last=p.readings.at(-1),[y,m,d]=p.day.split("-").map(Number),[h,mi]=last.t.split(":").map(Number);
   const data={type:"libreDay",day:p.day,occurredAt:new Date(y,m-1,d,h,mi).toISOString(),readings:p.readings,readingCount:p.readings.length,source:"LibreView CSV",device:parsed.device,updatedBy:currentUser.email,updatedAt:now};
   if(!p.existing){data.createdBy=currentUser.email;data.createdAt=now}
   batch.set(doc(db,"families","vaibhav-care","entries",`libre-${p.day}`),data,{merge:true});
  });
  await batch.commit();
  toast(`Imported ${added} Libre readings across ${plan.filter(p=>p.added).length} day(s).`);
 }catch(err){console.error(err);alert("Import failed: "+(err.message||err))}
}

function renderOverview(dayEntries){
 const logged=dayEntries.filter(x=>x.type==="glucose");
 const sensor=sensorForDay(selectedDate);
 const readings=[...logged,...sensor].sort(byTimeDesc);
 const latest=readings[0];const lvl=latest?glucoseLevel(latest.value):"none";
 $("latestGlucose").textContent=latest?latest.value:"—";
 $("glucoseMetric").dataset.level=lvl;
 $("glucoseState").textContent=LEVEL_TEXT[lvl];
 $("glucoseMeta").textContent=latest?`at ${formatClock(latest.occurredAt)} · ${logged.length?`${logged.length} logged`:""}${logged.length&&sensor.length?" + ":""}${sensor.length?`${sensor.length} sensor`:""}`:(isSelectedToday()?"none logged today":"none logged this day");

 const meals=dayEntries.filter(x=>x.type==="meal").sort((a,b)=>new Date(a.occurredAt)-new Date(b.occurredAt));
 $("mealCount").textContent=meals.length;
 $("mealDots").innerHTML=meals.length?meals.slice(0,6).map(x=>{const m=categoryMeta(x);return `<i class="${m.cls}" title="${escapeHtml(m.label)}">${m.icon}</i>`}).join(""):'<span class="dots-empty">Nothing yet</span>';
 $("mealMeta").textContent="tap to view / edit";

 // A low on the sensor is ~4 readings an hour, so count episodes rather than readings.
 const lows=readings.filter(x=>x.value<70),episodes=lowEpisodes(readings);
 $("lowCount").textContent=episodes;
 $("lowMetric").dataset.level=lows.length?"some":"zero";
 $("lowState").textContent=lows.length?"Review with notes":"None recorded";
 $("lowMeta").textContent=lows.length?`lowest ${Math.min(...lows.map(x=>x.value))} mg/dL`:"below 70 mg/dL";
}
function render(){
 syncDateBars();
 const dayEntries=entries.filter(x=>sameDay(x.occurredAt,selectedDate));
 renderOverview(dayEntries);
 const timeline=$("timeline"),daySensor=sensorForDay(selectedDate);
 let sensorRow="";
 if(daySensor.length){const s=glucoseSummary(daySensor);sensorRow=`<div class="timeline-item sensor-row" data-open-sensor><div class="timeline-symbol chip-glucose">📡</div><div class="timeline-copy"><span class="category-chip chip-glucose"><span>📡</span>Libre sensor</span><b class="entry-headline">${daySensor.length} readings imported</b><p>Average ${s.avg} mg/dL · range ${s.min}–${s.max} · ${s.inRange}% in 70–180</p></div><span class="timeline-time entry-time-chip chip-glucose">${formatClock(daySensor[0].occurredAt)}–${formatClock(daySensor.at(-1).occurredAt)}</span><div class="entry-actions"><button type="button" class="edit-btn timeline-edit" data-open-sensor>View</button></div></div>`}
 if(!dayEntries.length&&!sensorRow){timeline.className="timeline empty-state";timeline.textContent="No entries recorded for this date. Choose another date or add an entry."}
 else{
  timeline.className="timeline";
  timeline.innerHTML=sensorRow+[...dayEntries].sort(byTimeDesc).map(x=>{const m=categoryMeta(x);return `<div class="timeline-item"><div class="timeline-symbol ${m.cls}">${m.icon}</div><div class="timeline-copy">${categoryChip(x)}${headlineHtml(x)}<p>${escapeHtml(entryDescription(x))}${x.notes?" · "+escapeHtml(x.notes):""}</p></div><span class="timeline-time entry-time-chip ${m.cls}">${formatClock(x.occurredAt)}</span><div class="entry-actions"><button type="button" class="edit-btn timeline-edit" data-edit="${x.id}">Edit</button><button type="button" class="delete-btn" data-delete="${x.id}">Delete</button></div></div>`}).join("");
  bindRowActions(timeline,null);
  timeline.querySelectorAll("[data-open-sensor]").forEach(el=>el.addEventListener("click",e=>{e.stopPropagation();openDayList("glucose")}));
 }
 const {start,end}=weekRange();
 const inWeek=x=>new Date(x.occurredAt)>=start&&new Date(x.occurredAt)<=end,byTimeAsc=(a,b)=>new Date(a.occurredAt)-new Date(b.occurredAt);
 const week=entries.filter(x=>x.type==="glucose"&&inWeek(x)).sort(byTimeAsc);
 const weekSensor=sensorReadings.filter(inWeek);
 // Stats use logged readings + 15-minute sensor readings (scans would double-count the same period).
 renderWeekStats([...week,...weekSensor.filter(r=>r.kind==="historic")].sort(byTimeAsc),weekSensor.length>0);drawChart(week,start,end,weekSensor);
 renderReminderSlots();
 renderHealth();
}
function renderWeekStats(week,hasSensor=false){
 if(!week.length){$("weekStats").innerHTML='<span class="stat-empty">No glucose readings logged in this week.</span>';return}
 const avg=Math.round(week.reduce((s,x)=>s+x.value,0)/week.length);
 const inRange=Math.round(week.filter(x=>glucoseLevel(x.value)==="range").length/week.length*100);
 const highs=week.filter(x=>x.value>180).length;
 const pct=n=>`${Math.round(n/week.length*100)}%`;
 // With sensor data, show lows as episodes and highs as share of time; otherwise raw counts.
 $("weekStats").innerHTML=`<div><b>${week.length}</b><span>readings${hasSensor?" (incl. sensor)":""}</span></div><div><b>${avg}</b><span>average mg/dL</span></div><div class="st-range"><b>${inRange}%</b><span>of ${hasSensor?"":"logged "}readings 70–180</span></div><div class="st-low"><b>${hasSensor?lowEpisodes(week):week.filter(x=>x.value<70).length}</b><span>${hasSensor?"low episodes":"below 70"}</span></div><div class="st-high"><b>${hasSensor?pct(highs):highs}</b><span>above 180</span></div>`;
}
const LEVEL_COLOR={low:"#d9443a",range:"#2f9e6b",high:"#e08a16"};
function drawChart(readings,start,end,sensor=[]){
 const c=$("trendChart"),ctx=c.getContext("2d"),w=c.clientWidth||300,h=190,dpr=window.devicePixelRatio||1;
 c.width=w*dpr;c.height=h*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 const p={l:30,r:10,t:10,b:24},min=40,max=320,ih=h-p.t-p.b,iw=w-p.l-p.r;
 const yOf=v=>p.t+(max-Math.min(max,Math.max(min,v)))/(max-min)*ih,xOf=t=>p.l+(t-start)/(end-start)*iw;
 ctx.fillStyle="rgba(47,158,107,.09)";ctx.fillRect(p.l,yOf(180),iw,yOf(70)-yOf(180));
 ctx.font="9px DM Sans, sans-serif";ctx.fillStyle="#82918a";ctx.strokeStyle="#e7eee9";ctx.lineWidth=1;
 [70,180,250].forEach(v=>{const y=yOf(v);ctx.beginPath();ctx.moveTo(p.l,y);ctx.lineTo(w-p.r,y);ctx.stroke();ctx.fillText(v,p.l-25,y+3)});
 for(let i=0;i<7;i++){const d=new Date(start);d.setDate(d.getDate()+i);const x=xOf(d.getTime()+12*3600000);ctx.fillStyle=i===6?"#176b62":"#82918a";ctx.textAlign="center";ctx.fillText(d.toLocaleDateString("en-IN",{weekday:"short"}).slice(0,2)+" "+d.getDate(),x,h-7);if(i){const gx=xOf(startOfDay(d).getTime());ctx.strokeStyle="#f0f4f1";ctx.beginPath();ctx.moveTo(gx,p.t);ctx.lineTo(gx,p.t+ih);ctx.stroke()}}
 ctx.textAlign="left";
 if(!readings.length&&!sensor.length){ctx.fillStyle="#82918a";ctx.fillText("Add glucose readings to see this week's pattern",p.l+8,p.t+ih/2);return}
 // Sensor trace: thin line, broken where there is a gap of more than 45 minutes (sensor off / not scanned).
 if(sensor.length){ctx.strokeStyle="rgba(161,43,51,.55)";ctx.lineWidth=1.3;ctx.lineJoin="round";ctx.beginPath();let prev=null;sensor.forEach(r=>{const t=new Date(r.occurredAt).getTime(),x=xOf(t),y=yOf(r.value);if(prev!==null&&t-prev<=45*60000)ctx.lineTo(x,y);else ctx.moveTo(x,y);prev=t});ctx.stroke()}
 if(readings.length>1&&!sensor.length){ctx.strokeStyle="rgba(36,125,108,.55)";ctx.lineWidth=2;ctx.beginPath();readings.forEach((r,i)=>{const x=xOf(new Date(r.occurredAt)),y=yOf(r.value);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke()}
 readings.forEach(r=>{const x=xOf(new Date(r.occurredAt)),y=yOf(r.value);ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.fillStyle=LEVEL_COLOR[glucoseLevel(r.value)];ctx.beginPath();ctx.arc(x,y,3.8,0,Math.PI*2);ctx.fill()});
}
window.addEventListener("resize",()=>{clearTimeout(drawChart.t);drawChart.t=setTimeout(render,150)});

function exportDoctorCSV(){const rows=[["Date/time","Category","Detail","Value","Unit","Source","Context","Food items","Portion","Carbs (g)","Duration (minutes)","Sleep start","Sleep end","Intensity","Notes"]];[...entries,...sensorReadings].sort((a,b)=>new Date(a.occurredAt)-new Date(b.occurredAt)).forEach(x=>{const detail=x.type==="meal"?x.meal:x.imported?(x.kind==="scan"?"Libre scan (imported)":"Libre sensor (imported)"):x.type==="glucose"?"Blood glucose":x.type==="insulin"?x.insulin:x.activity;rows.push([new Date(x.occurredAt).toLocaleString("en-IN"),x.type,detail,x.value??x.dose??"",x.type==="glucose"?"mg/dL":x.type==="insulin"?"units":"",x.source||"",x.context||"",x.items?.map(i=>i.food).join("; ")||x.food||"",x.items?.map(i=>i.portion).join("; ")||x.portion||"",x.carbs??"",x.duration??"",x.sleepStart?new Date(x.sleepStart).toLocaleString("en-IN"):"",x.sleepEnd?new Date(x.sleepEnd).toLocaleString("en-IN"):"",x.intensity||"",x.notes||""]) });const csv=rows.map(r=>r.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\r\n");const blob=new Blob(["﻿"+csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`Vaibhav-Care-doctor-summary-${new Date().toISOString().slice(0,10)}.csv`;a.click();URL.revokeObjectURL(url);toast("Doctor summary downloaded. Review it before sharing.")}
$("exportReportBtn").addEventListener("click",exportDoctorCSV);
$("importLibreBtn").addEventListener("click",()=>{if(!currentUser){toast("Please sign in with a family account before importing.");return}$("libreFile").click()});
$("libreFile").addEventListener("change",async e=>{const f=e.target.files?.[0];e.target.value="";if(f)await importLibreFile(f)});


/* ---------- Health records: report files, lab results and insights ----------
   Files are stored inside the family's private Firestore (split into ~700 KB pieces), so no extra
   storage service or sign-up is needed and nothing is placed on the public website. */
let reports=[],labResults=[],unsubscribeReports=null,unsubscribeLabs=null,reportTab="insights",editingResultId=null,uploadQueue=[],editingReportId=null;
const CHUNK=700000; // base64 characters per Firestore document (documents are limited to 1 MiB)
const MAX_FILE_MB=15;
const blobCache=new Map();
const famCol=(...p)=>collection(db,"families","vaibhav-care",...p);
const famDoc=(...p)=>doc(db,"families","vaibhav-care",...p);
function startHealthListeners(){
 stopHealthListeners();
 unsubscribeReports=onSnapshot(famCol("reports"),snap=>{reports=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.date||"").localeCompare(a.date||"")||(a.title||"").localeCompare(b.title||""));renderHealth()},err=>console.warn("Reports unavailable",err));
 unsubscribeLabs=onSnapshot(famCol("labResults"),snap=>{labResults=snap.docs.map(d=>({id:d.id,...d.data()}));renderHealth()},err=>console.warn("Lab results unavailable",err));
}
function stopHealthListeners(){if(unsubscribeReports)unsubscribeReports();if(unsubscribeLabs)unsubscribeLabs();unsubscribeReports=unsubscribeLabs=null;reports=[];labResults=[];blobCache.clear()}
const shortDate=s=>{if(!s)return "";const [y,m,d]=s.split("-").map(Number);return new Date(y,m-1,d).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"})};
const fmtSize=b=>b>=1048576?`${(b/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(b/1024))} KB`;
const flagCls=f=>f==="HIGH"?"flag-high":f==="LOW"?"flag-low":f==="BORDERLINE"?"flag-border":"";
function currentInsights(){return buildInsights({labs:labResults,sensor:sensorReadings.filter(r=>r.kind==="historic"),entries,reports})}
function insightHtml(i){return `<div class="insight insight-${i.level}"><span class="insight-tag">${escapeHtml(i.tag)}</span><b>${escapeHtml(i.title)}</b><p>${escapeHtml(i.text)}</p></div>`}
function renderHealth(){
 const home=$("homeInsights");if(!home)return;
 if(!currentUser){home.innerHTML='<p class="empty-state">Sign in to see insights from Vaibhav\'s lab reports and sensor data.</p>';if($("reportsDialog").open)renderReports();return}
 const {items}=currentInsights();
 const top=items.filter(i=>i.level==="alert"||i.level==="watch").slice(0,3);
 const shown=top.length?top:items.slice(0,2);
 home.innerHTML=shown.map(insightHtml).join("")+(items.length>shown.length?`<button type="button" class="link-btn" data-open-reports="insights">${items.length-shown.length} more insight(s) and questions for the doctor ›</button>`:"");
 if($("reportsDialog").open)renderReports();
}
function hourlyChartHtml(s){
 const W=340,H=140,L=28,R=6,T=8,B=20,lo=40,hi=320;
 const x=h=>L+h*(W-L-R)/23,y=g=>T+(hi-Math.min(hi,Math.max(lo,g)))/(hi-lo)*(H-T-B);
 const segs=[];let cur=[];s.hourly.forEach((h,i)=>{if(h)cur.push(`${x(i).toFixed(1)},${y(h.avg).toFixed(1)}`);else{if(cur.length)segs.push(cur);cur=[]}});if(cur.length)segs.push(cur);
 const grid=[70,180,250].map(g=>`<line x1="${L}" x2="${W-R}" y1="${y(g)}" y2="${y(g)}" class="hc-grid"/><text x="${L-4}" y="${y(g)+3}" text-anchor="end">${g}</text>`).join("");
 const xl=[[0,"12am"],[6,"6am"],[12,"12pm"],[18,"6pm"],[23,"11pm"]].map(([h,t])=>`<text x="${x(h)}" y="${H-5}" text-anchor="middle">${t}</text>`).join("");
 const dots=s.hourly.map((h,i)=>h?`<circle cx="${x(i)}" cy="${y(h.avg)}" r="3" class="hc-${glucoseLevel(h.avg)}"><title>${i}:00 · average ${h.avg} mg/dL</title></circle>`:"").join("");
 return `<div class="hourly-card"><div class="hourly-head"><b>Average glucose by hour of day</b><small>${s.days} day(s) of sensor data to ${s.to.toLocaleDateString("en-IN",{day:"numeric",month:"short"})} · GMI ${s.gmi.toFixed(1)}% · ${Math.round(s.tir)}% in range</small></div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average sensor glucose for each hour of the day"><rect x="${L}" y="${y(180)}" width="${W-L-R}" height="${y(70)-y(180)}" class="hc-band"/>${grid}${xl}${segs.map(p=>`<polyline points="${p.join(" ")}" class="hc-line"/>`).join("")}${dots}</svg></div>`;
}
function openReports(tab=reportTab){reportTab=tab;renderReports();if(!$("reportsDialog").open)$("reportsDialog").showModal()}
function renderReports(){
 $("reportTabs").querySelectorAll("[data-rtab]").forEach(b=>{const on=b.dataset.rtab===reportTab;b.classList.toggle("active",on);b.setAttribute("aria-selected",String(on))});
 const body=$("reportsBody");
 if(!currentUser){body.innerHTML='<p class="empty-state">Sign in with a family account to see Vaibhav\'s reports.</p>';return}
 if(reportTab==="insights"){
  const {items,questions,stats}=currentInsights();
  body.innerHTML=(stats?hourlyChartHtml(stats):"")+items.map(insightHtml).join("")+(questions.length?`<div class="questions"><h3>Questions for the next doctor visit</h3><ol>${questions.map(q=>`<li>${escapeHtml(q)}</li>`).join("")}</ol><button type="button" class="edit-btn" id="copyQuestions">Copy questions</button></div>`:"")+`<p class="fine-print">Worked out automatically from the saved lab results, imported Libre sensor data and the diary, to help conversations with the diabetologist. Not medical advice and not dosing instructions.</p>`;
  if($("copyQuestions"))$("copyQuestions").onclick=()=>{const t=questions.map((q,i)=>`${i+1}. ${q}`).join("\n");(navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>toast("Questions copied."),()=>toast("Could not copy on this device."))};
  return;
 }
 if(reportTab==="results"){
  const groups=groupResults(labResults);
  if(!groups.length){body.innerHTML='<p class="empty-state">No lab results saved yet. Use “Add files” with a results table (CSV), or “Add a result” to type one in from a report.</p>';return}
  body.innerHTML=groups.map(g=>`<section class="result-group"><h3>${escapeHtml(g.panel)}</h3>${g.tests.map(t=>{const r=t.latest;return `<details class="result-row"><summary><span class="r-test">${escapeHtml(t.test)}</span><span class="r-val ${flagCls(r.flag)}">${escapeHtml(String(r.valueText??r.value))}<small> ${escapeHtml(r.unit||"")}</small></span>${r.flag?`<span class="flag ${flagCls(r.flag)}">${r.flag.toLowerCase()}</span>`:""}<small class="r-date">${shortDate(r.date)}${t.history.length>1?` · ${t.history.length} results`:""}</small></summary><div class="r-detail">${r.range?`<p>Normal range: ${escapeHtml(r.range)}</p>`:""}<ul>${t.history.map(h=>`<li><span>${shortDate(h.date)}${h.lab?` · ${escapeHtml(h.lab)}`:""}</span><b class="${flagCls(h.flag)}">${escapeHtml(String(h.valueText??h.value))} ${escapeHtml(h.unit||"")}</b><button type="button" class="edit-btn" data-edit-result="${h.id}">Edit</button></li>`).join("")}</ul></div></details>`}).join("")}</section>`).join("");
  body.querySelectorAll("[data-edit-result]").forEach(b=>b.onclick=()=>openResultForm(labResults.find(r=>r.id===b.dataset.editResult)));
  return;
 }
 if(!reports.length){body.innerHTML='<p class="empty-state">No report files yet. Use “Add files” to upload lab report PDFs or photos.</p>';return}
 body.innerHTML=reports.map(r=>`<div class="meal-list-item report-item"><div><span class="category-chip kind-${escapeHtml(r.kind||"other")}">${escapeHtml(REPORT_KINDS[r.kind]||REPORT_KINDS.other)}</span><b>${escapeHtml(r.title||r.fileName)}</b><p>${shortDate(r.date)} · ${escapeHtml(r.fileName||"")} · ${fmtSize(r.size||0)}${r.status!=="ready"?' · <i class="flag-high">upload incomplete</i>':""}</p>${r.notes?`<p><i>${escapeHtml(r.notes)}</i></p>`:""}</div><div class="entry-actions"><button type="button" class="edit-btn" data-view-report="${r.id}">Open</button><button type="button" class="edit-btn" data-save-report="${r.id}">⤓</button><button type="button" class="edit-btn" data-edit-report="${r.id}">Edit</button><button type="button" class="delete-btn" data-delete-report="${r.id}">Delete</button></div></div>`).join("");
 const find=id=>reports.find(r=>r.id===id);
 body.querySelectorAll("[data-view-report]").forEach(b=>b.onclick=()=>openReportFile(find(b.dataset.viewReport),false));
 body.querySelectorAll("[data-save-report]").forEach(b=>b.onclick=()=>openReportFile(find(b.dataset.saveReport),true));
 body.querySelectorAll("[data-edit-report]").forEach(b=>b.onclick=()=>openUploadDialog([],find(b.dataset.editReport)));
 body.querySelectorAll("[data-delete-report]").forEach(b=>b.onclick=()=>deleteReport(find(b.dataset.deleteReport)));
}
document.addEventListener("click",e=>{const b=e.target.closest("[data-open-reports]");if(b){if($("reportsDialog").open)reportTab=b.dataset.openReports;openReports(b.dataset.openReports)}});
$("reportTabs").addEventListener("click",e=>{const b=e.target.closest("[data-rtab]");if(b){reportTab=b.dataset.rtab;renderReports()}});
$("closeReports").onclick=()=>$("reportsDialog").close();

/* Report files: upload, open, edit, delete */
async function fileToBase64(file){const buf=new Uint8Array(await file.arrayBuffer());let s="";for(let i=0;i<buf.length;i+=32768)s+=String.fromCharCode.apply(null,buf.subarray(i,i+32768));return btoa(s)}
function mimeFor(name,type){if(type)return type;const e=name.split(".").pop().toLowerCase();return {pdf:"application/pdf",csv:"text/csv",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",heic:"image/heic"}[e]||"application/octet-stream"}
async function uploadReport(file,meta,onProgress){
 const b64=await fileToBase64(file),n=Math.max(1,Math.ceil(b64.length/CHUNK));
 const ref=doc(famCol("reports")),now=serverTimestamp();
 await setDoc(ref,{...meta,fileName:file.name,mimeType:mimeFor(file.name,file.type),size:file.size,chunkCount:n,status:"uploading",createdBy:currentUser.email,createdAt:now,updatedBy:currentUser.email,updatedAt:now});
 for(let i=0;i<n;i++){await setDoc(doc(ref,"chunks",String(i).padStart(4,"0")),{i,data:b64.slice(i*CHUNK,(i+1)*CHUNK)});onProgress&&onProgress((i+1)/n)}
 await updateDoc(ref,{status:"ready",updatedBy:currentUser.email,updatedAt:serverTimestamp()});
}
async function reportBlob(r){
 if(blobCache.has(r.id))return blobCache.get(r.id);
 const snap=await getDocs(famCol("reports",r.id,"chunks"));
 const parts=snap.docs.map(d=>d.data()).sort((a,b)=>a.i-b.i);
 if(!parts.length||parts.length!==r.chunkCount)throw new Error("This file didn't finish uploading. Delete it and add it again.");
 const bin=atob(parts.map(p=>p.data).join("")),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
 const blob=new Blob([bytes],{type:r.mimeType||"application/octet-stream"});blobCache.set(r.id,blob);return blob;
}
async function openReportFile(r,download){
 if(!r)return;
 // Open the tab straight away (inside the tap) so pop-up blockers allow it, then load the file into it.
 const w=download?null:window.open("","_blank");
 if(w)w.document.write(`<p style="font:16px sans-serif;padding:20px">Opening ${escapeHtml(r.title||r.fileName)}…</p>`);
 toast("Loading the file…");
 try{
  const url=URL.createObjectURL(await reportBlob(r));
  if(w)w.location.href=url;else{const a=document.createElement("a");a.href=url;a.download=r.fileName||"report";document.body.appendChild(a);a.click();a.remove()}
  setTimeout(()=>URL.revokeObjectURL(url),120000);
 }catch(err){if(w)w.close();console.error(err);alert(err.message||"Could not open this file.")}
}
async function deleteReport(r){
 if(!r||!currentUser)return;
 if(!confirm(`Delete “${r.title||r.fileName}” (${shortDate(r.date)})? The file is removed for everyone. Saved lab results are kept.`))return;
 try{
  const snap=await getDocs(famCol("reports",r.id,"chunks"));
  const batch=writeBatch(db);snap.docs.forEach(d=>batch.delete(d.ref));batch.delete(famDoc("reports",r.id));await batch.commit();
  blobCache.delete(r.id);toast("Report file deleted.");
 }catch(err){console.error(err);toast("Could not delete the file. Please try again.")}
}
function uploadRowHtml(i,meta,file,dup){
 const kinds=Object.entries(REPORT_KINDS).map(([k,v])=>`<option value="${k}"${k===meta.kind?" selected":""}>${escapeHtml(v)}</option>`).join("");
 return `<fieldset class="upload-row" data-row="${i}">${file?`<label class="check-label"><input type="checkbox" data-f="keep"${dup?"":" checked"}> <b>${escapeHtml(file.name)}</b> · ${fmtSize(file.size)}</label>${dup?'<p class="field-hint flag-high">Already saved with the same name and size, so it is unticked.</p>':""}${file.size>MAX_FILE_MB*1048576?`<p class="field-hint flag-high">Larger than ${MAX_FILE_MB} MB, so it can't be stored. Try a smaller scan or photo.</p>`:""}`:""}
 <div class="field-row"><label>Date<input type="date" data-f="date" value="${escapeHtml(meta.date||"")}" required></label><label>Type<select data-f="kind">${kinds}</select></label></div>
 <label>Title<input data-f="title" value="${escapeHtml(meta.title||"")}" placeholder="e.g. MedPlus – HbA1c and lipids" required></label>
 <label>Note (optional)<input data-f="notes" value="${escapeHtml(meta.notes||"")}" placeholder="e.g. fasting sample, results pending"></label></fieldset>`;
}
function openUploadDialog(files,editReport=null){
 editingReportId=editReport?.id||null;uploadQueue=files;
 $("uploadTitle").textContent=editReport?"Edit report details":files.length>1?`Add ${files.length} files`:"Add a report file";
 $("uploadError").textContent="";$("uploadSave").disabled=false;$("uploadSave").textContent=editReport?"Save changes":"Save to family records";
 $("uploadRows").innerHTML=editReport?uploadRowHtml(0,editReport,null,false):files.map((f,i)=>uploadRowHtml(i,guessReportMeta(f.name,f.lastModified),f,reports.some(r=>r.fileName===f.name&&r.size===f.size))).join("");
 if(!$("uploadDialog").open)$("uploadDialog").showModal();
}
$("closeUpload").onclick=()=>$("uploadDialog").close();
$("uploadForm").addEventListener("submit",async e=>{
 e.preventDefault();if(!currentUser){$("uploadError").textContent="Please sign in first.";return}
 const rows=[...$("uploadRows").querySelectorAll("[data-row]")].map(fs=>{const g=f=>fs.querySelector(`[data-f="${f}"]`);return {i:Number(fs.dataset.row),keep:g("keep")?g("keep").checked:true,meta:{date:g("date").value,kind:g("kind").value,title:g("title").value.trim(),notes:g("notes").value.trim()}}});
 const todo=rows.filter(r=>r.keep);
 if(todo.some(r=>!r.meta.date||!r.meta.title)){$("uploadError").textContent="Each file needs a date and a title.";return}
 const btn=$("uploadSave");btn.disabled=true;
 try{
  if(editingReportId){await updateDoc(famDoc("reports",editingReportId),{...todo[0].meta,updatedBy:currentUser.email,updatedAt:serverTimestamp()});toast("Report details updated.");$("uploadDialog").close();return}
  let done=0;
  for(const r of todo){
   const f=uploadQueue[r.i];if(f.size>MAX_FILE_MB*1048576)continue;
   await uploadReport(f,r.meta,p=>{btn.textContent=`Uploading ${done+1} of ${todo.length} · ${Math.round(p*100)}%`});done++;
  }
  toast(done?`${done} file(s) saved to the family records.`:"Nothing was saved.");$("uploadDialog").close();
  if(done)openReports("files");
 }catch(err){console.error(err);$("uploadError").textContent="Upload failed: "+(err.message||err)+". Files that finished are saved; check the Files list.";btn.disabled=false;btn.textContent="Try again"}
});
async function handleReportFiles(files){
 if(viewOnlyBlock())return;
 if(!currentUser){toast("Please sign in with a family account first.");return}
 const keep=[];
 for(const f of files){
  if(/\.csv$/i.test(f.name)||f.type==="text/csv"){
   const text=await f.text();
   if(isLabCsv(text)){await importLabResults(text);continue}
   if(/Device Timestamp/i.test(text)&&/Record Type/i.test(text)){await importLibreFile(f);keep.push(f);continue} // readings imported; the export file itself is kept too
   alert(`${f.name} isn't a lab results table or a LibreView export, so it was skipped.`);continue;
  }
  keep.push(f);
 }
 if(keep.length)openUploadDialog(keep);
}
$("addReportFilesBtn").onclick=()=>{if(!currentUser){toast("Please sign in with a family account first.");return}$("reportFiles").click()};
$("reportFiles").addEventListener("change",async e=>{const fs=[...(e.target.files||[])];e.target.value="";if(fs.length)await handleReportFiles(fs)});

/* Lab results: import a table, add / edit / delete one result, download all */
async function importLabResults(text){
 let parsed;try{parsed=parseLabCsv(text)}catch(err){alert(err.message);return}
 if(!parsed.rows.length){alert("No results were found in this table.");return}
 const existing=new Map(labResults.map(r=>[r.id,r]));
 const plan=parsed.rows.map(r=>{const id=labDocId(r),e=existing.get(id);return {id,r,state:!e?"new":(String(e.valueText??e.value)!==String(r.valueText)||(e.flag||"")!==r.flag||(e.unit||"")!==r.unit||(e.range||"")!==r.range||(e.panel||"")!==r.panel)?"changed":"same"}});
 const n=s=>plan.filter(p=>p.state===s).length,dates=[...new Set(parsed.rows.map(r=>r.date))].sort();
 const msg=`Lab results table\n\n${parsed.rows.length} results from ${dates.length} date(s): ${dates.map(shortDate).join(", ")}\n${parsed.rows.filter(r=>r.flag).length} marked high/low/borderline\n\nNew: ${n("new")}\nChanged: ${n("changed")}\nAlready saved: ${n("same")}${parsed.bad.length?`\n\nSkipped ${parsed.bad.length} row(s) missing a date, test or value (line ${parsed.bad.slice(0,8).join(", ")}).`:""}`;
 const todo=plan.filter(p=>p.state!=="same");
 if(!todo.length){alert(msg+"\n\nNothing new to save.");return}
 if(!confirm(msg+"\n\nSave now?"))return;
 try{
  for(let i=0;i<todo.length;i+=400){
   const batch=writeBatch(db),now=serverTimestamp();
   todo.slice(i,i+400).forEach(p=>{const data={...p.r,source:"CSV import",updatedBy:currentUser.email,updatedAt:now};if(p.state==="new"){data.createdBy=currentUser.email;data.createdAt=now}batch.set(famDoc("labResults",p.id),data,{merge:true})});
   await batch.commit();
  }
  toast(`Saved ${todo.length} lab result(s).`);openReports("results");
 }catch(err){console.error(err);alert("Saving failed: "+(err.message||err))}
}
function openResultForm(r=null){
 if(viewOnlyBlock())return;
 if(!currentUser){toast("Please sign in with a family account first.");return}
 editingResultId=r?.id||null;
 const uniq=k=>[...new Set(labResults.map(x=>x[k]).filter(Boolean))].sort();
 $("testSuggestions").innerHTML=uniq("test").map(v=>`<option value="${escapeHtml(v)}">`).join("");
 $("panelSuggestions").innerHTML=[...new Set([...PANEL_ORDER,...uniq("panel")])].map(v=>`<option value="${escapeHtml(v)}">`).join("");
 $("labSuggestions").innerHTML=uniq("lab").map(v=>`<option value="${escapeHtml(v)}">`).join("");
 $("resultTitle").textContent=r?"Edit result":"Add a result";
 $("rDate").value=r?.date||dateKey(new Date());$("rDate").max=dateKey(new Date());$("rLab").value=r?.lab||"";$("rTest").value=r?.test||"";$("rPanel").value=r?.panel||"";$("rValue").value=r?String(r.valueText??r.value):"";$("rUnit").value=r?.unit||"";$("rRange").value=r?.range||"";$("rFlag").value=r?.flag||"";
 $("resultDelete").classList.toggle("hidden",!r);$("resultError").textContent="";
 // Picking a known test fills in its usual group, unit and range.
 $("rTest").onchange=()=>{if(editingResultId)return;const k=labResults.filter(x=>x.test.toLowerCase()===$("rTest").value.trim().toLowerCase()).sort((a,b)=>b.date.localeCompare(a.date))[0];if(k){if(!$("rPanel").value)$("rPanel").value=k.panel||"";if(!$("rUnit").value)$("rUnit").value=k.unit||"";if(!$("rRange").value)$("rRange").value=k.range||""}};
 if(!$("resultDialog").open)$("resultDialog").showModal();
}
$("addResultBtn").onclick=()=>openResultForm();
$("closeResult").onclick=()=>$("resultDialog").close();
$("resultForm").addEventListener("submit",async e=>{
 e.preventDefault();
 const valueText=$("rValue").value.trim(),num=Number(valueText.replace(/,/g,""));
 const r={date:$("rDate").value,lab:$("rLab").value.trim(),panel:$("rPanel").value.trim()||"Other",test:$("rTest").value.trim(),valueText,value:isFinite(num)&&valueText!==""?num:null,unit:$("rUnit").value.trim(),range:$("rRange").value.trim(),flag:$("rFlag").value};
 if(!r.date||!r.test||!valueText){$("resultError").textContent="Date, test and result are needed.";return}
 try{
  const now=serverTimestamp();
  if(editingResultId)await updateDoc(famDoc("labResults",editingResultId),{...r,updatedBy:currentUser.email,updatedAt:now});
  else{const id=labDocId(r);if(labResults.some(x=>x.id===id)&&!confirm(`A ${r.test} result for ${shortDate(r.date)} is already saved. Replace it?`))return;await setDoc(famDoc("labResults",id),{...r,source:"Typed in",createdBy:currentUser.email,createdAt:now,updatedBy:currentUser.email,updatedAt:now})}
  toast("Result saved.");$("resultDialog").close();editingResultId=null;
 }catch(err){console.error(err);$("resultError").textContent="Could not save: "+(err.message||err)}
});
$("resultDelete").onclick=async()=>{if(!editingResultId||!confirm("Delete this result permanently?"))return;try{await deleteDoc(famDoc("labResults",editingResultId));toast("Result deleted.");$("resultDialog").close();editingResultId=null}catch(err){console.error(err);toast("Could not delete. Please try again.")}};
$("downloadResultsBtn").onclick=()=>{if(!labResults.length){toast("No lab results saved yet.");return}const blob=new Blob(["﻿"+labCsv(labResults)],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`Vaibhav-lab-results-${dateKey(new Date())}.csv`;a.click();URL.revokeObjectURL(url);toast("Lab results downloaded. Review before sharing.")};

if(configured){const app=initializeApp(firebaseConfig);auth=getAuth(app);db=getFirestore(app);onAuthStateChanged(auth,user=>{currentUser=user;if(user){if(!allowedEmails.includes((user.email||"").toLowerCase())){signOut(auth);toast("This Google account is not on the family access list.");return}$("signInBtn").classList.add("hidden");$("signOutBtn").classList.remove("hidden");document.body.classList.toggle("read-only",!canEdit());$("connectionStatus").textContent=(canEdit()?"Connected · ":"View-only · ")+user.email;if(unsubscribe)unsubscribe();if(unsubscribeFoods)unsubscribeFoods();const q=query(collection(db,"families","vaibhav-care","entries"),orderBy("occurredAt","desc"),limit(1000));unsubscribe=onSnapshot(q,snap=>{const all=snap.docs.map(d=>({id:d.id,...d.data()}));entries=all.filter(x=>x.type!=="libreDay");sensorDays=all.filter(x=>x.type==="libreDay");flattenSensorDays();refreshAll()},err=>{console.error(err);toast("Could not load family records.")});startHealthListeners();unsubscribeFoods=onSnapshot(collection(db,"families","vaibhav-care","foodLibrary"),snap=>{foodLibrary=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.name||"").localeCompare(b.name||""));refreshFoodSuggestions()},err=>{console.warn("Food library unavailable; starter food list remains available.",err)})}else{$("signInBtn").classList.remove("hidden");$("signOutBtn").classList.add("hidden");document.body.classList.remove("read-only");$("connectionStatus").textContent="Not signed in";entries=[];sensorDays=[];sensorReadings=[];foodLibrary=[];stopHealthListeners();render();if(unsubscribe)unsubscribe();if(unsubscribeFoods)unsubscribeFoods()}})}else{$("connectionStatus").textContent="Preview mode · configure Firebase to save shared records";render()}

/* ---------- Insulin reminders: 7 AM, 1 PM, 7 PM, 10 PM ----------
   While the app is open (or recently used) it rings: notification + vibration + beeping alarm screen.
   A web page cannot guarantee alarms once Android fully closes it, so Google Calendar back-ups are offered. */
function slotDate(slot,base=new Date()){const [h,m]=slot.t.split(":").map(Number);const d=new Date(base);d.setHours(h,m,0,0);return d}
function slotWindow(i,base=new Date()){const s=slotDate(REMINDER_SLOTS[i],base);const from=new Date(s.getTime()-60*60000);const to=i<REMINDER_SLOTS.length-1?new Date(slotDate(REMINDER_SLOTS[i+1],base).getTime()-60*60000):new Date(s.getTime()+4*60*60000);return {s,from,to}}
function slotLogged(i,base=new Date()){const {from,to}=slotWindow(i,base);return entries.some(x=>x.type==="insulin"&&new Date(x.occurredAt)>=from&&new Date(x.occurredAt)<to)}
function remindersOn(){return localStorage.getItem("vcReminders")==="on"}
function renderReminderSlots(){
 const now=new Date();
 $("reminderSlots").innerHTML=REMINDER_SLOTS.map((slot,i)=>{const {s,to}=slotWindow(i,now);let st="upcoming",txt="Upcoming";if(slotLogged(i,now)){st="done";txt="✓ Logged"}else if(now>=s&&now<to){st="due";txt="Due now"}else if(now>=to){st="missed";txt="Not logged"}return `<span class="slot slot-${st}"><b>${slot.label}</b><small>${txt}</small></span>`}).join("");
 const due=REMINDER_SLOTS.map((slot,i)=>({slot,i,...slotWindow(i,now)})).filter(x=>now>=x.s&&now<x.to&&!slotLogged(x.i,now));
 const banner=$("reminderBanner");
 if(due.length&&currentUser){banner.innerHTML=`<span>💉 <b>${due[0].slot.label} insulin check</b> · no dose logged yet</span><button type="button" class="banner-btn" id="bannerLog">Log dose</button>`;banner.classList.remove("hidden");$("bannerLog").onclick=()=>openEntry("insulin")}
 else banner.classList.add("hidden");
}
function updateReminderUI(){
 const on=remindersOn();$("reminderToggle").checked=on;
 const perm="Notification"in window?Notification.permission:"unsupported";
 $("reminderStatus").textContent=!on?"Reminders are off on this device. Turn on the alarm on Vaibhav's phone (and any parent's phone).":perm==="granted"?"Alarm is on: notification, vibration and a beeping alarm screen at each time while Vaibhav Care is open or recently used.":"Alarm is on, but notifications are blocked — only the in-app alarm screen will show. Allow notifications in browser settings.";
}
// Audio needs one user tap before the browser lets it play; unlock it on the first interaction.
let audioCtx=null;
function unlockAudio(){try{audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();if(audioCtx.state==="suspended")audioCtx.resume()}catch(e){}}
document.addEventListener("pointerdown",unlockAudio,{once:true});
let alarmLoop=null,alarmStop=null,activeAlarmKey=null,activeAlarmMsg=null;
// Soft three-note chime (gentle sine tones instead of a harsh beep).
function chimeOnce(){if(!audioCtx)return;const t=audioCtx.currentTime;[[0,784],[0.32,988],[0.64,1175]].forEach(([o,f])=>{const osc=audioCtx.createOscillator(),g=audioCtx.createGain();osc.type="sine";osc.frequency.value=f;g.gain.setValueAtTime(0.0001,t+o);g.gain.exponentialRampToValueAtTime(0.18,t+o+0.04);g.gain.exponentialRampToValueAtTime(0.0001,t+o+1.1);osc.connect(g).connect(audioCtx.destination);osc.start(t+o);osc.stop(t+o+1.15)})}

/* ---------- Spoken, caring reminder ----------
   Default voice: "Swara" (Azure hi-IN-SwaraNeural, cheerful style), pre-recorded into audio/<id>.mp3 so every phone
   hears the same soothing voice, even offline. If a clip can't play, the phone's own voice reads the same words. */
const canSpeak="speechSynthesis"in window;
const SWARA="__swara__";
// Recorded voice is paused (voice decision on hold, no clips recorded): only the phone's own voices are offered.
const RECORDED_VOICE_READY=false;
function voiceOn(){return localStorage.getItem("vcSpeak")!=="off"}
function usingSwara(){if(!RECORDED_VOICE_READY)return false;const s=localStorage.getItem("vcVoiceName");return !s||s===SWARA}
const FEMALE_HINT=/female|woman|heera|neerja|swara|kalpana|veena|zira|aria|jenny|samantha|karen|moira|tessa|sonia|libby|natasha|ananya|lekha/i;
function englishVoices(){return canSpeak?speechSynthesis.getVoices().filter(v=>/^(en|hi)/i.test(v.lang)):[]}
function pickVoice(){
 const vs=englishVoices();if(!vs.length)return null;
 const saved=localStorage.getItem("vcVoiceName");const s=vs.find(v=>v.name===saved);if(s)return s;
 return vs.find(v=>/en-IN/i.test(v.lang)&&FEMALE_HINT.test(v.name))||vs.find(v=>/^en/i.test(v.lang)&&FEMALE_HINT.test(v.name))||vs.find(v=>/en-IN/i.test(v.lang))||vs.find(v=>/en-GB/i.test(v.lang))||vs.find(v=>/^en/i.test(v.lang))||vs[0];
}
let currentClip=null;
function stopVoice(){if(currentClip){try{currentClip.pause()}catch(e){}currentClip=null}if(canSpeak)speechSynthesis.cancel()}
function speakTTS(text,onEnd){
 if(!canSpeak){onEnd&&onEnd();return}
 try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);const v=pickVoice();if(v){u.voice=v;u.lang=v.lang}else u.lang="en-IN";u.rate=0.86;u.pitch=1.15;u.volume=1;if(onEnd){u.onend=onEnd;u.onerror=onEnd}speechSynthesis.speak(u)}catch(e){onEnd&&onEnd()}
}
// line = {id,text} (plays the Swara recording) or a plain string (phone voice).
function speak(line,onEnd){
 if(!voiceOn()){onEnd&&onEnd();return}
 const text=typeof line==="string"?line:line.text,id=typeof line==="string"?null:line.id;
 stopVoice();
 if(id&&usingSwara()){
  const a=new Audio(`audio/${id}.mp3`);currentClip=a;let settled=false;
  const fallback=()=>{if(settled)return;settled=true;if(currentClip===a)currentClip=null;speakTTS(text,onEnd)};
  a.onended=()=>{if(settled)return;settled=true;if(currentClip===a)currentClip=null;onEnd&&onEnd()};
  a.onerror=fallback;
  const p=a.play();if(p&&p.catch)p.catch(fallback);
  return;
 }
 speakTTS(text,onEnd);
}
// Warm, caring words that change with the time of day. A few variations each, so it never sounds like a recording.
const ALARM_LINES={
 morning:{title:"Good morning, Vaibhav ☀️",lines:[
  {id:"morning-1",text:"Good morning, Vaibhav. I hope you slept well, dear. It's time for your insulin. Take a moment, check your dose, and tap done once you've taken it."},
  {id:"morning-2",text:"Rise and shine, Vaibhav. A fresh new day is waiting for you. Before you begin, it's time for your insulin. Take it calmly, and let me know when you're done."},
  {id:"morning-3",text:"Good morning, dear. Just a gentle reminder, it's time for your insulin. Take care of yourself first, and then go and have a wonderful day."}]},
 afternoon:{title:"Hey Vaibhav 🌤️",lines:[
  {id:"afternoon-1",text:"Hey Vaibhav, I hope your day is going well. It's time for your afternoon insulin, dear. Take a little pause, check your dose, and tap done once you've taken it."},
  {id:"afternoon-2",text:"Vaibhav, dear, it's that time again, your afternoon insulin. I know you're busy, but this matters. Take it calmly, and let me know when you're done."},
  {id:"afternoon-3",text:"Hi Vaibhav. Just a soft reminder in the middle of your day. It's time for your insulin. You're doing so well, keep it up."}]},
 evening:{title:"Hey Vaibhav 🌆",lines:[
  {id:"evening-1",text:"Hey Vaibhav, I hope you had a good day, dear. It's time for your evening insulin. Check your dose, and tap done once you've taken it."},
  {id:"evening-2",text:"Good evening, Vaibhav. Time to slow down a little. It's time for your evening insulin. Take care of yourself, and let me know when you're done."},
  {id:"evening-3",text:"Vaibhav, dear, it's evening insulin time. Thank you for looking after yourself every single day. It truly means a lot."}]},
 night:{title:"Hey Vaibhav 🌙",lines:[
  {id:"night-1",text:"Hey Vaibhav, it's almost time to rest, dear. Before you sleep, it's time for your night-time insulin. Check your dose, and tap done once you've taken it."},
  {id:"night-2",text:"Vaibhav, the day is nearly done, and you did well today. One last thing, it's time for your night-time insulin. Then rest well, dear."},
  {id:"night-3",text:"Good night soon, Vaibhav. Just a gentle reminder, it's time for your insulin before bed. Take it calmly, and sleep peacefully."}]}
};
function alarmMessage(slot){
 const h=slot?.t?Number(slot.t.slice(0,2)):new Date().getHours();
 const part=h<11?"morning":h<16?"afternoon":h<21?"evening":"night";
 const set=ALARM_LINES[part];const line=set.lines[Math.floor(Math.random()*set.lines.length)];
 return {title:set.title,text:line.text,line};
}
const REPLIES={
 done:[{id:"done-1",text:"That's wonderful, Vaibhav. I'm proud of you. Let's note it down."},{id:"done-2",text:"Well done, dear. Thank you for taking care of yourself. Let's write it down."},{id:"done-3",text:"Perfect, Vaibhav. You're doing great. Let's log it now."}],
 snooze:[{id:"snooze-1",text:"That's okay, dear. I'll check on you again in ten minutes."},{id:"snooze-2",text:"No problem, Vaibhav. I'll gently remind you again in ten minutes."}],
 dismiss:[{id:"dismiss-1",text:"Alright, Vaibhav. Please take care of yourself, dear."},{id:"dismiss-2",text:"Okay, dear. Look after yourself."}]
};
const pickLine=a=>a[Math.floor(Math.random()*a.length)];
const ALL_VOICE_LINES=[...Object.values(ALARM_LINES).flatMap(s=>s.lines),...Object.values(REPLIES).flat()];
function fillVoicePicker(){
 const sel=$("voicePicker");if(!sel)return;
 const vs=englishVoices(),saved=localStorage.getItem("vcVoiceName");
 const swaraOpt=RECORDED_VOICE_READY?`<option value="${SWARA}"${usingSwara()?" selected":""}>Swara · soothing Indian voice ♀</option>`:"";
 const cur=usingSwara()?null:pickVoice()?.name;
 sel.innerHTML=swaraOpt+vs.map(v=>`<option value="${escapeHtml(v.name)}"${v.name===cur?" selected":""}>Phone: ${escapeHtml(v.name)} (${escapeHtml(v.lang)})${FEMALE_HINT.test(v.name)?" ♀":""}</option>`).join("");
}
fillVoicePicker();
if(canSpeak){speechSynthesis.addEventListener?.("voiceschanged",fillVoicePicker);setTimeout(fillVoicePicker,600)}
// Warm the offline cache with the Swara clips shortly after the app opens.
if(RECORDED_VOICE_READY)window.addEventListener("load",()=>setTimeout(()=>ALL_VOICE_LINES.forEach(l=>fetch(`audio/${l.id}.mp3`).catch(()=>{})),4000));

function stopAlarm(){clearTimeout(alarmLoop);clearTimeout(alarmStop);alarmLoop=null;if(navigator.vibrate)navigator.vibrate(0);stopVoice();if($("alarmDialog").open)$("alarmDialog").close()}
function ringAlarm(slot,key){
 activeAlarmKey=key;const msg=alarmMessage(slot);activeAlarmMsg=msg;
 $("alarmTitle").textContent=msg.title;$("alarmText").textContent=msg.text;$("alarmTime").textContent=slot.label&&slot.label!=="Test"?`${slot.label} insulin reminder`:"Test reminder";
 if("Notification"in window&&Notification.permission==="granted"){
  const opts={body:msg.text,tag:key,renotify:true,requireInteraction:true,vibrate:[300,150,300,150,600],icon:"icons/icon-192.png",badge:"icons/icon-192.png"};
  const title=`💉 ${msg.title}`;
  if(navigator.serviceWorker?.controller)navigator.serviceWorker.ready.then(reg=>reg.showNotification(title,opts)).catch(()=>new Notification(title,opts));
  else try{new Notification(title,opts)}catch(e){}
 }
 unlockAudio();
 // Browsers only allow speech after the phone has been tapped once on this page.
 const activated=!navigator.userActivation||navigator.userActivation.hasBeenActive;
 $("alarmSpeak").textContent=activated?"🔊 Hear it again":"🔊 Tap to hear the message";
 let rounds=0;
 const cycle=()=>{rounds++;chimeOnce();if(navigator.vibrate)navigator.vibrate([300,150,300,150,600]);setTimeout(()=>speak(msg.line,()=>{if(rounds<4&&$("alarmDialog").open)alarmLoop=setTimeout(cycle,15000)}),1400)};
 clearTimeout(alarmLoop);cycle();
 clearTimeout(alarmStop);alarmStop=setTimeout(()=>{clearTimeout(alarmLoop);if(navigator.vibrate)navigator.vibrate(0)},120000); // repeats for up to 2 minutes
 if(!$("alarmDialog").open)$("alarmDialog").showModal();
}
// Each choice gets a short spoken reply, so the reminder feels like a conversation.
function replyThen(text,after){clearTimeout(alarmLoop);clearTimeout(alarmStop);if(navigator.vibrate)navigator.vibrate(0);if($("alarmDialog").open)$("alarmDialog").close();speak(text);after&&after()}
$("alarmLog").onclick=()=>replyThen(pickLine(REPLIES.done),()=>openEntry("insulin"));
$("alarmDismiss").onclick=()=>replyThen(pickLine(REPLIES.dismiss));
$("alarmSnooze").onclick=()=>{localStorage.setItem("vcSnooze",JSON.stringify({until:Date.now()+10*60000,key:activeAlarmKey}));replyThen(pickLine(REPLIES.snooze));toast("I'll remind you again in 10 minutes.")};
$("alarmSpeak").onclick=()=>{unlockAudio();if(activeAlarmMsg)speak(activeAlarmMsg.line);$("alarmSpeak").textContent="🔊 Hear it again"};
$("testAlarmBtn").onclick=async()=>{if("Notification"in window&&Notification.permission==="default")await Notification.requestPermission();ringAlarm({label:"Test"},"vc-test-"+Date.now());updateReminderUI()};
if($("voiceToggle")){
 $("voiceToggle").checked=voiceOn();
 $("voiceToggle").onchange=()=>{localStorage.setItem("vcSpeak",$("voiceToggle").checked?"on":"off");$("voicePicker").disabled=!$("voiceToggle").checked};
 $("voicePicker").disabled=!voiceOn();
 $("voicePicker").onchange=e=>{localStorage.setItem("vcVoiceName",e.target.value)};
 $("voicePreview").onclick=()=>{unlockAudio();const was=voiceOn();if(!was)localStorage.setItem("vcSpeak","on");speak(alarmMessage(null).line);if(!was)localStorage.setItem("vcSpeak","off")};
}
function checkDailyReminders(){
 renderReminderSlots();
 if(!remindersOn())return;
 const now=new Date();
 const snooze=JSON.parse(localStorage.getItem("vcSnooze")||"null");
 if(snooze&&now.getTime()>=snooze.until){localStorage.removeItem("vcSnooze");const slot=REMINDER_SLOTS.find(s=>snooze.key&&snooze.key.endsWith(s.t))||{label:"Snoozed"};const i=REMINDER_SLOTS.indexOf(slot);if(i<0||!slotLogged(i,now))ringAlarm(slot,snooze.key||"vc-snooze");return}
 REMINDER_SLOTS.forEach((slot,i)=>{
  const s=slotDate(slot,now);if(now<s||now-s>LATE_WINDOW_MIN*60000)return;
  const key=`vcReminderSent-${dateKey(now)}-${slot.t}`;if(localStorage.getItem(key))return;
  localStorage.setItem(key,"1");
  if(slotLogged(i,now))return; // dose already recorded around this time
  ringAlarm(slot,key);
 });
}
$("reminderToggle").addEventListener("change",async()=>{
 unlockAudio();
 if($("reminderToggle").checked){
  if("Notification"in window&&Notification.permission!=="granted"){const p=await Notification.requestPermission();if(p!=="granted")toast("Notifications blocked — the in-app alarm will still ring while the app is open.")}
  localStorage.setItem("vcReminders","on");toast("Daily insulin alarm enabled on this device.");
 }else{localStorage.setItem("vcReminders","off");toast("Daily insulin alarm turned off on this device.")}
 updateReminderUI();
});
function calendarLink(slot){
 const now=new Date();const d=slotDate(slot,now);if(d<now)d.setDate(d.getDate()+1);
 const end=new Date(d.getTime()+10*60000),f=x=>`${x.getFullYear()}${pad(x.getMonth()+1)}${pad(x.getDate())}T${pad(x.getHours())}${pad(x.getMinutes())}00`;
 const params=new URLSearchParams({action:"TEMPLATE",text:`💉 Insulin check · ${slot.label}`,details:`Check Vaibhav's prescribed insulin schedule and record the dose actually given in Vaibhav Care: ${location.origin}${location.pathname}?log=insulin`,dates:`${f(d)}/${f(end)}`,ctz:Intl.DateTimeFormat().resolvedOptions().timeZone||"Asia/Kolkata",recur:"RRULE:FREQ=DAILY"});
 return "https://calendar.google.com/calendar/render?"+params.toString();
}
$("calendarLinks").innerHTML=REMINDER_SLOTS.map(s=>`<a class="cal-link" href="${calendarLink(s)}" target="_blank" rel="noopener">＋ ${s.label} daily</a>`).join("");
updateReminderUI();checkDailyReminders();
setInterval(checkDailyReminders,15000);
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"){checkDailyReminders();render()}});

/* ---------- Install as an app (Android "Add to Home screen") ---------- */
let installPrompt=null;
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;$("installBtn").classList.remove("hidden")});
$("installBtn").onclick=async()=>{if(!installPrompt)return;installPrompt.prompt();const r=await installPrompt.userChoice;installPrompt=null;$("installBtn").classList.add("hidden");if(r.outcome==="accepted")toast("Installed — open Vaibhav Care from the home screen.")};
window.addEventListener("appinstalled",()=>$("installBtn").classList.add("hidden"));

// Deep links from home-screen shortcuts / notifications: ?log=insulin|meal|glucose
const deepLink=new URLSearchParams(location.search).get("log");
if(deepLink&&schemas[deepLink]){history.replaceState(null,"",location.pathname);setTimeout(()=>openEntry(deepLink),400)}
navigator.serviceWorker?.addEventListener("message",e=>{if(e.data?.type==="open-entry"&&schemas[e.data.entry]){stopAlarm();openEntry(e.data.entry)}});

if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./service-worker.js").catch(()=>{}));
