// Standalone Apps Script. Set private Script Properties before use.
// DFW_SENDER must be the approved ministry mailbox. DFW_BOOK is the source spreadsheet ID.
// DFW_TAB_ID is the numeric Facebook worksheet ID. DFW_INVITE is the Dallas invite.
// Run checkDallasEmail first, then installDallasEmail. No applicant mail during setup.
const DFW = {
  get sender(){return PropertiesService.getScriptProperties().getProperty('DFW_SENDER')||'';},
  get book(){return PropertiesService.getScriptProperties().getProperty('DFW_BOOK');},
  source:'DFW FREE 1-1 (v2)', zone:'America/Chicago',
  first:'2026-12-18', last:'2027-02-20', log:'Dallas email receipts'
};

function checkDallasEmail() {
  testDallasEmail();
  const env = dfwEnvironment_();
  console.log('Sender and source verified. Rows: '+env.rows.length+'. No messages sent.');
}

function installDallasEmail() {
  checkDallasEmail();
  const jobs = ScriptApp.getProjectTriggers().filter(j=>j.getHandlerFunction()==='sendDallasReceipts');
  if(jobs.length>1) throw Error('Check duplicate triggers.');
  if(!jobs.length) ScriptApp.newTrigger('sendDallasReceipts').timeBased().everyMinutes(5).create();
}

function dfwEnvironment_() {
  if(!DFW.sender||Session.getEffectiveUser().getEmail().toLowerCase()!==DFW.sender) throw Error('Use the ministry info account only.');
  const invite=PropertiesService.getScriptProperties().getProperty('DFW_INVITE')||'';
  if(!/^https:\/\/t\.me\/\+[A-Za-z0-9_-]{12,}$/.test(invite)) throw Error('Missing Dallas invite.');
  const book=SpreadsheetApp.openById(DFW.book);
  const src=book.getSheetByName(DFW.source);
  if(!src||String(src.getSheetId())!==PropertiesService.getScriptProperties().getProperty('DFW_TAB_ID')) throw Error('Check DFW source.');
  const rows=src.getRange(1,1,Math.max(src.getLastRow(),1),18).getDisplayValues();
  const head=rows.shift();
  if(head[0]!=='id'||head[1]!=='created_time'||head[12]!=='how_would_you_like_to_attend_your_1-on-1_session?'||head[13]!=='full_name'||head[15]!=='email') throw Error('Form layout changed.');
  const headers=['Facebook ID','Email fingerprint','Mode','Result','Dallas time'];
  let log=book.getSheetByName(DFW.log);
  if(!log){
    log=book.insertSheet(DFW.log);
    log.getRange('A1:E1').setValues([headers]).setBackground('#12324a').setFontColor('#ffffff').setFontWeight('bold');
    log.setFrozenRows(1);
    log.setColumnWidths(1,5,190);
    log.getRange('A:A').setNumberFormat('@');
  }
  if(log.getRange('A1:E1').getDisplayValues()[0].join('|')!==headers.join('|')) throw Error('Receipt log changed.');
  const rawDates=rows.length?src.getRange(2,2,rows.length,1).getValues():[];
  rows.forEach((r,i)=>{
    const v=rawDates[i][0];
    const date=v instanceof Date?v:new Date(String(v).replace(/([+-]\d\d)(\d\d)$/,'$1:$2'));
    if(isNaN(date.getTime())||date>new Date()||Utilities.formatDate(date,DFW.zone,'yyyy-MM-dd')<DFW.first)r[1]='';
  });
  const cases=book.getSheetByName('Dallas case log').getDataRange().getDisplayValues().slice(1);
  return {rows,log,invite,cases};
}

function dfwBody_(mode,invite) {
  const next=mode==='Online'?'Please reply with your time zone and two times that work for you. We’ll email you about availability.':'Please reply with the days and times you’re available in Dallas. Wait for a confirmed time and location before travelling.';
  return ['Blessings,','Thank you for requesting a free '+(mode==='Online'?'online':'in-person')+' one-on-one with Prophet Prosper. We received your request. Your appointment is still pending and no payment is required.',next,'To stay connected for Dallas prayer gatherings, Zoom invitations and ministry updates, you’re welcome to join us on Telegram.','Download Telegram if needed\nhttps://telegram.org/apps','Join Prophet Prosper Ministries Dallas TX\n'+invite,'For scheduling help, reply to this email.','Prophet Prosper Ministries'].join('\n\n');
}

function dfwPlan_(rows,history,cases,digest) {
  const ids=new Set(), emails=new Set(), result=[];
  for(const r of history) {ids.add(r[0]);emails.add(r[1]);}
  for(const r of cases) if(r[5]||/^(Acknowledged|Offered|Booked|Completed|Closed|Waitlist)$/i.test(r[2])) ids.add(r[0]);
  const clean=r=>String(r[15]||'').trim().toLowerCase();
  const byEmail=new Map(), byId=new Map();
  const add=(m,k,v)=>{if(!m.has(k))m.set(k,new Set());m.get(k).add(v);};
  for(const r of rows) {
    const email=clean(r), id=r[0], mode=String(r[12]).toLowerCase();
    const online=/online|virtual|zoom/.test(mode), local=/in[\s_-]?person|face[\s_-]?to[\s_-]?face/.test(mode);
    if(ids.has(id)&&email) emails.add(digest(email));
    if(!/^(l:)?\d{5,}$/.test(id)||!r[1]||!r[13].trim()||online===local||!/^[-a-z0-9._%+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) continue;
    const kind=online?'Online':'In person', fingerprint=digest(email);
    add(byEmail,email,r[13].trim().toLowerCase()+'|'+kind);
    add(byId,id,email);
    result.push({id,email,kind,fingerprint});
  }
  return result.filter(x=>{
    if(ids.has(x.id)||emails.has(x.fingerprint)||byEmail.get(x.email).size>1||byId.get(x.id).size>1)return false;
    ids.add(x.id); emails.add(x.fingerprint);return true;
  });
}

function sendDallasReceipts() {
  const now=new Date(), day=Utilities.formatDate(now,DFW.zone,'yyyy-MM-dd');
  if(day<DFW.first||day>DFW.last)return;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  try {
    const {rows,log,invite,cases}=dfwEnvironment_();
    const history=log.getDataRange().getDisplayValues().slice(1);
    const digest=s=>Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,s));
    const jobs=dfwPlan_(rows,history,cases,digest);
    for(const j of jobs.slice(0,Math.min(20,MailApp.getRemainingDailyQuota()))) {
      const pos=log.getLastRow()+1;
      log.getRange(pos,1,1,5).setValues([[j.id,j.fingerprint,j.kind,'Pending review',Utilities.formatDate(new Date(),DFW.zone,'yyyy-MM-dd HH:mm:ss')]]);
      SpreadsheetApp.flush();
      // An ambiguous send remains reserved. Reconcile with Sent before any manual retry.
      MailApp.sendEmail({to:j.email,replyTo:DFW.sender,name:'Prophet Prosper Ministries',subject:'We received your free Dallas one-on-one request',body:dfwBody_(j.kind,invite)});
      log.getRange(pos,4).setValue('Sent');
      SpreadsheetApp.flush();
    }
  } finally {lock.releaseLock();}
}

function testDallasEmail(){
  const row=(id,email,mode,name='Sam')=>{const r=Array(18).fill('');r[0]=id;r[1]='2026-12-18';r[12]=mode;r[13]=name;r[15]=email;return r;};
  const a=row('l:12345',' A@example.org ','Online'),b=row('22345','b@example.org','in_person');
  const plan=(rows,h=[],c=[])=>dfwPlan_(rows,h,c,x=>x);
  const j=plan([a,b,row('32345','a@example.org','online'),row('42345','bad','online'),row('52345','c@example.org','')]);
  if(j.length!==2||j[0].kind!=='Online'||j[1].kind!=='In person'||plan([a,b],[[a[0],'a@example.org','Online','Pending review']],[['22345','','Booked']]).length||plan([a,row('62345','a@example.org','in person')]).length||plan([a,row('l:12345','d@example.org','Online')]).length) throw Error('Deduplication test failed');
  for(const item of j) if(!dfwBody_(item.kind,'INVITE').includes('INVITE'))throw Error('Invite missing');
  console.log('Both modes, duplicate and conflicting requests, booking history and invalid data passed.');
}