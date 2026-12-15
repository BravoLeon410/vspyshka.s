/* ВСПЫШКА — боты и мини-приложения.
   Боты — отдельные сущности, не аккаунты. Все данные ботов идут через Appwrite Function.
   Состояние «пользователь запустил бота» хранится в users.started_bots (JSON-строка)
   и дублируется в localStorage. Если поля в Appwrite нет — работает через localStorage. */
(() => {
  'use strict';

  const BOT_FUNCTION_ID = '6b200082000b8b5e7389';
  const BOT_LABEL = '<span class="bot-label"><i class="fas fa-robot"></i> БОТ</span>';
  const LS_STARTED = 'f_started_bots_';
  const LS_BOTS = 'f_bots_cache';
  let botCache = [];
  try { botCache = JSON.parse(localStorage.getItem(LS_BOTS) || '[]') || []; } catch (_) {}
  let currentBot = null;

  const css = `
    .bot-label{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:10px;background:rgba(56,189,248,.15);color:#38bdf8;font-size:10px;font-weight:800;vertical-align:middle}
    .bot-action{border:0;border-radius:14px;padding:12px 18px;background:var(--accent);color:#000;font-weight:800;cursor:pointer;font-size:15px}
    .bot-action:active{transform:scale(.96)}
    .bot-action.ghost{background:var(--glass-bg);color:var(--text);border:1px solid var(--glass-border)}
    .bot-card{margin:10px 15px;padding:14px;border:1px solid var(--glass-border);border-radius:16px;background:var(--card-bg)}
    .bot-modal{position:fixed;inset:0;z-index:5000;background:var(--bg);display:none;flex-direction:column}
    .bot-modal.active{display:flex}
    @media(min-width:1024px){.bot-modal{left:50%;right:auto;width:700px;transform:translateX(-50%);border-left:1px solid var(--glass-border);border-right:1px solid var(--glass-border)}}
    .bot-head{height:70px;min-height:70px;padding:0 16px;display:flex;align-items:center;gap:12px;background:var(--glass-bg);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-bottom:1px solid var(--glass-border)}
    .bot-back{background:none;border:0;color:var(--accent);font-size:22px;cursor:pointer;padding:6px 8px}
    .bot-body{flex:1;overflow-y:auto;padding:20px;display:flex;flex-direction:column;gap:15px}
    .bot-intro{text-align:center;padding:22px 16px;border-radius:24px;background:var(--card-bg);border:1px solid var(--glass-border)}
    .bot-intro .avatar{width:84px;height:84px;font-size:34px;margin:0 auto 12px}
    .bot-footer{padding:14px 20px;padding-bottom:max(14px,env(safe-area-inset-bottom));background:var(--glass-bg);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-top:1px solid var(--glass-border)}
    .bot-footer .bot-action{width:100%;padding:16px;border-radius:24px;font-size:16px}
    .bot-game-screen{position:fixed;inset:0;z-index:5100;background:var(--bg);display:none;flex-direction:column}
    .bot-game-screen.active{display:flex}
    .bot-game-frame{flex:1;width:100%;border:0;background:#fff}
    .bot-game-bar{padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid var(--glass-border)}
    .bot-game-bar a{color:var(--gray);font-size:12px;text-decoration:none}
    .bot-form input,.bot-form textarea{width:100%;box-sizing:border-box;margin:6px 0 12px;padding:12px;border-radius:12px;border:1px solid var(--glass-border);background:var(--input-bg);color:var(--text);font:inherit}
    .bot-form label{font-size:12px;color:var(--gray)}
  `;

  function addStyle() { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }
  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function validUsername(v) { return /^[a-z0-9_]{3,35}_bot$/.test(v); }
  function toast(msg) { if (typeof showToast === 'function') showToast(msg); else alert(msg); }
  function fmtTime(ts) { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

  async function callBotApi(action, data = {}) {
    const jwtResult = await account.createJWT();
    const fn = new Appwrite.Functions(client);
    const execution = await fn.createExecution(BOT_FUNCTION_ID, JSON.stringify({ action, ...data, jwt: jwtResult.jwt }), false, '/', 'POST');
    if (execution.responseStatusCode && execution.responseStatusCode >= 400) throw new Error(execution.responseBody || 'Ошибка функции');
    let body = {}; try { body = JSON.parse(execution.responseBody || '{}'); } catch (_) { throw new Error('Функция вернула некорректный ответ'); }
    if (!body.success) throw new Error(body.error || 'Ошибка ботов');
    return body;
  }

  /* ---------- Состояние «запущен» ---------- */
  function lsKey() { return LS_STARTED + (app.myId || ''); }
  function loadStarted() {
    let local = {}, server = {};
    try { local = JSON.parse(localStorage.getItem(lsKey()) || '{}') || {}; } catch (_) {}
    try {
      const raw = app.me && app.me.started_bots;
      if (raw) { const p = typeof raw === 'string' ? JSON.parse(raw) : raw; if (p && typeof p === 'object' && !Array.isArray(p)) server = p; }
    } catch (_) {}
    return Object.assign({}, server, local);
  }
  async function saveStarted(map) {
    const json = JSON.stringify(map);
    localStorage.setItem(lsKey(), json);
    try {
      await databases.updateDocument(app.dbId, 'users', app.myId, { started_bots: json });
      if (app.me) app.me.started_bots = json;
    } catch (e) { console.warn('started_bots не сохранён на сервере (нужно поле в users):', e.message); }
  }

  async function fetchBots(force) {
    if (botCache.length && !force) return botCache;
    try {
      const r = await callBotApi('list');
      botCache = r.bots || [];
      localStorage.setItem(LS_BOTS, JSON.stringify(botCache));
    } catch (e) { console.warn('Список ботов недоступен', e.message); }
    return botCache;
  }

  /* ---------- Экран чата с ботом ---------- */
  function avatarHtml(b, size) {
    const st = size ? `style="width:${size}px;height:${size}px;font-size:${Math.round(size * .4)}px"` : '';
    return b.avatar ? `<div class="avatar" ${st}><img src="${esc(b.avatar)}" alt=""></div>` : `<div class="avatar" ${st}>${esc((b.name || '?')[0].toUpperCase())}</div>`;
  }

  function renderBotChat() {
    const b = currentBot; if (!b) return;
    const started = loadStarted()[b.$id];
    document.getElementById('bot-chat-head').innerHTML =
      `<button class="bot-back" onclick="VspyBots.closeChat()"><i class="fas fa-chevron-left"></i></button>${avatarHtml(b, 40)}
       <div style="flex:1;min-width:0"><div style="font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(b.name)}</div><div style="font-size:12px;color:var(--gray)">@${esc(b.username)} ${BOT_LABEL}</div></div>`;
    let body = `<div class="bot-intro">${avatarHtml(b, 84)}<div style="font-size:20px;font-weight:800">${esc(b.name)}</div>
      <div style="margin:6px 0 10px">${BOT_LABEL}</div>${b.description ? `<div style="color:var(--gray);font-size:14px;line-height:1.5">${esc(b.description)}</div>` : ''}</div>`;
    if (started) {
      body += `<div class="msg in" style="white-space:pre-wrap;overflow-wrap:anywhere"><span>${esc(b.start_message || 'Привет! Я бот ВСПЫШКИ.')}</span><span class="msg-time">${fmtTime(started)}</span></div>`;
    }
    document.getElementById('bot-chat-body').innerHTML = body;
    const foot = document.getElementById('bot-chat-footer');
    if (!started) { foot.style.display = 'block'; foot.innerHTML = '<button class="bot-action" id="bot-start-btn" onclick="VspyBots.startBot()">Старт</button>'; }
    else if (b.webapp_url) { foot.style.display = 'block'; foot.innerHTML = '<button class="bot-action" onclick="VspyBots.openGame()"><i class="fas fa-external-link-alt"></i> Открыть</button>'; }
    else { foot.style.display = 'none'; foot.innerHTML = ''; }
    const bd = document.getElementById('bot-chat-body'); bd.scrollTop = bd.scrollHeight;
  }

  function openBot(bot) {
    currentBot = bot;
    renderBotChat();
    const m = document.getElementById('bot-chat-modal');
    if (!m.classList.contains('active')) { m.classList.add('active'); history.pushState({ bot: 1 }, '', '#bot'); }
  }
  async function openById(id) {
    let b = botCache.find(x => x.$id === id);
    if (!b) { await fetchBots(true); b = botCache.find(x => x.$id === id); }
    if (!b) return toast('Бот недоступен');
    openBot(b);
  }
  async function startBot() {
    if (!currentBot) return;
    const btn = document.getElementById('bot-start-btn'); if (btn) btn.disabled = true;
    const m = loadStarted();
    if (!m[currentBot.$id]) { m[currentBot.$id] = Date.now(); await saveStarted(m); }
    renderBotChat();
    if (typeof app.renderList === 'function') app.renderList();
  }
  function closeChat(fromPop) {
    const m = document.getElementById('bot-chat-modal'); if (!m.classList.contains('active')) return;
    m.classList.remove('active'); currentBot = null;
    if (!fromPop && history.state && history.state.bot) history.back();
  }

  /* ---------- Мини-приложение ---------- */
  function openGame() {
    const bot = currentBot; if (!bot) return;
    const url = String(bot.webapp_url || '');
    if (!/^https:\/\//i.test(url)) return toast('Для мини-приложения нужна HTTPS-ссылка');
    document.getElementById('bot-game-title').textContent = bot.name;
    document.getElementById('bot-game-external').href = url;
    document.getElementById('bot-game-frame').src = url;
    document.getElementById('bot-game-screen').classList.add('active');
  }
  function closeGame() {
    document.getElementById('bot-game-frame').src = 'about:blank';
    document.getElementById('bot-game-screen').classList.remove('active');
  }

  /* ---------- Подключение к существующему приложению ---------- */
  function patchApp() {
    // Поиск: ник бота (…_bot) ищем среди ботов, всё остальное — как раньше
    const origFind = app.findUser.bind(app);
    app.findUser = async function () {
      const t = (document.getElementById('search-input').value || '').trim().toLowerCase().replace('@', '');
      if (t && /_bot$/.test(t)) {
        await fetchBots(true);
        const b = botCache.find(x => String(x.username).toLowerCase() === t && x.is_active !== false);
        if (b) { app.toggleModal('search-modal', false); openBot(b); return; }
      }
      return origFind();
    };

    // Список чатов: добавляем запущенных ботов сверху
    const origRender = app.renderList.bind(app);
    app.renderList = async function () {
      await origRender();
      try {
        const started = loadStarted(); const ids = Object.keys(started);
        const list = document.getElementById('chat-list'); if (!list) return;
        list.querySelectorAll('.bot-chat-item').forEach(e => e.remove());
        if (!ids.length) return;
        if (!botCache.length) await fetchBots(false);
        const items = ids.map(id => botCache.find(b => b.$id === id)).filter(Boolean)
          .sort((a, b) => started[b.$id] - started[a.$id]);
        if (!items.length) return;
        list.querySelectorAll('.empty-state').forEach(e => e.remove());
        const frag = document.createDocumentFragment();
        items.forEach(b => {
          const d = document.createElement('div'); d.className = 'chat-item bot-chat-item';
          d.innerHTML = `<div style="display:flex;align-items:center;gap:16px;cursor:pointer" onclick="VspyBots.openById('${esc(b.$id)}')">
            ${avatarHtml(b)}<div style="flex:1;min-width:0"><div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px"><div style="font-weight:700;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(b.name)}</div>${BOT_LABEL}</div>
            <div class="last-msg-preview">${esc(b.start_message || 'Бот запущен')}</div></div></div>`;
          frag.appendChild(d);
        });
        list.insertBefore(frag, list.firstChild);
      } catch (e) { console.warn('Боты в списке чатов:', e); }
    };

    // Админ-вкладка «Боты» (создание ботов) — без изменений
    if (!document.getElementById('tab-bots')) {
      const adminTabs = document.querySelector('.admin-tabs'), content = document.getElementById('admin-tab-content');
      if (adminTabs) {
        const tab = document.createElement('div'); tab.className = 'admin-tab-btn'; tab.id = 'tab-bots'; tab.textContent = 'Боты';
        tab.onclick = () => app.switchAdminTab('bots'); adminTabs.appendChild(tab);
        const panel = document.createElement('div'); panel.id = 'admin-bots-list'; panel.style.display = 'none'; content.appendChild(panel);
      }
    }
    const originalSwitch = app.switchAdminTab.bind(app);
    app.switchAdminTab = function (tab) {
      if (tab !== 'bots') { const p = document.getElementById('admin-bots-list'); if (p) p.style.display = 'none'; return originalSwitch(tab); }
      if (!this.canManageAdmin()) return toast('Нет доступа');
      this.currentAdminTab = 'bots'; document.querySelectorAll('.admin-tab-btn').forEach(x => x.classList.remove('active'));
      document.getElementById('tab-bots').classList.add('active');
      ['admin-users-list', 'appeals-list', 'banned-users-list', 'admin-bots-list'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = id === 'admin-bots-list' ? 'block' : 'none'; });
      VspyBots.loadMine();
    };
  }

  function injectUI() {
    addStyle();
    const chat = document.createElement('div'); chat.id = 'bot-chat-modal'; chat.className = 'bot-modal';
    chat.innerHTML = '<div class="bot-head" id="bot-chat-head"></div><div class="bot-body" id="bot-chat-body"></div><div class="bot-footer" id="bot-chat-footer"></div>';
    document.body.appendChild(chat);

    const game = document.createElement('div'); game.id = 'bot-game-screen'; game.className = 'bot-game-screen';
    game.innerHTML = '<div class="bot-game-bar"><b id="bot-game-title">Мини-приложение</b><span style="display:flex;align-items:center;gap:14px"><a id="bot-game-external" target="_blank" rel="noopener noreferrer">Не грузится? В браузере</a><button class="bot-action" onclick="VspyBots.closeGame()">Закрыть</button></span></div><iframe class="bot-game-frame" id="bot-game-frame" title="Мини-приложение" sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups" allow="fullscreen; gamepad"></iframe>';
    document.body.appendChild(game);

    window.addEventListener('popstate', () => {
      if (document.getElementById('bot-game-screen').classList.contains('active')) closeGame();
      else closeChat(true);
    });
    patchApp();
  }

  /* ---------- Админ: создание и удаление ботов ---------- */
  async function loadMine() {
    const panel = document.getElementById('admin-bots-list'); if (!panel) return;
    panel.innerHTML = `<div class="bot-card"><h3 style="margin-top:0">Создать бота</h3><div class="bot-form"><label>Имя бота</label><input id="new-bot-name" maxlength="100" placeholder="Игровой бот"><label>Username (обязательно заканчивается на _bot)</label><input id="new-bot-username" maxlength="40" placeholder="game_bot"><label>Описание</label><textarea id="new-bot-description" maxlength="500" rows="2" placeholder="Что умеет бот"></textarea><label>Сообщение после /start</label><textarea id="new-bot-start" maxlength="2000" rows="3" placeholder="Привет! Нажми Открыть, чтобы начать игру."></textarea><label>Ссылка на мини-приложение (необязательно, HTTPS)</label><input id="new-bot-url" maxlength="2048" placeholder="https://example.github.io/game/"><button class="bot-action" style="width:100%" onclick="VspyBots.create()">Создать бота</button></div></div><div class="bot-card"><b>Мои боты</b><div id="my-bots-list" style="margin-top:10px">Загрузка...</div></div>`;
    try {
      const r = await callBotApi('mine'); const list = document.getElementById('my-bots-list');
      list.innerHTML = r.bots.length ? r.bots.map(b => `<div style="padding:10px 0;border-bottom:1px solid var(--glass-border)"><b>${esc(b.name)}</b> <span style="color:var(--gray)">@${esc(b.username)}</span><button class="bot-action" style="float:right;background:var(--red);color:white;padding:6px 9px" onclick="VspyBots.remove('${esc(b.$id)}')">Удалить</button><div style="clear:both"></div></div>`).join('') : 'У тебя пока нет ботов.';
    } catch (e) { document.getElementById('my-bots-list').textContent = e.message; }
  }
  async function create() {
    const name = document.getElementById('new-bot-name').value.trim(); const username = document.getElementById('new-bot-username').value.trim();
    const description = document.getElementById('new-bot-description').value.trim(); const start_message = document.getElementById('new-bot-start').value.trim(); const webapp_url = document.getElementById('new-bot-url').value.trim();
    if (!name) return toast('Укажи имя бота'); if (!validUsername(username)) return toast('Username должен быть в нижнем регистре и заканчиваться на _bot (например game_bot)');
    if (webapp_url && !/^https:\/\//i.test(webapp_url)) return toast('Ссылка должна начинаться с https://');
    try { await callBotApi('create', { name, username, description, start_message, webapp_url }); botCache = []; toast('Бот создан!'); loadMine(); }
    catch (e) { toast(e.message); }
  }
  async function remove(id) { if (!confirm('Удалить этого бота?')) return; try { await callBotApi('delete', { bot_id: id }); botCache = []; toast('Бот удалён'); loadMine(); } catch (e) { toast(e.message); } }

  window.VspyBots = { openById, startBot, closeChat, openGame, closeGame, loadMine, create, remove };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectUI); else injectUI();
})();
