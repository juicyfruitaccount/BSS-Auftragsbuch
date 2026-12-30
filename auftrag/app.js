/*
 * Öffentliche Kundenseite für Bespannungsaufträge.
 * Spricht nur mit den vier freigegebenen Datenbankfunktionen aus
 * supabase/online-auftraege.sql. Preise und Plätze prüft die Datenbank nochmals.
 */
'use strict';
{
const URL_='https://hhwvyyshrcodggslzjbj.supabase.co/rest/v1/rpc/',KEY='sb_publishable_j4WIEkBz2oFZ5kkUig_PhA_fFhL4en5',DRAFT='bss.auftrag.entwurf';
const $=s=>document.querySelector(s);
const E=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const p2=n=>String(n).padStart(2,'0'),iso=d=>d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate()),D=s=>new Date(s+'T12:00');
const add=(s,n)=>{const d=D(s);d.setDate(d.getDate()+n);return iso(d)};
const WD=['So','Mo','Di','Mi','Do','Fr','Sa'],WO=[1,2,3,4,5,6,0],MO=['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const fd=s=>s?`${WD[D(s).getDay()]}, ${p2(D(s).getDate())}.${p2(D(s).getMonth()+1)}.${D(s).getFullYear()}`:'';
const num=v=>{const n=parseFloat(String(v??'').replace(',','.'));return isNaN(n)?0:n},r05=n=>Math.round(n*20)/20,chf=n=>'CHF '+num(n).toFixed(2);
const SAME='gleich wie längs',OTHER='__other',GR={over:'Overgrip ersetzen',basic:'Basicgrip ersetzen'},GS={over:'Overgrip',basic:'Basicgrip'},PAY={twint:'Per TWINT im Voraus',hol_twint:'Per TWINT bei der Abholung',hol_bar:'Bar bei der Abholung',hol:'Bei der Abholung'};
// Die Datenbank meldet, welche Zahlungsarten sie annimmt
const pays=()=>(C&&Array.isArray(C.pays)?C.pays:['twint','hol']).filter(k=>PAY[k]);
const plur=n=>n===1?'1 Schläger':n+' Schläger',mail=a=>/^[^\s@"<>]+@[^\s@"<>]+$/.test(a||'')?a:'';

async function rpc(fn,body){let res;
  try{res=await fetch(URL_+fn,{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(body||{}),cache:'no-store',referrerPolicy:'no-referrer'})}
  catch(e){throw new Error('Keine Verbindung. Bitte prüfe dein Internet und versuche es nochmals.')}
  const j=await res.json().catch(()=>null);
  if(!res.ok){const m=String(j&&j.message||'');throw new Error(m.startsWith('BSS: ')?m.slice(5):'Das hat nicht geklappt. Bitte versuche es später nochmals.')}
  return j}

let C=null,err={},busy=false,fail='';                  // C = Angebot aus der Datenbank
const nr=()=>({model:'',other:'',main:'',mainOwn:'',kgM:'',same:false,cross:'',crossOwn:'',kgC:'',svc:[]});
const blank=()=>({vor:'',nach:'',tel:'',website:'',r:[nr()],note:'',pay:'',bring:'',hol:''});
let S={step:1,act:0,which:'bring',month:'',d:blank(),done:null};
const save=()=>{try{sessionStorage.setItem(DRAFT,JSON.stringify(S))}catch(e){}};
const load=()=>{try{const s=JSON.parse(sessionStorage.getItem(DRAFT));if(s&&s.d&&Array.isArray(s.d.r)&&s.d.r.length)S={...S,...s,d:{...blank(),...s.d}}}catch(e){}};
const item=(l,v)=>C[l].find(x=>x.id===v),sLab=x=>x.name+(x.gauge?`, ${x.gauge} mm`:'');
const pr=(l,v)=>num((item(l,v)||{}).price);
const rPrice=r=>r.main?C.labor+(r.same||!r.cross?r05(pr('strings',r.main)):r05((pr('strings',r.main)+pr('strings',r.cross))/2))+r.svc.reduce((t,x)=>t+pr(x.k,x.v),0):0;
const total=d=>d.r.reduce((t,r)=>t+rPrice(r),0);
const mName=r=>r.model===OTHER?r.other.trim()||'Anderes Modell':r.model;
const sName=(r,k)=>r[k]==='own'?'Eigene Saite'+(r[k+'Own'].trim()?` (${r[k+'Own'].trim()})`:''):(x=>x?sLab(x):'')(item('strings',r[k]));
function phone(v){let t=String(v).replace(/[^\d+]/g,'');if(t.startsWith('00'))t='+'+t.slice(2);else if(t.startsWith('0'))t='+41'+t.slice(1);if(t.startsWith('+41'))return /^\+417\d{8}$/.test(t)?t.replace(/^\+41(\d\d)(\d{3})(\d\d)(\d\d)$/,'+41 $1 $2 $3 $4'):'';return /^\+[1-9]\d{8,14}$/.test(t)?t:''}
const left=d=>C.days[d]||0,isOpen=d=>d in C.days;
// Mehrere Schläger dürfen sich auf mehrere Tage bis zum Abholtag verteilen. Am Abholtag selbst muss ein Platz frei sein.
const from=()=>add(S.d.bring||C.today,C.min),sumTo=h=>Object.keys(C.days).reduce((t,d)=>d>=from()&&d<=h?t+left(d):t,0);
const free=(d,w)=>isOpen(d)&&d>=C.today&&(w==='bring'||(d>=from()&&left(d)>0&&sumTo(d)>=S.d.r.length));
const first=()=>Object.keys(C.days).sort().find(d=>free(d,'hol'));
const holHint=()=>{const n=S.d.r.length,f=first();return `Unter dem Datum siehst du die freien Plätze pro Tag. ${n>1?`Deine ${n} Schläger können auf mehrere Tage verteilt werden. `:''}${f?`Frühester Abholtag: <b>${fd(f)}</b>.`:`Für ${plur(n)} hat es in den nächsten Monaten nicht genug freie Plätze.${mail(C.mail)?` Bitte melde dich per E-Mail: ${E(C.mail)}`:''}`}`};

const er=p=>err[p]?`<span class="e">${E(err[p])}</span>`:'';
const pid=p=>'i-'+p.replace(/\./g,'-'),get=p=>p.split('.').reduce((o,k)=>o[k],S),inv=p=>err[p]?'aria-invalid="true"':'';
const inp=(p,l,x='',s='')=>`<label class="f"><span>${l}</span><input id="${pid(p)}" data-b="${p}" value="${E(get(p))}" ${x} ${inv(p)}>${s?`<small>${s}</small>`:''}${er(p)}</label>`;
const opt=(v,l,c)=>`<option value="${E(v)}" ${v===c?'selected':''}>${E(l)}</option>`;
const opts=(l,c)=>opt('','Bitte wählen',c)+(l==='strings'?opt('own','Eigene Saite mitbringen',c):'')+C[l].map(x=>opt(x.id,`${sLab(x)} · ${chf(x.price)}`,c)).join('');
// Das Auswahlfeld liegt bewusst NICHT im <label>: Auf dem iPhone öffnet sich die Liste sonst nach der Auswahl nochmals.
const sel=(p,l,o)=>`<div class="f"><label for="${pid(p)}">${l}</label><select id="${pid(p)}" data-b="${p}" ${inv(p)}>${o}</select>${er(p)}</div>`;
const ro=l=>`<label class="f"><span>${l}</span><input readonly value="${SAME}"></label>`;
/* Zusatzfeld, das nur bei einer bestimmten Auswahl sichtbar ist. Wird ein- und ausgeblendet statt neu gezeichnet. */
const when=(p,v,h)=>`<div data-when="${p}" data-is="${v}" ${get(p)===v?'':'hidden'}>${h}</div>`;
const nav=(b,n)=>`<div class="nav">${b?`<button class="b" data-a="back">Zurück</button>`:'<span></span>'}<button class="b p" data-a="next">${n}</button></div>`;
const kgx='inputmode="decimal" autocomplete="off" maxlength="5" placeholder="z.B. 23"',ownx='placeholder="Marke und Modell, freiwillig" autocomplete="off" maxlength="80"';
function mOpts(c){const g={};C.models.forEach(([b,m])=>(g[b]=g[b]||[]).push(b+' '+m));return opt('','Keine Angabe',c)+Object.entries(g).map(([b,m])=>`<optgroup label="${E(b)}">${m.map(x=>opt(x,x,c)).join('')}</optgroup>`).join('')+opt(OTHER,'Anderes Modell',c)}
const spec=r=>`${sName(r,'main')||'Saite offen'}${r.kgM?`, ${r.kgM} kg`:''}`;
function rForm(i){const r=S.d.r[i],p=`d.r.${i}.`,m=S.d.r.length>1,ks=Object.keys(GR).filter(k=>C[k].length&&!r.svc.some(x=>x.k===k));return `<div class="${m?'rk':'g'}">${m?`<div class="row sp"><h3>Schläger ${i+1}</h3><button class="b t" data-a="delr" data-v="${i}">Entfernen</button></div>`:''}
${sel(p+'model','Schlägermodell (freiwillig)',mOpts(r.model))}${when(p+'model',OTHER,inp(p+'other','Welches Modell?','placeholder="Marke und Modell" autocomplete="off" maxlength="80"'))}
<div class="pair">${sel(p+'main','Saite längs',opts('strings',r.main))}${inp(p+'kgM','Härte längs (kg)',kgx)}</div>${when(p+'main','own',inp(p+'mainOwn','Welche Saite bringst du mit?',ownx))}
<label class="c"><input type="checkbox" id="${pid(p+'same')}" data-b="${p}same" ${r.same?'checked':''}>Quer gleich wie längs</label>
<div class="pair ${r.same?'eq':''}">${r.same?ro('Saite quer')+ro('Härte quer (kg)'):sel(p+'cross','Saite quer',opts('strings',r.cross))+inp(p+'kgC','Härte quer (kg)',kgx)}</div>${r.same?'':when(p+'cross','own',inp(p+'crossOwn','Welche Saite bringst du für quer mit?',ownx))}
${r.svc.length||ks.length?'<h3>Weitere Dienstleistungen</h3>':''}${r.svc.map((x,j)=>`<div class="svc">${sel(p+`svc.${j}.v`,GR[x.k],opts(x.k,x.v))}<button class="x" data-a="delsvc" data-v="${j}" aria-label="${GR[x.k]} entfernen">×</button></div>`).join('')}
<div class="row">${ks.map(k=>`<button class="b" data-a="addsvc" data-v="${k}">+ ${GR[k]}</button>`).join('')}</div></div>`}
const STEP={
1:()=>`<h2>Deine Angaben</h2><div class="half">${inp('d.vor','Vorname','autocomplete="given-name" maxlength="60"')}${inp('d.nach','Nachname','autocomplete="family-name" maxlength="60"')}</div>
${inp('d.tel','Handy-Nummer','type="tel" autocomplete="tel" maxlength="25" placeholder="079 123 45 67"','An diese Nummer erhältst du per WhatsApp den Link zur Auftragsbestätigung.')}
<label class="hp" aria-hidden="true">Webseite<input id="i-d-website" data-b="d.website" tabindex="-1" autocomplete="off" value="${E(S.d.website)}"></label>${nav(0,'Weiter zur Bespannung')}`,
2:()=>`<h2>Deine Bespannung</h2>${mail(C.mail)?`<div class="help"><span>Unsicher bei Saite oder Härte?</span> <a href="mailto:${E(C.mail)}?subject=Beratung%20Bespannung">Beratung per E-Mail anfragen</a> <span class="h">${E(C.mail)}</span></div>`:''}
${S.d.r.map((r,i)=>i===S.act?rForm(i):`<div class="rk row sp"><div><h3>Schläger ${i+1}${r.model?': '+E(mName(r)):''}</h3><p class="h">${E(spec(r))} · ${chf(rPrice(r))}</p></div><button class="b" data-a="act" data-v="${i}">Bearbeiten</button></div>`).join('')}
<div class="more"><button class="b" data-a="addr">+ Weiteren Schläger</button><button class="b" data-a="dupr">+ Weiteren mit gleicher Bespannung</button></div>
<label class="f"><span>Bemerkung (freiwillig)</span><textarea id="i-note" data-b="d.note" rows="2" maxlength="500">${E(S.d.note)}</textarea></label>${nav(1,'Weiter zum Termin')}`,
3:()=>`<h2>Dein Termin</h2><div class="pick">${[['bring','Schläger bringen'],['hol','Schläger abholen']].map(([k,l])=>`<button data-a="which" data-v="${k}" aria-pressed="${S.which===k}" ${k==='hol'&&!S.d.bring?'disabled':''}>${l}<b>${fd(S.d[k])||'Tag wählen'}</b></button>`).join('')}</div>${er('date')}${cal()}
<p class="h">${S.which==='hol'?holHint():'Wähle zuerst den Tag, an dem du vorbeikommst. Danach siehst du die freien Plätze zum Abholen.'}</p>${nav(1,'Auftrag prüfen')}`,
4:()=>`<h2>Stimmt alles?</h2><div class="box">${sumDraft()}</div>${sel('d.pay','Wie möchtest du bezahlen?',opt('','Bitte wählen',S.d.pay)+pays().map(k=>opt(k,PAY[k],S.d.pay)).join(''))}<p>Nach dem Absenden prüfen wir deinen Auftrag und schicken dir eine WhatsApp-Nachricht. Erst mit deiner Bestätigung auf dem Handy wird er verbindlich.</p>${fail?`<p class="err" role="alert">${E(fail)}</p>`:''}<div class="nav"><button class="b" data-a="back" ${busy?'disabled':''}>Zurück</button><button class="b y" data-a="send" ${busy?'disabled':''}>${busy?'Wird gesendet…':'Auftrag absenden'}</button></div>`};
function cal(){const ym=S.month,[y,m]=ym.split('-').map(Number),n=new Date(y,m,0).getDate(),o=(new Date(y,m-1,1).getDay()+6)%7,d0=S.d,hol=S.which==='hol',last=add(C.today,120).slice(0,7);let h='';
  for(let i=1;i<=n;i++){const d=`${ym}-${p2(i)}`,s=d===d0.bring||d===d0.hol,mid=d0.bring&&d0.hol&&d>d0.bring&&d<d0.hol,l=left(d),show=hol&&isOpen(d)&&d>=add(d0.bring||C.today,C.min);
    h+=`<button data-a="day" data-v="${d}" ${i===1?`style="grid-column:${o+1}"`:''} class="${s?'sel':mid?'mid':''}${show?' n':''}" aria-label="${fd(d)}${show?`, ${l} Plätze frei`:''}" ${s?'aria-pressed="true"':''} ${free(d,S.which)?'':'disabled'}>${i}${show?`<small>${l?l+' frei':'voll'}</small>`:''}</button>`}
  return `<div class="g" style="gap:8px"><div class="row sp"><button class="b" data-a="mon" data-v="-1" aria-label="Vorheriger Monat" ${ym<=C.today.slice(0,7)?'disabled':''}>‹</button><h3>${MO[m-1]} ${y}</h3><button class="b" data-a="mon" data-v="1" aria-label="Nächster Monat" ${ym>=last?'disabled':''}>›</button></div><div class="cal">${WO.map(i=>`<span>${WD[i]}</span>`).join('')}${h}</div></div>`}
const dl=r=>`<dl class="sum">${r.map(([a,b])=>`<dt>${a}</dt><dd>${E(b)}</dd>`).join('')}</dl>`;
/* Zusammenfassung: o = {kunde,handy,rs:[{model,lines}],note,bring,hol,pay,total} */
const sumHtml=o=>dl([['Kunde',o.kunde],['Handy',o.handy]])+o.rs.map((r,i)=>`<div class="rs"><b>Schläger ${i+1}${r.model?': '+E(r.model):''}</b>${dl(r.lines)}</div>`).join('')+`<div class="rs">${dl([...(o.note?[['Bemerkung',o.note]]:[]),['Bringen',fd(o.bring)],['Abholen',fd(o.hol)],...(PAY[o.pay]?[['Bezahlung',PAY[o.pay]]]:[])])}</div><div class="to"><span>Total</span><span>${chf(o.total)}</span></div>`;
function sumDraft(){const d=S.d;return sumHtml({kunde:d.vor+' '+d.nach,handy:d.tel,note:d.note,bring:d.bring,hol:d.hol,pay:d.pay,total:total(d),rs:d.r.map(r=>({model:r.model?mName(r):'',lines:[['Längs',`${sName(r,'main')}, ${r.kgM} kg`],['Quer',r.same?SAME:`${sName(r,'cross')}, ${r.kgC} kg`],...r.svc.map(x=>[GS[x.k],(item(x.k,x.v)||{}).name]),['Preis',chf(rPrice(r))]]}))})}
function sumOrder(o){return sumHtml({kunde:o.vor+' '+o.nach,handy:o.tel,note:o.note,bring:o.bring,hol:o.hol,pay:o.pay,total:o.total,rs:o.r.map(r=>({model:r.model,lines:[['Längs',`${r.main}, ${r.tMain} kg`],['Quer',!r.cross&&r.tCross===r.tMain?SAME:`${r.cross||r.main}, ${r.tCross} kg`],...r.items.map(x=>['Zusatz',x.name]),['Preis',chf(r.price)]]}))})}
function racket(){let a='',b='';const cx=110,cy=112,rx=78,ry=98;
  for(let i=-7;i<=7;i++){const x=i*9.6,h=ry*Math.sqrt(1-(x/rx)**2);a+=`M${cx+x} ${cy-h}V${cy+h}`}
  for(let i=-8;i<=8;i++){const y=i*10.6,w=rx*Math.sqrt(1-(y/ry)**2);b+=`M${cx-w} ${cy+y}H${cx+w}`}
  return `<svg viewBox="0 0 220 300" role="img" aria-label="Schläger mit Längs- und Quersaiten"><path d="${b}" stroke="#f0a400" stroke-width="1.6"/><path d="${a}" stroke="#2f8bf5" stroke-width="1.8"/><path d="M80 200Q100 228 103 254M140 200Q120 228 117 254" fill="none" stroke="#0b4da2" stroke-width="8"/><ellipse cx="110" cy="112" rx="82" ry="102" fill="none" stroke="#0b4da2" stroke-width="8"/><path d="M99 250h22v50h-22z" fill="#1f3b57"/><path d="M99 262l22-8M99 276l22-8M99 290l22-8" stroke="#0b4da2" stroke-width="2"/></svg>`}
function side(){const d=S.d,m=d.r.length>1,r=d.r[S.act]||d.r[0],k=(n,g)=>[n,g?g+' kg':''].filter(Boolean).join(', ')||'noch offen';
  return `${racket()}${m?`<h3>Schläger ${S.act+1} von ${d.r.length}</h3>`:''}<dl><dt><i class="key" style="background:#2f8bf5"></i>Längs</dt><dd>${E(k(sName(r,'main'),r.kgM))}</dd><dt><i class="key" style="background:#f0a400"></i>Quer</dt><dd>${r.same?SAME:E(k(sName(r,'cross'),r.kgC))}</dd>${r.svc.map(x=>`<dt>${GS[x.k]}</dt><dd>${E((item(x.k,x.v)||{}).name||'noch offen')}</dd>`).join('')}<dt>Bringen</dt><dd>${fd(d.bring)||'noch offen'}</dd><dt>Abholen</dt><dd>${fd(d.hol)||'noch offen'}</dd></dl>${total(d)?`<div class="tot"><span>Total</span><span>${chf(total(d))}</span></div>`:''}`}
function check(n){const d=S.d;err={};
  if(n===1){if(!d.vor.trim())err['d.vor']='Bitte Vornamen eingeben';if(!d.nach.trim())err['d.nach']='Bitte Nachnamen eingeben';const t=phone(d.tel);if(t)d.tel=t;else err['d.tel']='Bitte eine gültige Handy-Nummer eingeben, z.B. 079 123 45 67'}
  if(n===2){let f=-1;d.r.forEach((r,i)=>{const p=`d.r.${i}.`,c=Object.keys(err).length,K=k=>{if(!/^\d{1,2}([.,]\d{1,2})?$/.test(r[k].trim())||num(r[k])<10||num(r[k])>40)err[p+k]='Bitte 10 bis 40 kg eingeben'};
    const s=k=>{if(r[k]!=='own'&&!item('strings',r[k]))err[p+k]='Bitte Saite wählen'};s('main');K('kgM');if(!r.same){s('cross');K('kgC')}r.svc.forEach((x,j)=>{if(!item(x.k,x.v))err[p+`svc.${j}.v`]='Bitte auswählen oder Zeile entfernen'});
    if(f<0&&Object.keys(err).length>c)f=i});if(f>=0&&!Object.keys(err).some(k=>k.startsWith(`d.r.${S.act}.`)))S.act=f}
  if(n===3&&!(d.bring&&d.hol&&free(d.bring,'bring')&&free(d.hol,'hol')))err.date=d.hol&&!free(d.hol,'hol')?'Bis zu diesem Tag hat es nicht genug freie Plätze. Bitte einen späteren Abholtag wählen.':'Bitte Abgabetag und Abholtag wählen';
  if(n===4&&!pays().includes(d.pay))err['d.pay']='Bitte Bezahlung wählen';
  return !Object.keys(err).length}

/* Bestätigungsseite: Link aus der WhatsApp-Nachricht, https://tennisandmore.ch/#<geheimer Schlüssel> */
let T='',O=null,agree=false;
const cond=o=>`<div class="box"><b>Konditionen</b><ul><li>Arbeit ${chf(o.r[0].labor)} pro Schläger, dazu Saite und Griffband gemäss Preisliste</li><li>Bei zwei verschiedenen Saiten zählt der Mittelwert beider Preise</li><li>Bei einer eigenen Saite entfällt ihr Preis</li></ul>${o.cond?`<p style="white-space:pre-line">${E(o.cond)}</p>`:''}</div>`;
function vConfirm(){const o=O;let b;
  if(o.st==='best')b=`<h2>Auftrag Nr. ${o.no} ist bestätigt</h2><p>Danke, ${E(o.vor)}. Bitte bring ${plur(o.r.length)} am <b>${fd(o.bring)}</b> vorbei:</p><p><b>${E(o.name)}</b><br>${E(addr(o.address)).replace(/\n|&#10;/g,'<br>')}</p><p>Abholbereit am <b>${fd(o.hol)}</b>.${o.pay==='twint'?' Für die Bezahlung im Voraus erhältst du eine TWINT-Anfrage.':''}</p><div class="box">${sumOrder(o)}</div>`;
  else if(o.st==='abgelehnt')b=`<h2>Auftrag Nr. ${o.no} wurde abgelehnt</h2><p>Der Auftrag wird nicht ausgeführt.</p><div><a class="b p lk" href="./">Neuen Auftrag erfassen</a></div>`;
  else b=`<h2>Auftrag Nr. ${o.no}</h2><div class="box">${sumOrder(o)}</div>${cond(o)}<label class="c"><input type="checkbox" id="agree" ${agree?'checked':''}>Ich bin mit den Konditionen einverstanden</label>${er('agree')}${fail?`<p class="err" role="alert">${E(fail)}</p>`:''}<button class="b p" data-a="yes" ${busy?'disabled':''}>${busy?'Einen Moment…':'Auftrag verbindlich bestätigen'}</button><button class="b t" data-a="no" ${busy?'disabled':''}>Das stimmt nicht, Auftrag ablehnen</button>`;
  return `<div class="narrow g">${b}</div>`}
function vForm(){const n=S.step;if(S.done)return `<div class="narrow g"><h2>Danke, ${E(S.done.vor)}. Jetzt fehlt nur noch deine Bestätigung.</h2><p>Dein Auftrag Nr. <b>${E(S.done.no)}</b> über <b>${chf(S.done.total)}</b> ist bei uns eingegangen. Du erhältst von uns eine WhatsApp-Nachricht an <b>${E(S.done.tel)}</b>. Öffne den Link darin und bestätige den Auftrag.</p><p>Deine Plätze sind drei Tage reserviert. Ohne Bestätigung wird der Auftrag nicht ausgeführt.</p><div><button class="b" data-a="fresh">Weiteren Auftrag erfassen</button></div></div>`;
  return `<div class="two"><section><div class="steps">${['Kunde','Bespannung','Termin'].map((l,i)=>`<button data-a="step" data-v="${i+1}" class="${i+1===n?'on':i+1<n?'ok':''}" ${i+1===n?'aria-current="step"':''} ${i+1<n&&!busy?'':'disabled'}><b>${i+1}</b>${l}</button>`).join('')}</div><div class="g">${STEP[n]()}</div></section><aside id="side" aria-label="Dein Auftrag">${side()}</aside></div>`}
const info=(h,t,btn='')=>`<div class="narrow g"><h2>${h}</h2><p>${t}</p>${btn}</div>`;
let view=()=>'';
function draw(top){const f=document.activeElement&&document.activeElement.id;$('#m').innerHTML=view();if(top)scrollTo(0,0);else if(f){const e=document.getElementById(f);if(e&&e.tagName!=='SELECT')e.focus({preventScroll:true})};if(C&&!T)save()}
// Auf Touch-Geräten kein Auswahlfeld von selbst aktivieren, das würde die Liste öffnen
const foc=e=>{if(e&&!(e.tagName==='SELECT'&&matchMedia('(pointer:coarse)').matches))e.focus()};
const bad=()=>{draw();foc($('[aria-invalid=true]'))},R=()=>S.d.r[S.act];
const newR=r=>{if(S.d.r.length>=10)return;S.d.r.push(r);S.act=S.d.r.length-1;err={};draw();foc($('#'+pid(`d.r.${S.act}.model`)))};
async function answer(yes){if(busy)return;err={};fail='';if(yes&&!agree){err.agree='Bitte zuerst den Konditionen zustimmen';return draw()}busy=true;draw();
  try{O=await rpc('web_answer',{p_tok:T,p_yes:yes});busy=false;draw(1)}catch(e){fail=e.message;busy=false;draw()}}
const A={
 back(){err={};fail='';S.step--;draw(1)},step(v){err={};fail='';S.step=+v;draw(1)},next(){if(check(S.step)){S.step++;draw(1)}else bad()},
 act(v){S.act=+v;draw()},addr(){if(check(2))newR(nr());else bad()},dupr(){if(check(2))newR(JSON.parse(JSON.stringify(R())));else bad()},
 delr(v){S.d.r.splice(+v,1);S.act=Math.max(0,Math.min(S.act,S.d.r.length-1));err={};draw()},
 addsvc(v){R().svc.push({k:v,v:''});draw();foc($('#'+pid(`d.r.${S.act}.svc.${R().svc.length-1}.v`)))},delsvc(v){R().svc.splice(+v,1);err={};draw()},
 which(v){S.which=v;draw()},mon(v){const [y,m]=S.month.split('-').map(Number);S.month=iso(new Date(y,m-1+ +v,1)).slice(0,7);draw()},
 day(v){err={};S.d[S.which]=v;if(S.which==='bring'){if(S.d.hol&&!free(S.d.hol,'hol'))S.d.hol='';S.which='hol';const f=first();if(f&&f.slice(0,7)>S.month)S.month=f.slice(0,7)}draw()},
 async send(){if(busy)return;for(const n of [1,2,3,4])if(!check(n)){S.step=n;return bad()}busy=true;fail='';draw();const d=S.d;
   try{const r=await rpc('web_submit',{p:{...d,r:d.r.map(r=>({...r,model:r.model?mName(r):'',kgM:r.kgM.replace(',','.'),kgC:r.kgC.replace(',','.')}))}});S={...S,step:1,act:0,which:'bring',d:blank(),done:{...r,vor:d.vor,tel:d.tel}};busy=false;draw(1)}
   catch(e){fail=e.message;try{C=await rpc('web_catalog')}catch(_){}busy=false;if(!C.active)return boot();if(S.d.hol&&!free(S.d.hol,'hol')){S.d.hol='';S.which='hol';S.step=3;err={date:fail};fail=''}draw()}},
 fresh(){S.done=null;S.step=1;boot()},retry(){boot()},yes(){answer(true)},no(){answer(false)}};
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b&&!b.disabled)A[b.dataset.a](b.dataset.v)});
document.addEventListener('input',e=>{const t=e.target;if(t.id==='agree'){agree=t.checked;delete err.agree;return}const b=t.dataset.b;if(!b)return;
  const k=b.split('.'),l=k.pop();let o=S;k.forEach(x=>o=o[x]);o[l]=t.type==='checkbox'?t.checked:t.value;delete err[b];
  if(t.type==='checkbox')return draw();
  // Auswahlfelder nie neu zeichnen: Auf dem Handy würde sich die Liste sonst gleich nochmals öffnen.
  if(t.tagName==='SELECT'){t.removeAttribute('aria-invalid');t.closest('.f')?.querySelector('.e')?.remove();document.querySelectorAll('[data-when]').forEach(w=>{if(w.dataset.when===b)w.hidden=t.value!==w.dataset.is})}
  save();if($('#side'))$('#side').innerHTML=side()});
/* Seiten im weissen Banner. Texte und Saiten kommen aus dem Auftragsbuch (web_pages). */
let P=null,run=0;
/* Menüname, Titel, Untertitel. Eigene Angaben aus dem Auftragsbuch haben Vorrang. */
const PAGES={auftrag:['Auftrag erfassen','Bespannungsauftrag erfassen','Drei kurze Schritte, danach bestätigst du den Auftrag auf deinem Handy.'],saiten:['Saiten','Saiten','Diese Saiten kannst du bei mir auswählen.'],ueber:['Über tennisandmore.ch','Über tennisandmore.ch','']};
const tt=(h,i)=>{const k=h.slice(1),v=((P&&P.titles||{})[k]||{})['mhs'[i]];return typeof v==='string'&&(v.trim()||i===2)?v.trim():PAGES[k][i]};
const isPage=h=>Object.hasOwn(PAGES,h.slice(1));
const head=h=>{$('#ti').textContent=tt(h,1);$('#su').textContent=tt(h,2)};
const has=h=>h==='#auftrag'||!!P&&(h==='#saiten'?P.strings.length>0:!!P.about);
function nav_(cur){const l=Object.keys(PAGES).map(k=>'#'+k).filter(has),n=$('#nav');n.hidden=l.length<2;n.innerHTML=l.map(h=>`<a href="${h}" ${h===cur?'aria-current="page"':''}>${E(tt(h,0))}</a>`).join('')}
/* Einfache Formatierung: **fett**, *kursiv*, «## Titel», «- Aufzählung». Zuerst wird alles unschädlich gemacht, dann formatiert. */
function para(t){const inl=x=>E(x).replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g,'<strong>$1</strong>').replace(/\*(?=[^\s*])([^*]*?)(?<=[^\s*])\*/g,'<em>$1</em>');let h='',p=[],l=[];
  const end=()=>{if(p.length)h+=`<p>${p.join('<br>')}</p>`;if(l.length)h+=`<ul>${l.map(x=>`<li>${x}</li>`).join('')}</ul>`;p=[];l=[]};
  String(t).split(/\r?\n/).forEach(z=>{z=z.trim();let m;if(!z)end();else if(m=/^#{1,3}\s+(.+)$/.exec(z)){end();h+=`<h3>${inl(m[1])}</h3>`}else if(m=/^[-•]\s+(.+)$/.exec(z)){if(p.length)end();l.push(inl(m[1]))}else{if(l.length)end();p.push(inl(z))}});end();return h}
const toOrder=()=>`<div><a class="b p lk" href="#auftrag">${E(tt('#auftrag',0))}</a></div>`;
let IM=null; // Bilder der Saiten, erst auf der Seite «Saiten» geladen
const vSaiten=()=>`<div class="g">${P.intro?`<div class="card g">${para(P.intro)}</div>`:''}<div class="strs">${P.strings.map(x=>`<article class="card">${x.img?`<div class="pic">${IM&&/^data:image\/jpeg;base64,/.test(IM[x.id]||'')?`<img src="${E(IM[x.id])}" alt="${E(x.name)}">`:''}</div>`:''}<h2>${E(x.name)}</h2><p class="h">${E([x.type,x.gauge?x.gauge+' mm':''].filter(Boolean).join(' · '))}</p>${para(x.text)}<p class="pr">${chf(x.price)}</p></article>`).join('')}</div><p class="h">Preise pro Schläger für die Saite, dazu kommt die Arbeit.</p>${toOrder()}</div>`;
const vUeber=()=>`<div class="narrow wide g">${para(P.about)}${toOrder()}</div>`;
// Telefonnummern aus der Quittungsadresse nie anzeigen
const addr=a=>String(a||'').replace(/[ \t,;·|]*(?:(?:tel|telefon|mobile?|natel|handy|phone)[.: \t]*)?(?:\+|\b00?)\d[\d ()\/.'-]{7,}\d/gi,'').split(/\r?\n/).map(z=>z.trim()).filter(Boolean).join('\n');
function foot(x){$('#fo').textContent=[x.name,addr(x.address).replace(/\n/g,', ')].filter(Boolean).join(', ');$('#dsmail').textContent=mail(x.mail)?' an '+x.mail:''}
async function boot(){const me=++run,h=location.hash,m=/^#(?:b=)?([0-9a-f]{32}|[2-9a-km-np-z]{12})$/.exec(h);T=m?m[1]:'';err={};fail='';busy=false;agree=false;view=()=>'<p>Wird geladen…</p>';
  if(T){$('#ti').textContent='Auftrag bestätigen';$('#su').textContent='Bitte prüfe deine Angaben und bestätige den Auftrag.'}else if(P&&(!isPage(h)||has(h)))head(isPage(h)?h:'#auftrag');draw();
  if(!P)try{P=await rpc('web_pages')}catch(e){P=null}
  if(me!==run)return;const pg=isPage(h)&&has(h)?h:'#auftrag',dt=T?'Auftrag bestätigen':tt(pg,0);nav_(T?'':pg);document.title=dt+(/tennisandmore/i.test(dt)?'':', tennisandmore.ch');if(!T)head(pg);
  if(!T&&pg!=='#auftrag'){foot(P);view=pg==='#saiten'?vSaiten:vUeber;draw(1);
    if(pg==='#saiten'&&!IM&&P.strings.some(x=>x.img))try{const i=await rpc('web_images');IM=i||{};if(me===run)draw()}catch(e){}
    return}
  try{
    if(T){O=await rpc('web_order',{p_tok:T});if(me!==run)return;if(O)foot(O);view=O?vConfirm:()=>info('Diesen Auftrag gibt es nicht mehr','Bitte prüfe, ob du den ganzen Link geöffnet hast.','<div><a class="b p lk" href="./">Neuen Auftrag erfassen</a></div>')}
    else{const c=await rpc('web_catalog');if(me!==run)return;C=c;foot(C);if(!C.active){$('#su').textContent='';view=()=>info('Zurzeit nehmen wir online keine Aufträge an',mail(C.mail)?`Bitte melde dich per E-Mail: <a href="mailto:${E(C.mail)}">${E(C.mail)}</a>`:'Bitte versuche es später nochmals.')}
      else{load();if(!S.month||S.month<C.today.slice(0,7))S.month=C.today.slice(0,7);S.act=Math.min(S.act,S.d.r.length-1);
        for(let n=1;n<S.step;n++)if(!check(n)){S.step=n;break}err={};view=vForm}}
  }catch(e){if(me!==run)return;view=()=>info('Keine Verbindung',E(e.message),'<div><button class="b p" data-a="retry">Nochmals versuchen</button></div>')}
  draw()}
addEventListener('hashchange',boot);
boot();
}
