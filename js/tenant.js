/* =====================================================================
   TUNDRAHOME — TENANT page (view only)
   Shows only the bill types the landlord has turned on.
   ===================================================================== */
async function loadTenant(){
  S.landlord=null; S.units=[]; S.bills=[]; S.billPays=[]; S.mainBills=[];
  if(!me.unit_id || !me.landlord_id) return;
  const [l,u,b,p,m] = await Promise.all([
    sb.from('landlords').select('id,business_name,contact_phone,address,enable_electric,enable_water,enable_rent').eq('id',me.landlord_id).maybeSingle(),
    sb.from('units').select('*').eq('id',me.unit_id),
    sb.from('bills').select('*').eq('unit_id',me.unit_id).order('billing_month',{ascending:false}),
    sb.from('bill_payments').select('*').order('paid_on'),
    sb.from('main_bills').select('*').eq('landlord_id',me.landlord_id).order('billing_month',{ascending:false})
  ]);
  const err=[l,u,b,p,m].find(x=>x.error); if(err) toast('Load error: '+err.error.message,'bad');
  S.landlord=l.data; S.units=u.data||[]; S.bills=b.data||[]; S.billPays=p.data||[]; S.mainBills=m.data||[];
}

function renderTenant(){
  const u=S.units[0];
  if(!u){
    app.innerHTML = shell(`<div class="card"><h3>⏳ Not linked yet</h3><p class="muted">Your login is not linked to a unit. Please ask your landlord.</p>
      <button class="btn ghost" onclick="refreshAll()">🔄 Check again</button></div>`, me.full_name||me.username);
    return;
  }
  const L=S.landlord||{}, bills=shownBills(), open=bills.filter(b=>!b.is_paid).sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||''));
  const bal=balanceOf(bills), next=open[0], overdue=open.filter(isOverdue);
  app.innerHTML = shell(`
    <div id="notifBox"></div>
    <div class="card billbig">
      <small class="muted">Total balance</small>
      <div class="big ${bal>0?'':'ok'}">${peso(bal)}</div>
      ${next?`<div class="muted">Next due: <b class="${isOverdue(next)?'bad':''}">${KIND[next.kind].icon} ${KIND[next.kind].name} · ${dateLabel(next.due_date)}</b></div>`:'<div class="ok">All paid. Thank you! 🎉</div>'}
      ${overdue.length?`<div style="margin-top:8px"><span class="badge bad">${overdue.length} OVERDUE · ${peso(balanceOf(overdue))}</span></div>`:''}
      <div class="row gap" style="justify-content:center;margin-top:12px;flex-wrap:wrap"><button class="btn" onclick="showStatement(${u.id})">🧾 Statement of account</button></div>
    </div>
    <div class="card row between gap"><div><small class="muted">${esc(L.business_name||'')}</small><div><b>🚪 ${esc(u.name)}</b></div></div>
      ${L.contact_phone?`<a class="btn sm ghost" href="tel:${esc(L.contact_phone.replace(/\s/g,''))}">📞 ${esc(L.contact_phone)}</a>`:''}</div>
    ${open.length?`<h3 class="section-title">⏳ To pay</h3>${open.map(b=>billCard(b,false)).join('')}`:''}
    ${['electric','water'].filter(kindOn).map(k=>chart(bills,k)).join('')}
    <h3 class="section-title">📜 Bill history</h3>
    ${bills.filter(b=>b.is_paid).map(b=>billCard(b,false)).join('') || '<div class="card muted">No paid bills yet.</div>'}
  `, '🚪 '+u.name+(L.business_name?' · '+L.business_name:''));
  notifCard('Get a notification when a new bill is posted and when a bill is due.');
  clearBadge();
}
