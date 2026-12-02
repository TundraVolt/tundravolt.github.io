/* =====================================================================
   TUNDRAVOLT SaaS — LANDLORD pages
   Home · Reading · Bills · Units (+ tenant logins) · Plan · Settings
   ===================================================================== */
let editing = null, preselectUnit = null, billsUnit = 'all', billsMonth = 'all', planCycle = 'monthly';

async function loadLandlord(){
  const { data:L, error } = await sb.from('landlords').select('*').eq('owner_id', me.id).maybeSingle();
  if(error) toast('Load error: '+error.message,'bad');
  S.landlord = L;
  if(!L) return;
  const [u,r,m,t,p] = await Promise.all([
    sb.from('units').select('*').eq('landlord_id',L.id).order('name'),
    sb.from('readings').select('*').eq('landlord_id',L.id).order('billing_month',{ascending:false}),
    sb.from('main_bills').select('*').eq('landlord_id',L.id).order('billing_month',{ascending:false}),
    sb.from('profiles').select('*').eq('landlord_id',L.id).eq('role','tenant').order('full_name'),
    sb.from('payments').select('*').eq('landlord_id',L.id).order('created_at',{ascending:false})
  ]);
  const err=[u,r,m,t,p].find(x=>x.error); if(err) toast('Load error: '+err.error.message,'bad');
  S.units=u.data||[]; S.readings=r.data||[]; S.mainBills=m.data||[]; S.tenants=t.data||[]; S.payments=p.data||[];
  // natural sort: Room 2 before Room 10
  S.units.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
}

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
  else if(!landlordActive()) html+=`<div class="banner lock"><div><b>🔒 Subscription expired${L.expires_at?' on '+dateLabel(L.expires_at):''}</b><br><small>View only. Renew your ${esc(pl.name)} plan to add readings and edit.</small></div>
    ${tab!=='plan'?'<button class="btn sm" onclick="setTab(\'plan\')">Renew</button>':''}</div>`;
  else if(L.plan!=='free' && d!==null && d<=7) html+=`<div class="banner warn"><div><b>⏰ ${esc(pl.name)} plan ends in ${d} day${d===1?'':'s'}</b><br><small>${dateLabel(L.expires_at)}</small></div>
    ${tab!=='plan'?'<button class="btn sm" onclick="setTab(\'plan\')">Renew</button>':''}</div>`;
  if(pend) html+=`<div class="banner info"><div><b>⏳ Payment waiting for approval</b><br><small>${esc(planOf(pend.plan).name)} ${pend.billing_cycle} · ${peso(pend.amount)} · Ref ${esc(pend.ref_no)}</small></div></div>`;
  return html;
}

function renderLandlord(){
  if(!S.landlord){
    app.innerHTML = shell(`<div class="card"><h3>Account problem</h3><p class="muted">No landlord account found for this login. Contact ${esc(SUPPORT_CONTACT)}.</p></div>`, me.username);
    return;
  }
  const views = { home:viewLHome, add:viewAdd, bills:viewBills, units:viewUnits, plan:viewPlan, settings:viewLSettings };
  const nav = [['home','🏠','Home'],['add','➕','Reading','startAdd(null)'],['bills','📜','Bills'],['units','🏢','Units'],['plan','💳','Plan'],['settings','⚙️','Settings']];
  app.innerHTML = shell(subBanner() + (views[tab]||viewLHome)(), S.landlord.business_name, nav);
  if(tab==='add') bindAdd();
  if(tab==='settings') bindLSettings();
}

/* ---------- HOME ---------- */
function viewLHome(){
  const L=S.landlord, pl=planOf(L.plan), used=S.units.length;
  const latestMonth = S.readings[0]?.billing_month;
  const monthRs = latestMonth ? S.readings.filter(r=>r.billing_month===latestMonth) : [];
  const rateTxt = L.rate_mode==='main_bill'
    ? (mainBillOf(latestMonth||'')?`${peso(mainBillOf(latestMonth).rate)}<span> /kWh · main bill</span>`:`<span style="font-size:1rem">Rate from main bill</span>`)
    : `${peso(L.fixed_rate)}<span> /kWh</span>`;
  const cards = S.units.map(u=>{
    const rs=S.readings.filter(r=>r.unit_id===u.id), last=rs[0], unpaid=unpaidOf(rs);
    return `<div class="card">
      <div class="row between gap"><div class="grow"><h3>🚪 ${esc(u.name)}</h3><small class="muted">${esc(u.tenant_name||'No tenant name')}${u.meter_no?' · Meter '+esc(u.meter_no):''}</small></div>${last?badge(last):''}</div>
      ${last?`<div class="stats"><div><small>Last reading</small><b>${num(last.current_reading)}</b></div>
        <div><small>${shortMonth(last.billing_month)} bill</small><b>${peso(last.amount)}</b></div>
        <div><small>Unpaid</small><b class="${unpaid>0?'bad':'ok'}">${peso(unpaid)}</b></div></div>`:`<p class="muted">No readings yet.</p>`}
      <div class="row gap wrapf">${landlordCanEdit()?`<button class="btn sm" onclick="startAdd(${u.id})">➕ Reading</button>`:''}
        <button class="btn sm ghost" onclick="billsUnit='${u.id}';billsMonth='all';setTab('bills')">📜 Bills</button>
        ${last?`<button class="btn sm ghost" onclick="showSlip(${last.id})">🧾 Slip</button>`:''}</div></div>`;
  }).join('');
  return `
    ${S.settings.announcement?`<div class="banner info"><div>📢 ${esc(S.settings.announcement)}</div></div>`:''}
    <div class="card hero">
      <div class="row between gap wrapf"><div><small class="muted">Rate per kWh</small><div class="big">${rateTxt}</div></div>
        <div style="text-align:right"><span class="badge volt">${esc(pl.name.toUpperCase())}</span><br>
          <small class="muted">${L.plan==='free'?'Free forever':(L.expires_at?'until '+dateLabel(L.expires_at):'')}</small></div></div>
      <small class="muted">Units: <b>${used}</b> of ${pl.unit_limit}</small>
      <div class="progress ${used>=pl.unit_limit?'full':''}"><i style="width:${Math.min(100,used/pl.unit_limit*100)}%"></i></div>
      <div class="stats">
        <div><small>Total unpaid</small><b class="${unpaidOf(S.readings)>0?'bad':'ok'}">${peso(unpaidOf(S.readings))}</b></div>
        <div><small>${latestMonth?shortMonth(latestMonth)+' billed':'Billed'}</small><b>${peso(sum(monthRs,'amount'))}</b></div>
        <div><small>${latestMonth?shortMonth(latestMonth)+' collected':'Collected'}</small><b class="ok">${peso(sum(monthRs.filter(r=>r.is_paid),'amount'))}</b></div>
      </div>
    </div>
    ${S.units.length ? `<div class="unit-grid">${cards}</div>` : `<div class="card"><h3>Welcome! 👋</h3>
      <ol class="muted"><li>Go to <b>⚙️ Settings</b> and choose your rate (fixed, or from the main bill).</li>
      <li>Go to <b>🏢 Units</b> and add your rooms/units.</li><li>Create a view-only login for each tenant (optional).</li>
      <li>Every month, add readings in <b>➕ Reading</b>.</li></ol>
      <div class="row gap wrapf"><button class="btn" onclick="setTab('settings')">⚙️ Settings</button><button class="btn ghost" onclick="setTab('units')">🏢 Add units</button></div></div>`}`;
}

/* ---------- ADD / EDIT READING ---------- */
function startAdd(uid){ if(!guard()) return; editing=null; preselectUnit=uid; setTab('add'); }
function editReading(id){ if(!guard()) return; editing=S.readings.find(r=>r.id===id); tab='add'; render(); window.scrollTo(0,0); }

function viewAdd(){
  if(!landlordCanEdit()) return `<div class="card"><h3>🔒 Editing is locked</h3><p class="muted">Renew your plan to add readings.</p><button class="btn" onclick="setTab('plan')">💳 Plan</button></div>`;
  if(!S.units.length) return `<div class="card"><p>Add a unit first.</p><button class="btn" onclick="setTab('units')">🏢 Units</button></div>`;
  const L=S.landlord, r=editing, sel=r ? r.unit_id : (preselectUnit || S.units[0].id), mbMode=L.rate_mode==='main_bill';
  return `<div id="mainBillBox"></div>
    <div class="card"><h2>${r?'✏️ Edit reading':'➕ New reading'}</h2>
    <form id="readForm" class="form">
      <label>Unit<select name="unit_id" ${r?'disabled':''}>${S.units.map(u=>`<option value="${u.id}" ${u.id===sel?'selected':''}>${esc(u.name)}${u.tenant_name?' — '+esc(u.tenant_name):''}</option>`).join('')}</select></label>
      <div class="two">
        <label>Billing month (end month)<input type="month" name="month" required value="${r?r.billing_month.slice(0,7):thisMonth()}"><small id="periodHint" class="volt"></small></label>
        <label>Date read<input type="date" name="reading_date" required value="${r?r.reading_date:today()}"></label>
      </div>
      <div class="two">
        <label>Previous reading <small id="prevHint"></small><input type="number" step="0.01" min="0" inputmode="decimal" name="previous_reading" required value="${r?r.previous_reading:''}"></label>
        <label>Current reading<input type="number" step="0.01" min="0" inputmode="decimal" name="current_reading" required value="${r?r.current_reading:''}"></label>
      </div>
      <label>Rate per kWh (₱) ${mbMode?'<small class="volt">from main bill</small>':''}
        <input type="number" step="0.0001" min="0" inputmode="decimal" name="rate" ${mbMode?'readonly':''} required value="${r?r.rate:(mbMode?'':L.fixed_rate)}"></label>
      <label>Notes (optional)<input name="notes" value="${esc(r?.notes||'')}" placeholder="e.g. meter replaced"></label>
      <div class="calc" id="calc"></div>
      <div class="row gap wrapf"><button class="btn big" type="submit" id="saveBtn">💾 Save</button>
        ${r?`<button type="button" class="btn ghost" onclick="editing=null;setTab('bills')">Cancel</button>`
           :`<button type="button" class="btn big ghost" id="saveNextBtn">💾 Save & next unit</button>`}</div>
    </form></div>`;
}

function bindAdd(){
  const f=document.getElementById('readForm'); if(!f) return;
  const L=S.landlord, mbMode=L.rate_mode==='main_bill';
  const calcEl=document.getElementById('calc'), hint=document.getElementById('prevHint');
  const calc=()=>{
    if(f.previous_reading.value===''||f.current_reading.value===''){ calcEl.innerHTML='<span class="muted">Type the readings to see the bill</span>'; return; }
    if(f.rate.value===''){ calcEl.innerHTML='<span class="bad">Enter the main bill for this month first (above).</span>'; return; }
    const k=(+f.current_reading.value)-(+f.previous_reading.value), rt=+f.rate.value;
    calcEl.innerHTML = k<0 ? '<span class="bad">⚠️ Current reading is lower than previous</span>' : `${num(k)} kWh × ${peso(rt)}<br><b>${peso(k*rt)}</b>`;
  };
  const mainBillCard=()=>{
    const box=document.getElementById('mainBillBox'); if(!box) return;
    if(!mbMode){ box.innerHTML=''; return; }
    const m=f.month.value+'-01', mb=mainBillOf(m);
    if(!editing || editing.rate_source==='main_bill') f.rate.value = mb ? mb.rate : '';
    box.innerHTML = mb
      ? `<div class="banner info"><div><b>🧾 Main bill · ${monthLabel(m,false)}</b><br><small>${peso(mb.total_amount)} ÷ ${num(mb.total_kwh)} kWh = <b>${peso(mb.rate)}/kWh</b></small></div>
         <button class="btn sm ghost" onclick="mainBillForm('${m}')">Edit</button></div>`
      : `<div class="banner warn"><div><b>🧾 No main bill for ${monthLabel(m,false)} yet</b><br><small>Enter your power company bill first. The rate per kWh comes from it.</small></div>
         <button class="btn sm" onclick="mainBillForm('${m}')">Enter</button></div>`;
  };
  const autoPrev=()=>{
    const ph=document.getElementById('periodHint'); if(ph) ph.textContent = f.month.value ? monthLabel(f.month.value+'-01') : '';
    mainBillCard();
    if(editing) return calc();
    const uid=+f.unit_id.value, m=f.month.value+'-01';
    const prev=S.readings.filter(r=>r.unit_id===uid && r.billing_month<m).sort((a,b)=>b.billing_month.localeCompare(a.billing_month))[0];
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
    const payload = { billing_month:f.month.value+'-01', reading_date:f.reading_date.value,
      previous_reading:+f.previous_reading.value, current_reading:+f.current_reading.value,
      rate:+f.rate.value||0, notes:f.notes.value.trim()||null };
    if(payload.current_reading < payload.previous_reading) return toast('Current reading must not be lower than previous.','bad');
    if(mbMode && !mainBillOf(payload.billing_month)) return toast('Enter the main bill for this month first.','bad');
    const btns=[document.getElementById('saveBtn'),document.getElementById('saveNextBtn')]; btns.forEach(b=>b&&(b.disabled=true));
    const unitId = editing ? editing.unit_id : +f.unit_id.value;
    const res = editing ? await sb.from('readings').update(payload).eq('id',editing.id)
                        : await sb.from('readings').insert({ ...payload, unit_id:unitId });
    btns.forEach(b=>b&&(b.disabled=false));
    if(res.error) return toast(res.error.code==='23505' ? 'This unit already has a reading for that month.' : cleanErr(res.error.message),'bad');
    toast(editing?'Reading updated ✓':'Reading saved ✓');
    await loadLandlord();
    if(next){
      const done=new Set(S.readings.filter(r=>r.billing_month===payload.billing_month).map(r=>r.unit_id));
      const nextUnit=S.units.find(u=>!done.has(u.id));
      if(!nextUnit){ toast('All units have a reading for this month ✓'); billsMonth=payload.billing_month; billsUnit='all'; return setTab('bills'); }
      const keepMonth=f.month.value, keepDate=f.reading_date.value;
      editing=null; preselectUnit=nextUnit.id; render();
      const nf=document.getElementById('readForm'); nf.month.value=keepMonth; nf.reading_date.value=keepDate; nf.month.onchange();
      nf.current_reading.focus();
      return;
    }
    billsUnit=String(unitId); billsMonth='all'; editing=null; setTab('bills');
  };
  f.onsubmit = e=>{ e.preventDefault(); save(false); };
  const nb=document.getElementById('saveNextBtn'); if(nb) nb.onclick=()=>save(true);
}

/* ---------- MAIN BILL (rate from main bill mode) ---------- */
function mainBillForm(month){
  if(!guard()) return;
  const mb=mainBillOf(month)||{};
  openModal(`<h3>🧾 Main bill · ${monthLabel(month,false)}</h3>
    <p class="muted"><small>Copy these from your power company bill for the main meter. Rate = total amount ÷ total kWh, so tenants pay exactly the same per kWh as you. No markup.</small></p>
    <form id="mbF" class="form">
      <label>Billing month<input type="month" name="month" value="${month.slice(0,7)}" required ${mb.id?'readonly':''}></label>
      <div class="two"><label>Total kWh (main meter)<input type="number" step="0.01" min="0.01" inputmode="decimal" name="kwh" required value="${mb.total_kwh??''}"></label>
        <label>Total amount (₱)<input type="number" step="0.01" min="0" inputmode="decimal" name="amt" required value="${mb.total_amount??''}"></label></div>
      <label>Notes (optional)<input name="notes" value="${esc(mb.notes||'')}"></label>
      <div class="calc" id="mbCalc"><span class="muted">Type the kWh and amount</span></div>
      <button class="btn">💾 Save main bill</button>
    </form>
    ${mb.id?`<button class="btn danger" onclick="delMainBill(${mb.id})">🗑 Delete main bill</button>`:''}
    <button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  const f=document.getElementById('mbF'), c=document.getElementById('mbCalc');
  const calc=()=>{ const k=+f.kwh.value, a=+f.amt.value; c.innerHTML = k>0 && f.amt.value!=='' ? `${peso(a)} ÷ ${num(k)} kWh<br><b>${peso(a/k)}/kWh</b>` : '<span class="muted">Type the kWh and amount</span>'; };
  f.oninput=calc; calc();
  f.onsubmit = async e=>{
    e.preventDefault();
    const payload={ landlord_id:S.landlord.id, billing_month:f.month.value+'-01', total_kwh:+f.kwh.value, total_amount:+f.amt.value, notes:f.notes.value.trim()||null };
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
  if(S.readings.some(r=>r.billing_month===mb.billing_month && r.rate_source==='main_bill'))
    return toast('Some readings use this main bill. Delete or edit those readings first.','bad');
  if(!confirm('Delete this main bill?')) return;
  const { error } = await sb.from('main_bills').delete().eq('id',id);
  if(error) return toast(error.message,'bad');
  closeModal(); toast('Deleted'); await loadLandlord(); render();
}

/* ---------- BILLS (history) ---------- */
function viewBills(){
  const months=[...new Set(S.readings.map(r=>r.billing_month).concat(S.mainBills.map(b=>b.billing_month)))].sort().reverse();
  const list=S.readings.filter(r=>(billsUnit==='all'||r.unit_id===+billsUnit)&&(billsMonth==='all'||r.billing_month===billsMonth));
  const L=S.landlord;
  let summary='';
  if(billsMonth!=='all' && billsUnit==='all'){
    const mb=mainBillOf(billsMonth), billedKwh=sum(list,'kwh'), billed=sum(list,'amount');
    summary = `<div class="card"><h3>📋 ${monthLabel(billsMonth)}</h3>
      <div class="stats four"><div><small>Units billed</small><b>${list.length} / ${S.units.length}</b></div>
        <div><small>Submeter kWh</small><b>${num(billedKwh)}</b></div><div><small>Billed</small><b>${peso(billed)}</b></div>
        <div><small>Collected</small><b class="ok">${peso(sum(list.filter(r=>r.is_paid),'amount'))}</b></div></div>
      ${mb?`<div class="list-item"><span class="muted">Main bill</span><b>${num(mb.total_kwh)} kWh · ${peso(mb.total_amount)} · ${peso(mb.rate)}/kWh</b></div>
        <div class="list-item"><span class="muted">Common areas / losses (not charged to tenants)</span><b>${num(mb.total_kwh-billedKwh)} kWh · ${peso(mb.total_amount-billed)}</b></div>
        ${landlordCanEdit()?`<button class="btn sm ghost" style="margin-top:8px" onclick="mainBillForm('${billsMonth}')">✏️ Edit main bill</button>`:''}`
      : (L.rate_mode==='main_bill' && landlordCanEdit() ? `<button class="btn sm" onclick="mainBillForm('${billsMonth}')">🧾 Enter main bill</button>`:'')}
      <div class="row gap wrapf" style="margin-top:10px"><button class="btn sm" onclick="printSlips(S.readings.filter(r=>r.billing_month==='${billsMonth}'))">🖨 Print all slips</button></div></div>`;
  }
  return `<div class="card"><div class="two">
      <select onchange="billsUnit=this.value;render()"><option value="all">All units</option>
        ${S.units.map(u=>`<option value="${u.id}" ${String(u.id)===billsUnit?'selected':''}>${esc(u.name)}</option>`).join('')}</select>
      <select onchange="billsMonth=this.value;render()"><option value="all">All months</option>
        ${months.map(m=>`<option value="${m}" ${m===billsMonth?'selected':''}>${monthLabel(m,false)}</option>`).join('')}</select></div>
      <p style="margin:.7rem 0 0">Unpaid: <b class="${unpaidOf(list)>0?'bad':'ok'}">${peso(unpaidOf(list))}</b> · ${list.length} bill(s)</p>
      ${L.rate_mode==='main_bill' && landlordCanEdit() && billsMonth==='all'?`<button class="btn sm ghost" style="margin-top:8px" onclick="mainBillForm('${thisMonth()}-01')">🧾 Enter a main bill</button>`:''}</div>
    ${summary}
    ${billsUnit!=='all'?chart(list):''}
    ${list.map(r=>readingCard(r,true)).join('') || '<div class="card muted">No bills yet.</div>'}`;
}
async function togglePaid(id){
  if(!guard()) return;
  const r=S.readings.find(x=>x.id===id);
  const { error } = await sb.from('readings').update({ is_paid:!r.is_paid, paid_date:r.is_paid?null:today() }).eq('id',id);
  if(error) return toast(error.message,'bad');
  toast(r.is_paid?'Marked unpaid':'Marked paid ✓'); await loadLandlord(); render();
}
async function delReading(id){
  if(!guard()) return;
  const r=S.readings.find(x=>x.id===id);
  if(!confirm(`Delete the ${monthLabel(r.billing_month)} reading of ${unitOf(r.unit_id)?.name||'this unit'}?`)) return;
  const { error } = await sb.from('readings').delete().eq('id',id);
  if(error) return toast(error.message,'bad');
  toast('Deleted'); await loadLandlord(); render();
}

/* ---------- UNITS + TENANT LOGINS ---------- */
function viewUnits(){
  const pl=planOf(S.landlord.plan), used=S.units.length, full=used>=pl.unit_limit, edit=landlordCanEdit();
  const unassigned=S.tenants.filter(t=>!t.unit_id);
  return `<div class="card"><div class="row between gap"><div><h3>🏢 Units</h3><small class="muted">${used} of ${pl.unit_limit} on the ${esc(pl.name)} plan</small></div>
      ${edit?(full?`<button class="btn sm" onclick="setTab('plan')">⬆️ Upgrade</button>`:`<button class="btn sm" onclick="unitForm()">➕ Add unit</button>`):''}</div>
      <div class="progress ${full?'full':''}"><i style="width:${Math.min(100,used/pl.unit_limit*100)}%"></i></div>
      ${full&&edit?`<small class="muted">Unit limit reached. Upgrade to add more units.</small>`:''}</div>
    ${S.units.map(u=>{
      const ts=S.tenants.filter(t=>t.unit_id===u.id);
      return `<div class="card"><div class="row between gap"><div class="grow"><h3>🚪 ${esc(u.name)}</h3>
          <small class="muted">${esc(u.tenant_name||'No tenant name')}${u.meter_no?' · Meter '+esc(u.meter_no):''}</small></div>
          ${edit?`<div class="row gap"><button class="btn sm ghost" onclick="unitForm(${u.id})">✏️</button><button class="btn sm danger" onclick="delUnit(${u.id})">🗑</button></div>`:''}</div>
        <div style="margin-top:10px"><small class="muted">📱 Tenant logins (view only)</small>
          ${ts.map(t=>`<div class="list-item"><div><b>${esc(t.full_name||t.username)}</b><br><small class="muted">@${esc(t.username)}</small></div>
            ${edit?`<div class="row gap"><button class="btn sm ghost" onclick="moveTenant('${t.id}')">↔️</button><button class="btn sm danger" onclick="removeTenant('${t.id}')">✖</button></div>`:''}</div>`).join('')
            || '<p class="muted" style="margin:6px 0"><small>None yet.</small></p>'}
          ${edit?`<button class="btn sm ghost" onclick="tenantForm(${u.id})">➕ Create tenant login</button>`:''}</div></div>`;
    }).join('') || '<div class="card muted">No units yet. Tap ➕ Add unit.</div>'}
    ${unassigned.length?`<div class="card"><h3>👤 Tenant logins without a unit</h3>${unassigned.map(t=>`<div class="list-item"><div><b>${esc(t.full_name||t.username)}</b><br><small class="muted">@${esc(t.username)}</small></div>
      ${edit?`<div class="row gap"><button class="btn sm" onclick="moveTenant('${t.id}')">Assign</button><button class="btn sm danger" onclick="removeTenant('${t.id}')">✖</button></div>`:''}</div>`).join('')}</div>`:''}`;
}

function unitForm(id){
  if(!guard()) return;
  const u = id ? unitOf(id) : {};
  openModal(`<h3>${id?'✏️ Edit unit':'➕ Add unit'}</h3>
    <form id="unitF" class="form">
      <label>Unit name<input name="name" required value="${esc(u.name||'')}" placeholder="e.g. Room 1, Unit B, Stall 3"></label>
      <label>Tenant name (printed on the slip)<input name="tenant_name" value="${esc(u.tenant_name||'')}"></label>
      <label>Submeter no. (optional)<input name="meter_no" value="${esc(u.meter_no||'')}"></label>
      <button class="btn">💾 Save</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('unitF').onsubmit = async e=>{
    e.preventDefault();
    const f=e.target, payload={ name:f.name.value.trim(), tenant_name:f.tenant_name.value.trim()||null, meter_no:f.meter_no.value.trim()||null };
    const { error } = id ? await sb.from('units').update(payload).eq('id',id) : await sb.from('units').insert({ ...payload, landlord_id:S.landlord.id });
    if(error) return toast(cleanErr(error.message),'bad');
    closeModal(); toast('Unit saved ✓'); await loadLandlord(); render();
  };
}
async function delUnit(id){
  if(!guard()) return;
  const u=unitOf(id), n=S.readings.filter(r=>r.unit_id===id).length;
  if(!confirm(`Delete "${u.name}"?${n?`\n\nThis also deletes its ${n} bill(s)!`:''}`)) return;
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
      <div class="slip"><div class="slip-head">⚡ ${esc(APP_NAME)}<br><small>${esc(S.landlord.business_name)}</small></div>
        <div class="slip-row"><span>Unit</span><span>${esc(u.name)}</span></div>
        <div class="slip-row"><span>Website</span><span>${esc(location.origin+location.pathname)}</span></div>
        <div class="slip-row"><span>Username</span><span><b>${esc(username)}</b></span></div>
        <div class="slip-row"><span>Password</span><span><b>${esc(pw)}</b></span></div>
        <div class="slip-foot">Log in to see your electric bills. You can change your password in the ☰ menu.</div></div>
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
        ${priceBlock(p,planCycle)}${planFeatures(p)}
        ${paid ? `<button class="btn ${isCur?'':'ghost'}" ${pend||tooSmall?'disabled':''} onclick="payForm('${p.code}','${planCycle}')">${
            pend?'Payment pending' : tooSmall?`Too many units (${S.units.length})` : isCur?'Renew':(planOf(L.plan).unit_limit<p.unit_limit?'Upgrade':'Switch')}</button>` : ''}
      </div>`;}).join('')}</div>
    <p class="muted" style="text-align:center"><small>Renewing early adds the time to your current expiry date. When a plan expires, your data stays safe but editing is locked until you renew.</small></p>
    <div class="card"><h3>🧾 Payment history</h3>
      ${S.payments.map(p=>`<div class="list-item"><div><b>${esc(planOf(p.plan).name)} · ${p.billing_cycle}</b> · ${peso(p.amount)}<br>
        <small class="muted">Ref ${esc(p.ref_no)} · ${dateLabel(p.created_at)}${p.admin_note?' · '+esc(p.admin_note):''}</small></div>
        <span class="badge ${p.status==='approved'?'ok':p.status==='rejected'?'bad':'volt'}">${p.status.toUpperCase()}</span></div>`).join('') || '<p class="muted">No payments yet.</p>'}</div>`;
}
function payForm(code, cycle){
  const p=planOf(code), amount = cycle==='yearly' ? p.price_yearly : p.price_monthly;
  openModal(`<h3>💳 ${esc(p.name)} · ${cycle==='yearly'?'1 year':'1 month'}</h3>
    <ol class="muted" style="padding-left:18px;line-height:1.6"><li><b>Transfer exactly ${peso(amount)}</b> to this bank account:</li></ol>
    <div class="bankbox"><small>${esc(S.settings.bank_name||'Bank')}</small><br>
      <b>${esc(S.settings.bank_account_number||'—')}</b>
      <button type="button" class="btn sm ghost" style="margin-left:6px" onclick="navigator.clipboard&&navigator.clipboard.writeText('${esc(String(S.settings.bank_account_number||'').replace(/\s/g,''))}').then(()=>toast('Account number copied ✓'))">Copy</button><br>
      ${esc(S.settings.bank_account_name||'')}<br>
      <span style="font-size:1.3rem;font-weight:800">${peso(amount)}</span></div>
    <small class="muted">You can send from any bank app, GCash or Maya using InstaPay or PESONet.${S.settings.payment_note?'<br>'+esc(S.settings.payment_note):''}</small>
    <ol class="muted" start="2" style="padding-left:18px;line-height:1.6"><li>Copy the <b>Reference No.</b> from your transfer receipt.</li><li>Fill in below and submit. Your plan is activated after the payment is checked.</li></ol>
    <form id="payF" class="form">
      <label>Transfer reference no.<input name="ref" required autocapitalize="characters" placeholder="from your receipt"></label>
      <div class="two"><label>Sender name<input name="sender" value="${esc(me.full_name||'')}"></label>
        <label>Sent from (bank / e-wallet)<input name="num" placeholder="e.g. BDO, GCash, Maya"></label></div>
      <button class="btn" id="payBtn">Submit payment</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('payF').onsubmit = async e=>{
    e.preventDefault();
    const f=e.target, btn=document.getElementById('payBtn'); busy(btn,true,'Sending…');
    const { error } = await sb.rpc('submit_payment',{ p_plan:code, p_cycle:cycle, p_ref:f.ref.value, p_sender:f.sender.value, p_number:f.num.value });
    if(error){ busy(btn,false,'Submit payment'); return toast(error.message,'bad'); }
    closeModal(); toast('Payment sent ✓ You will be notified once it is approved.'); await loadLandlord(); render();
  };
}

/* ---------- SETTINGS ---------- */
function viewLSettings(){
  const L=S.landlord, edit=landlordCanEdit();
  return `<div id="notifBox"></div>
  <div class="card"><h3>💡 How to compute the rate</h3>
    <form id="rateForm" class="form">
      <div class="choice">
        <label><input type="radio" name="mode" value="fixed" ${L.rate_mode==='fixed'?'checked':''}><div><b>Fixed rate</b><br><small class="muted">You set one ₱ per kWh for all units.</small></div></label>
        <label><input type="radio" name="mode" value="main_bill" ${L.rate_mode==='main_bill'?'checked':''}><div><b>Rate from the main bill (fair pass-through)</b><br>
          <small class="muted">Each month you enter your power company bill. Rate = total amount ÷ total kWh. Tenants pay the same rate as you, with no markup. The rate is shown on every billing slip.</small></div></label>
      </div>
      <label id="fixedBox">Fixed rate (₱ per kWh)<input type="number" step="0.0001" min="0" inputmode="decimal" name="rate" value="${L.fixed_rate}"></label>
      <small class="muted">Changing the rate only affects NEW readings. Saved bills keep their rate.</small>
      <button class="btn" ${edit?'':'disabled'}>Save rate setting</button>
    </form></div>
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
  const rf=document.getElementById('rateForm'), fixedBox=document.getElementById('fixedBox');
  const sync=()=>fixedBox.classList.toggle('hidden', rf.mode.value!=='fixed');
  rf.querySelectorAll('input[name=mode]').forEach(i=>i.onchange=sync); sync();
  rf.onsubmit = async e=>{
    e.preventDefault(); if(!guard()) return;
    const { error } = await sb.from('landlords').update({ rate_mode:rf.mode.value, fixed_rate:+rf.rate.value||0 }).eq('id',S.landlord.id);
    if(error) return toast(error.message,'bad');
    toast('Rate setting saved ✓'); await loadLandlord(); render();
  };
  document.getElementById('bizForm').onsubmit = async e=>{
    e.preventDefault(); const f=e.target;
    const { error } = await sb.from('landlords').update({ business_name:f.business_name.value.trim(), contact_phone:f.contact_phone.value.trim()||null, address:f.address.value.trim()||null }).eq('id',S.landlord.id);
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
