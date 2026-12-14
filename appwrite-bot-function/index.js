const sdk = require('node-appwrite');

const ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
const PROJECT_ID = '6a0ad8400006365730b5';
const DATABASE_ID = '6a0adb260034b853e4b8';
const BOTS_TABLE_ID = 'bots';

module.exports = async function (context) {
  try {
    const raw = context.req.bodyRaw || context.req.body || '{}';
    const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const { action, jwt } = input;
    if (!jwt) return context.res.json({ success: false, error: 'Требуется авторизация.' }, 401);

    // Проверяем JWT реального вошедшего пользователя.
    const userClient = new sdk.Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setJWT(jwt);
    const auth = await new sdk.Account(userClient).get();

    // Привилегированный клиент используется только внутри Function.
    const adminClient = new sdk.Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(process.env.APPWRITE_API_KEY);
    const db = new sdk.Databases(adminClient);
    const profile = await db.getDocument(DATABASE_ID, 'users', auth.$id);
    const isAdmin = profile.role === 'admin' || profile.nickname === 'hyisa';
    const bots = {
      async list() {
        const result = await db.listDocuments(DATABASE_ID, BOTS_TABLE_ID, [sdk.Query.equal('is_active', true), sdk.Query.limit(100)]);
        return { success: true, bots: result.documents };
      },
      async mine() {
        if (!isAdmin) throw new Error('Только администраторы могут управлять ботами.');
        const result = await db.listDocuments(DATABASE_ID, BOTS_TABLE_ID, [sdk.Query.equal('owner_id', auth.$id), sdk.Query.orderDesc('$createdAt'), sdk.Query.limit(100)]);
        return { success: true, bots: result.documents };
      },
      async get() {
        const bot = await db.getDocument(DATABASE_ID, BOTS_TABLE_ID, input.bot_id);
        if (!bot.is_active) throw new Error('Этот бот отключён.');
        return { success: true, bot };
      },
      async create() {
        if (!isAdmin) throw new Error('Только администраторы могут создавать ботов.');
        const name = String(input.name || '').trim();
        const username = String(input.username || '').trim();
        const description = String(input.description || '').trim();
        const start_message = String(input.start_message || '').trim();
        const webapp_url = String(input.webapp_url || '').trim();
        if (!name || name.length > 100) throw new Error('Имя бота обязательно (до 100 символов).');
        if (!/^[a-z0-9_]{3,35}_bot$/.test(username)) throw new Error('Username должен быть уникальным и заканчиваться на _bot. Пример: game_bot');
        if (description.length > 500 || start_message.length > 2000 || webapp_url.length > 2048) throw new Error('Превышена допустимая длина поля.');
        if (webapp_url && !/^https:\/\//i.test(webapp_url)) throw new Error('Ссылка должна начинаться с https://');
        const duplicate = await db.listDocuments(DATABASE_ID, BOTS_TABLE_ID, [sdk.Query.equal('username', username), sdk.Query.limit(1)]);
        if (duplicate.total) throw new Error('Этот username уже занят.');
        const doc = await db.createDocument(DATABASE_ID, BOTS_TABLE_ID, sdk.ID.unique(), {
          owner_id: auth.$id, name, username, description, start_message, webapp_url,
          is_active: true, created_at: Date.now()
        });
        return { success: true, bot: doc };
      },
      async delete() {
        if (!isAdmin) throw new Error('Только администраторы могут удалять ботов.');
        const bot = await db.getDocument(DATABASE_ID, BOTS_TABLE_ID, input.bot_id);
        if (bot.owner_id !== auth.$id) throw new Error('Можно удалять только собственных ботов.');
        await db.deleteDocument(DATABASE_ID, BOTS_TABLE_ID, input.bot_id);
        return { success: true };
      }
    };
    if (!bots[action]) return context.res.json({ success: false, error: 'Неизвестное действие.' }, 400);
    return context.res.json(await bots[action]());
  } catch (error) {
    console.error('Bot function error:', error);
    return context.res.json({ success: false, error: error.message || 'Внутренняя ошибка.' }, 400);
  }
};
