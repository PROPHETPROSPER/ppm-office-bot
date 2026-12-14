/**
 * Install in a private standalone Apps Script project, accessible only to the owner.
 * Set Script Properties PPM_BOT_TOKEN, PPM_TEAM_CHAT_ID, PPM_OWNER_CHAT_ID.
 * Run previewDallasDelivery to inspect, then installDallasDelivery to enable.
 * Reads the shared tracker. Uses outbound Telegram calls only.
 */
const DALLAS_TRACKER = '1FJkLBxZw300UIYXDfG5JiqqW2_CHaS7Nxu4mackFvYw';
const DALLAS_ZONE = 'America/Chicago';
const TRACKER_LINK = 'https://docs.google.com/spreadsheets/d/' + DALLAS_TRACKER + '/edit';
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

function dallasDateKey(value, defaultYear) {
  const match = String(value).trim().match(/^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?$/);
  if (!match || MONTHS.indexOf(match[1]) < 0) return '';
  const year = match[3] || defaultYear;
  if (!year) return '';
  return [year, String(MONTHS.indexOf(match[1])+1).padStart(2,'0'), match[2].padStart(2,'0')].join('-');
}

function buildDallasDelivery(today, actions, messages) {
  const due = actions.map(row => ({date:dallasDateKey(row[0]), name:row[1], owner:row[2], status:row[3]}))
    .filter(task => task.date && task.date <= today && task.status === 'Open')
    .sort((a,b) => a.date.localeCompare(b.date));
  const lines = due.slice(0,12).map(task => '• ' + task.date + ' — ' + task.name + ' (' + task.owner + ')');
  if (due.length > lines.length) lines.push('Additional open items: ' + (due.length-lines.length));
  if (!lines.length) lines.push('No open tasks due today.');
  const items = [{key:'team-'+today, target:'team', text:['PPP/PPM team checklist', today, ...lines, TRACKER_LINK].join('\n')}];
  for (const row of messages) {
    // Existing December campaign dates are stored as text without the year.
    if (dallasDateKey(row[0], '2026') !== today || !/group|private draft to prophet/i.test(row[3])) continue;
    if (!row[2]) continue;
    // The owner can fill in missing details before forwarding. Never send drafts to staff.
    items.push({key:'draft-'+today+'-'+row[1]+'-'+row[3], target:'owner', text:row[2]});
  }
  return items;
}

function previewDallasDelivery() {
  const sheet = SpreadsheetApp.openById(DALLAS_TRACKER);
  const read = name => sheet.getSheetByName(name).getDataRange().getDisplayValues().slice(1);
  const today = Utilities.formatDate(new Date(), DALLAS_ZONE, 'yyyy-MM-dd');
  return buildDallasDelivery(today,read('Actions'),read('Messages'));
}

function dallasTelegram(method, token, payload) {
  let response;
  try {
    response = UrlFetchApp.fetch('https://api.telegram.org/bot'+token+'/'+method, {
      method:'post',contentType:'application/json',payload:JSON.stringify(payload),muteHttpExceptions:true
    });
  } catch (_) { throw new Error('Telegram transport error. Check delivery before retrying.'); }
  const result = JSON.parse(response.getContentText());
  if (!result.ok) throw new Error('Telegram rejected '+method+' (code '+result.error_code+').');
  return result.result;
}

function runDallasDelivery() {
  if (Utilities.formatDate(new Date(), 'America/Chicago', 'yyyy-MM-dd') < '2026-12-18') return;
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('PPM_BOT_TOKEN');
    const chats = {team:props.getProperty('PPM_TEAM_CHAT_ID'),owner:props.getProperty('PPM_OWNER_CHAT_ID')};
    if (!token || !/^-\d+$/.test(chats.team) || !/^\d+$/.test(chats.owner)) throw new Error('Configure both destination IDs and the bot token in private Script Properties.');
    const bot = dallasTelegram('getMe',token,{});
    if (String(bot.username).toLowerCase() !== 'ppmofficebot') throw new Error('Expected @PPMOfficeBot.');
    for (const target of ['team','owner']) {
      const chat = dallasTelegram('getChat',token,{chat_id:chats[target]});
      if (String(chat.id)!==chats[target] || !(target==='team'?['group','supergroup']:['private']).includes(chat.type)) throw new Error('Incorrect '+target+' destination.');
    }
    for (const item of previewDallasDelivery()) {
      const key = 'dallas:'+item.key;
      if (props.getProperty(key)) continue;
      if (item.text.length>4000) throw new Error('Message too long. Shorten the tracker text.');
      // Ambiguous network failures stay pending. Check Telegram before clearing that item.
      props.setProperty(key,'pending');
      const sent = dallasTelegram('sendMessage',token,{chat_id:chats[item.target],text:item.text});
      props.setProperty(key,'sent:'+sent.message_id);
    }
  } finally { lock.releaseLock(); }
}

function installDallasDelivery() {
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction()==='runDallasDelivery')) {
    ScriptApp.newTrigger('runDallasDelivery').timeBased().everyDays(1).atHour(8).inTimezone(DALLAS_ZONE).create();
  }
}
