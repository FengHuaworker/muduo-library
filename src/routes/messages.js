import { fail, int, now, str } from '../util.js';

export function register(reg) {
  reg.get('/api/messages', { role: 'user' }, async ({ env, user }) => {
    const { results } = await env.DB.prepare(
      'SELECT id, from_name, title, body, kind, read_at, created_at FROM messages WHERE to_id = ? ORDER BY created_at DESC LIMIT 100'
    )
      .bind(user.id)
      .all();
    const unread = await env.DB.prepare('SELECT COUNT(*) AS c FROM messages WHERE to_id = ? AND read_at IS NULL')
      .bind(user.id)
      .first();
    return { list: results || [], unread: unread?.c || 0 };
  });

  reg.post('/api/messages/:id/read', { role: 'user' }, async ({ env, params, user }) => {
    await env.DB.prepare('UPDATE messages SET read_at = ? WHERE id = ? AND to_id = ? AND read_at IS NULL')
      .bind(now(), int(params.id), user.id)
      .run();
    return { ok: true };
  });

  reg.post('/api/messages/read-all', { role: 'user' }, async ({ env, user }) => {
    await env.DB.prepare('UPDATE messages SET read_at = ? WHERE to_id = ? AND read_at IS NULL').bind(now(), user.id).run();
    return { ok: true };
  });

  reg.post('/api/messages/send', { role: 'user' }, async ({ env, user, body, settings }) => {
    if (settings['site.allowUserMessage'] !== '1' && user.role !== 'admin') {
      return fail('本站暂未开放用户发信', 403);
    }
    const to = str(body.to, 40) || 'admin';
    const title = str(body.title, 80);
    const text = str(body.body, 1000);
    if (!title) return fail('请填写标题');
    if (!text) return fail('请填写内容');

    const target = await env.DB.prepare('SELECT id, username, display_name, role FROM users WHERE username = ?').bind(to).first();
    if (!target) {
      if (to === 'admin' || to === '管理员') {
        return fail('暂无可接收消息的管理员');
      }
      return fail('收件人不存在');
    }
    if (target.id === user.id) return fail('不能给自己发站内信');

    await env.DB.prepare(
      "INSERT INTO messages (from_id, from_name, to_id, title, body, kind, created_at) VALUES (?, ?, ?, ?, ?, 'user', ?)"
    )
      .bind(user.id, user.displayName || user.username, target.id, title, text, now())
      .run();
    return { ok: true };
  });

  reg.delete('/api/messages/:id', { role: 'user' }, async ({ env, params, user }) => {
    await env.DB.prepare('DELETE FROM messages WHERE id = ? AND to_id = ?').bind(int(params.id), user.id).run();
    return { ok: true };
  });
}
