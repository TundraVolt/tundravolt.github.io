/* =====================================================================
   TUNDRAHOME — LANDLORD pages
   Home · Reading · Bills · Units (+ tenant logins) · Plan · Settings
   ===================================================================== */
let editing = null, preselectUnit = null, readKind = null, planCycle = 'monthly';
const BF = { kind:'all', unit:'all', month:'all', status:'all' };   // bills filters

async function loadLandlord(){
  const { data:L, error } = await sb.from('landlords').select('*').eq('owner_id', me.id).maybeSingle();
  if(error) toast('Load error: '+error.message,'bad');
  S.landlord = L;
  if(!L) return;
  const [u,b,bp,m,t,p] = await Promise.all([
    sb.from('units').select('*').eq('landlord_id',L.id).order('name'),
    sb.from('bills').select('*').eq('landlord_id',L.id).order('billing_month',{ascending:false}),
    sb.from('bill_payments').select('*').eq('landlord_id',L.id).order('paid_on'),
    sb.from('main_bills').select('*').eq('landlord_id',L.id).order('billing_month',{ascending:false}),
    sb.from('profiles').select('*').eq('landlord_id',L.id).eq('role','tenant').order('full_name'),
    sb.from('payments').select('*').eq('landlord_id',L.id).order('created_at',{ascending:false})
  ]);
  const err=[u,b,bp,m,t,p].find(x=>x.error); if(err) toast('Load error: '+err.error.message,'bad');
  S.units=u.data||[]; S.bills=b.data||[]; S.billPays=bp.data||[]; S.mainBills=m.data||[]; S.tenants=t.data||[]; S.payments=p.data||[];
  S.units.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  await loadQuotes();
}
// subscription prices with any discount the Super Admin gave (computed by the server)
async function loadQuotes(){
  S.quotes={};
  const combos=S.plans.filter(p=>Number(p.price_monthly)>0).flatMap(p=>['monthly','yearly'].map(c=>[p.code,c]));
  const res=await Promise.all(combos.map(([plan,cycle])=>sb.rpc('quote_price',{ p_plan:plan, p_cycle:cycle })));
  res.forEach((r,i)=>{ if(!r.error && r.data) S.quotes[combos[i].join(':')] = Array.isArray(r.data)?r.data[0]:r.data; });
}
const quoteOf=(plan,cycle)=>S.quotes?.[plan+':'+cycle];
const discText=q=>q.discount_kind==='percent' ? `${Number(q.discount_value)}% off` : `${peso(q.discount_value)} off`;

/* ---------- subscription state ---------- */
function landlordActive(){
  const L=S.landlord; if(!L || L.is_disabled) return false;
  return L.plan==='free' || (L.expires_at && new Date(L.expires_at) > new Date());
}
const landlordCanEdit = () => me?.role==='landlord' && landlordActive();
function guard(){ if(landlordCanEdit()) return true; lockedMsg(); return false; }
function lockedMsg(){
  toast(S.landlord?.is_disabled ? 'Your account is suspended. Please contact support.' : '🔒 Your subscription has expired. Renew to edit.','bad');
}
function subBanner(){
  const L=S.landlord, pl=planOf(L.plan), d=daysLeft(L.expires_at), pend=S.payments.find(p=>p.status==='pending');
  let html='';
  if(L.is_disabled) html+=`<div class="banner lock"><div><b>⛔ Account suspended</b><br><small>You can still view your data. Contact ${esc(SUPPORT_CONTACT)}.</small></div></div>`;
  else if(!landlordActive()) html+=`<div class="banner lock"><div><b>🔒 Subscription expired${L.expires_at?' on '+dateLabel(L.expires_at):''}</b><br><small>View only. Renew your ${esc(pl.name)} plan to add bills and edit.</small></div>
    ${tab!=='plan'?'<button class="btn sm" onclick="setTab(\'plan\')">Renew</button>':''}</div>`;
  else if(L.plan!=='free' && d!==null && d<=7) html+=`<div class="banner warn"><div><b>⏰ ${esc(pl.name)} plan ends in ${d} day${d===1?'':'s'}</b><br><small>${dateLabel(L.expires_at)}</small></div>
    ${tab!=='plan'?'<button class="btn sm" onclick="setTab(\'plan\')">Renew</button>':''}</div>`;
  if(pend) html+=`<div class="banner info"><div><b>⏳ Payment waiting for approval</b><br><small>${esc(planOf(pend.plan).name)} ${pend.billing_cycle} · ${peso(pend.amount)} · Ref ${esc(pend.ref_no)}</small></div></div>`;
  return html;
}

/* ---------- which units take which bill ---------- */
const meterUnits = kind => S.units.filter(u => kind==='electric' ? (kindOn('electric') && u.has_electric) : (kindOn('water') && u.water_mode==='metered'));
const meterKinds = () => ['electric','water'].filter(k=>kindOn(k) && meterUnits(k).length);
const rentDue = (u, month) => { const L=S.landlord, day=u.rent_due_day||L.rent_due_day||5;
  const [y,m]=month.split('-').map(Number), last=new Date(y,m,0).getDate();
  return `${month.slice(0,7)}-${String(Math.min(day,last)).padStart(2,'0')}`; };
const addDays = (d,n) => { const t=new Date(d+'T00:00:00'); t.setDate(t.getDate()+n); t.setMinutes(t.getMinutes()-t.getTimezoneOffset()); return t.toISOString().slice(0,10); };

function renderLandlord(){
  if(!S.landlord){
    app.innerHTML = shell(`<div class="card"><h3>Account problem</h3><p class="muted">No landlord account found for this login. Contact ${esc(SUPPORT_CONTACT)}.</p></div>`, me.username);
    return;
  }
  if(S.landlord.setup_done===false) return renderSetup();
  const views = { home:viewLHome, add:viewAdd, bills:viewBills, units:viewUnits, plan:viewPlan, settings:viewLSettings };
  const nav = [['home','🏠','Home'],['add','📟','Reading','startAdd(null)'],['bills','📜','Bills'],['units','🚪','Units'],['plan','💳','Plan'],['settings','⚙️','Settings']];
  app.innerHTML = shell(subBanner() + (views[tab]||viewLHome)(), S.landlord.business_name, nav);
  if(tab==='add') bindAdd();
  if(tab==='settings') bindLSettings();
}

/* ---------- FIRST-TIME SETUP (Google sign-up) ---------- */
function renderSetup(){
  document.body.classList.remove('has-nav');
  app.innerHTML = `<div class="login"><div class="card">
    <div class="logo">${logoSVG(72)}</div><h2 style="text-align:center">Welcome to ${wordmark()}!</h2>
    <p class="muted" style="text-align:center;margin-top:0">${authUser?.email?esc(authUser.email)+' · ':''}Just a few details to finish your account.</p>
    <form id="setupF" class="form">
      <label>Business / property name<input name="business_name" required placeholder="e.g. Santos Apartments"></label>
      <label>Your full name<input name="full_name" required value="${esc(me.full_name||'')}"></label>
      <label>Mobile number<input name="phone" inputmode="tel" required placeholder="09XX XXX XXXX"></label>
      <fieldset><legend>What do you bill your tenants for?</legend>
        <label class="toggle"><span>⚡ Electricity</span><input type="checkbox" name="en_e" checked></label>
        <label class="toggle"><span>💧 Water</span><input type="checkbox" name="en_w"></label>
        <label class="toggle"><span>🏠 Rent</span><input type="checkbox" name="en_r"></label>
        <small class="muted">You can change this anytime in Settings.</small>
      </fieldset>
      <div class="err" id="setupErr"></div>
      <button class="btn big" id="setupBtn">Start using ${APP_NAME}</button>
    </form>
    <button class="btn ghost full" style="margin-top:10px" onclick="logout()">Log out</button>
    </div><p class="credit">${CREDIT}</p></div>`;
  const f=document.getElementById('setupF'), err=document.getElementById('setupErr'), btn=document.getElementById('setupBtn');
  f.onsubmit = async e=>{
    e.preventDefault(); err.textContent='';
    if(!f.en_e.checked && !f.en_w.checked && !f.en_r.checked){ err.textContent='Choose at least one: electricity, water or rent.'; return; }
    busy(btn,true,'Saving…');
    const { error } = await sb.rpc('finish_landlord_setup',{ p_business:f.business_name.value.trim(), p_full_name:f.full_name.value.trim(),
      p_phone:f.phone.value.trim(), p_electric:f.en_e.checked, p_water:f.en_w.checked, p_rent:f.en_r.checked, p_device:DEVICE_ID });
    if(error){ err.textContent=error.message; return busy(btn,false,'Start using '+APP_NAME); }
    me.full_name=f.full_name.value.trim(); me.phone=f.phone.value.trim();
    toast('Welcome to '+APP_NAME+'! 🎉');
    await loadLandlord(); setTab('units');
  };
}

/* ---------- HOME ---------- */
function viewLHome(){
  const L=S.landlord, pl=planOf(L.plan), used=S.units.length, bills=shownBills();
  const ym=thisMonth(), collected=sum(S.billPays.filter(p=>p.paid_on.slice(0,7)===ym && kindOn(S.bills.find(b=>b.id===p.bill_id)?.kind)),'amount');
  const overdue=bills.filter(isOverdue);
  const kinds=enabledKinds();
  const cards = S.units.map(u=>{
    const ub=bills.filter(b=>b.unit_id===u.id), bal=balanceOf(ub);
    const next=ub.filter(b=>!b.is_paid).sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||''))[0];
    const lines=kinds.filter(k=>(k!=='electric'||u.has_electric)&&(k!=='water'||u.water_mode!=='none')&&(k!=='rent'||Number(u.rent_amount)>0)||ub.some(b=>b.kind===k)).map(k=>{ const last=ub.filter(b=>b.kind===k)[0];
      return `<div class="unitline"><span>${KIND[k].icon} ${KIND[k].name}</span><span>${last?`${peso(last.amount)} ${last.is_paid?'<span class="ok">✓</span>':`<small class="${isOverdue(last)?'bad':'muted'}">due ${dateLabel(last.due_date)}</small>`}`:'<small class="muted">—</small>'}</span></div>`; }).join('');
    return `<div class="card">
      <div class="row between gap"><div class="grow"><h3>🚪 ${esc(u.name)}</h3><small class="muted">${esc(u.tenant_name||'No tenant name')}</small></div>
        <div style="text-align:right"><small class="muted">Balance</small><br><b class="${bal>0?'bad':'ok'}">${peso(bal)}</b></div></div>
      <div style="margin:10px 0">${lines}</div>
      ${next?`<small class="muted">Next due: <b class="${isOverdue(next)?'bad':''}">${KIND[next.kind].name} · ${dateLabel(next.due_date)}</b></small>`:''}
      <div class="row gap wrapf" style="margin-top:10px"><button class="btn sm ghost" onclick="showStatement(${u.id})">🧾 Statement</button>
        <button class="btn sm ghost" onclick="BF.unit='${u.id}';BF.month='all';BF.kind='all';BF.status='all';setTab('bills')">📜 Bills</button></div></div>`;
  }).join('');
  return `
    ${S.settings.announcement?`<div class="banner info"><div>📢 ${esc(S.settings.announcement)}</div></div>`:''}
    <div class="card hero">
      <div class="row between gap wrapf"><div><small class="muted">Total unpaid balance</small><div class="big">${peso(balanceOf(bills))}</div></div>
        <div style="text-align:right"><span class="badge volt">${esc(pl.name.toUpperCase())}</span><br>
          <small class="muted">${L.plan==='free'?'Free forever':(L.expires_at?'until '+dateLabel(L.expires_at):'')}</small></div></div>
      <div class="stats">
        <div><small>Overdue</small><b class="${overdue.length?'bad':'ok'}">${overdue.length} · ${peso(balanceOf(overdue))}</b></div>
        <div><small>Collected this month</small><b class="ok">${peso(collected)}</b></div>
        <div><small>Units</small><b>${used} / ${pl.unit_limit}</b></div>
      </div>
      ${landlordCanEdit()&&S.units.length?`<div class="row gap wrapf">
        ${meterKinds().length?`<button class="btn sm" onclick="startAdd(null)">📟 Meter reading</button>`:''}
        ${(kindOn('rent')||kindOn('water'))?`<button class="btn sm ghost" onclick="genForm()">📅 Create monthly bills</button>`:''}</div>`:''}
    </div>
    ${S.units.length ? `<div class="unit-grid">${cards}</div>` : `<div class="card"><h3>Welcome! 👋</h3>
      <ol class="muted"><li>In <b>⚙️ Settings</b>, check which bills you use (electricity, water, rent) and set your rates and due dates.</li>
      <li>In <b>🚪 Units</b>, add your rooms with their rent and water setup.</li><li>Create a view-only login for each tenant (optional).</li>
      <li>Every month: <b>📟 Reading</b> for meters, and <b>📅 Create monthly bills</b> for rent and fixed water.</li></ol>
      <div class="row gap wrapf"><button class="btn" onclick="setTab('settings')">⚙️ Settings</button><button class="btn ghost" onclick="setTab('units')">🚪 Add units</button></div></div>`}`;
}

/* ---------- METER READING (electricity / water) ---------- */
function startAdd(uid, kind){ if(!guard()) return; editing=null; preselectUnit=uid; if(kind) readKind=kind; setTab('add'); }
function viewAdd(){
  if(!landlordCanEdit()) return `<div class="card"><h3>🔒 Editing is locked</h3><p class="muted">Renew your plan to add bills.</p><button class="btn" onclick="setTab('plan')">💳 Plan</button></div>`;
  const kinds=meterKinds();
  if(!kinds.length) return `<div class="card"><h3>📟 Meter readings</h3><p class="muted">No units with an electricity submeter or a metered water connection.
    ${!kindOn('electric')&&!kindOn('water')?'Turn on Electricity or Water in Settings first.':'Set this up per unit in 🚪 Units.'}</p>
    <div class="row gap wrapf"><button class="btn" onclick="setTab('units')">🚪 Units</button><button class="btn ghost" onclick="setTab('settings')">⚙️ Settings</button></div></div>`;
  const r=editing; if(r) readKind=r.kind;
  if(!kinds.includes(readKind)) readKind=kinds[0];
  const K=KIND[readKind], units=meterUnits(readKind), L=S.landlord;
  const mbMode=(readKind==='electric'?L.rate_mode:L.water_rate_mode)==='main_bill';
  const defRate=readKind==='electric'?L.fixed_rate:L.water_fixed_rate;
  const sel=r ? r.unit_id : (units.find(u=>u.id===preselectUnit)?.id || units[0].id);
  return `${kinds.length>1&&!r?`<div class="chips" style="margin-bottom:12px">${kinds.map(k=>`<button class="chip ${k===readKind?'on':''}" onclick="readKind='${k}';editing=null;render()">${KIND[k].icon} ${KIND[k].name}</button>`).join('')}</div>`:''}
    <div id="mainBillBox"></div>
    <div class="card"><h2>${r?'✏️ Edit':'📟 New'} ${K.icon} ${K.name.toLowerCase()} reading</h2>
    <form id="readForm" class="form">
      <label>Unit<select name="unit_id" ${r?'disabled':''}>${units.map(u=>`<option value="${u.id}" ${u.id===sel?'selected':''}>${esc(u.name)}${u.tenant_name?' — '+esc(u.tenant_name):''}</option>`).join('')}</select></label>
      <div class="two">
        <label>Billing month (end month)<input type="month" name="month" required value="${r?r.billing_month.slice(0,7):thisMonth()}"><small id="periodHint" class="volt"></small></label>
        <label>Date read<input type="date" name="reading_date" required value="${r?r.reading_date:today()}"></label>
      </div>
      <div class="two">
        <label>Previous (${K.unit}) <small id="prevHint"></small><input type="number" step="0.01" min="0" inputmode="decimal" name="previous_reading" required value="${r?r.previous_reading:''}"></label>
        <label>Current (${K.unit})<input type="number" step="0.01" min="0" inputmode="decimal" name="current_reading" required value="${r?r.current_reading:''}"></label>
      </div>
      <div class="two">
        <label>Rate per ${K.unit} (₱) ${mbMode?'<small class="volt">from main bill</small>':''}
          <input type="number" step="0.0001" min="0" inputmode="decimal" name="rate" ${mbMode?'readonly':''} required value="${r?r.rate:(mbMode?'':defRate)}"></label>
        <label>Due date <small class="muted">(blank = auto)</small><input type="date" name="due_date" value="${r?.due_date||''}"></label>
      </div>
      <label>Notes (optional)<input name="notes" value="${esc(r?.notes||'')}" placeholder="e.g. meter replaced"></label>
      <div class="calc" id="calc"></div>
      <div class="row gap wrapf"><button class="btn big" type="submit" id="saveBtn">💾 Save</button>
        ${r?`<button type="button" class="btn ghost" onclick="editing=null;setTab('bills')">Cancel</button>`
           :`<button type="button" class="btn big ghost" id="saveNextBtn">💾 Save &amp; next unit</button>`}</div>
    </form></div>`;
}

function bindAdd(){
  const f=document.getElementById('readForm'); if(!f) return;
  const L=S.landlord, kind=readKind, K=KIND[kind], mbMode=(kind==='electric'?L.rate_mode:L.water_rate_mode)==='main_bill';
  const calcEl=document.getElementById('calc'), hint=document.getElementById('prevHint');
  const calc=()=>{
    if(f.previous_reading.value===''||f.current_reading.value===''){ calcEl.innerHTML='<span class="muted">Type the readings to see the bill</span>'; return; }
    if(f.rate.value===''){ calcEl.innerHTML=`<span class="bad">Enter the main ${K.name.toLowerCase()} bill for this month first (above).</span>`; return; }
    const k=(+f.current_reading.value)-(+f.previous_reading.value), rt=+f.rate.value;
    calcEl.innerHTML = k<0 ? '<span class="bad">⚠️ Current reading is lower than previous</span>' : `${num(k)} ${K.unit} × ${peso(rt)}<br><b>${peso(k*rt)}</b>`;
  };
  const mainBillCard=()=>{
    const box=document.getElementById('mainBillBox'); if(!box) return;
    if(!mbMode){ box.innerHTML=''; return; }
    const m=f.month.value+'-01', mb=mainBillOf(kind,m);
    if(!editing || editing.rate_source==='main_bill') f.rate.value = mb ? mb.rate : '';
    box.innerHTML = mb
      ? `<div class="banner info"><div><b>🧾 Main ${K.name.toLowerCase()} bill · ${monthLabel(m,false)}</b><br><small>${peso(mb.total_amount)} ÷ ${num(mb.total_kwh)} ${K.unit} = <b>${peso(mb.rate)}/${K.unit}</b></small></div>
         <button class="btn sm ghost" onclick="mainBillForm('${kind}','${m}')">Edit</button></div>`
      : `<div class="banner warn"><div><b>🧾 No main ${K.name.toLowerCase()} bill for ${monthLabel(m,false)} yet</b><br><small>Enter your ${kind==='electric'?'power company':'water district'} bill first. The rate per ${K.unit} comes from it.</small></div>
         <button class="btn sm" onclick="mainBillForm('${kind}','${m}')">Enter</button></div>`;
  };
  const autoPrev=()=>{
    const ph=document.getElementById('periodHint'); if(ph) ph.textContent = f.month.value ? monthLabel(f.month.value+'-01') : '';
    mainBillCard();
    if(editing) return calc();
    const uid=+f.unit_id.value, m=f.month.value+'-01';
    const prev=S.bills.filter(b=>b.kind===kind && b.unit_id===uid && b.current_reading!==null && b.billing_month<m).sort((a,b)=>b.billing_month.localeCompare(a.billing_month))[0];
    if(prev){ f.previous_reading.value=prev.current_reading; hint.textContent=`(from ${shortMonth(prev.billing_month)})`; }
    else { f.previous_reading.value=''; hint.textContent='(first time, type it)'; }
    f.current_reading.value='';
    calc();
  };
  f.unit_id.onchange=autoPrev; f.month.onchange=autoPrev; f.oninput=calc;
  autoPrev();

  const save = async (next)=>{
    if(!f.reportValidity()) return;
    if(!guard()) return;
    const payload = { kind, billing_month:f.month.value+'-01', reading_date:f.reading_date.value,
      previous_reading:+f.previous_reading.value, current_reading:+f.current_reading.value,
      rate:+f.rate.value||0, due_date:f.due_date.value||null, notes:f.notes.value.trim()||null };
    if(payload.current_reading < payload.previous_reading) return toast('Current reading must not be lower than previous.','bad');
    if(mbMode && !mainBillOf(kind,payload.billing_month)) return toast(`Enter the main ${K.name.toLowerCase()} bill for this month first.`,'bad');
    const btns=[document.getElementById('saveBtn'),document.getElementById('saveNextBtn')]; btns.forEach(b=>b&&(b.disabled=true));
    const unitId = editing ? editing.unit_id : +f.unit_id.value;
    const res = editing ? await sb.from('bills').update(payload).eq('id',editing.id)
                        : await sb.from('bills').insert({ ...payload, unit_id:unitId });
    btns.forEach(b=>b&&(b.disabled=false));
    if(res.error) return toast(res.error.code==='23505' ? `This unit already has a ${K.name.toLowerCase()} bill for that month.` : cleanErr(res.error.message),'bad');
    toast(editing?'Reading updated ✓':'Reading saved ✓');
    await loadLandlord();
    if(next){
      const done=new Set(S.bills.filter(b=>b.kind===kind && b.billing_month===payload.billing_month).map(b=>b.unit_id));
      const nextUnit=meterUnits(kind).find(u=>!done.has(u.id));
      if(!nextUnit){ toast(`All units have a ${K.name.toLowerCase()} reading for this month ✓`); Object.assign(BF,{month:payload.billing_month,unit:'all',kind,status:'all'}); return setTab('bills'); }
      const keepMonth=f.month.value, keepDate=f.reading_date.value;
      editing=null; preselectUnit=nextUnit.id; render();
      const nf=document.getElementById('readForm'); nf.month.value=keepMonth; nf.reading_date.value=keepDate; nf.month.onchange();
      nf.current_reading.focus();
      return;
    }
    Object.assign(BF,{unit:String(unitId),month:'all',kind:'all',status:'all'}); editing=null; setTab('bills');
  };
  f.onsubmit = e=>{ e.preventDefault(); save(false); };
  const nb=document.getElementById('saveNextBtn'); if(nb) nb.onclick=()=>save(true);
}

/* ---------- MAIN BILL (rate from main bill mode) ---------- */
function mainBillForm(kind, month){
  if(!guard()) return;
  const mb=mainBillOf(kind,month)||{}, K=KIND[kind];
  openModal(`<h3>🧾 Main ${K.name.toLowerCase()} bill · ${monthLabel(month,false)}</h3>
    <p class="muted"><small>Copy these from your ${kind==='electric'?'power company':'water district'} bill for the main meter. Rate = total amount ÷ total ${K.unit}, so tenants pay exactly the same per ${K.unit} as you. No markup.</small></p>
    <form id="mbF" class="form">
      <label>Billing month<input type="month" name="month" value="${month.slice(0,7)}" required ${mb.id?'readonly':''}></label>
      <div class="two"><label>Total ${K.unit} (main meter)<input type="number" step="0.01" min="0.01" inputmode="decimal" name="kwh" required value="${mb.total_kwh??''}"></label>
        <label>Total amount (₱)<input type="number" step="0.01" min="0" inputmode="decimal" name="amt" required value="${mb.total_amount??''}"></label></div>
      <label>Notes (optional)<input name="notes" value="${esc(mb.notes||'')}"></label>
      <div class="calc" id="mbCalc"><span class="muted">Type the ${K.unit} and amount</span></div>
      <button class="btn">💾 Save main bill</button>
    </form>
    ${mb.id?`<button class="btn danger" onclick="delMainBill(${mb.id})">🗑 Delete main bill</button>`:''}
    <button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  const f=document.getElementById('mbF'), c=document.getElementById('mbCalc');
  const calc=()=>{ const k=+f.kwh.value, a=+f.amt.value; c.innerHTML = k>0 && f.amt.value!=='' ? `${peso(a)} ÷ ${num(k)} ${K.unit}<br><b>${peso(a/k)}/${K.unit}</b>` : `<span class="muted">Type the ${K.unit} and amount</span>`; };
  f.oninput=calc; calc();
  f.onsubmit = async e=>{
    e.preventDefault();
    const payload={ landlord_id:S.landlord.id, utility:kind, billing_month:f.month.value+'-01', total_kwh:+f.kwh.value, total_amount:+f.amt.value, notes:f.notes.value.trim()||null };
    const res = mb.id ? await sb.from('main_bills').update({ total_kwh:payload.total_kwh, total_amount:payload.total_amount, notes:payload.notes }).eq('id',mb.id)
                      : await sb.from('main_bills').insert(payload);
    if(res.error) return toast(res.error.code==='23505'?'There is already a main bill for that month.':cleanErr(res.error.message),'bad');
    closeModal(); toast(mb.id?'Main bill updated ✓ Unpaid bills of that month use the new rate.':'Main bill saved ✓');
    await loadLandlord(); render();
  };
}
async function delMainBill(id){
  if(!guard()) return;
  const mb=S.mainBills.find(b=>b.id===id);
  if(S.bills.some(b=>b.kind===mb.utility && b.billing_month===mb.billing_month && b.rate_source==='main_bill'))
    return toast('Some bills use this main bill. Delete or edit those bills first.','bad');
  if(!confirm('Delete this main bill?')) return;
  const { error } = await sb.from('main_bills').delete().eq('id',id);
  if(error) return toast(error.message,'bad');
  closeModal(); toast('Deleted'); await loadLandlord(); render();
}

/* ---------- CREATE MONTHLY BILLS (rent + fixed water) ---------- */
function genItems(month){
  const m=month+'-01', have=new Set(S.bills.filter(b=>b.billing_month===m).map(b=>b.unit_id+':'+b.kind)), out=[];
  for(const u of S.units){
    if(kindOn('rent') && Number(u.rent_amount)>0 && !have.has(u.id+':rent'))
      out.push({ unit:u, kind:'rent', amount:Number(u.rent_amount), due:rentDue(u,m) });
    if(kindOn('water') && u.water_mode==='fixed' && Number(u.water_fixed_amount)>0 && !have.has(u.id+':water'))
      out.push({ unit:u, kind:'water', amount:Number(u.water_fixed_amount), due:addDays(m, S.landlord.water_due_days) });
  }
  return out;
}
function genForm(month){
  if(!guard()) return;
  month = month || thisMonth();
  const items=genItems(month);
  openModal(`<h3>📅 Create monthly bills</h3>
    <p class="muted"><small>Rent${kindOn('water')?' and fixed water':''} for each unit, from the amounts in 🚪 Units. Metered water and electricity are added with 📟 Reading.</small></p>
    <label class="muted" style="display:grid;gap:5px">Month<input type="month" id="genMonth" value="${month}"></label>
    <div style="margin:12px 0">${items.length ? items.map((it,i)=>`<label class="toggle" style="margin-bottom:6px"><span>${KIND[it.kind].icon} <b>${esc(it.unit.name)}</b> · ${KIND[it.kind].name} ${peso(it.amount)}<br><small class="muted">Due ${dateLabel(it.due)}</small></span>
        <input type="checkbox" data-i="${i}" checked></label>`).join('')
      : `<p class="muted">Nothing to create for ${monthName(month+'-01')}. Bills already exist, or no unit has a rent amount${kindOn('water')?' or fixed water amount':''} set.</p>`}</div>
    ${items.length?`<button class="btn" id="genBtn">Create ${items.length} bill(s)</button>`:''}
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
  document.getElementById('genMonth').onchange = e=>genForm(e.target.value);
  const btn=document.getElementById('genBtn'); if(!btn) return;
  btn.onclick = async ()=>{
    const chosen=[...document.querySelectorAll('#modalBox input[data-i]')].filter(c=>c.checked).map(c=>items[+c.dataset.i]);
    if(!chosen.length) return toast('Nothing selected.','bad');
    busy(btn,true,'Creating…');
    const { error } = await sb.from('bills').insert(chosen.map(it=>({ unit_id:it.unit.id, kind:it.kind, billing_month:month+'-01', base_amount:it.amount })));
    if(error){ busy(btn,false,'Try again'); return toast(error.code==='23505'?'Some of these bills already exist. Refresh and try again.':cleanErr(error.message),'bad'); }
    closeModal(); toast(`${chosen.length} bill(s) created ✓`);
    await loadLandlord(); Object.assign(BF,{month:month+'-01',unit:'all',kind:'all',status:'all'}); setTab('bills');
  };
}

/* ---------- BILLS ---------- */
let billsList = [];
function viewBills(){
  const all=shownBills();
  if(BF.kind!=='all' && !kindOn(BF.kind)) BF.kind='all';
  const months=[...new Set(all.map(b=>b.billing_month))].sort().reverse();
  const list=all.filter(b=>(BF.kind==='all'||b.kind===BF.kind)&&(BF.unit==='all'||b.unit_id===+BF.unit)&&(BF.month==='all'||b.billing_month===BF.month)
    &&(BF.status==='all'||(BF.status==='unpaid'&&!b.is_paid)||(BF.status==='overdue'&&isOverdue(b))||(BF.status==='paid'&&b.is_paid)))
    .sort((a,b)=>b.billing_month.localeCompare(a.billing_month)||KINDS.indexOf(a.kind)-KINDS.indexOf(b.kind));
  billsList = list;
  const edit=landlordCanEdit();
  let summary='';
  if(BF.month!=='all' && BF.unit==='all'){
    const rows=enabledKinds().filter(k=>BF.kind==='all'||BF.kind===k).map(k=>{
      const kb=list.filter(b=>b.kind===k); const mb=mainBillOf(k,BF.month);
      if(!kb.length && !mb) return '';
      const mt=kb.filter(b=>b.current_reading!==null), used=sum(mt,'usage'), billed=sum(mt,'amount');
      return `<div class="list-item"><span>${KIND[k].icon} <b>${KIND[k].name}</b> <small class="muted">${kb.length} bill(s)</small></span>
          <span style="text-align:right">${peso(sum(kb,'amount'))}<br><small class="ok">collected ${peso(sum(kb,'amount_paid'))}</small></span></div>
        ${mb?`<div class="list-item"><small class="muted">Main ${KIND[k].name.toLowerCase()} bill ${num(mb.total_kwh)} ${KIND[k].unit} · ${peso(mb.total_amount)} · ${peso(mb.rate)}/${KIND[k].unit}<br>Common areas / losses (not charged): ${num(mb.total_kwh-used)} ${KIND[k].unit} · ${peso(mb.total_amount-billed)}</small>
          ${edit?`<button class="btn sm ghost" onclick="mainBillForm('${k}','${BF.month}')" aria-label="Edit main bill">✏️</button>`:''}</div>`:''}`;
    }).join('');
    summary = `<div class="card"><h3>📋 ${monthName(BF.month)}</h3>${rows||'<p class="muted">No bills.</p>'}
      <div class="row gap wrapf" style="margin-top:10px"><button class="btn sm" onclick="printSlips(billsList)">🖨 Print these slips</button></div></div>`;
  }
  const metered=meterKinds().filter(k=>(k==='electric'?S.landlord.rate_mode:S.landlord.water_rate_mode)==='main_bill');
  return `<div class="card">
      ${enabledKinds().length>1?`<div class="chips" style="margin-bottom:10px"><button class="chip ${BF.kind==='all'?'on':''}" onclick="BF.kind='all';render()">All</button>
        ${enabledKinds().map(k=>`<button class="chip ${BF.kind===k?'on':''}" onclick="BF.kind='${k}';render()">${KIND[k].icon} ${KIND[k].name}</button>`).join('')}</div>`:''}
      <div class="two">
        <select aria-label="Unit" onchange="BF.unit=this.value;render()"><option value="all">All units</option>
          ${S.units.map(u=>`<option value="${u.id}" ${String(u.id)===BF.unit?'selected':''}>${esc(u.name)}</option>`).join('')}</select>
        <select aria-label="Month" onchange="BF.month=this.value;render()"><option value="all">All months</option>
          ${months.map(m=>`<option value="${m}" ${m===BF.month?'selected':''}>${monthName(m)}</option>`).join('')}</select></div>
      <div class="chips" style="margin-top:10px">${[['all','All'],['unpaid','Unpaid'],['overdue','Overdue'],['paid','Paid']].map(([k,l])=>`<button class="chip ${BF.status===k?'on':''}" onclick="BF.status='${k}';render()">${l}</button>`).join('')}</div>
      <p style="margin:.7rem 0 0">Balance: <b class="${balanceOf(list)>0?'bad':'ok'}">${peso(balanceOf(list))}</b> · ${list.length} bill(s)</p>
      ${edit?`<div class="row gap wrapf" style="margin-top:10px">
        ${(kindOn('rent')||kindOn('water'))?'<button class="btn sm" onclick="genForm()">📅 Create monthly bills</button>':''}
        ${metered.map(k=>`<button class="btn sm ghost" onclick="mainBillForm('${k}','${(BF.month!=='all'?BF.month:thisMonth()+'-01')}')">🧾 Main ${KIND[k].name.toLowerCase()} bill</button>`).join('')}
        ${BF.unit!=='all'?`<button class="btn sm ghost" onclick="showStatement(${+BF.unit})">🧾 Statement</button>`:''}</div>`:''}</div>
    ${summary}
    ${BF.unit!=='all'?['electric','water'].filter(kindOn).map(k=>chart(list,k)).join(''):''}
    ${list.map(b=>billCard(b,true)).join('') || '<div class="card muted">No bills here.</div>'}`;
}

function recordPayment(id){
  if(!guard()) return;
  const b=S.bills.find(x=>x.id===id), u=unitOf(b.unit_id);
  openModal(`<h3>💵 Record payment</h3><p class="muted" style="margin:0 0 10px">${KIND[b.kind].icon} ${KIND[b.kind].name} · ${esc(u?.name||'')} · ${billPeriod(b)}</p>
    <div class="stats"><div><small>Amount</small><b>${peso(b.amount)}</b></div><div><small>Paid</small><b class="ok">${peso(b.amount_paid)}</b></div><div><small>Balance</small><b class="bad">${peso(b.balance)}</b></div></div>
    <form id="payBillF" class="form">
      <div class="two"><label>Amount received (₱)<input type="number" name="amt" step="0.01" min="0.01" inputmode="decimal" required value="${Number(b.balance).toFixed(2)}"></label>
        <label>Date paid<input type="date" name="on" required value="${today()}"></label></div>
      <div class="two"><label>Method<select name="method">${['Cash','Bank transfer','GCash','Maya','Other'].map(m=>`<option>${m}</option>`).join('')}</select></label>
        <label>Note (optional)<input name="notes" placeholder="e.g. OR #123"></label></div>
      <small class="muted">For a partial payment, change the amount. The rest stays as balance.</small>
      <button class="btn ok" id="payBillBtn">Save payment</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('payBillF').onsubmit = async e=>{
    e.preventDefault(); const f=e.target, amt=+f.amt.value;
    if(amt > Number(b.balance)+0.001 && !confirm(`${peso(amt)} is more than the balance of ${peso(b.balance)}. Save anyway?`)) return;
    busy(document.getElementById('payBillBtn'),true,'Saving…');
    const { error } = await sb.from('bill_payments').insert({ bill_id:id, amount:amt, paid_on:f.on.value, method:f.method.value, notes:f.notes.value.trim()||null });
    if(error){ busy(document.getElementById('payBillBtn'),false,'Save payment'); return toast(error.message,'bad'); }
    closeModal(); toast(amt>=Number(b.balance)-0.001?'Paid in full ✓':'Partial payment saved ✓'); await loadLandlord(); render();
  };
}
async function delPayment(pid){
  if(!guard()) return;
  const p=S.billPays.find(x=>x.id===pid);
  if(!confirm(`Remove the ${peso(p.amount)} payment of ${dateLabel(p.paid_on)}?`)) return;
  const { error } = await sb.from('bill_payments').delete().eq('id',pid);
  if(error) return toast(error.message,'bad');
  toast('Payment removed'); await loadLandlord(); render();
}
function editBill(id){
  if(!guard()) return;
  const b=S.bills.find(x=>x.id===id);
  if(b.current_reading!==null){ editing=b; readKind=b.kind; tab='add'; render(); window.scrollTo(0,0); return; }
  openModal(`<h3>✏️ ${KIND[b.kind].name} · ${esc(unitOf(b.unit_id)?.name||'')}</h3><p class="muted" style="margin-top:0">${billPeriod(b)}</p>
    <form id="ebF" class="form">
      <div class="two"><label>Amount (₱)<input type="number" name="amt" step="0.01" min="0" inputmode="decimal" required value="${b.base_amount}"></label>
        <label>Due date<input type="date" name="due" required value="${b.due_date||''}"></label></div>
      <label>Notes (optional)<input name="notes" value="${esc(b.notes||'')}"></label>
      <button class="btn">💾 Save</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('ebF').onsubmit = async e=>{
    e.preventDefault(); const f=e.target;
    const { error } = await sb.from('bills').update({ base_amount:+f.amt.value, due_date:f.due.value, notes:f.notes.value.trim()||null }).eq('id',id);
    if(error) return toast(cleanErr(error.message),'bad');
    closeModal(); toast('Bill updated ✓'); await loadLandlord(); render();
  };
}
async function delBill(id){
  if(!guard()) return;
  const b=S.bills.find(x=>x.id===id), n=paysOf(id).length;
  if(!confirm(`Delete the ${KIND[b.kind].name.toLowerCase()} bill (${billPeriod(b)}) of ${unitOf(b.unit_id)?.name||'this unit'}?${n?`\n\nIts ${n} payment record(s) will also be deleted.`:''}`)) return;
  const { error } = await sb.from('bills').delete().eq('id',id);
  if(error) return toast(error.message,'bad');
  toast('Deleted'); await loadLandlord(); render();
}

/* ---------- UNITS + TENANT LOGINS ---------- */
function unitSummary(u){
  const L=S.landlord, out=[];
  if(kindOn('rent')) out.push(`🏠 Rent ${Number(u.rent_amount)>0?`${peso(u.rent_amount)} · due day ${u.rent_due_day||L.rent_due_day}`:'<span class="muted">not set</span>'}`);
  if(kindOn('electric')) out.push(`⚡ ${u.has_electric?'Submeter'+(u.meter_no?' '+esc(u.meter_no):''):'<span class="muted">No electricity bill</span>'}`);
  if(kindOn('water')) out.push(`💧 ${u.water_mode==='metered'?'Metered'+(u.water_meter_no?' '+esc(u.water_meter_no):''):u.water_mode==='fixed'?'Fixed '+peso(u.water_fixed_amount)+'/month':'<span class="muted">Included / none</span>'}`);
  return out.map(x=>`<div class="unitline"><span>${x}</span></div>`).join('');
}
function viewUnits(){
  const pl=planOf(S.landlord.plan), used=S.units.length, full=used>=pl.unit_limit, edit=landlordCanEdit();
  const unassigned=S.tenants.filter(t=>!t.unit_id);
  return `<div class="card"><div class="row between gap"><div><h3>🚪 Units</h3><small class="muted">${used} of ${pl.unit_limit} on the ${esc(pl.name)} plan</small></div>
      ${edit?(full?`<button class="btn sm" onclick="setTab('plan')">⬆️ Upgrade</button>`:`<button class="btn sm" onclick="unitForm()">➕ Add unit</button>`):''}</div>
      <div class="progress ${full?'full':''}"><i style="width:${Math.min(100,used/pl.unit_limit*100)}%"></i></div>
      ${full&&edit?`<small class="muted">Unit limit reached. Upgrade to add more units.</small>`:''}</div>
    ${S.units.map(u=>{
      const ts=S.tenants.filter(t=>t.unit_id===u.id);
      return `<div class="card"><div class="row between gap"><div class="grow"><h3>🚪 ${esc(u.name)}</h3>
          <small class="muted">${esc(u.tenant_name||'No tenant name')}</small></div>
          ${edit?`<div class="row gap"><button class="btn sm ghost" onclick="unitForm(${u.id})" aria-label="Edit unit">✏️</button><button class="btn sm danger" onclick="delUnit(${u.id})" aria-label="Delete unit">🗑</button></div>`:''}</div>
        <div style="margin-top:8px">${unitSummary(u)}</div>
        <div style="margin-top:10px"><small class="muted">📱 Tenant logins (view only)</small>
          ${ts.map(t=>`<div class="list-item"><div><b>${esc(t.full_name||t.username)}</b><br><small class="muted">@${esc(t.username)}</small></div>
            ${edit?`<div class="row gap"><button class="btn sm ghost" onclick="moveTenant('${t.id}')" aria-label="Move tenant">↔️</button><button class="btn sm danger" onclick="removeTenant('${t.id}')" aria-label="Remove tenant">✖</button></div>`:''}</div>`).join('')
            || '<p class="muted" style="margin:6px 0"><small>None yet.</small></p>'}
          ${edit?`<button class="btn sm ghost" onclick="tenantForm(${u.id})">➕ Create tenant login</button>`:''}</div></div>`;
    }).join('') || '<div class="card muted">No units yet. Tap ➕ Add unit.</div>'}
    ${unassigned.length?`<div class="card"><h3>👤 Tenant logins without a unit</h3>${unassigned.map(t=>`<div class="list-item"><div><b>${esc(t.full_name||t.username)}</b><br><small class="muted">@${esc(t.username)}</small></div>
      ${edit?`<div class="row gap"><button class="btn sm" onclick="moveTenant('${t.id}')">Assign</button><button class="btn sm danger" onclick="removeTenant('${t.id}')">✖</button></div>`:''}</div>`).join('')}</div>`:''}`;
}

function unitForm(id){
  if(!guard()) return;
  const u = id ? unitOf(id) : { has_electric:true, water_mode: kindOn('water')?'metered':'none' }, L=S.landlord;
  openModal(`<h3>${id?'✏️ Edit unit':'➕ Add unit'}</h3>
    <form id="unitF" class="form">
      <label>Unit name<input name="name" required value="${esc(u.name||'')}" placeholder="e.g. Room 1, Unit B, Stall 3"></label>
      <label>Tenant name (printed on slips)<input name="tenant_name" value="${esc(u.tenant_name||'')}"></label>
      ${kindOn('rent')?`<fieldset><legend>🏠 Rent</legend><div class="two">
        <label>Monthly rent (₱)<input type="number" name="rent_amount" step="0.01" min="0" inputmode="decimal" value="${u.rent_amount||''}" placeholder="0 = no rent bill"></label>
        <label>Due day of month<input type="number" name="rent_due_day" min="1" max="31" inputmode="numeric" value="${u.rent_due_day||''}" placeholder="Default: ${L.rent_due_day}"></label></div></fieldset>`:''}
      ${kindOn('electric')?`<fieldset><legend>⚡ Electricity</legend>
        <label class="check"><input type="checkbox" name="has_electric" ${u.has_electric!==false?'checked':''}> This unit has its own submeter</label>
        <label>Submeter no. (optional)<input name="meter_no" value="${esc(u.meter_no||'')}"></label></fieldset>`:''}
      ${kindOn('water')?`<fieldset><legend>💧 Water</legend>
        <label>Water billing<select name="water_mode">
          <option value="metered" ${u.water_mode==='metered'?'selected':''}>Metered (reading × rate)</option>
          <option value="fixed" ${u.water_mode==='fixed'?'selected':''}>Fixed amount per month</option>
          <option value="none" ${u.water_mode==='none'?'selected':''}>None / included in rent</option></select></label>
        <label id="wFixed">Fixed water per month (₱)<input type="number" name="water_fixed_amount" step="0.01" min="0" inputmode="decimal" value="${u.water_fixed_amount||''}"></label>
        <label id="wMeter">Water meter no. (optional)<input name="water_meter_no" value="${esc(u.water_meter_no||'')}"></label></fieldset>`:''}
      <button class="btn">💾 Save</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  const f=document.getElementById('unitF');
  if(f.water_mode){ const sync=()=>{ document.getElementById('wFixed').classList.toggle('hidden',f.water_mode.value!=='fixed'); document.getElementById('wMeter').classList.toggle('hidden',f.water_mode.value!=='metered'); };
    f.water_mode.onchange=sync; sync(); }
  f.onsubmit = async e=>{
    e.preventDefault();
    const payload={ name:f.name.value.trim(), tenant_name:f.tenant_name.value.trim()||null };
    if(f.rent_amount){ payload.rent_amount=+f.rent_amount.value||0; payload.rent_due_day=f.rent_due_day.value?+f.rent_due_day.value:null; }
    if(f.has_electric){ payload.has_electric=f.has_electric.checked; payload.meter_no=f.meter_no.value.trim()||null; }
    if(f.water_mode){ payload.water_mode=f.water_mode.value; payload.water_fixed_amount=+f.water_fixed_amount.value||0; payload.water_meter_no=f.water_meter_no.value.trim()||null; }
    if(payload.rent_due_day && (payload.rent_due_day<1||payload.rent_due_day>31)) return toast('Due day must be 1 to 31.','bad');
    const { error } = id ? await sb.from('units').update(payload).eq('id',id) : await sb.from('units').insert({ ...payload, landlord_id:S.landlord.id });
    if(error) return toast(cleanErr(error.message),'bad');
    closeModal(); toast('Unit saved ✓'); await loadLandlord(); render();
  };
}
async function delUnit(id){
  if(!guard()) return;
  const u=unitOf(id), n=S.bills.filter(b=>b.unit_id===id).length;
  if(!confirm(`Delete "${u.name}"?${n?`\n\nThis also deletes its ${n} bill(s) and payments!`:''}`)) return;
  const { error } = await sb.from('units').delete().eq('id',id);
  if(error) return toast(error.message,'bad');
  toast('Unit deleted'); await loadLandlord(); render();
}

function tenantForm(unitId){
  if(!guard()) return;
  const u=unitOf(unitId);
  openModal(`<h3>📱 Tenant login · ${esc(u.name)}</h3>
    <p class="muted"><small>The tenant can only VIEW the bills of this unit. Give them the username and password.</small></p>
    <form id="tenF" class="form">
      <label>Tenant full name<input name="full_name" required value="${esc(u.tenant_name||'')}"></label>
      <div class="two"><label>Username<input name="username" required autocapitalize="none" placeholder="e.g. room1-juan"></label>
        <label>Password<input name="password" type="text" minlength="6" required></label></div>
      <button class="btn" id="tenBtn">Create login</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('tenF').onsubmit = async e=>{
    e.preventDefault();
    const f=e.target, username=f.username.value.trim().toLowerCase(), full_name=f.full_name.value.trim(), btn=document.getElementById('tenBtn');
    if(!usernameOk(username)) return toast('Username: 3–20 letters, numbers, dot, dash or underscore. No spaces.','bad');
    busy(btn,true,'Creating…');
    const { data:free } = await sb.rpc('username_available',{ u:username });
    if(free===false){ busy(btn,false,'Create login'); return toast('That username is already taken.','bad'); }
    const { data, error } = await tempClient().auth.signUp({ email:toEmail(username), password:f.password.value,
      options:{ data:{ signup_type:'tenant', username, full_name } } });
    if(error || !data.user){ busy(btn,false,'Create login'); return toast(signUpError(error),'bad'); }
    const link = await sb.rpc('link_tenant',{ p_user:data.user.id, p_unit:unitId });
    if(link.error){ busy(btn,false,'Create login'); return toast(link.error.message,'bad'); }
    const pw=f.password.value;
    await loadLandlord(); render();
    openModal(`<h3>✅ Tenant login created</h3>
      <div class="slip"><div class="slip-head">${esc(APP_NAME)}<br><small>${esc(S.landlord.business_name)}</small></div>
        <div class="slip-row"><span>Unit</span><span>${esc(u.name)}</span></div>
        <div class="slip-row"><span>Website</span><span>${esc(location.origin+location.pathname)}</span></div>
        <div class="slip-row"><span>Username</span><span><b>${esc(username)}</b></span></div>
        <div class="slip-row"><span>Password</span><span><b>${esc(pw)}</b></span></div>
        <div class="slip-foot">Log in to see your bills and due dates. You can change your password in the ☰ menu.</div></div>
      <small class="muted">Screenshot this and send it to your tenant.</small>
      <button class="btn ghost" onclick="closeModal()">Done</button>`);
  };
}
function moveTenant(pid){
  if(!guard()) return;
  const t=S.tenants.find(x=>x.id===pid);
  openModal(`<h3>↔️ ${esc(t.full_name||t.username)}</h3><form id="mvF" class="form">
      <label>Unit<select name="unit">${S.units.map(u=>`<option value="${u.id}" ${u.id===t.unit_id?'selected':''}>${esc(u.name)}</option>`).join('')}</select></label>
      <button class="btn">Save</button></form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('mvF').onsubmit = async e=>{
    e.preventDefault();
    const { error } = await sb.rpc('link_tenant',{ p_user:pid, p_unit:+e.target.unit.value });
    if(error) return toast(error.message,'bad');
    closeModal(); toast('Tenant moved ✓'); await loadLandlord(); render();
  };
}
async function removeTenant(pid){
  if(!guard()) return;
  const t=S.tenants.find(x=>x.id===pid);
  if(!confirm(`Remove the login "${t.username}" from your account? They will no longer see any bills.`)) return;
  const { error } = await sb.rpc('remove_tenant',{ p_user:pid });
  if(error) return toast(error.message,'bad');
  toast('Tenant login removed'); await loadLandlord(); render();
}

/* ---------- PLAN + BANK TRANSFER PAYMENT ---------- */
function viewPlan(){
  const L=S.landlord, cur=planOf(L.plan), d=daysLeft(L.expires_at), pend=S.payments.find(p=>p.status==='pending');
  const status = L.is_disabled ? '<span class="badge bad">SUSPENDED</span>'
    : L.plan==='free' ? '<span class="badge ok">ACTIVE · FREE</span>'
    : landlordActive() ? `<span class="badge ok">ACTIVE · ${d} DAY${d===1?'':'S'} LEFT</span>` : '<span class="badge bad">EXPIRED</span>';
  return `<div class="card"><div class="row between gap wrapf"><div><small class="muted">Current plan</small><h2>${esc(cur.name)} ${L.plan!=='free'?`<small class="muted">(${L.billing_cycle})</small>`:''}</h2></div>${status}</div>
      ${L.plan!=='free'&&L.expires_at?`<p class="muted" style="margin:4px 0">${landlordActive()?'Active until':'Expired on'} <b>${dateLabel(L.expires_at)}</b></p>`:''}
      <small class="muted">Units used: ${S.units.length} of ${cur.unit_limit}</small>
      <div class="progress"><i style="width:${Math.min(100,S.units.length/cur.unit_limit*100)}%"></i></div></div>
    <div style="text-align:center"><div class="cycle">
      <button class="${planCycle==='monthly'?'on':''}" onclick="planCycle='monthly';render()">Monthly</button>
      <button class="${planCycle==='yearly'?'on':''}" onclick="planCycle='yearly';render()">Yearly · 2 months free</button></div></div>
    <div class="plans">${S.plans.map(p=>{
      const isCur=p.code===L.plan, paid=Number(p.price_monthly)>0, tooSmall=S.units.length>p.unit_limit;
      return `<div class="plan ${isCur?'current':''} ${p.code==='basic'?'pop':''}"><div class="row between"><h3>${esc(p.name)}</h3>${isCur?'<span class="badge volt">CURRENT</span>':''}</div>
        ${priceBlockQ(p,planCycle)}${planFeatures(p)}
        ${paid ? `<button class="btn ${isCur?'':'ghost'}" ${pend||tooSmall?'disabled':''} onclick="payForm('${p.code}','${planCycle}')">${
            pend?'Payment pending' : tooSmall?`Too many units (${S.units.length})` : isCur?'Renew':(planOf(L.plan).unit_limit<p.unit_limit?'Upgrade':'Switch')}</button>` : ''}
      </div>`;}).join('')}</div>
    <p class="muted" style="text-align:center"><small>Renewing early adds the time to your current expiry date. When a plan expires, your data stays safe but editing is locked until you renew.</small></p>
    <div class="card"><h3>🧾 Payment history</h3>
      ${S.payments.map(p=>`<div class="list-item"><div><b>${esc(planOf(p.plan).name)} · ${p.billing_cycle}</b> · ${peso(p.amount)}${Number(p.discount_amount)>0?` <small class="ok">(🎁 −${peso(p.discount_amount)})</small>`:''}<br>
        <small class="muted">Ref ${esc(p.ref_no)} · ${dateLabel(p.created_at)}${p.admin_note?' · '+esc(p.admin_note):''}</small></div>
        <span class="badge ${p.status==='approved'?'ok':p.status==='rejected'?'bad':'volt'}">${p.status.toUpperCase()}</span></div>`).join('') || '<p class="muted">No payments yet.</p>'}</div>`;
}
function priceBlockQ(p, cycle){
  const q=quoteOf(p.code,cycle);
  if(!q || !(Number(q.discount)>0)) return priceBlock(p,cycle);
  return discPrice(q.base, q.final, cycle, discText(q).toUpperCase(),
    (q.discount_once===false?'While the promo lasts':!S.payments.some(p=>p.status==='approved')?'Your first payment':'Your next payment') + (q.discount_label?' · '+esc(q.discount_label):''));
}
function payForm(code, cycle){
  const p=planOf(code), q=quoteOf(code,cycle) || { base:(cycle==='yearly'?p.price_yearly:p.price_monthly), discount:0, final:(cycle==='yearly'?p.price_yearly:p.price_monthly) };
  const amount=Number(q.final), disc=Number(q.discount)>0, free=amount<=0;
  const breakdown = disc ? `<div class="card" style="margin:10px 0;padding:12px">
      <div class="list-item"><span class="muted">${esc(p.name)} ${cycle==='yearly'?'1 year':'1 month'}</span><span>${peso(q.base)}</span></div>
      <div class="list-item"><span class="ok">🎁 ${discText(q)}${q.discount_label?' · '+esc(q.discount_label):''}</span><span class="ok">− ${peso(q.discount)}</span></div>
      <div class="list-item"><b>To pay</b><b class="volt">${peso(amount)}</b></div></div>` : '';
  openModal(`<h3>💳 ${esc(p.name)} · ${cycle==='yearly'?'1 year':'1 month'}</h3>${breakdown}
    ${free ? `<p class="ok"><b>Nothing to pay. Your discount covers the whole amount.</b></p><p class="muted"><small>Submit to request activation. It will be approved by TundraHome.</small></p>` : `
    <ol class="muted" style="padding-left:18px;line-height:1.6"><li><b>Transfer exactly ${peso(amount)}</b> to this bank account:</li></ol>
    <div class="bankbox"><small>${esc(S.settings.bank_name||'Bank')}</small><br>
      <b>${esc(S.settings.bank_account_number||'—')}</b>
      <button type="button" class="btn sm ghost" style="margin-left:6px" onclick="navigator.clipboard&&navigator.clipboard.writeText('${esc(String(S.settings.bank_account_number||'').replace(/\s/g,''))}').then(()=>toast('Account number copied ✓'))">Copy</button><br>
      ${esc(S.settings.bank_account_name||'')}<br>
      <span style="font-size:1.3rem;font-weight:800">${peso(amount)}</span></div>
    <small class="muted">You can send from any bank app, GCash or Maya using InstaPay or PESONet.${S.settings.payment_note?'<br>'+esc(S.settings.payment_note):''}</small>
    <ol class="muted" start="2" style="padding-left:18px;line-height:1.6"><li>Copy the <b>Reference No.</b> from your transfer receipt.</li><li>Fill in below and submit. Your plan is activated after the payment is checked.</li></ol>`}
    <form id="payF" class="form">
      ${free?'':`<label>Transfer reference no.<input name="ref" required autocapitalize="characters" placeholder="from your receipt"></label>`}
      <div class="two"><label>Sender name<input name="sender" value="${esc(me.full_name||'')}"></label>
        <label>${free?'Note (optional)':'Sent from (bank / e-wallet)'}<input name="num" placeholder="${free?'':'e.g. BDO, GCash, Maya'}"></label></div>
      <button class="btn" id="payBtn">${free?'Request activation':'Submit payment'}</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('payF').onsubmit = async e=>{
    e.preventDefault();
    const f=e.target, btn=document.getElementById('payBtn'); busy(btn,true,'Sending…');
    const { error } = await sb.rpc('submit_payment',{ p_plan:code, p_cycle:cycle, p_ref:f.ref?f.ref.value:'', p_sender:f.sender.value, p_number:f.num.value });
    if(error){ busy(btn,false,'Submit'); return toast(error.message,'bad'); }
    closeModal(); toast(free?'Sent ✓ Your plan will be activated soon.':'Payment sent ✓ You will be notified once it is approved.'); await loadLandlord(); render();
  };
}

/* ---------- SETTINGS ---------- */
function rateBlock(kind){
  const L=S.landlord, K=KIND[kind], mode=kind==='electric'?L.rate_mode:L.water_rate_mode, rate=kind==='electric'?L.fixed_rate:L.water_fixed_rate;
  const due=kind==='electric'?L.electric_due_days:L.water_due_days, p=kind==='electric'?'e':'w';
  return `<fieldset><legend>${K.icon} ${K.name}${kind==='water'?' (metered units)':''}</legend>
    <div class="choice">
      <label><input type="radio" name="${p}_mode" value="fixed" ${mode==='fixed'?'checked':''}><div><b>Fixed rate</b><br><small class="muted">One ₱ per ${K.unit} for all units.</small></div></label>
      <label><input type="radio" name="${p}_mode" value="main_bill" ${mode==='main_bill'?'checked':''}><div><b>Rate from the main bill (fair pass-through)</b><br>
        <small class="muted">Each month you enter your ${kind==='electric'?'power company':'water district'} bill. Rate = total amount ÷ total ${K.unit}. No markup, and it's shown on every slip.</small></div></label>
    </div>
    <div class="two"><label id="${p}_fixedBox">Fixed rate (₱ per ${K.unit})<input type="number" step="0.0001" min="0" inputmode="decimal" name="${p}_rate" value="${rate}"></label>
      <label>Due (days after reading)<input type="number" min="0" max="60" inputmode="numeric" name="${p}_due" value="${due}"></label></div>
  </fieldset>`;
}
function viewLSettings(){
  const L=S.landlord, edit=landlordCanEdit();
  return `<div id="notifBox"></div>
  <div class="card"><h3>🧾 What do you bill your tenants for?</h3>
    <form id="featForm" class="form">
      <label class="toggle"><span>⚡ Electricity</span><input type="checkbox" name="en_e" ${L.enable_electric?'checked':''}></label>
      <label class="toggle"><span>💧 Water</span><input type="checkbox" name="en_w" ${L.enable_water?'checked':''}></label>
      <label class="toggle"><span>🏠 Rent</span><input type="checkbox" name="en_r" ${L.enable_rent?'checked':''}></label>
      <small class="muted">Turned off = hidden for you and your tenants. Past bills are kept and come back if you turn it on again.</small>
      <button class="btn" ${edit?'':'disabled'}>Save</button>
    </form></div>
  ${(L.enable_electric||L.enable_water||L.enable_rent)?`<div class="card"><h3>💡 Rates &amp; due dates</h3>
    <form id="rateForm" class="form">
      ${L.enable_electric?rateBlock('electric'):''}
      ${L.enable_water?rateBlock('water')+'<small class="muted">Fixed-amount water is set per unit in 🚪 Units.</small>':''}
      ${L.enable_rent?`<fieldset><legend>🏠 Rent</legend><label>Default due day of the month<input type="number" min="1" max="31" inputmode="numeric" name="r_due" value="${L.rent_due_day}"></label>
        <small class="muted">Each unit can have its own due day and amount in 🚪 Units. Day 29–31 moves to the last day in short months.</small></fieldset>`:''}
      <small class="muted">Changes only affect NEW bills. Saved bills keep their rate and due date.</small>
      <button class="btn" ${edit?'':'disabled'}>Save rates &amp; due dates</button>
    </form></div>`:''}
  <div class="card"><h3>🏠 Business details</h3>
    <form id="bizForm" class="form">
      <label>Business / property name<input name="business_name" required value="${esc(L.business_name)}"></label>
      <label>Contact number (shown on slips)<input name="contact_phone" inputmode="tel" value="${esc(L.contact_phone||'')}"></label>
      <label>Address (optional)<input name="address" value="${esc(L.address||'')}"></label>
      <button class="btn">Save details</button>
    </form></div>
  <div class="card"><h3>👤 My profile</h3>
    <form id="profForm" class="form">
      <div class="two"><label>Full name<input name="full_name" value="${esc(me.full_name||'')}"></label>
        <label>Mobile<input name="phone" inputmode="tel" value="${esc(me.phone||'')}"></label></div>
      <button class="btn ghost">Save profile</button>
    </form></div>`;
}
function bindLSettings(){
  notifCard('Get a notification when your payment is approved or your plan is ending.');
  const L=S.landlord;
  document.getElementById('featForm').onsubmit = async e=>{
    e.preventDefault(); if(!guard()) return; const f=e.target;
    if(!f.en_e.checked && !f.en_w.checked && !f.en_r.checked) return toast('Keep at least one turned on.','bad');
    const { error } = await sb.from('landlords').update({ enable_electric:f.en_e.checked, enable_water:f.en_w.checked, enable_rent:f.en_r.checked }).eq('id',L.id);
    if(error) return toast(error.message,'bad');
    toast('Saved ✓'); await loadLandlord(); render();
  };
  const rf=document.getElementById('rateForm');
  if(rf){
    ['e','w'].forEach(p=>{ if(!rf[p+'_mode']) return; const box=document.getElementById(p+'_fixedBox');
      const sync=()=>box.classList.toggle('hidden', rf[p+'_mode'].value!=='fixed');
      rf.querySelectorAll(`input[name=${p}_mode]`).forEach(i=>i.onchange=sync); sync(); });
    rf.onsubmit = async e=>{
      e.preventDefault(); if(!guard()) return;
      const upd={};
      if(rf.e_mode){ upd.rate_mode=rf.e_mode.value; upd.fixed_rate=+rf.e_rate.value||0; upd.electric_due_days=+rf.e_due.value||0; }
      if(rf.w_mode){ upd.water_rate_mode=rf.w_mode.value; upd.water_fixed_rate=+rf.w_rate.value||0; upd.water_due_days=+rf.w_due.value||0; }
      if(rf.r_due){ const d=+rf.r_due.value; if(d<1||d>31) return toast('Due day must be 1 to 31.','bad'); upd.rent_due_day=d; }
      const { error } = await sb.from('landlords').update(upd).eq('id',L.id);
      if(error) return toast(error.message,'bad');
      toast('Saved ✓'); await loadLandlord(); render();
    };
  }
  document.getElementById('bizForm').onsubmit = async e=>{
    e.preventDefault(); const f=e.target;
    const { error } = await sb.from('landlords').update({ business_name:f.business_name.value.trim(), contact_phone:f.contact_phone.value.trim()||null, address:f.address.value.trim()||null }).eq('id',L.id);
    if(error) return toast(error.message,'bad');
    toast('Details saved ✓'); await loadLandlord(); render();
  };
  document.getElementById('profForm').onsubmit = saveProfile;
}
async function saveProfile(e){
  e.preventDefault(); const f=e.target;
  const { error } = await sb.from('profiles').update({ full_name:f.full_name.value.trim()||null, phone:f.phone.value.trim()||null }).eq('id',me.id);
  if(error) return toast(error.message,'bad');
  me.full_name=f.full_name.value.trim()||null; me.phone=f.phone.value.trim()||null; toast('Profile saved ✓');
}
