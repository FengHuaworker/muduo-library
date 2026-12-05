// 借阅到期提醒：由 Cron Trigger 每天触发一次，也可由管理员在后台手动触发。
// 同一笔借阅的「即将到期」与「已逾期」各只提醒一次，避免重复打扰。
import { addLog, ensureDb, getSettings, notify } from './store.js';
import { bool, int, now } from './util.js';

const DAY = 86400000;

function dayText(ms) {
  const d = new Date(Number(ms) + 8 * 3600 * 1000); // 统一按东八区展示
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

export async function runReminders(env, { force = false } = {}) {
  await ensureDb(env);
  const settings = await getSettings(env);
  if (!force && !bool(settings['remind.enabled'], true)) {
    return { ok: true, sent: 0, skipped: 'disabled' };
  }

  const days = Math.min(30, Math.max(1, int(settings['remind.days'], 3)));
  const dueTitle = String(settings['remind.title'] || '借阅即将到期').slice(0, 40);
  const overdueTitle = String(settings['remind.overdueTitle'] || '借阅已逾期').slice(0, 40);
  const ts = now();
  const limit = days * DAY;

  const { results } = await env.DB.prepare(
    `SELECT br.id, br.user_id, br.due_at, b.title, b.author
       FROM borrows br
       JOIN books b ON b.id = br.book_id
       JOIN users u ON u.id = br.user_id
      WHERE br.status = 'approved' AND br.due_at IS NOT NULL AND u.status = 'active'
      ORDER BY br.due_at ASC
      LIMIT 500`
  ).all();

  let sent = 0;
  let dueSoon = 0;
  let overdue = 0;

  for (const row of results || []) {
    const left = Number(row.due_at) - ts;
    const kind = left < 0 ? 'overdue' : left <= limit ? 'due' : '';
    if (!kind) continue;

    const marked = await env.DB.prepare('INSERT OR IGNORE INTO reminders (borrow_id, kind, created_at) VALUES (?, ?, ?)')
      .bind(row.id, kind, ts)
      .run();
    if (!marked.meta || !marked.meta.changes) continue;

    const due = dayText(row.due_at);
    if (kind === 'due') {
      const leftDays = Math.max(0, Math.ceil(left / DAY));
      await notify(
        env,
        row.user_id,
        `${dueTitle} · ${String(row.title).slice(0, 16)}`,
        `你借阅的《${row.title}》应还日期为 ${due}，还剩 ${leftDays} 天。\n请及时在「我的后台 · 我的借阅」提交归还申请，归还后由管理员确认。`
      );
      dueSoon += 1;
    } else {
      const overDays = Math.max(1, Math.floor(-left / DAY));
      await notify(
        env,
        row.user_id,
        `${overdueTitle} · ${String(row.title).slice(0, 16)}`,
        `你借阅的《${row.title}》已于 ${due} 到期，目前已逾期 ${overDays} 天。\n请尽快归还，或联系管理员说明情况。`
      );
      overdue += 1;
    }
    sent += 1;
  }

  if (sent) {
    await addLog(env, { id: null, name: '系统' }, '到期提醒', `即将到期 ${dueSoon} 条，逾期 ${overdue} 条`);
  }
  return { ok: true, sent, dueSoon, overdue, days };
}
