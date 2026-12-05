import { hashPassword } from '../password.js';
import { runReminders } from '../reminders.js';
import { addLog, categoriesOf, notify, quotaInfo, resetQuota, saveSettings } from '../store.js';
import { bool, clamp, fail, int, now, str, titleKey } from '../util.js';

const ACTIVE_BORROW = "('pending', 'approved', 'return_pending')";

export function register(reg) {
  reg.get('/api/admin/overview', { role: 'admin' }, async ({ env, settings }) => {
    const one = async (sql, ...args) => {
      const row = await env.DB.prepare(sql).bind(...args).first();
      return row?.c ?? 0;
    };
    const stats = {
      users: await one("SELECT COUNT(*) AS c FROM users WHERE role = 'user'"),
      admins: await one("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'"),
      kinds: await one("SELECT COUNT(*) AS c FROM books WHERE status = 'approved'"),
      copies: await one("SELECT COALESCE(SUM(total_copies), 0) AS c FROM books WHERE status = 'approved'"),
      available: await one("SELECT COALESCE(SUM(available_copies), 0) AS c FROM books WHERE status = 'approved'"),
      pendingBooks: await one("SELECT COUNT(*) AS c FROM books WHERE status = 'pending'"),
      pendingBorrows: await one("SELECT COUNT(*) AS c FROM borrows WHERE status = 'pending'"),
      borrowing: await one("SELECT COUNT(*) AS c FROM borrows WHERE status = 'approved'"),
      returning: await one("SELECT COUNT(*) AS c FROM borrows WHERE status = 'return_pending'"),
      messages: await one('SELECT COUNT(*) AS c FROM messages WHERE read_at IS NULL'),
    };

    const logs = await env.DB.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT 8').all();
    const recentBorrows = await env.DB.prepare(
      `SELECT br.*, b.title, u.username, u.display_name FROM borrows br
         JOIN books b ON b.id = br.book_id JOIN users u ON u.id = br.user_id
        ORDER BY br.id DESC LIMIT 6`
    ).all();

    return { stats, quota: quotaInfo(settings), logs: logs.results || [], recentBorrows: recentBorrows.results || [] };
  });

  reg.get('/api/admin/users', { role: 'admin' }, async ({ env, url }) => {
    const q = str(url.searchParams.get('q'), 40);
    const args = [];
    let clause = '1 = 1';
    if (q) {
      clause += ' AND (u.username LIKE ? OR u.display_name LIKE ?)';
      args.push(`%${q}%`, `%${q}%`);
    }
    const { results } = await env.DB.prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM books b WHERE b.holder_id = u.id) AS book_count,
              (SELECT COUNT(*) FROM borrows br WHERE br.user_id = u.id AND br.status IN ${ACTIVE_BORROW}) AS borrow_count
         FROM users u WHERE ${clause} ORDER BY (u.role = 'admin') DESC, u.id ASC LIMIT 200`
    )
      .bind(...args)
      .all();
    return { list: results || [] };
  });

  reg.post('/api/admin/users', { role: 'admin' }, async ({ env, body, user: actor }) => {
    const username = str(body.username, 24);
    const password = String(body.password ?? '');
    const displayName = str(body.displayName, 24) || username;
    const role = body.role === 'admin' ? 'admin' : 'user';
    if (!/^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/.test(username)) return fail('用户名需为 3-24 位中文、字母、数字或下划线');
    if (password.length < 6) return fail('密码至少 6 位');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (exists) return fail('该用户名已存在');

    const result = await env.DB.prepare(
      'INSERT INTO users (username, display_name, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(username, displayName, await hashPassword(password), role, body.status === 'disabled' ? 'disabled' : 'active', now())
      .run();
    await addLog(env, actor, '新增用户', `${username}（${role === 'admin' ? '管理员' : '普通用户'}）`);
    return { ok: true, id: result.meta?.last_row_id };
  });

  reg.patch('/api/admin/users/:id', { role: 'admin' }, async ({ env, params, body, user: actor }) => {
    const id = int(params.id);
    const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!target) return fail('用户不存在', 404);

    const displayName = body.displayName !== undefined ? str(body.displayName, 24) || target.display_name : target.display_name;
    const role = body.role === 'admin' || body.role === 'user' ? body.role : target.role;
    const status = body.status === 'disabled' || body.status === 'active' ? body.status : target.status;

    if (id === actor.id && (role !== 'admin' || status !== 'active')) {
      return fail('不能停用或降级当前登录的管理员账号');
    }
    if (target.role === 'admin' && role !== 'admin') {
      const admins = await env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").first();
      if ((admins?.c || 0) <= 1) return fail('至少要保留一名管理员');
    }

    let passwordHash = target.password_hash;
    if (body.password) {
      if (String(body.password).length < 6) return fail('新密码至少 6 位');
      passwordHash = await hashPassword(String(body.password));
    }

    await env.DB.prepare('UPDATE users SET display_name = ?, role = ?, status = ?, password_hash = ? WHERE id = ?')
      .bind(displayName, role, status, passwordHash, id)
      .run();

    if (status === 'disabled') {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    }
    await addLog(env, actor, '修改用户', `${target.username} → ${role === 'admin' ? '管理员' : '普通用户'} / ${status === 'active' ? '正常' : '停用'}`);
    return { ok: true };
  });

  reg.delete('/api/admin/users/:id', { role: 'admin' }, async ({ env, params, user: actor }) => {
    const id = int(params.id);
    if (id === actor.id) return fail('不能删除当前登录的账号');
    const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!target) return fail('用户不存在', 404);
    if (target.role === 'admin') {
      const admins = await env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").first();
      if ((admins?.c || 0) <= 1) return fail('至少要保留一名管理员');
    }
    const active = await env.DB.prepare(`SELECT COUNT(*) AS c FROM borrows WHERE user_id = ? AND status IN ${ACTIVE_BORROW}`)
      .bind(id)
      .first();
    if (active?.c) return fail('该用户还有未结束的借阅，请先处理归还');

    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM messages WHERE to_id = ?').bind(id),
      env.DB.prepare('UPDATE books SET holder_id = NULL WHERE holder_id = ?').bind(id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
    ]);
    await addLog(env, actor, '删除用户', target.username);
    return { ok: true };
  });

  reg.get('/api/admin/books', { role: 'admin' }, async ({ env, url }) => {
    const status = str(url.searchParams.get('status'), 12) || 'all';
    const q = str(url.searchParams.get('q'), 60);
    const cat = str(url.searchParams.get('cat'), 2).toUpperCase();
    const where = ['1 = 1'];
    const args = [];
    if (['approved', 'pending', 'rejected', 'archived'].includes(status)) {
      where.push('b.status = ?');
      args.push(status);
    }
    if (q) {
      where.push('(b.title LIKE ? OR b.author LIKE ? OR b.holder_name LIKE ?)');
      args.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (/^[A-Z]$/.test(cat)) {
      where.push('b.category = ?');
      args.push(cat);
    }
    const { results } = await env.DB.prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM borrows br WHERE br.book_id = b.id AND br.status IN ${ACTIVE_BORROW}) AS active_borrows,
              (SELECT username FROM users u WHERE u.id = b.holder_id) AS holder_username
         FROM books b WHERE ${where.join(' AND ')} ORDER BY b.updated_at DESC LIMIT 300`
    )
      .bind(...args)
      .all();
    return { list: results || [] };
  });

  reg.post('/api/admin/books', { role: 'admin' }, async ({ env, body, user: actor, settings }) => {
    const title = str(body.title, 80);
    const author = str(body.author, 60);
    const category = str(body.category, 1).toUpperCase();
    const summary = str(body.summary, 400);
    const copies = clamp(int(body.copies, 1), 1, 999);
    const holderName = str(body.holderName, 24) || actor.username;
    if (!title) return fail('请填写书名');
    if (!categoriesOf(settings).some((c) => c.code === category)) return fail('请选择有效的图书分类');

    let holderId = null;
    let holderLabel = holderName;
    const holder = await env.DB.prepare('SELECT id, username, display_name FROM users WHERE username = ?').bind(holderName).first();
    if (holder) {
      holderId = holder.id;
      holderLabel = holder.display_name || holder.username;
    }

    const ts = now();
    const result = await env.DB.prepare(
      `INSERT INTO books (title, title_key, author, category, summary, holder_id, holder_name, total_copies, available_copies, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?)`
    )
      .bind(title, titleKey(title), author, category, summary, holderId, holderLabel, copies, copies, ts, ts)
      .run();
    await addLog(env, actor, '新增图书', `《${title}》${copies} 册`);
    if (holderId) await notify(env, holderId, '管理员为你登记了新书', `《${title}》已登记在 ${holderLabel} 名下，共 ${copies} 册。`);
    return { ok: true, id: result.meta?.last_row_id };
  });

  reg.patch('/api/admin/books/:id', { role: 'admin' }, async ({ env, params, body, user: actor }) => {
    const id = int(params.id);
    const book = await env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(id).first();
    if (!book) return fail('图书不存在', 404);

    const title = body.title !== undefined ? str(body.title, 80) || book.title : book.title;
    const author = body.author !== undefined ? str(body.author, 60) : book.author;
    const category = body.category !== undefined ? str(body.category, 1).toUpperCase() : book.category;
    const summary = body.summary !== undefined ? str(body.summary, 400) : book.summary;
    const copies = body.copies !== undefined ? clamp(int(body.copies, book.total_copies), 1, 999) : book.total_copies;
    const status = ['approved', 'pending', 'rejected', 'archived'].includes(body.status) ? body.status : book.status;

    let holderId = book.holder_id;
    let holderName = book.holder_name;
    if (body.holderName !== undefined && str(body.holderName, 24) && str(body.holderName, 24) !== book.holder_name) {
      holderName = str(body.holderName, 24);
      const holder = await env.DB.prepare('SELECT id, username, display_name FROM users WHERE username = ? OR display_name = ?').bind(holderName, holderName).first();
      if (holder) {
        holderId = holder.id;
        holderName = holder.display_name || holder.username;
      } else {
        holderId = null;
      }
    }

    const lent = book.total_copies - book.available_copies;
    if (copies < lent) return fail(`当前借出 ${lent} 册，总数不能低于该值`);

    await env.DB.prepare(
      `UPDATE books SET title = ?, title_key = ?, author = ?, category = ?, summary = ?, holder_id = ?, holder_name = ?, total_copies = ?, available_copies = ?, status = ?, updated_at = ? WHERE id = ?`
    )
      .bind(title, titleKey(title), author, category, summary, holderId, holderName, copies, copies - lent, status, now(), id)
      .run();
    await addLog(env, actor, '编辑图书', `《${title}》`);
    return { ok: true };
  });

  reg.delete('/api/admin/books/:id', { role: 'admin' }, async ({ env, params, user: actor }) => {
    const id = int(params.id);
    const book = await env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(id).first();
    if (!book) return fail('图书不存在', 404);
    const active = await env.DB.prepare(`SELECT COUNT(*) AS c FROM borrows WHERE book_id = ? AND status IN ${ACTIVE_BORROW}`)
      .bind(id)
      .first();
    if (active?.c) return fail('该书还有未结束的借阅，无法删除');
    await env.DB.prepare('DELETE FROM books WHERE id = ?').bind(id).run();
    await addLog(env, actor, '删除图书', `《${book.title}》`);
    return { ok: true };
  });

  reg.post('/api/admin/books/:id/review', { role: 'admin' }, async ({ env, params, body, user: actor }) => {
    const book = await env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(int(params.id)).first();
    if (!book) return fail('图书不存在', 404);
    const approve = body.approve !== false;
    const note = str(body.note, 200);

    await env.DB.prepare('UPDATE books SET status = ?, available_copies = ?, review_note = ?, updated_at = ? WHERE id = ?')
      .bind(approve ? 'approved' : 'rejected', approve ? book.total_copies : 0, note, now(), book.id)
      .run();

    if (book.holder_id) {
      await notify(
        env,
        book.holder_id,
        approve ? '图书贡献已通过' : '图书贡献未通过',
        approve
          ? `你贡献的《${book.title}》已通过审核并上架，共 ${book.total_copies} 册。`
          : `你贡献的《${book.title}》未通过审核。${note ? '说明：' + note : ''}`
      );
    }
    await addLog(env, actor, approve ? '通过图书' : '驳回图书', `《${book.title}》${note ? '：' + note : ''}`);
    return { ok: true };
  });

  reg.get('/api/admin/borrows', { role: 'admin' }, async ({ env, url }) => {
    const status = str(url.searchParams.get('status'), 16) || 'all';
    const where = ['1 = 1'];
    const args = [];
    if (['pending', 'approved', 'rejected', 'return_pending', 'returned', 'cancelled'].includes(status)) {
      where.push('br.status = ?');
      args.push(status);
    }
    const { results } = await env.DB.prepare(
      `SELECT br.*, b.title, b.author, b.category, b.holder_name, u.username, u.display_name
         FROM borrows br JOIN books b ON b.id = br.book_id JOIN users u ON u.id = br.user_id
        WHERE ${where.join(' AND ')} ORDER BY (br.status = 'pending') DESC, br.id DESC LIMIT 200`
    )
      .bind(...args)
      .all();
    return { list: results || [] };
  });

  reg.post('/api/admin/borrows/:id/review', { role: 'admin' }, async ({ env, params, body, user: actor }) => {
    const row = await env.DB.prepare(
      'SELECT br.*, b.title, b.available_copies FROM borrows br JOIN books b ON b.id = br.book_id WHERE br.id = ?'
    )
      .bind(int(params.id))
      .first();
    if (!row) return fail('借阅记录不存在', 404);
    if (row.status !== 'pending') return fail('该申请已处理');

    const approve = body.approve !== false;
    const note = str(body.note, 200);
    const ts = now();

    if (approve) {
      if (row.available_copies < row.quantity) {
        return fail(`《${row.title}》当前仅剩 ${row.available_copies} 册，无法批准 ${row.quantity} 册`);
      }
      const days = int(body.days, 0) || 0;
      const dueAt = days > 0 ? ts + days * 86400000 : null;
      await env.DB.batch([
        env.DB.prepare('UPDATE borrows SET status = ?, review_note = ?, updated_at = ?, due_at = ? WHERE id = ?').bind(
          'approved',
          note,
          ts,
          dueAt,
          row.id
        ),
        env.DB.prepare('UPDATE books SET available_copies = available_copies - ?, updated_at = ? WHERE id = ?').bind(row.quantity, ts, row.book_id),
      ]);
      await notify(
        env,
        row.user_id,
        '借阅申请已通过',
        `《${row.title}》${row.quantity} 册已批准。${dueAt ? '请在 ' + new Date(dueAt).toLocaleDateString('zh-CN') + ' 前归还。' : ''}${note ? '管理员留言：' + note : ''}`
      );
    } else {
      await env.DB.prepare('UPDATE borrows SET status = ?, review_note = ?, updated_at = ? WHERE id = ?')
        .bind('rejected', note, ts, row.id)
        .run();
      await notify(env, row.user_id, '借阅申请未通过', `《${row.title}》的借阅申请未通过。${note ? '说明：' + note : ''}`);
    }
    await addLog(env, actor, approve ? '批准借阅' : '驳回借阅', `《${row.title}》${row.quantity} 册`);
    return { ok: true };
  });

  reg.post('/api/admin/borrows/:id/return', { role: 'admin' }, async ({ env, params, user: actor }) => {
    const row = await env.DB.prepare(
      'SELECT br.*, b.title FROM borrows br JOIN books b ON b.id = br.book_id WHERE br.id = ?'
    )
      .bind(int(params.id))
      .first();
    if (!row) return fail('借阅记录不存在', 404);
    if (!['approved', 'return_pending'].includes(row.status)) return fail('该记录当前不可确认归还');

    const ts = now();
    await env.DB.batch([
      env.DB.prepare("UPDATE borrows SET status = 'returned', updated_at = ? WHERE id = ?").bind(ts, row.id),
      env.DB.prepare('UPDATE books SET available_copies = available_copies + ?, updated_at = ? WHERE id = ?').bind(row.quantity, ts, row.book_id),
    ]);
    await notify(env, row.user_id, '归还已完成', `《${row.title}》${row.quantity} 册已确认归还，感谢你爱护图书。`);
    await addLog(env, actor, '确认归还', `《${row.title}》${row.quantity} 册`);
    return { ok: true };
  });

  reg.put('/api/admin/settings', { role: 'admin' }, async ({ env, body, user: actor }) => {
    const patch = body && typeof body === 'object' ? body : {};

    if (patch['quota.total'] !== undefined) {
      const total = int(patch['quota.total'], 0);
      if (total < 1) return fail('总额度必须大于 0');
      patch['quota.total'] = String(total);
    }
    if (patch['quota.threshold'] !== undefined) {
      const threshold = Number(patch['quota.threshold']);
      if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100) return fail('触发阈值需在 0.1 - 100 之间');
      patch['quota.threshold'] = String(threshold);
    }
    if (patch['borrow.maxCopies'] !== undefined) patch['borrow.maxCopies'] = String(clamp(int(patch['borrow.maxCopies'], 3), 1, 20));
    if (patch['borrow.days'] !== undefined) patch['borrow.days'] = String(clamp(int(patch['borrow.days'], 30), 0, 365));
    if (patch['remind.days'] !== undefined) patch['remind.days'] = String(clamp(int(patch['remind.days'], 3), 1, 30));
    if (patch['site.accent'] !== undefined && !/^#[0-9a-fA-F]{6}$/.test(String(patch['site.accent']))) {
      return fail('主题色需为 #RRGGBB 格式');
    }
    if (patch['site.icon'] !== undefined && String(patch['site.icon']).length > 400000) {
      return fail('图标文件过大，请换一张更小的图片');
    }
    if (patch.categories !== undefined) {
      if (!Array.isArray(patch.categories)) return fail('分类格式不正确');
      patch.categories = patch.categories.map((c) => ({
        code: String(c.code || '').toUpperCase().slice(0, 1),
        name: str(c.name, 60),
        desc: str(c.desc, 200),
        enabled: c.enabled !== false,
      }));
    }

    const allowed = Object.keys(patch).filter(
      (k) =>
        k.startsWith('site.') ||
        k.startsWith('quota.') ||
        k.startsWith('reg.') ||
        k.startsWith('borrow.') ||
        k.startsWith('contribute.') ||
        k.startsWith('remind.') ||
        k === 'categories'
    );
    if (!allowed.length) return fail('没有可保存的设置项');

    const clean = {};
    for (const key of allowed) {
      if (key === 'quota.used') continue;
      clean[key] = typeof patch[key] === 'boolean' ? (patch[key] ? '1' : '0') : patch[key];
    }
    await saveSettings(env, clean);
    await addLog(env, actor, '修改站点设置', allowed.join('、').slice(0, 200));
    return { ok: true };
  });

  reg.post('/api/admin/quota/reset', { role: 'admin' }, async ({ env, user: actor }) => {
    await resetQuota(env);
    await addLog(env, actor, '重置额度', '已用额度归零');
    return { ok: true };
  });

  // 立即执行一次到期提醒检查（与每日定时任务同一逻辑，便于验证与补发）
  reg.post('/api/admin/reminders/run', { role: 'admin' }, async ({ env, user: actor }) => {
    const result = await runReminders(env, { force: true });
    await addLog(env, actor, '手动检查到期', `本次发送 ${result.sent || 0} 条提醒`);
    return result;
  });

  reg.post('/api/admin/broadcast', { role: 'admin' }, async ({ env, body, user: actor }) => {
    const title = str(body.title, 80);
    const text = str(body.body, 2000);
    if (!title || !text) return fail('请填写标题和内容');
    const target = str(body.to, 40) || 'all';
    const ts = now();

    if (target === 'all') {
      const { results } = await env.DB.prepare("SELECT id FROM users WHERE status = 'active' AND role = 'user'").all();
      const stmts = (results || []).map((u) =>
        env.DB.prepare("INSERT INTO messages (from_id, from_name, to_id, title, body, kind, created_at) VALUES (?, ?, ?, ?, ?, 'system', ?)").bind(
          actor.id,
          actor.displayName || actor.username,
          u.id,
          title,
          text,
          ts
        )
      );
      if (stmts.length) await env.DB.batch(stmts);
      await addLog(env, actor, '群发站内信', `${title}（${stmts.length} 人）`);
      return { ok: true, count: stmts.length };
    }

    const user = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(target).first();
    if (!user) return fail('收件人不存在');
    await notify(env, user.id, title, text, actor.displayName || actor.username);
    await addLog(env, actor, '发送站内信', `${target}：${title}`);
    return { ok: true, count: 1 };
  });

  reg.get('/api/admin/logs', { role: 'admin' }, async ({ env }) => {
    const { results } = await env.DB.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT 100').all();
    return { list: results || [] };
  });

  reg.post('/api/admin/demo', { role: 'admin' }, async ({ env, user: actor }) => {
    const exists = await env.DB.prepare("SELECT COUNT(*) AS c FROM books WHERE summary LIKE '[示例]%'").first();
    if (exists?.c) return fail('示例数据已导入过了');

    const people = [
      { username: 'suwan', displayName: '苏晚', password: 'book123456' },
      { username: 'chenshi', displayName: '陈拾', password: 'book123456' },
      { username: 'linzhi', displayName: '林知远', password: 'book123456' },
    ];
    const ids = [];
    for (const p of people) {
      const found = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(p.username).first();
      if (found) {
        ids.push(found.id);
        continue;
      }
      const r = await env.DB.prepare(
        "INSERT INTO users (username, display_name, password_hash, role, status, created_at) VALUES (?, ?, ?, 'user', 'active', ?)"
      )
        .bind(p.username, p.displayName, await hashPassword(p.password), now())
        .run();
      ids.push(r.meta?.last_row_id);
    }

    const books = [
      ['活着', '余华', 'I', '一个人和他命运之间的友情，讲述眼泪的宽广与丰富。', 3, 0],
      ['百年孤独', '加西亚·马尔克斯', 'I', '布恩迪亚家族七代人的传奇，魔幻现实主义的代表作。', 2, 1],
      ['人类简史', '尤瓦尔·赫拉利', 'K', '从认知革命到科学革命，重新理解智人的七万年。', 2, 2],
      ['万历十五年', '黄仁宇', 'K', '以 1587 年为切口，观察明代政治的深层结构。', 1, 0],
      ['乡土中国', '费孝通', 'C', '差序格局、礼治秩序，理解中国基层社会的经典。', 3, 1],
      ['中国哲学简史', '冯友兰', 'B', '一部写给世界的中国哲学入门，脉络清晰。', 1, 2],
      ['国富论', '亚当·斯密', 'F', '分工、市场与看不见的手，现代经济学的起点。', 1, 0],
      ['时间简史', '史蒂芬·霍金', 'P', '从大爆炸到黑洞，写给普通人的宇宙学。', 2, 1],
      ['物种起源', '查尔斯·达尔文', 'Q', '自然选择学说奠定现代生物学的基础。', 1, 1],
      ['深入理解计算机系统', 'Randal E. Bryant', 'T', '从程序员视角理解计算机系统的底层运作。', 2, 0],
      ['设计中的设计', '原研哉', 'J', '重新发现日常，日本设计思想的代表作品。', 1, 1],
      ['数学之美', '吴军', 'O', '用通俗语言讲述数学在信息技术中的力量。', 2, 2],
      ['寂静的春天', '蕾切尔·卡逊', 'X', '现代环境保护运动的开山之作。', 1, 0],
      ['中国国家地理·西北', '中国国家地理编辑部', 'K', '西北地貌、风物与人文的图文记录。', 1, 2],
      ['新华字典（第 12 版）', '中国社会科学院语言研究所', 'Z', '案头常备的现代汉语工具书。', 2, 0],
    ];

    const ts = now();
    let i = 0;
    for (const [title, author, category, summary, copies, holderIdx] of books) {
      const holderId = ids[holderIdx % ids.length];
      const holder = await env.DB.prepare('SELECT display_name, username FROM users WHERE id = ?').bind(holderId).first();
      await env.DB.prepare(
        `INSERT INTO books (title, title_key, author, category, summary, holder_id, holder_name, total_copies, available_copies, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?)`
      )
        .bind(
          title,
          titleKey(title),
          author,
          category,
          `[示例] ${summary}`,
          holderId,
          holder.display_name || holder.username,
          copies,
          copies,
          ts - i * 3600000,
          ts - i * 3600000
        )
        .run();
      i += 1;
    }

    // 生成几条真实的借阅记录，让「借出 / 已借完」与借阅数据保持一致
    for (const title of ['国富论', '物种起源', '设计中的设计', '寂静的春天']) {
      const book = await env.DB.prepare('SELECT * FROM books WHERE title = ? LIMIT 1').bind(title).first();
      if (!book) continue;
      const borrower = ids.find((id) => id !== book.holder_id) ?? ids[0];
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO borrows (book_id, user_id, quantity, status, created_at, updated_at, due_at) VALUES (?, ?, 1, 'approved', ?, ?, ?)"
        ).bind(book.id, borrower, ts - 86400000 * 2, ts - 86400000 * 2, ts + 86400000 * 20),
        env.DB.prepare('UPDATE books SET available_copies = MAX(0, available_copies - 1) WHERE id = ?').bind(book.id),
      ]);
    }

    await addLog(env, actor, '导入示例数据', `${books.length} 本图书、${people.length} 位读者`);
    return { ok: true };
  });
}
