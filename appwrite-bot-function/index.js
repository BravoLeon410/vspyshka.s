const sdk = require('node-appwrite');

const ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
const PROJECT_ID = '6a0ad8400006365730b5';
const DATABASE_ID = '6a0adb260034b853e4b8';
const USERS_TABLE_ID = 'users';
const BOTS_TABLE_ID = '6b1ff57f001f31ea05ef';

const tablesDBClient = () => {
  const key = process.env.APPWRITE_API_KEY;
  if (!key) throw new Error('На сервере не задана переменная APPWRITE_API_KEY.');

  const client = new sdk.Client()
    .setEndpoint(ENDPOINT)
    .setProject(PROJECT_ID)
    .setKey(key);

  return new sdk.TablesDB(client);
};

function parseInput(req) {
  const raw = req.bodyRaw || req.body || '{}';
  if (typeof raw === 'object' && raw !== null) return raw;
  return JSON.parse(raw);
}

function cleanString(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

module.exports = async function (context) {
  try {
    const input = parseInput(context.req);
    const action = cleanString(input.action, 20);
    const jwt = cleanString(input.jwt, 5000);

    if (!jwt) {
      return context.res.json(
        { success: false, error: 'Требуется авторизация. Войдите в аккаунт и повторите попытку.' },
        401
      );
    }

    // JWT подтверждает личность пользователя через Appwrite Account.
    const userClient = new sdk.Client()
      .setEndpoint(ENDPOINT)
      .setProject(PROJECT_ID)
      .setJWT(jwt);

    const auth = await new sdk.Account(userClient).get();
    const db = tablesDBClient();

    // В таблице users используется отдельная колонка user_id,
    // поэтому ищем профиль по ней, а не предполагаем, что $id = auth.$id.
    const profileResult = await db.listRows({
      databaseId: DATABASE_ID,
      tableId: USERS_TABLE_ID,
      queries: [
        sdk.Query.equal('user_id', auth.$id),
        sdk.Query.limit(1)
      ],
      total: false
    });

    const profile = profileResult.rows[0];
    const isAdmin = Boolean(profile && String(profile.role || '').toLowerCase() === 'admin');

    const listBots = async () => {
      const result = await db.listRows({
        databaseId: DATABASE_ID,
        tableId: BOTS_TABLE_ID,
        queries: [
          sdk.Query.equal('is_active', true),
          sdk.Query.orderDesc('$createdAt'),
          sdk.Query.limit(100)
        ],
        total: false
      });

      return { success: true, bots: result.rows };
    };

    const actions = {
      async list() {
        return listBots();
      },

      async mine() {
        if (!isAdmin) throw new Error('Только администраторы могут управлять ботами.');

        const result = await db.listRows({
          databaseId: DATABASE_ID,
          tableId: BOTS_TABLE_ID,
          queries: [
            sdk.Query.equal('owner_id', auth.$id),
            sdk.Query.orderDesc('$createdAt'),
            sdk.Query.limit(100)
          ],
          total: false
        });

        return { success: true, bots: result.rows };
      },

      async get() {
        const botId = cleanString(input.bot_id, 36);
        if (!botId) throw new Error('Не указан ID бота.');

        const bot = await db.getRow({
          databaseId: DATABASE_ID,
          tableId: BOTS_TABLE_ID,
          rowId: botId
        });

        if (!bot.is_active) throw new Error('Этот бот отключён.');
        return { success: true, bot };
      },

      async create() {
        if (!isAdmin) throw new Error('Только администраторы могут создавать ботов.');

        const name = cleanString(input.name, 100);
        const username = cleanString(input.username, 40);
        const description = cleanString(input.description, 500);
        const start_message = cleanString(input.start_message, 2000);
        const webapp_url = cleanString(input.webapp_url, 2048);

        if (!name) throw new Error('Имя бота обязательно.');
        if (!/^[a-z0-9_]{3,35}_bot$/.test(username)) {
          throw new Error('Username должен быть уникальным и заканчиваться на _bot. Пример: game_bot');
        }
        if (webapp_url) {
          let parsed;
          try {
            parsed = new URL(webapp_url);
          } catch (_) {
            throw new Error('Укажи правильную ссылку на мини-приложение.');
          }
          if (parsed.protocol !== 'https:') {
            throw new Error('Ссылка на мини-приложение должна начинаться с https://');
          }
        }

        // Предварительная проверка для понятного сообщения.
        // Уникальный индекс username в Appwrite остаётся окончательной защитой от дублей.
        const duplicate = await db.listRows({
          databaseId: DATABASE_ID,
          tableId: BOTS_TABLE_ID,
          queries: [
            sdk.Query.equal('username', username),
            sdk.Query.limit(1)
          ],
          total: false
        });

        if (duplicate.rows.length) throw new Error('Этот username уже занят.');

        const bot = await db.createRow({
          databaseId: DATABASE_ID,
          tableId: BOTS_TABLE_ID,
          rowId: sdk.ID.unique(),
          data: {
            owner_id: auth.$id,
            name,
            username,
            description,
            start_message,
            webapp_url,
            is_active: true,
            created_at: Date.now()
          }
        });

        return { success: true, bot };
      },

      async delete() {
        if (!isAdmin) throw new Error('Только администраторы могут удалять ботов.');

        const botId = cleanString(input.bot_id, 36);
        if (!botId) throw new Error('Не указан ID бота.');

        const bot = await db.getRow({
          databaseId: DATABASE_ID,
          tableId: BOTS_TABLE_ID,
          rowId: botId
        });

        if (bot.owner_id !== auth.$id) {
          throw new Error('Можно удалять только собственных ботов.');
        }

        await db.deleteRow({
          databaseId: DATABASE_ID,
          tableId: BOTS_TABLE_ID,
          rowId: botId
        });

        return { success: true };
      }
    };

    if (!Object.prototype.hasOwnProperty.call(actions, action)) {
      return context.res.json(
        { success: false, error: 'Неизвестное действие.' },
        400
      );
    }

    const result = await actions[action]();
    return context.res.json(result);
  } catch (error) {
    console.error('Vspyshka bots function error:', {
      message: error.message,
      code: error.code,
      type: error.type
    });

    const message = error.code === 409
      ? 'Этот username уже занят. Придумай другой.'
      : (error.message || 'Внутренняя ошибка сервера.');

    const status = error.code === 401 ? 401 : (error.code === 404 ? 404 : 400);

    return context.res.json(
      { success: false, error: message },
      status
    );
  }
};
