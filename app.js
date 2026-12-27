const PALETTE = ['#e8763c','#4a9b6e','#4a7bc9','#c45a9c','#c9a23a','#7a6ac9','#3fa0a0','#c9544a'];
const WEEKDAY_SHORT = ['zo','maa','din','woe','don','vrij','zat'];
const DEFAULT_SCHEDULE = { maa:'8u25 - 15u35', din:'8u25 - 15u35', woe:'8u25 - 12u00', don:'8u25 - 15u35', vrij:'8u25 - 15u35' };
const DAYKEYS = ['','maa','din','woe','don','vrij',''];

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2,'0');
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let supa = null;
let configured = false;
let people = [];
let pickups = {};
let vacations = {};
let schedule = { ...DEFAULT_SCHEDULE };
let viewMonth = new Date(); viewMonth.setDate(1); viewMonth.setHours(0,0,0,0);
let currentView = 'year';
// Het jaaroverzicht is één doorlopende lijst weken; onderaan komt er vanzelf een jaar bij.
const yearFrom = new Date().getFullYear() - 1;
let yearTo = yearFrom + 3;

function toast(msg){
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._h); toast._h = setTimeout(()=>t.classList.remove('show'), 2200);
}

function setStatus(msg){
  $('statusLine').textContent = msg;
}

// ---------- data layer (Supabase) ----------

async function loadPeople(){
  const { data, error } = await supa.from('kidscorner_people').select('*').order('name');
  if(error){ console.error(error); return; }
  people = data || [];
  renderLegend();
  refreshViews();
}
async function loadPickups(){
  const { data, error } = await supa.from('kidscorner_pickups').select('*');
  if(error){ console.error(error); return; }
  pickups = {};
  (data||[]).forEach(r => { pickups[r.date] = { personId:r.person_id, personName:r.person_name, color:r.color, note:r.note }; });
  refreshViews();
}
async function loadVacations(){
  const { data, error } = await supa.from('kidscorner_vacations').select('*');
  if(error){ console.error(error); return; }
  vacations = {};
  (data||[]).forEach(r => { vacations[r.date] = { label: r.label }; });
  refreshViews();
}
async function loadSchedule(){
  const { data, error } = await supa.from('kidscorner_settings').select('*').eq('key','schedule').maybeSingle();
  if(error){ console.error(error); return; }
  if(data && data.value) schedule = { ...DEFAULT_SCHEDULE, ...data.value };
  refreshViews();
}

function loadAll(){
  return Promise.all([loadPeople(), loadPickups(), loadVacations(), loadSchedule(), loadKids()]);
}

// De familiecode zit in de gedeelde link (#code=...) en wordt daarna op het toestel onthouden.
// De database geeft zonder juiste code niets terug.
function readCode(){
  const m = location.hash.match(/code=([^&]+)/);
  let code = null;
  if(m){ code = decodeURIComponent(m[1]).trim(); try{ localStorage.setItem('kidscorner-code', code); }catch(e){} }
  else { try{ code = localStorage.getItem('kidscorner-code'); }catch(e){} }
  return code;
}

function openCodeSheet(msg){
  $('codeSheet').innerHTML = `
    <h2>Familiecode</h2>
    <p class="sub">${escapeHtml(msg || 'Vul de code in die je van de familie kreeg. Dat is maar één keer nodig.')}</p>
    <form id="codeForm">
      <div class="field"><label for="codeInput">Code</label><input type="text" id="codeInput" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
      <div class="rowbtns"><button class="btn primary" type="submit">Openen</button></div>
    </form>`;
  $('codeForm').addEventListener('submit', e=>{
    e.preventDefault();
    const code = $('codeInput').value.trim().toLowerCase();
    if(!code) return;
    try{ localStorage.setItem('kidscorner-code', code); }catch(e){}
    connect(code);
  });
  openSheetEl('codeSheetBackdrop');
}

async function connect(code){
  setStatus('Verbinden…');
  configured = false;
  supa = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
    auth: { persistSession:false, autoRefreshToken:false },
    global: { headers: { 'x-family-code': code } }
  });
  const { data, error } = await supa.rpc('kidscorner_ok');
  if(error){ console.error(error); setStatus('Geen verbinding. Controleer je internet en open de app opnieuw.'); return; }
  if(!data){ setStatus('Code nodig om de kalender te openen.'); openCodeSheet('Deze code klopt niet. Probeer opnieuw.'); return; }
  configured = true;
  closeSheet('codeSheetBackdrop');
  setStatus('Gedeeld rooster: iedereen met de familielink kan ophalingen inplannen.');
  await loadAll();
}

async function initSupabase(){
  if(!window.SUPABASE_URL || window.SUPABASE_URL.startsWith('REPLACE_')){ setStatus('Nog niet gekoppeld aan een database.'); return; }
  const code = readCode();
  if(code) await connect(code);
  else { setStatus('Code nodig om de kalender te openen.'); openCodeSheet(); }

  // Wijzigingen van anderen ophalen: elke 30 s, en meteen als de app weer op het scherm komt.
  setInterval(()=>{ if(configured && !document.hidden) loadAll(); }, 30000);
  document.addEventListener('visibilitychange', ()=>{ if(configured && !document.hidden) loadAll(); });
}

// ---------- rendering ----------

function renderLegend(){
  const el = $('legend');
  if(!people.length){ el.innerHTML = '<span class="placeholder">Nog geen personen toegevoegd.</span>'; return; }
  el.innerHTML = people.map(p => `<span class="chip"><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}</span>`).join('') + kidsLegend();
}

function renderMonthLabel(){
  if(currentView==='year'){ updateYearLabel(); return; }
  $('monthLabel').textContent = viewMonth.toLocaleDateString('nl-BE',{month:'long',year:'numeric'});
}

function renderCalendar(){
  renderMonthLabel();
  const year = viewMonth.getFullYear(), month = viewMonth.getMonth();
  const lastDay = new Date(year, month+1, 0).getDate();
  const cal = $('calendar');
  let html = '';
  let weekHtml = '';
  let weekOpen = false;

  for(let d=1; d<=lastDay; d++){
    const date = new Date(year, month, d);
    const dow = date.getDay();
    if(dow === 1 || !weekOpen){
      if(weekOpen) weekHtml += '</div>';
      weekHtml = '<div class="week">';
      weekOpen = true;
    }
    const key = fmt(date);
    const vac = vacations[key];
    const pk = pickups[key];
    const hobs = hobbiesOn(key);
    const isWeekend = dow === 0 || dow === 6;
    const isEmptyWeekend = isWeekend && !vac && !pk && !hobs.length;
    const dayKey = DAYKEYS[dow];
    const schoolTime = dayKey ? (schedule[dayKey] || '') : '';

    let rowClass = 'day';
    if(isEmptyWeekend) rowClass += ' weekend';
    if(vac) rowClass += ' vacation';
    if(key === fmt(new Date())) rowClass += ' today';

    let inner = '';
    const assign = pk ? `<div class="assign"><span class="dot" style="background:${pk.color||'#999'}"></span><span class="name">${escapeHtml(pk.personName)}</span></div>${pk.note ? `<div class="placeholder">${escapeHtml(pk.note)}</div>` : ''}` : '';
    if(vac){
      inner = `<div class="dayinfo"><div class="vlabel">${escapeHtml(vac.label || 'Vakantie / vrije dag')}</div>${assign}${hobbyLines(hobs)}</div><div class="arrow">›</div>`;
    } else if(isEmptyWeekend){
      inner = `<div class="dayinfo"><span class="placeholder">—</span></div>`;
    } else if(isWeekend){
      inner = `<div class="dayinfo">${assign}${hobbyLines(hobs)}</div><div class="arrow">›</div>`;
    } else {
      inner = `<div class="dayinfo">
        <div class="daytime">${escapeHtml(schoolTime)}</div>
        ${assign || `<div class="placeholder">Nog niet ingepland</div>`}${hobbyLines(hobs)}
      </div><div class="arrow">›</div>`;
    }

    weekHtml += `<button type="button" class="${rowClass}" data-date="${key}" ${isEmptyWeekend ? 'data-nodetail="1"' : ''}>
      <div class="daynum"><b>${d}</b><span>${WEEKDAY_SHORT[dow]}</span></div>
      ${inner}
    </button>`;

    if(dow === 0){ weekHtml += '</div>'; html += weekHtml; weekOpen = false; }
  }
  if(weekOpen){ weekHtml += '</div>'; html += weekHtml; }
  cal.innerHTML = html;

  cal.querySelectorAll('.day').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-date');
      if(btn.hasAttribute('data-nodetail')) return;
      openDaySheet(key);
    });
  });
}

function renderYearGrid(){
  const grid = $('yearGrid');
  const today = fmt(new Date());
  const d = new Date(yearFrom,0,1);
  d.setDate(d.getDate()-(d.getDay()+6)%7);
  const end = new Date(yearTo,11,31);

  let html = '<table class="yeartable"><thead><tr><th class="monthcell"></th>'
    + ['Maa','Din','Woe','Don','Vrij','Zat','Zon'].map(n=>`<th>${n}</th>`).join('') + '</tr></thead><tbody>';

  while(d <= end){
    let cells = '';
    let monthLabel = '';
    const monday = fmt(d);
    for(let i=0;i<7;i++){
      const key = fmt(d);
      const vac = vacations[key];
      const pk = pickups[key];
      let cls = 'ycell';
      let style = '';
      if(vac) cls += ' vac';
      else if(i > 4) cls += ' weekend';
      if(key === today) cls += ' today';
      else if(pk && !vac) style = ` style="background:${pk.color}22"`;
      if(d.getDate() <= 7) cls += ' mtop';
      if(d.getDate() === 1){
        if(i > 0) cls += ' mleft';
        monthLabel = d.toLocaleDateString('nl-BE',{month:'short'}).replace('.','') + (d.getMonth()===0 ? '<br>' + d.getFullYear() : '');
      }
      cells += `<td class="${cls}" data-date="${key}"${style}><span class="ynum">${d.getDate()}</span>${pk ? `<span class="ydotrow"><span class="ydot" style="background:${pk.color}"></span></span>` : ''}${hobbyBars(hobbiesOn(key))}</td>`;
      d.setDate(d.getDate()+1);
    }
    html += `<tr data-week="${monday}"><td class="monthcell">${monthLabel}</td>${cells}</tr>`;
  }
  html += '</tbody></table>';
  if(html === renderYearGrid.last) return;
  renderYearGrid.last = html;
  const top = grid.scrollTop;
  grid.innerHTML = html;
  grid.scrollTop = top;
}

function onYearClick(e){
  const td = e.target.closest('td.ycell');
  if(!td) return;
  const key = td.getAttribute('data-date');
  if(td.classList.contains('weekend') && !pickups[key] && !hobbiesOn(key).length) return;
  openDaySheet(key);
}

// Zet de week van deze datum bovenaan in het jaaroverzicht.
function scrollYearTo(date){
  const grid = $('yearGrid');
  const td = grid.querySelector(`td[data-date="${fmt(date)}"]`);
  if(!td) return;
  grid.scrollTop += td.parentElement.getBoundingClientRect().top - grid.getBoundingClientRect().top - grid.querySelector('thead').offsetHeight;
  updateYearLabel();
}

function topWeek(){
  const grid = $('yearGrid');
  const edge = grid.getBoundingClientRect().top + (grid.querySelector('thead') ? grid.querySelector('thead').offsetHeight : 0) + 4;
  const row = [...grid.querySelectorAll('tr[data-week]')].find(r => r.getBoundingClientRect().bottom > edge);
  return row ? new Date(row.getAttribute('data-week')+'T00:00:00') : null;
}

function updateYearLabel(){
  const d = topWeek();
  if(!d) return;
  d.setDate(d.getDate()+6);
  $('monthLabel').textContent = d.toLocaleDateString('nl-BE',{month:'long',year:'numeric'});
}

function onYearScroll(){
  if(currentView !== 'year' || onYearScroll.busy) return;
  onYearScroll.busy = true;
  requestAnimationFrame(()=>{
    onYearScroll.busy = false;
    const grid = $('yearGrid');
    if(yearTo < yearFrom + 15 && grid.scrollTop + grid.clientHeight > grid.scrollHeight - 1200){ yearTo++; renderYearGrid(); }
    updateYearLabel();
  });
}

function goToday(){
  const now = new Date();
  viewMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  if(currentView==='year'){ scrollYearTo(now); return; }
  renderCalendar();
  const cal = $('calendar'), row = cal.querySelector('.day.today');
  if(row) cal.scrollTop += row.closest('.week').getBoundingClientRect().top - cal.getBoundingClientRect().top;
}

function setView(v){
  if(v === currentView) return;
  if(currentView==='year'){ const d = topWeek(); if(d){ d.setDate(d.getDate()+6); viewMonth = new Date(d.getFullYear(), d.getMonth(), 1); } }
  currentView = v;
  $('viewMonthBtn').classList.toggle('active', v==='month');
  $('viewYearBtn').classList.toggle('active', v==='year');
  $('calendar').classList.toggle('hidden', v!=='month');
  $('yearGrid').classList.toggle('hidden', v!=='year');
  $('prevMonth').classList.toggle('hidden', v!=='month');
  $('nextMonth').classList.toggle('hidden', v!=='month');
  $('viewKidsBtn').classList.toggle('active', v==='kids');
  $('kidsView').classList.toggle('hidden', v!=='kids');
  document.querySelector('.monthnav').classList.toggle('hidden', v==='kids');
  if(v==='kids'){ renderKids(); return; }
  const now = new Date();
  const isNow = viewMonth.getFullYear()===now.getFullYear() && viewMonth.getMonth()===now.getMonth();
  if(v==='year'){ while(viewMonth.getFullYear() > yearTo) yearTo++; renderYearGrid(); }
  else renderCalendar();
  if(isNow) goToday();
  else if(v==='year') scrollYearTo(viewMonth);
  else $('calendar').scrollTop = 0;
  renderMonthLabel();
}

function refreshViews(){
  if(currentView==='kids'){ renderKids(); return; }
  if(currentView==='year') renderYearGrid();
  else { const cal = $('calendar'), top = cal.scrollTop; renderCalendar(); cal.scrollTop = top; }
}

// ---------- day booking sheet ----------

function closeSheet(id){ $(id).classList.add('hidden'); }
function openSheetEl(id){ $(id).classList.remove('hidden'); }

function openDaySheet(key){ if(!configured){ toast('Nog niet verbonden.'); return; }
  const date = new Date(key+'T00:00:00');
  const dow = date.getDay();
  const dayKey = DAYKEYS[dow];
  const vac = vacations[key];
  const schoolTime = vac ? (vac.label || 'Vakantie') : (schedule[dayKey] || '');
  const pk = pickups[key];
  const niceDate = date.toLocaleDateString('nl-BE',{weekday:'long',day:'numeric',month:'long'});

  const sheet = $('daySheet');
  sheet.innerHTML = `
    <div class="closebar"><span></span></div>
    <h2>${escapeHtml(niceDate)}</h2>
    <p class="sub">${escapeHtml(schoolTime)}${vac ? ' · <button class="mini" id="btnEditVac">vrije dag aanpassen</button>' : ''}</p>
    ${hobbyLines(hobbiesOn(key))}
    ${pk ? `<div class="current-assign">
        <div class="who"><span class="dot" style="background:${pk.color||'#999'}"></span>${escapeHtml(pk.personName)}</div>
        <button class="mini" id="btnClearPickup">verwijderen</button>
      </div>` : ''}
    <div class="field">
      <label>Wie haalt af?</label>
      <div class="people-grid" id="peoplePickGrid"></div>
    </div>
    <div class="field">
      <label>Of andere naam</label>
      <input type="text" id="customName" placeholder="Naam invullen…">
    </div>
    <div class="field">
      <label>Notitie (optioneel)</label>
      <textarea id="dayNote" placeholder="bv. iets vroeger ophalen">${escapeHtml(pk && pk.note || '')}</textarea>
    </div>
    <div class="field">
      <label><input type="checkbox" id="repeatCheck" style="width:auto;margin-right:6px;vertical-align:middle"> Elke week herhalen tot</label>
      <input type="date" id="repeatUntil">
    </div>
    <div class="rowbtns">
      <button class="btn ghost" id="btnCancelDay">Sluiten</button>
      <button class="btn primary" id="btnSaveCustom">Opslaan</button>
    </div>
  `;

  const grid = $('peoplePickGrid');
  grid.innerHTML = people.map(p =>
    `<button type="button" class="pchip ${pk && pk.personId===p.id ? 'active':''}" data-pid="${p.id}" style="${pk && pk.personId===p.id ? `background:${p.color};border-color:${p.color}`:''}">${escapeHtml(p.name)}</button>`
  ).join('') || '<span class="placeholder">Voeg eerst personen toe via "Personen beheren".</span>';

  grid.querySelectorAll('.pchip').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const pid = btn.getAttribute('data-pid');
      const person = people.find(p=>p.id===pid);
      savePickup(key, { personId: person.id, personName: person.name, color: person.color, note: $('dayNote').value.trim() }, $('repeatCheck').checked ? $('repeatUntil').value : null);
    });
  });

  if(vac) $('btnEditVac').addEventListener('click', ()=>{ closeSheet('daySheetBackdrop'); openVacationEdit(key, vac); });
  $('btnCancelDay').addEventListener('click', ()=>closeSheet('daySheetBackdrop'));
  if($('btnClearPickup')) $('btnClearPickup').addEventListener('click', ()=>clearPickup(key));
  $('btnSaveCustom').addEventListener('click', ()=>{
    const name = $('customName').value.trim();
    const note = $('dayNote').value.trim();
    const repeat = $('repeatCheck').checked;
    const until = $('repeatUntil').value;
    if(!name && !note){ toast('Kies een naam of vul een notitie in.'); return; }
    if(name) savePickup(key, { personId:null, personName:name, color:'#9a8f80', note }, repeat ? until : null);
    else if(note) savePickup(key, { ...(pickups[key] || {personId:null,personName:'(geen naam)',color:'#9a8f80'}), note });
  });

  openSheetEl('daySheetBackdrop');
}

async function savePickup(key, data, repeatUntil){
  if(!configured){ toast('Nog niet gekoppeld aan een database.'); return; }
  const row = { date:key, person_id:data.personId, person_name:data.personName, color:data.color, note:data.note, updated_at:new Date().toISOString() };
  const { error } = await supa.from('kidscorner_pickups').upsert(row);
  if(error){ toast('Opslaan mislukt.'); console.error(error); return; }
  if(repeatUntil){
    const start = new Date(key+'T00:00:00');
    const end = new Date(repeatUntil+'T00:00:00');
    let d = new Date(start); d.setDate(d.getDate()+7);
    let count = 0;
    while(d <= end && count < 45){
      const k = fmt(d);
      const { error: e2 } = await supa.from('kidscorner_pickups').upsert({ date:k, person_id:data.personId, person_name:data.personName, color:data.color, note:data.note, updated_at:new Date().toISOString() });
      if(e2){ toast('Niet alle weken opgeslagen.'); console.error(e2); loadPickups(); return; }
      d.setDate(d.getDate()+7); count++;
    }
  }
  toast('Opgeslagen.');
  closeSheet('daySheetBackdrop');
  loadPickups();
}

async function clearPickup(key){
  if(!configured) return;
  const { error } = await supa.from('kidscorner_pickups').delete().eq('date', key);
  if(error){ toast('Verwijderen mislukt.'); return; }
  toast('Verwijderd.');
  closeSheet('daySheetBackdrop');
  loadPickups();
}

// ---------- people management ----------

function openPeopleSheet(){ if(!configured){ toast('Nog niet verbonden.'); return; } renderPeopleSheet(); openSheetEl('peopleSheetBackdrop'); }

function renderPeopleSheet(){
  const sheet = $('peopleSheet');
  sheet.innerHTML = `
    <div class="closebar"><span></span></div>
    <h2>Personen beheren</h2>
    <p class="sub">Namen en kleuren van wie kan ophalen.</p>
    <div id="peopleList"></div>
    <div class="field" style="margin-top:14px">
      <label>Nieuwe persoon</label>
      <input type="text" id="newPersonName" placeholder="bv. Oma Lut">
      <div class="swatches" id="newPersonSwatches"></div>
    </div>
    <div class="rowbtns">
      <button class="btn ghost" id="btnClosePeople">Sluiten</button>
      <button class="btn primary" id="btnAddPerson">Toevoegen</button>
    </div>
  `;
  const list = $('peopleList');
  if(!people.length) list.innerHTML = '<div class="empty">Nog geen personen.</div>';
  else list.innerHTML = people.map(p => `
    <div class="people-manage-row" data-pid="${p.id}">
      <span class="dot" style="background:${p.color};width:16px;height:16px"></span>
      <span class="pname">${escapeHtml(p.name)}</span>
      <button class="mini" data-action="del" data-pid="${p.id}">verwijderen</button>
    </div>`).join('');

  list.querySelectorAll('[data-action=del]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const { error } = await supa.from('kidscorner_people').delete().eq('id', btn.getAttribute('data-pid'));
      if(error){ toast('Verwijderen mislukt.'); return; }
      toast('Verwijderd.'); await loadPeople(); renderPeopleSheet();
    });
  });

  let chosenColor = PALETTE[people.length % PALETTE.length];
  const sw = $('newPersonSwatches');
  sw.innerHTML = PALETTE.map(c=>`<span class="swatch ${c===chosenColor?'sel':''}" data-color="${c}" style="background:${c}"></span>`).join('');
  sw.querySelectorAll('.swatch').forEach(s=>{
    s.addEventListener('click', ()=>{
      chosenColor = s.getAttribute('data-color');
      sw.querySelectorAll('.swatch').forEach(x=>x.classList.remove('sel'));
      s.classList.add('sel');
    });
  });

  $('btnClosePeople').addEventListener('click', ()=>closeSheet('peopleSheetBackdrop'));
  $('btnAddPerson').addEventListener('click', async ()=>{
    const name = $('newPersonName').value.trim();
    if(!name){ toast('Vul een naam in.'); return; }
    const id = 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
    const { error } = await supa.from('kidscorner_people').insert({ id, name, color: chosenColor });
    if(error){ toast('Toevoegen mislukt.'); return; }
    toast('Toegevoegd.');
    $('newPersonName').value = '';
    await loadPeople(); renderPeopleSheet();
  });
}

// ---------- vacation management ----------

function openVacationSheet(){ if(!configured){ toast('Nog niet verbonden.'); return; }
  const sheet = $('vacationSheet');
  sheet.innerHTML = `
    <div class="closebar"><span></span></div>
    <h2>Vakantie / vrije dagen plannen</h2>
    <p class="sub">Markeer een periode als schoolvrij. Je kan op die dagen nog altijd een ophaling inboeken.</p>
    <div class="field"><label>Van</label><input type="date" id="vacFrom"></div>
    <div class="field"><label>Tot en met</label><input type="date" id="vacTo"></div>
    <div class="field"><label>Label</label><input type="text" id="vacLabel" placeholder="bv. Herfstvakantie"></div>
    <div class="rowbtns">
      <button class="btn ghost" id="btnCloseVac">Sluiten</button>
      <button class="btn primary" id="btnSaveVac">Markeren</button>
    </div>
  `;
  $('btnCloseVac').addEventListener('click', ()=>closeSheet('vacationSheetBackdrop'));
  $('btnSaveVac').addEventListener('click', async ()=>{
    const from = $('vacFrom').value, to = $('vacTo').value, label = $('vacLabel').value.trim() || 'Vakantie';
    if(!from || !to){ toast('Kies een start- en einddatum.'); return; }
    let d = new Date(from+'T00:00:00'); const end = new Date(to+'T00:00:00');
    let count = 0;
    while(d <= end && count < 120){
      const k = fmt(d);
      { const { error } = await supa.from('kidscorner_vacations').upsert({ date:k, label }); if(error){ toast('Opslaan mislukt.'); console.error(error); return; } }
      d.setDate(d.getDate()+1); count++;
    }
    toast('Periode gemarkeerd.');
    closeSheet('vacationSheetBackdrop');
    loadVacations();
  });
  openSheetEl('vacationSheetBackdrop');
}

function openVacationEdit(key, vac){ if(!configured){ toast('Nog niet verbonden.'); return; }
  const sheet = $('vacationSheet');
  const date = new Date(key+'T00:00:00');
  sheet.innerHTML = `
    <div class="closebar"><span></span></div>
    <h2>${escapeHtml(date.toLocaleDateString('nl-BE',{weekday:'long',day:'numeric',month:'long'}))}</h2>
    <p class="sub">Dit is gemarkeerd als vrije dag.</p>
    <div class="field"><label>Label</label><input type="text" id="vacEditLabel" value="${escapeHtml(vac.label||'')}"></div>
    <div class="rowbtns">
      <button class="btn danger" id="btnUnmarkVac">Niet meer vrij</button>
      <button class="btn primary" id="btnSaveVacEdit">Opslaan</button>
    </div>
    <div class="rowbtns">
      <button class="btn ghost" id="btnCloseVacEdit">Sluiten</button>
    </div>
  `;
  $('btnCloseVacEdit').addEventListener('click', ()=>closeSheet('vacationSheetBackdrop'));
  $('btnUnmarkVac').addEventListener('click', async ()=>{
    { const { error } = await supa.from('kidscorner_vacations').delete().eq('date', key); if(error){ toast('Opslaan mislukt.'); console.error(error); return; } }
    toast('Verwijderd.'); closeSheet('vacationSheetBackdrop'); loadVacations();
  });
  $('btnSaveVacEdit').addEventListener('click', async ()=>{
    const label = $('vacEditLabel').value.trim() || 'Vakantie';
    { const { error } = await supa.from('kidscorner_vacations').upsert({ date:key, label }); if(error){ toast('Opslaan mislukt.'); console.error(error); return; } }
    toast('Opgeslagen.'); closeSheet('vacationSheetBackdrop'); loadVacations();
  });
  openSheetEl('vacationSheetBackdrop');
}

// ---------- schedule ----------

function openScheduleSheet(){ if(!configured){ toast('Nog niet verbonden.'); return; }
  const sheet = $('scheduleSheet');
  const labels = { maa:'Maandag', din:'Dinsdag', woe:'Woensdag', don:'Donderdag', vrij:'Vrijdag' };
  sheet.innerHTML = `
    <div class="closebar"><span></span></div>
    <h2>Lesuren per dag</h2>
    <p class="sub">Dit tijdstip wordt getoond bij elke schooldag.</p>
    ${Object.keys(labels).map(k => `<div class="field"><label>${labels[k]}</label><input type="text" id="sched_${k}" value="${escapeHtml(schedule[k]||'')}"></div>`).join('')}
    <div class="rowbtns">
      <button class="btn ghost" id="btnCloseSched">Sluiten</button>
      <button class="btn primary" id="btnSaveSched">Opslaan</button>
    </div>
  `;
  $('btnCloseSched').addEventListener('click', ()=>closeSheet('scheduleSheetBackdrop'));
  $('btnSaveSched').addEventListener('click', async ()=>{
    const next = {};
    Object.keys(labels).forEach(k => next[k] = $('sched_'+k).value.trim());
    { const { error } = await supa.from('kidscorner_settings').upsert({ key:'schedule', value: next }); if(error){ toast('Opslaan mislukt.'); console.error(error); return; } }
    toast('Opgeslagen.'); closeSheet('scheduleSheetBackdrop'); loadSchedule();
  });
  openSheetEl('scheduleSheetBackdrop');
}

// ---------- init ----------

const stepMonth = n => { viewMonth.setMonth(viewMonth.getMonth()+n); renderCalendar(); $('calendar').scrollTop = 0; };
$('prevMonth').addEventListener('click', ()=>stepMonth(-1));
$('nextMonth').addEventListener('click', ()=>stepMonth(1));
$('btnToday').addEventListener('click', goToday);
$('yearGrid').addEventListener('click', onYearClick);
$('yearGrid').addEventListener('scroll', onYearScroll, { passive:true });
$('viewMonthBtn').addEventListener('click', ()=>setView('month'));
$('viewYearBtn').addEventListener('click', ()=>setView('year'));
$('viewKidsBtn').addEventListener('click', ()=>setView('kids'));
$('kidsView').addEventListener('click', onKidsClick);
$('btnPeople').addEventListener('click', openPeopleSheet);
$('btnVacation').addEventListener('click', openVacationSheet);
$('btnSchedule').addEventListener('click', openScheduleSheet);
['daySheetBackdrop','peopleSheetBackdrop','vacationSheetBackdrop','scheduleSheetBackdrop','kidSheetBackdrop'].forEach(id=>{
  $(id).addEventListener('click', (e)=>{ if(e.target.id===id) closeSheet(id); });
});

renderYearGrid();
renderLegend();
goToday();
initSupabase();
