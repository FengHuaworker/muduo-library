import { addLog, categoriesOf, notify } from '../store.js';
import { clamp, fail, int, now, str, titleKey } from '../util.js';

const ACTIVE_BORROW = "('pending', 'approved', 'return_pending')";

export function register(reg) {
  reg.get('/api/books', { role: 'user' }, async ({ env, url, settings }) => {
    const q = str(url.searchParams.get('q'), 60);
    const cat = str(url.searchParams.get('cat'), 2).toUpperCase();
    const sort = str(url.searchParams.get('sort'), 12) || 'new';
    const page = Math.max(1, int(url.searchParams.get('page'), 1));
    const pageSize = 24;

    const enabled = new Set(categoriesOf(settings).filter((c) => c.enabled).map((c) => c.code));
    const where = ["b.status = 'approved'"];
    const args = [];

    if (q) {
      where.push('(b.title LIKE ? OR b.author LIKE ? OR b.holder_name LIKE ?)');
      args.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (cat && enabled.has(cat)) {
      where.push('b.category = ?');
      args.push(cat);
    }

    const order =
      sort === 'title' ? 'b.title COLLATE NOCASE ASC' : sort === 'available' ? 'b.available_copies DESC, b.created_at DESC' : 'b.created_at DESC';

    const clause = where.join(' AND ');
    const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS c FROM books b WHERE ${clause}`)
      .bind(...args)
      .first();
    const { results } = await env.DB.prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM books x WHERE x.title_key = b.title_key AND x.status = 'approved') AS title_group
         FROM books b WHERE ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`
    )
      .bind(...args, pageSize, (page - 1) * pageSize)
      .all();

    return { list: results || [], total: totalRow?.c || 0, page, pageSize };
  });

  reg.get('/api/books/:id', { role: 'user' }, async ({ env, params }) => {
    const book = await env.DB.prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM books x WHERE x.title_key = b.title_key AND x.status = 'approved') AS title_group
         FROM books b WHERE b.id = ? AND b.status = 'approved'`
    )
      .bind(int(params.id))
      .first();
    if (!book) return fail('图书不存在或已下架', 404);

    // 同名书目（同一本书的不同持有人）与同类推荐，供详情页展示
    const related = await env.DB.prepare(
      `SELECT id, holder_name, total_copies, available_copies FROM books
        WHERE title_key = ? AND id <> ? AND status = 'approved' ORDER BY available_copies DESC LIMIT 8`
    )
      .bind(book.title_key, book.id)
      .all();
    const sameCategory = await env.DB.prepare(
      `SELECT id, title, author, category, holder_name, total_copies, available_copies FROM books
        WHERE category = ? AND id <> ? AND status = 'approved' ORDER BY available_copies DESC, created_at DESC LIMIT 4`
    )
      .bind(book.category, book.id)
      .all();

    return {
      book,
      related: related.results || [],
      sameCategory: sameCategory.results || [],
    };
  });

  // 普通用户贡献图书
  reg.post('/api/books', { role: 'user' }, async ({ env, body, user, settings }) => {
    const title = str(body.title, 80);
    const author = str(body.author, 60);
    const category = str(body.category, 1).toUpperCase();
    const summary = str(body.summary, 400);
    const copies = clamp(int(body.copies, 1), 1, 99);
    const holderName = str(body.holderName, 24) || user.username;

    if (!title) return fail('请填写书名');
    if (!author) return fail('请填写作者');
    const cats = categoriesOf(settings);
    const cat = cats.find((c) => c.code === category && c.enabled);
    if (!cat) return fail('请选择有效的图书分类（A-Z）');

    let holderId = user.id;
    let holderLabel = user.displayName || user.username;
    if (holderName !== user.username) {
      const holder = await env.DB.prepare('SELECT id, username, display_name FROM users WHERE username = ?').bind(holderName).first();
      if (holder) {
        holderId = holder.id;
        holderLabel = holder.display_name || holder.username;
      } else {
        holderId = null;
        holderLabel = holderName;
      }
    }

    const autoApprove = settings['contribute.autoApprove'] === '1';
    const status = autoApprove ? 'approved' : 'pending';
    const key = titleKey(title);

    // 同名（同持有人）自动并入同一书目，累加册数
    const existing = await env.DB.prepare(
      `SELECT * FROM books WHERE title_key = ? AND holder_name = ? AND status IN ('pending', 'approved') ORDER BY id LIMIT 1`
    )
      .bind(key, holderLabel)
      .first();

    if (existing) {
      const totalCopies = existing.total_copies + copies;
      const available = existing.status === 'approved' ? existing.available_copies + copies : 0;
      await env.DB.prepare('UPDATE books SET total_copies = ?, available_copies = ?, updated_at = ? WHERE id = ?')
        .bind(totalCopies, available, now(), existing.id)
        .run();
      await addLog(env, user, autoApprove ? '贡献图书' : '提交贡献', `${title} +${copies} 册（并入已有书目）`);
      await notify(
        env,
        user.id,
        autoApprove ? '图书已上架' : '贡献已提交',
        autoApprove
          ? `你贡献的《${title}》已并入现有书目，当前共 ${totalCopies} 册。感谢分享！`
          : `你提交的《${title}》正在等待管理员审核，审核结果会通过站内信通知你。`
      );
      if (!autoApprove) {
        const admins = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
        for (const a of admins.results || []) {
          await notify(env, a.id, '新的图书贡献待审核', `${holderLabel} 提交了《${title}》（${copies} 册），请前往「贡献审批」处理。`);
        }
      }
      return { ok: true, id: existing.id, merged: true, status };
    }

    const ts = now();
    const result = await env.DB.prepare(
      `INSERT INTO books (title, title_key, author, category, summary, holder_id, holder_name, total_copies, available_copies, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(title, key, author, category, summary, holderId, holderLabel, copies, autoApprove ? copies : 0, status, ts, ts)
      .run();

    await addLog(env, user, autoApprove ? '贡献图书' : '提交贡献', `${title} ${copies} 册`);
    await notify(
      env,
      user.id,
      autoApprove ? '图书已上架' : '贡献已提交',
      autoApprove
        ? `你贡献的《${title}》已上架，共 ${copies} 册，其他读者现在可以申请借阅了。`
        : `你提交的《${title}》正在等待管理员审核，审核结果会通过站内信通知你。`
    );
    if (!autoApprove) {
      const admins = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
      for (const a of admins.results || []) {
        await notify(env, a.id, '新的图书贡献待审核', `${holderLabel} 提交了《${title}》（${copies} 册），请前往「贡献审批」处理。`);
      }
    }

    return { ok: true, id: result.meta?.last_row_id, status };
  });

  reg.get('/api/my/books', { role: 'user' }, async ({ env, user }) => {
    const { results } = await env.DB.prepare(
      `SELECT b.*,
              (SELECT COUNT(*) FROM borrows br WHERE br.book_id = b.id AND br.status IN ${ACTIVE_BORROW}) AS active_borrows
         FROM books b WHERE b.holder_id = ? OR b.holder_name = ?
        ORDER BY b.created_at DESC`
    )
      .bind(user.id, user.username)
      .all();
    return { list: results || [] };
  });

  reg.patch('/api/my/books/:id', { role: 'user' }, async ({ env, params, body, user }) => {
    const book = await env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(int(params.id)).first();
    if (!book) return fail('图书不存在', 404);
    if (book.holder_id !== user.id && book.holder_name !== user.username) return fail('只能修改自己贡献的图书', 403);

    const title = body.title !== undefined ? str(body.title, 80) || book.title : book.title;
    const author = body.author !== undefined ? str(body.author, 60) || book.author : book.author;
    const summary = body.summary !== undefined ? str(body.summary, 400) : book.summary;
    const copies = body.copies !== undefined ? clamp(int(body.copies, book.total_copies), 1, 99) : book.total_copies;

    const lent = book.total_copies - book.available_copies;
    if (copies < lent) return fail(`当前有 ${lent} 册处于借出状态，总数不能低于 ${lent}`);

    await env.DB.prepare(
      'UPDATE books SET title = ?, title_key = ?, author = ?, summary = ?, total_copies = ?, available_copies = ?, updated_at = ? WHERE id = ?'
    )
      .bind(title, titleKey(title), author, summary, copies, copies - lent, now(), book.id)
      .run();
    await addLog(env, user, '修改图书', `《${title}》调整为 ${copies} 册`);
    return { ok: true };
  });

  reg.post('/api/my/books/:id/status', { role: 'user' }, async ({ env, params, body, user }) => {
    const book = await env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(int(params.id)).first();
    if (!book) return fail('图书不存在', 404);
    if (book.holder_id !== user.id && book.holder_name !== user.username) return fail('只能管理自己贡献的图书', 403);
    if (!['approved', 'archived'].includes(book.status)) return fail('当前状态不可上下架');

    const next = body.status === 'archived' ? 'archived' : 'approved';
    await env.DB.prepare('UPDATE books SET status = ?, updated_at = ? WHERE id = ?').bind(next, now(), book.id).run();
    await addLog(env, user, next === 'archived' ? '下架图书' : '重新上架', `《${book.title}》`);
    return { ok: true, status: next };
  });

  reg.delete('/api/my/books/:id', { role: 'user' }, async ({ env, params, user }) => {
    const book = await env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(int(params.id)).first();
    if (!book) return fail('图书不存在', 404);
    if (book.holder_id !== user.id && book.holder_name !== user.username) return fail('只能删除自己贡献的图书', 403);
    const active = await env.DB.prepare(`SELECT COUNT(*) AS c FROM borrows WHERE book_id = ? AND status IN ${ACTIVE_BORROW}`)
      .bind(book.id)
      .first();
    if (active?.c) return fail('该书还有未结束的借阅，无法删除');
    await env.DB.prepare('DELETE FROM books WHERE id = ?').bind(book.id).run();
    await addLog(env, user, '删除图书', `《${book.title}》`);
    return { ok: true };
  });

  reg.post('/api/borrows', { role: 'user' }, async ({ env, body, user, settings }) => {
    const bookId = int(body.bookId);
    const quantity = clamp(int(body.quantity, 1), 1, int(settings['borrow.maxCopies'], 3));
    const note = str(body.note, 200);

    const book = await env.DB.prepare("SELECT * FROM books WHERE id = ? AND status = 'approved'").bind(bookId).first();
    if (!book) return fail('图书不存在或已下架', 404);
    if (book.holder_id === user.id) return fail('不能借阅自己贡献的图书');
    if (book.available_copies < quantity) return fail('可借数量不足，请调整借阅册数');

    const dup = await env.DB.prepare(`SELECT id FROM borrows WHERE book_id = ? AND user_id = ? AND status IN ${ACTIVE_BORROW}`)
      .bind(bookId, user.id)
      .first();
    if (dup) return fail('你已申请过这本书，请等待审批或先归还');

    const ts = now();
    const result = await env.DB.prepare(
      "INSERT INTO borrows (book_id, user_id, quantity, status, note, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)"
    )
      .bind(bookId, user.id, quantity, note, ts, ts)
      .run();

    const admins = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
    for (const a of admins.results || []) {
      await notify(env, a.id, '新的借阅申请', `${user.displayName || user.username} 申请借阅《${book.title}》${quantity} 册，请前往「借阅审批」处理。`);
    }
    await addLog(env, user, '申请借阅', `《${book.title}》${quantity} 册`);
    return { ok: true, id: result.meta?.last_row_id, status: 'pending' };
  });

  reg.get('/api/my/borrows', { role: 'user' }, async ({ env, user }) => {
    const { results } = await env.DB.prepare(
      `SELECT br.*, b.title, b.author, b.category, b.holder_name, b.summary
         FROM borrows br JOIN books b ON b.id = br.book_id
        WHERE br.user_id = ? ORDER BY br.created_at DESC`
    )
      .bind(user.id)
      .all();
    return { list: results || [] };
  });

  reg.post('/api/borrows/:id/cancel', { role: 'user' }, async ({ env, params, user }) => {
    const row = await env.DB.prepare('SELECT * FROM borrows WHERE id = ? AND user_id = ?').bind(int(params.id), user.id).first();
    if (!row) return fail('借阅记录不存在', 404);
    if (row.status !== 'pending') return fail('只有待审批的申请可以撤销');
    await env.DB.prepare("UPDATE borrows SET status = 'cancelled', updated_at = ? WHERE id = ?").bind(now(), row.id).run();
    return { ok: true };
  });

  reg.post('/api/borrows/:id/return', { role: 'user' }, async ({ env, params, user }) => {
    const row = await env.DB.prepare(
      `SELECT br.*, b.title FROM borrows br JOIN books b ON b.id = br.book_id WHERE br.id = ? AND br.user_id = ?`
    )
      .bind(int(params.id), user.id)
      .first();
    if (!row) return fail('借阅记录不存在', 404);
    if (row.status !== 'approved') return fail('只有借阅中的图书可以申请归还');
    await env.DB.prepare("UPDATE borrows SET status = 'return_pending', updated_at = ? WHERE id = ?").bind(now(), row.id).run();
    const admins = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
    for (const a of admins.results || []) {
      await notify(env, a.id, '归还申请待确认', `${user.displayName || user.username} 申请归还《${row.title}》${row.quantity} 册。`);
    }
    return { ok: true };
  });
}
