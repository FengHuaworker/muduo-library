import { hashPassword, verifyPassword } from '../password.js';
import { addLog, categoriesOf, notify, quotaInfo, sessionToken, siteOf } from '../store.js';
import { cookieHeader, fail, json, now, randomToken, str } from '../util.js';

const SESSION_TTL = 7 * 24 * 3600 * 1000;

async function unreadCount(env, userId) {
  if (!userId) return 0;
  const row = await env.DB.prepare('SELECT COUNT(*) AS c FROM messages WHERE to_id = ? AND read_at IS NULL').bind(userId).first();
  return row?.c || 0;
}

export function register(reg) {
  reg.get('/api/site', {}, async ({ env, settings }) => {
    const categories = categoriesOf(settings);
    const kinds = await env.DB.prepare("SELECT COUNT(*) AS c FROM books WHERE status = 'approved'").first();
    const copies = await env.DB.prepare("SELECT COALESCE(SUM(available_copies), 0) AS c FROM books WHERE status = 'approved'").first();
    const users = await env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE status = 'active'").first();
    const borrowing = await env.DB.prepare("SELECT COUNT(*) AS c FROM borrows WHERE status IN ('approved', 'return_pending')").first();
    return {
      site: siteOf(settings),
      categories,
      quota: quotaInfo(settings),
      stats: {
        kinds: kinds?.c || 0,
        copies: copies?.c || 0,
        users: users?.c || 0,
        borrowing: borrowing?.c || 0,
      },
    };
  });

  reg.get('/api/me', {}, async ({ env, user, settings }) => {
    if (!user) return { user: null, unread: 0, quota: quotaInfo(settings) };
    return { user, unread: await unreadCount(env, user.id), quota: quotaInfo(settings) };
  });

  reg.post('/api/auth/login', {}, async ({ env, body }) => {
    const username = str(body.username, 40);
    const password = String(body.password ?? '');
    if (!username || !password) return fail('请输入用户名和密码');

    const row = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    if (!row) return fail('用户名或密码不正确', 401);
    if (row.status !== 'active') return fail('该账号已被停用，请联系管理员', 403);

    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) return fail('用户名或密码不正确', 401);

    const token = randomToken(24);
    const ts = now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(ts),
      env.DB.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(
        token,
        row.id,
        ts,
        ts + SESSION_TTL
      ),
      env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(ts, row.id),
    ]);

    return json(
      {
        user: {
          id: row.id,
          username: row.username,
          displayName: row.display_name || row.username,
          role: row.role,
          createdAt: row.created_at,
        },
        unread: await unreadCount(env, row.id),
      },
      200,
      { 'set-cookie': cookieHeader('bf_session', token, SESSION_TTL / 1000) }
    );
  });

  reg.post('/api/auth/register', {}, async ({ env, body, settings }) => {
    if (settings['reg.open'] !== '1') {
      return fail(settings['reg.closedNote'] || '本站已关闭注册', 403, { code: 'REG_CLOSED' });
    }
    const username = str(body.username, 24);
    const password = String(body.password ?? '');
    const displayName = str(body.displayName, 24) || username;

    if (!/^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/.test(username)) {
      return fail('用户名需为 3-24 位中文、字母、数字或下划线');
    }
    if (password.length < 6) return fail('密码至少 6 位');

    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (exists) return fail('该用户名已被使用');

    const hash = await hashPassword(password);
    const ts = now();
    const result = await env.DB.prepare(
      "INSERT INTO users (username, display_name, password_hash, role, status, created_at) VALUES (?, ?, ?, 'user', 'active', ?)"
    )
      .bind(username, displayName, hash, ts)
      .run();
    const id = result.meta?.last_row_id;

    const token = randomToken(24);
    await env.DB.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(token, id, ts, ts + SESSION_TTL)
      .run();

    await notify(
      env,
      id,
      '欢迎加入' + (settings['site.name'] || '本站'),
      '你的账号已创建成功，可以开始浏览书目并提交借阅申请。若想把自己的书分享给邻居，点击「贡献图书」即可。'
    );
    await addLog(env, { id, name: username }, '注册', `新用户 ${username} 注册成功`);

    return json(
      {
        user: { id, username, displayName, role: 'user', createdAt: ts },
        unread: 1,
      },
      200,
      { 'set-cookie': cookieHeader('bf_session', token, SESSION_TTL / 1000) }
    );
  });

  reg.post('/api/auth/logout', {}, async ({ env, request }) => {
    const token = sessionToken(request);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('bf_session', '', 0) });
  });

  reg.post('/api/auth/password', { role: 'user' }, async ({ env, body, user }) => {
    const oldPassword = String(body.oldPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    if (newPassword.length < 6) return fail('新密码至少 6 位');
    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
    if (!row || !(await verifyPassword(oldPassword, row.password_hash))) return fail('原密码不正确');
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(newPassword), user.id).run();
    await addLog(env, user, '修改密码', `${user.username} 修改了登录密码`);
    return { ok: true };
  });
}
