import { app } from './app.js';
import { runReminders } from './reminders.js';
import { bumpQuota, ensureDb, getSessionUser, getSettings, quotaInfo } from './store.js';
import { fail, json, readBody } from './util.js';

const MUTATION = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const OPEN_PATHS = new Set(['/api/site', '/api/auth/login', '/api/auth/logout', '/api/health']);

export default {
  // 每日到期提醒（wrangler.jsonc 中的 triggers.crons）
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runReminders(env).catch((error) => {
        console.error('[bookflow:reminders]', error && error.stack ? error.stack : error);
      })
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      await ensureDb(env);

      const settings = await getSettings(env);
      const user = await getSessionUser(env, request);
      const isAdmin = !!user && user.role === 'admin';

      if (url.pathname === '/api/health') {
        return Response.json({ ok: true, ts: Date.now() });
      }

      if (settings['site.maintenance'] === '1' && !isAdmin && !OPEN_PATHS.has(url.pathname)) {
        return fail(settings['site.maintenanceText'] || '站点维护中', 503, { code: 'MAINTENANCE' });
      }

      const matched = app.match(request.method, url.pathname);
      if (!matched) return fail('接口不存在', 404);

      const { route, params } = matched;
      const need = route.opts.role;
      if (need === 'admin' && !isAdmin) return fail(user ? '需要管理员权限' : '请先登录', user ? 403 : 401);
      if (need === 'user' && !user) return fail('请先登录', 401);

      // 额度保护：达到阈值后停止普通用户的写操作；耗尽后返回告示标识。
      const quota = quotaInfo(settings);
      if (MUTATION.has(request.method) && !isAdmin && url.pathname !== '/api/auth/login') {
        if (quota.exhausted) {
          return fail(quota.exhaustedText || '站点额度已用尽', 503, { code: 'QUOTA_EXHAUSTED' });
        }
        if (quota.restricted) {
          return fail(quota.warningText || '站点额度已达阈值，普通用户操作已暂停', 429, { code: 'QUOTA_RESTRICTED' });
        }
      }

      let body = {};
      if (MUTATION.has(request.method)) body = await readBody(request);

      const ctx = { request, env, url, params, body, user, settings, quota };
      const result = await route.handler(ctx);
      // 统一 JSON 响应头，避免浏览器缓存接口（否则额度状态会滞后）
      const response = result instanceof Response ? result : json(result);

      if (MUTATION.has(request.method) && response.ok && url.pathname !== '/api/auth/login') {
        await bumpQuota(env);
      }

      return response;
    } catch (error) {
      console.error('[bookflow]', error && error.stack ? error.stack : error);
      return fail('服务器开小差了：' + (error?.message || '未知错误'), 500);
    }
  },
};
