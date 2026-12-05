import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS, SCHEMA_STATEMENTS } from './schema.js';
import { hashPassword } from './password.js';
import { bool, int, now, readCookie, str } from './util.js';

let readyPromise = null;

export function ensureDb(env) {
  if (!readyPromise) {
    readyPromise = init(env).catch((error) => {
      readyPromise = null;
      throw error;
    });
  }
  return readyPromise;
}

async function init(env) {
  await env.DB.batch(SCHEMA_STATEMENTS.map((sql) => env.DB.prepare(sql)));

  const seedSettings = Object.entries(DEFAULT_SETTINGS).map(([key, value]) =>
    env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(key, String(value))
  );
  if (seedSettings.length) await env.DB.batch(seedSettings);

  const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").first();
  if (!row || !row.c) {
    const username = (env.ADMIN_USERNAME || 'admin').trim() || 'admin';
    const password = env.ADMIN_PASSWORD || 'admin123';
    const hash = await hashPassword(password);
    await env.DB.prepare(
      `INSERT INTO users (username, display_name, password_hash, role, status, created_at)
       VALUES (?, ?, ?, 'admin', 'active', ?)
       ON CONFLICT(username) DO UPDATE SET role = 'admin'`
    )
      .bind(username, '管理员', hash, now())
      .run();
    await addLog(env, { id: null, name: 'system' }, '初始化', `创建默认管理员账号 ${username}`);
  }
}

export async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const row of results || []) map[row.key] = row.value;
  return map;
}

export async function saveSettings(env, patch) {
  const entries = Object.entries(patch).filter(([key]) => key.startsWith('site.') || key.startsWith('quota.') || key.startsWith('reg.') || key.startsWith('borrow.') || key.startsWith('contribute.') || key.startsWith('remind.') || key === 'categories');
  if (!entries.length) return;
  await env.DB.batch(
    entries.map(([key, value]) =>
      env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(
        key,
        typeof value === 'object' ? JSON.stringify(value) : String(value)
      )
    )
  );
}

export function quotaInfo(settings) {
  const enabled = bool(settings['quota.enabled'], true);
  const total = Math.max(1, int(settings['quota.total'], 100000));
  const usedRaw = Math.max(0, int(settings['quota.used'], 0));
  const used = Math.min(usedRaw, total);
  const threshold = Math.min(100, Math.max(0.1, Number(settings['quota.threshold'] || 5) || 5));
  const raw = enabled ? (usedRaw / total) * 100 : 0;
  const percent = Math.min(100, Math.round(raw * 1000) / 1000);
  const restricted = enabled && raw >= threshold;
  const exhausted = enabled && raw >= 100;
  return {
    enabled,
    total,
    used,
    remaining: Math.max(0, total - used),
    threshold,
    percent,
    restricted: restricted && !exhausted,
    exhausted,
    warningText: String(settings['quota.warningText'] || '').replace('{percent}', String(percent)),
    warningTemplate: String(settings['quota.warningText'] || ''),
    exhaustedTitle: settings['quota.exhaustedTitle'] || '站点额度已用尽',
    exhaustedText: settings['quota.exhaustedText'] || '',
  };
}

export async function bumpQuota(env) {
  await env.DB.prepare("UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'quota.used'").run();
}

export async function resetQuota(env) {
  await env.DB.prepare("UPDATE settings SET value = '0' WHERE key = 'quota.used'").run();
}

export function categoriesOf(settings) {
  try {
    const parsed = JSON.parse(settings['categories'] || '[]');
    if (Array.isArray(parsed) && parsed.length) {
      return parsed
        .filter((c) => c && c.code)
        .map((c) => ({
          code: String(c.code).toUpperCase().slice(0, 1),
          name: str(c.name, 60) || '未命名分类',
          desc: str(c.desc, 200),
          enabled: c.enabled !== false,
        }));
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_CATEGORIES;
}

export function siteOf(settings) {
  const categories = categoriesOf(settings);
  return {
    name: settings['site.name'] || DEFAULT_SETTINGS['site.name'],
    tagline: settings['site.tagline'] || '',
    icon: settings['site.icon'] || '📚',
    accent: settings['site.accent'] || '#2f5d50',
    footer: settings['site.footer'] || '',
    noticeTitle: settings['site.noticeTitle'] || '公告',
    noticeText: settings['site.noticeText'] || '',
    showQuota: bool(settings['site.showQuota'], true),
    allowUserMessage: bool(settings['site.allowUserMessage'], true),
    darkMode: bool(settings['site.darkMode'], true),
    remindEnabled: bool(settings['remind.enabled'], true),
    remindDays: int(settings['remind.days'], 3),
    remindTitle: settings['remind.title'] || '借阅即将到期',
    remindOverdueTitle: settings['remind.overdueTitle'] || '借阅已逾期',
    maintenance: bool(settings['site.maintenance'], false),
    maintenanceText: settings['site.maintenanceText'] || '',
    registerOpen: bool(settings['reg.open'], true),
    closedNote: settings['reg.closedNote'] || '',
    autoApprove: bool(settings['contribute.autoApprove'], false),
    maxCopies: int(settings['borrow.maxCopies'], 3),
    borrowDays: int(settings['borrow.days'], 30),
    categories,
  };
}

export function sessionToken(request) {
  return readCookie(request, 'bf_session');
}

export async function getSessionUser(env, request) {
  const token = sessionToken(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ?`
  )
    .bind(token)
    .first();
  if (!row) return null;
  if (Number(row.expires_at) < now() || row.status !== 'active') return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    role: row.role,
    createdAt: row.created_at,
  };
}

export async function addLog(env, actor, action, detail = '') {
  if (!env || !env.DB) return;
  try {
    await env.DB.prepare('INSERT INTO logs (actor_id, actor_name, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(actor?.id ?? null, actor?.name ?? actor?.username ?? '系统', action, str(detail, 300), now())
      .run();
  } catch {
    /* 日志失败不影响主流程 */
  }
}

export async function notify(env, toId, title, body, fromName = '系统') {
  if (!toId) return;
  await env.DB.prepare(
    `INSERT INTO messages (from_id, from_name, to_id, title, body, kind, created_at)
     VALUES (NULL, ?, ?, ?, ?, 'system', ?)`
  )
    .bind(str(fromName, 40) || '系统', toId, str(title, 120), str(body, 2000), now())
    .run();
}

export async function adminIds(env) {
  const { results } = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
  return (results || []).map((r) => r.id);
}
