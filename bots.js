/* ВСПЫШКА — простые боты и мини-приложения.
   Работает отдельно от обычных аккаунтов и обычных личных сообщений. */
(() => {
  'use strict';

  const BOT_FUNCTION_ID = '6b200082000b8b5e7389'; // Заменить после создания Appwrite Function
  const BOT_LABEL = '<span class="bot-label"><i class="fas fa-robot"></i> БОТ</span>';
  let botCache = [];
  let currentBot = null;

  const css = `
    .bot-label{display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:8px;background:rgba(56,189,248,.15);color:#38bdf8;font-size:10px;font-weight:800;vertical-align:middle}
    .bots-entry{margin:12px 15px;padding:13px 15px;border:1px solid var(--glass-border);border-radius:15px;background:var(--glass-bg);display:flex;align-items:center;justify-content:space-between;gap:10px}
    .bots-entry button,.bot-action{border:0;border-radius:12px;padding:10px 14px;background:var(--accent);color:#111;font-weight:800;cursor:pointer}
    .bot-card{margin:10px 15px;padding:14px;border:1px solid var(--glass-border);border-radius:16px;background:var(--card-bg)}
    .bot-modal{position:fixed;inset:0;z-index:5000;background:var(--bg);display:none;flex-direction:column}
    .bot-modal.active{display:flex}.bot-modal header{display:flex;align-items:center;gap:12px;padding:14px;border-bottom:1px solid var(--glass-border)}
    .bot-modal-body{padding:16px;overflow:auto;flex:1}.bot-bubble{max-width:88%;padding:14px;border-radius:16px;background:var(--glass-bg);border:1px solid var(--glass-border);white-space:pre-wrap;overflow-wrap:anywhere}
    .bot-game-frame{width:100%;height:100%;border:0;background:#fff}.bot-game-screen{position:fixed;inset:0;z-index:5100;background:var(--bg);display:none;flex-direction:column}.bot-game-screen.active{display:flex}
    .bot-game-screen header{padding:12px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--glass-border)}
    .bot-form input,.bot-form textarea{width:100%;box-sizing:border-box;margin:6px 0 12px;padding:12px;border-radius:12px;border:1px solid var(--glass-border);background:var(--input-bg);color:var(--text);font:inherit}
    .bot-form label{font-size:12px;color:var(--gray)}
  `;

  function addStyle(){const s=document.createElement('style');s.textContent=css;document.head.appendChild(s);}
  function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function validUsername(v){return /^[a-z0-9_]{3,35}_bot$/.test(v);}
  function toast(msg){if(typeof showToast==='function') showToast(msg); else alert(msg);}

  async function callBotApi(action, data={}){
    if(BOT_FUNCTION_ID==='YOUR_BOT_FUNCTION_ID') throw new Error('Сначала укажи ID функции в bots.js.');
    const jwtResult=await account.createJWT();
    const fn=new Appwrite.Functions(client);
    const execution=await fn.createExecution(BOT_FUNCTION_ID,JSON.stringify({action,...data,jwt:jwtResult.jwt}),false,'/','POST');
    if(execution.responseStatusCode && execution.responseStatusCode>=400) throw new Error(execution.responseBody||'Ошибка функции');
    let body={};try{body=JSON.parse(execution.responseBody||'{}')}catch(_){throw new Error('Функция вернула некорректный ответ');}
    if(!body.success) throw new Error(body.error||'Ошибка ботов');
    return body;
  }

  function injectUI(){
    addStyle();
    const listScreen=document.getElementById('list-screen');
    if(listScreen && !document.getElementById('bots-entry')){
      const entry=document.createElement('div');entry.className='bots-entry';entry.id='bots-entry';
      entry.innerHTML='<div><b><i class="fas fa-robot"></i> Боты ВСПЫШКИ</b><div style="font-size:12px;color:var(--gray);margin-top:3px">Найди бота или мини-игру</div></div><button onclick="VspyBots.openDirectory()">Найти</button>';
      const chatList=document.getElementById('chat-list');listScreen.insertBefore(entry,chatList);
    }

    const adminTabs=document.querySelector('.admin-tabs');
    const adminContent=document.getElementById('admin-tab-content');
    if(adminTabs && !document.getElementById('tab-bots')){
      const tab=document.createElement('div');tab.className='admin-tab-btn';tab.id='tab-bots';tab.textContent='Боты';
      tab.onclick=()=>app.switchAdminTab('bots');adminTabs.appendChild(tab);
      const panel=document.createElement('div');panel.id='admin-bots-list';panel.style.display='none';adminContent.appendChild(panel);
    }

    const chat=document.createElement('div');chat.id='bot-chat-modal';chat.className='bot-modal';
    chat.innerHTML=`<header><button class="bot-action" onclick="VspyBots.closeChat()"><i class="fas fa-arrow-left"></i></button><div style="flex:1;min-width:0"><b id="bot-chat-name">Бот</b><div>${BOT_LABEL}</div></div></header><div class="bot-modal-body"><div class="bot-bubble" id="bot-start-text"></div><button class="bot-action" id="bot-open-game" style="display:none;margin-top:16px;width:100%"><i class="fas fa-gamepad"></i> Открыть</button></div></div>`;
    document.body.appendChild(chat);

    const game=document.createElement('div');game.id='bot-game-screen';game.className='bot-game-screen';
    game.innerHTML='<header><b id="bot-game-title">Мини-приложение</b><button class="bot-action" onclick="VspyBots.closeGame()">Закрыть</button></header><iframe class="bot-game-frame" id="bot-game-frame" title="Мини-приложение" sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups" allow="fullscreen; gamepad"></iframe>';
    document.body.appendChild(game);

    const originalSwitch=app.switchAdminTab.bind(app);
    app.switchAdminTab=function(tab){
      if(tab!=='bots'){const p=document.getElementById('admin-bots-list');if(p)p.style.display='none';return originalSwitch(tab);}
      if(!this.canManageAdmin())return toast('Нет доступа');
      this.currentAdminTab='bots';document.querySelectorAll('.admin-tab-btn').forEach(x=>x.classList.remove('active'));
      document.getElementById('tab-bots').classList.add('active');
      ['admin-users-list','appeals-list','banned-users-list','admin-bots-list'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display=id==='admin-bots-list'?'block':'none';});
      VspyBots.loadMine();
    };
  }

  async function openDirectory(){
    try{const r=await callBotApi('list');botCache=r.bots||[];showDirectory();}
    catch(e){toast(e.message);}
  }
  function showDirectory(){
    const old=document.getElementById('bot-directory');if(old)old.remove();
    const wrap=document.createElement('div');wrap.id='bot-directory';wrap.className='bot-modal active';
    wrap.innerHTML=`<header><button class="bot-action" onclick="document.getElementById('bot-directory').remove()"><i class="fas fa-arrow-left"></i></button><b style="flex:1">Поиск ботов</b></header><div class="bot-modal-body"><input id="bot-search" placeholder="Например, game_bot" style="width:100%;box-sizing:border-box;padding:13px;border-radius:12px;background:var(--input-bg);color:var(--text);border:1px solid var(--glass-border)" oninput="VspyBots.filterDirectory()"><div id="bot-directory-results"></div></div>`;
    document.body.appendChild(wrap);renderDirectory(botCache);
  }
  function renderDirectory(rows){
    const el=document.getElementById('bot-directory-results');if(!el)return;
    el.innerHTML=rows.length?rows.map(b=>`<div class="bot-card"><b>${esc(b.name)} ${BOT_LABEL}</b><div style="color:var(--gray);font-size:12px;margin:5px 0">@${esc(b.username)}</div><div style="margin-bottom:12px">${esc(b.description||'')}</div><button class="bot-action" onclick="VspyBots.start('${esc(b.$id)}')">Открыть бота</button></div>`).join(''):'<div style="padding:20px;text-align:center;color:var(--gray)">Боты не найдены</div>';
  }
  function filterDirectory(){const q=(document.getElementById('bot-search')?.value||'').trim().toLowerCase().replace(/^@/,'');renderDirectory(botCache.filter(b=>b.username.toLowerCase().includes(q)||b.name.toLowerCase().includes(q)));}
  async function start(id){
    try{const r=await callBotApi('get',{bot_id:id});currentBot=r.bot;
      document.getElementById('bot-chat-name').textContent=currentBot.name+' (@'+currentBot.username+')';
      document.getElementById('bot-start-text').textContent=currentBot.start_message||'Привет! Я бот ВСПЫШКИ.';
      const open=document.getElementById('bot-open-game');
      if(currentBot.webapp_url){open.style.display='block';open.onclick=()=>openGame(currentBot);}else open.style.display='none';
      document.getElementById('bot-chat-modal').classList.add('active');
    }catch(e){toast(e.message);}
  }
  function openGame(bot){const url=String(bot.webapp_url||'');if(!/^https:\/\//i.test(url)){toast('Для мини-приложения нужна HTTPS-ссылка');return;}document.getElementById('bot-game-title').textContent=bot.name;document.getElementById('bot-game-frame').src=url;document.getElementById('bot-game-screen').classList.add('active');}
  function closeGame(){document.getElementById('bot-game-frame').src='about:blank';document.getElementById('bot-game-screen').classList.remove('active');}
  function closeChat(){document.getElementById('bot-chat-modal').classList.remove('active');currentBot=null;}

  async function loadMine(){
    const panel=document.getElementById('admin-bots-list');if(!panel)return;
    panel.innerHTML=`<div class="bot-card"><h3 style="margin-top:0">Создать бота</h3><div class="bot-form"><label>Имя бота</label><input id="new-bot-name" maxlength="100" placeholder="Игровой бот"><label>Username (обязательно заканчивается на _bot)</label><input id="new-bot-username" maxlength="40" placeholder="game_bot"><label>Описание</label><textarea id="new-bot-description" maxlength="500" rows="2" placeholder="Что умеет бот"></textarea><label>Сообщение после /start</label><textarea id="new-bot-start" maxlength="2000" rows="3" placeholder="Привет! Нажми Открыть, чтобы начать игру."></textarea><label>Ссылка на мини-приложение (необязательно, HTTPS)</label><input id="new-bot-url" maxlength="2048" placeholder="https://example.github.io/game/"><button class="bot-action" style="width:100%" onclick="VspyBots.create()">Создать бота</button></div></div><div class="bot-card"><b>Мои боты</b><div id="my-bots-list" style="margin-top:10px">Загрузка...</div></div>`;
    try{const r=await callBotApi('mine');const list=document.getElementById('my-bots-list');list.innerHTML=r.bots.length?r.bots.map(b=>`<div style="padding:10px 0;border-bottom:1px solid var(--glass-border)"><b>${esc(b.name)}</b> <span style="color:var(--gray)">@${esc(b.username)}</span><button class="bot-action" style="float:right;background:var(--red);color:white;padding:6px 9px" onclick="VspyBots.remove('${esc(b.$id)}')">Удалить</button><div style="clear:both"></div></div>`).join(''):'У тебя пока нет ботов.';}
    catch(e){document.getElementById('my-bots-list').textContent=e.message;}
  }
  async function create(){
    const name=document.getElementById('new-bot-name').value.trim();const username=document.getElementById('new-bot-username').value.trim();
    const description=document.getElementById('new-bot-description').value.trim();const start_message=document.getElementById('new-bot-start').value.trim();const webapp_url=document.getElementById('new-bot-url').value.trim();
    if(!name)return toast('Укажи имя бота');if(!validUsername(username))return toast('Username должен быть в нижнем регистре и заканчиваться на _bot (например game_bot)');
    if(webapp_url&&!/^https:\/\//i.test(webapp_url))return toast('Ссылка должна начинаться с https://');
    try{await callBotApi('create',{name,username,description,start_message,webapp_url});toast('Бот создан!');loadMine();}
    catch(e){toast(e.message);}
  }
  async function remove(id){if(!confirm('Удалить этого бота?'))return;try{await callBotApi('delete',{bot_id:id});toast('Бот удалён');loadMine();}catch(e){toast(e.message);}}

  window.VspyBots={openDirectory,filterDirectory,start,closeChat,openGame,closeGame,loadMine,create,remove};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',injectUI);else injectUI();
})();
