/* ==========================================================================
   木铎书舍 · 前端应用（原生 JS，无构建步骤）
   ========================================================================== */

const app = document.getElementById('app');

const state = {
  site: null,
  categories: [],
  quota: null,
  stats: { kinds: 0, copies: 0, users: 0, borrowing: 0 },
  me: null,
  unread: 0,
  filters: { q: '', cat: '', sort: 'new', page: 1 },
  books: { list: [], total: 0, page: 1, pageSize: 24 },
  loginMode: 'login',
  adminEntry: false,
  adminTab: 'overview',
  booksStatus: 'all',
  borrowsStatus: 'pending',
  usersQuery: '',
  booksQuery: '',
};

const SHORT_CAT = {
  A: '马列', B: '哲学', C: '社科', D: '政法', E: '军事', F: '经济', G: '文教', H: '语言',
  I: '文学', J: '艺术', K: '史地', N: '自科', O: '数理', P: '天文', Q: '生物', R: '医药',
  S: '农业', T: '工业', U: '交通', V: '航空', X: '环境', Z: '综合',
};

const CAT_COLORS = {
  A: ['#8c4a3f', '#b96a55'], B: ['#5b4a7a', '#8a76ab'], C: ['#2f5d50', '#4f8a76'],
  D: ['#7a3b3b', '#a85c50'], E: ['#4a5a45', '#6f8058'], F: ['#7a5a22', '#b08a3e'],
  G: ['#2f5a6b', '#4f8798'], H: ['#3d4f6b', '#5f7a9c'], I: ['#8a4a63', '#b06f86'],
  J: ['#6b4a2f', '#9a7350'], K: ['#4a4535', '#7d7355'], N: ['#3b5a4a', '#5c8570'],
  O: ['#445a7a', '#6c86a8'], P: ['#2f4a6b', '#527398'], Q: ['#3f6b4a', '#639a72'],
  R: ['#7a4040', '#a86a63'], S: ['#4a6b2f', '#6f9a4f'], T: ['#3f4a5f', '#64748b'],
  U: ['#2f5a5a', '#4f8787'], V: ['#4a3f6b', '#7466a0'], X: ['#5a5a3f', '#8a8a5f'],
  Z: ['#4a4a4a', '#777777'],
};

const BOOK_STATUS = {
  pending: ['待审核', 'warn'],
  approved: ['在架', 'ok'],
  rejected: ['已驳回', 'danger'],
  archived: ['已下架', 'muted'],
};

const BORROW_STATUS = {
  pending: ['待审批', 'warn'],
  approved: ['借阅中', 'ok'],
  rejected: ['已驳回', 'danger'],
  return_pending: ['待归还确认', 'info'],
  returned: ['已归还', 'muted'],
  cancelled: ['已取消', 'muted'],
};

// 到期状态：只对「借阅中」的书计算，逾期与临近到期使用不同色调
function dueInfo(borrow) {
  if (borrow.status !== 'approved' || !borrow.due_at) return null;
  const left = Number(borrow.due_at) - Date.now();
  const days = Math.ceil(left / 86400000);
  if (left < 0) return { tone: 'danger', text: `逾期 ${Math.floor(-left / 86400000)} 天`, days };
  if (days <= 0) return { tone: 'warn', text: '今日到期', days: 0 };
  if (days <= (state.site?.remindDays || 3)) return { tone: 'warn', text: `剩 ${days} 天`, days };
  return { tone: 'muted', text: `${days} 天后`, days };
}

function dueChip(borrow) {
  const info = dueInfo(borrow);
  if (!info) return '';
  return `<span class="due-chip due-${info.tone}">${icon('clock', 12)}${info.text}</span>`;
}

/* ------------------------------ 基础工具 ------------------------------ */

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const fullDate = (ts) => {  if (!ts) return '—';
  const d = new Date(Number(ts));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const dateTime = (ts) => {
  if (!ts) return '—';
  const d = new Date(Number(ts));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const timeAgo = (ts) => {
  const diff = Date.now() - Number(ts || 0);
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 86400000 * 30) return `${Math.floor(diff / 86400000)} 天前`;
  return fullDate(ts);
};

const fmtPct = (value) => {
  const p = Number(value) || 0;
  if (p <= 0) return '0';
  if (p < 0.1) return '<0.1';
  if (p < 10) return String(Math.round(p * 10) / 10);
  return String(Math.round(p));
};

/* ------------------------------ 请求与缓存 ------------------------------ */

// 切页慢的根因：每次导航都要先串行等 /api/site，再等页面自己的数据，
// 线上单次往返 1.6~3.4s，两次就是 2~7s。
// 这里给 GET 加内存缓存 + 启动时并行预热，切页直接命中内存，秒开。
const GET_TTL = 12000;
const GET_CACHE_MAX = 80;
const getCache = new Map(); // path -> { data, ts }

function cacheRead(path, ttl) {
  const hit = getCache.get(path);
  if (!hit) return null;
  if (Date.now() - hit.ts > ttl) return null;
  return hit.data;
}

function cacheWrite(path, data) {
  if (getCache.size >= GET_CACHE_MAX) {
    // 超上限时丢掉最早写入的一条（Map 保持插入顺序）
    const oldest = getCache.keys().next().value;
    getCache.delete(oldest);
  }
  getCache.set(path, { data, ts: Date.now() });
}

// 写操作后数据必然变化：整体作废，避免读到旧列表
// 后台静默刷新：缓存过期后不阻塞页面，先把旧数据给用户看，同时拉一份新的。
// 拉到的新数据和旧的不一样时，静默把当前页重画一次（不带转场、不打断输入）。
const revalidating = new Set();
let quietRefreshTimer = null;

function scheduleQuietRefresh() {
  if (quietRefreshTimer) return;
  quietRefreshTimer = setTimeout(() => {
    quietRefreshTimer = null;
    // 用户正在输入/弹窗里操作时不打扰
    const busy =
      document.body.classList.contains('modal-open') ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (busy || document.visibilityState !== 'visible') return;
    render({ quiet: true });
  }, 260);
}

function revalidate(path) {
  if (revalidating.has(path)) return;
  revalidating.add(path);
  fetch(path, { credentials: 'same-origin' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data) return;
      const before = getCache.get(path)?.data;
      cacheWrite(path, data);
      // 只有内容真的变了才重画，避免无意义的抖动
      if (JSON.stringify(before) !== JSON.stringify(data)) scheduleQuietRefresh();
    })
    .catch(() => {})
    .finally(() => revalidating.delete(path));
}

function cachePeek(path) {
  return getCache.get(path) || null;
}

/* ---------------------------- 站点配置快照 ---------------------------- */

// /api/site 是整站渲染的前提。单独存一份到 localStorage：
// 某次请求失败（边缘节点抖动、人机校验、弱网）时先用上次的配置进站，
// 各页面数据再各自重试，不至于整站白屏在「无法连接站点」。
const SITE_SNAPSHOT_KEY = 'bf-site-snapshot';

function saveSiteSnapshot(data) {
  try {
    localStorage.setItem(SITE_SNAPSHOT_KEY, JSON.stringify({ data, ts: Date.now() }));
  } catch {
    /* 隐私模式不可写，忽略 */
  }
}

function readSiteSnapshot() {
  try {
    const raw = localStorage.getItem(SITE_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.data?.site ? parsed.data : null;
  } catch {
    return null;
  }
}

// 写操作后只作废受影响的接口，并在后台把这几条重新拉一遍，
// 这样既保证数据正确，又不会让下一次切页退回「等网络」
const INVALIDATE_RULES = [
  [/^\/api\/messages/, ['/api/messages', '/api/me']],
  [/^\/api\/my\/borrows|^\/api\/borrows/, ['/api/my/borrows', '/api/admin/borrows', '/api/books?q=&cat=&sort=new&page=1', '/api/admin/overview', '/api/site']],
  [/^\/api\/my\/books/, ['/api/my/books', '/api/books?q=&cat=&sort=new&page=1', '/api/admin/books?status=all&q=', '/api/admin/overview', '/api/site']],
  [/^\/api\/books/, ['/api/books?q=&cat=&sort=new&page=1', '/api/my/books', '/api/admin/books?status=all&q=', '/api/admin/books?status=pending&q=', '/api/admin/overview', '/api/site']],
  [/^\/api\/admin/, ['/api/admin/overview', '/api/admin/books?status=all&q=', '/api/admin/books?status=pending&q=', '/api/admin/borrows?status=pending', '/api/admin/users?q=', '/api/admin/logs', '/api/site']],
  [/^\/api\/auth\/password/, []],
];

function invalidateFor(path) {
  const rule = INVALIDATE_RULES.find(([re]) => re.test(path));
  const prefixes = rule ? rule[1] : ['/api/site'];
  // 按接口基路径作废（同接口不同查询串的缓存也要清掉，例如换筛选条件后的书架）
  const bases = new Set(prefixes.map((p) => p.split('?')[0]));
  for (const key of Array.from(getCache.keys())) {
    const base = key.split('?')[0];
    if (bases.has(base) || key === path) getCache.delete(key);
  }
  // 后台补回受影响的数据（失败静默），让后续切页仍然命中缓存。
  // 只补当前身份有权访问的接口，否则普通读者会收到一串 403。
  const isAdmin = state.me?.role === 'admin';
  const allowed = prefixes.filter((p) => isAdmin || !p.startsWith('/api/admin'));
  if (allowed.length) {
    Promise.all(allowed.map((p) => api(p, { fresh: true, ttl: 0 }).catch(() => null)));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { method = 'GET', body, fresh = false, ttl = GET_TTL, retries } = {}) {
  const isGet = method === 'GET';
  // GET 是幂等的：网络抖动、边缘节点 5xx 都自动重试，
  // 避免一次瞬时故障就把用户甩到「无法连接站点」的白屏上。
  // POST 不重试，防止重复提交。
  const left = retries === undefined ? (isGet ? 2 : 0) : retries;

  if (isGet && !fresh) {
    // 缓存还在有效期内：直接用
    const cached = cacheRead(path, ttl);
    if (cached) return cached;
    // 缓存过期：先把旧数据给页面（切页依然秒开），后台静默换新
    const stale = cachePeek(path);
    if (stale) {
      revalidate(path);
      return stale.data;
    }
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    if (left > 0) {
      await sleep(left === 2 ? 320 : 760);
      return api(path, { method, body, fresh, ttl, retries: left - 1 });
    }
    const error = new Error('网络连接失败');
    error.network = true;
    throw error;
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    // 边缘节点偶发的 5xx / 522 值得再试一次；403（人机校验）、429（限流）不重试
    if (left > 0 && res.status >= 500) {
      await sleep(420);
      return api(path, { method, body, fresh, ttl, retries: left - 1 });
    }
    const error = new Error(data.error || `请求失败（${res.status}）`);
    error.status = res.status;
    error.code = data.code;
    throw error;
  }
  if (isGet) cacheWrite(path, data);
  else if (!path.startsWith('/api/auth/')) invalidateFor(path);
  return data;
}

function toast(message, type = 'ok') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span class="toast-dot"></span><span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 240);
  }, 2800);
}

function failToast(error) {
  toast(error?.message || '操作失败', 'error');
  if (error?.code === 'QUOTA_EXHAUSTED' || error?.code === 'QUOTA_RESTRICTED') refreshSite();
}

let quietPaint = false;
// 关闭本次渲染的入场动画：
// - 静默重画（后台数据更新）时不要打断阅读
// - 由 View Transition 驱动的切换已经自带转场，再播一次就是「动画两次」
let noEnter = false;

const paint = (html) => {
  const scrollY = window.scrollY;
  app.innerHTML = html;
  const surface = app.querySelector('.page, .login, .notice-page');
  if (surface && !noEnter) surface.classList.add('view-enter');
  // no-enter 会一并关掉卡片错峰、额度条生长等入场动画，
  // 否则转场快照会把「动画起始帧」（透明、宽度 0）拍进去，转场结束后再播一遍
  if (surface && noEnter) surface.classList.add('no-enter');
  bindTopbar();
  applyTheme();
  if (noEnter) window.scrollTo({ top: scrollY, behavior: 'instant' });
  else window.scrollTo({ top: 0, behavior: 'instant' });
  if (!noEnter) {
    requestAnimationFrame(() => {
      rollNumbers(app);
    });
  }
  window.Motion?.afterPaint?.();
};

/* ------------------------------ 主题与动效 ------------------------------ */

const THEME_KEY = 'bf-theme';
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const themeAllowed = () => state.site?.darkMode !== false;
const systemTheme = () => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

function currentTheme() {
  if (!themeAllowed()) return 'light';
  const saved = localStorage.getItem(THEME_KEY);
  return saved === 'dark' || saved === 'light' ? saved : systemTheme();
}

function applyTheme() {
  const theme = themeAllowed() ? currentTheme() : 'light';
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#151310' : '#f6f2e9';
}

function themeToggleMarkup(extra = '') {
  if (!themeAllowed()) return '';
  const dark = currentTheme() === 'dark';
  return `<button type="button" class="icon-btn theme-btn ${extra}" data-theme-toggle title="${dark ? '切换到浅色' : '切换到深色'}（快捷键 T）" aria-label="切换深浅色">${
    dark ? icon('sun', 18) : icon('moon', 18)
  }</button>`;
}

function toggleTheme(origin) {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, next);
  const apply = () => {
    applyTheme();
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.innerHTML = next === 'dark' ? icon('sun', 18) : icon('moon', 18);
      btn.title = next === 'dark' ? '切换到浅色' : '切换到深色（快捷键 T）';
    });
  };
  const done = () => toast(next === 'dark' ? '已切换到深色阅读' : '已切换到浅色阅读');
  // 圆形揭示：以按钮（或屏幕顶部中心）为圆心扩散
  if (window.Motion) window.Motion.theme(apply, origin).then(done);
  else {
    apply();
    done();
  }
}

// 数字滚动：只处理带 data-count 的元素，避免误伤表格里的编号
function rollNumbers(scope) {
  if (reduceMotion()) return;
  scope.querySelectorAll('[data-count]').forEach((el) => {
    if (el.dataset.rolled === '1') return;
    el.dataset.rolled = '1';
    const target = Number(String(el.textContent).replace(/[^\d]/g, '')) || 0;
    if (!target) return;
    const suffix = el.dataset.suffix || '';
    const start = performance.now();
    const duration = 620 + Math.min(420, target * 4);
    const tick = (nowTs) => {
      const p = Math.min(1, (nowTs - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased).toLocaleString() + suffix;
      if (p < 1) requestAnimationFrame(tick);
    };
    el.textContent = '0' + suffix;
    requestAnimationFrame(tick);
  });
}

// 额度条：从 0 长到目标宽度，阈值刻度轻微呼吸
function animateQuota() {
  document.querySelectorAll('.meter > span').forEach((bar) => {
    if (!bar.style.width) bar.style.width = '0%';
  });
}

// 卡片错峰入场
function staggerStyle(index, step = 45) {
  return `style="--i:${index};animation-delay:${Math.min(index * step, 540)}ms"`;
}

/* -------------------------------- 图标 -------------------------------- */

const ICON_PATHS = {
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5V5.5Z"/><path d="M8 3v15"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>',
  grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.98 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.62 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.94a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 8.96 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.22.63.8 1.03 1.47 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51.97Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  trash: '<path d="M4 7h16M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7"/><path d="M6.5 7 7.6 20h8.8L17.5 7"/>',
  edit: '<path d="M12 20h9"/><path d="M16.6 3.6a2.1 2.1 0 0 1 3 3L7.5 18.7 3 20l1.3-4.5Z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8-8M16.5 3.5 20 7M14 6l3 3"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/>',
  inbox: '<path d="M3 12h4.5l1.8 3h5.4l1.8-3H21"/><path d="M5.4 5h13.2l2.4 7v5.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V12Z"/>',
  tag: '<path d="M20.2 13.2 13.2 20a2 2 0 0 1-2.8 0l-7.2-7.2V4h8.8l8.2 8.2a2 2 0 0 1 0 1Z" transform="translate(0,-.6)"/><circle cx="7.6" cy="7.6" r="1.2"/>',
  shield: '<path d="M12 3.2 20 6v6c0 4.8-3.4 7.9-8 9-4.6-1.1-8-4.2-8-9V6Z"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.2 2.1"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.4 5.7"/><path d="M20.5 5v6h-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m11 18-6-6 6-6"/>',
  upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.4 2"/>',
  send: '<path d="M21 3 3 10.5l7 2.5 2.5 7Z"/><path d="m10 13 5.5-5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4"/>',
  moon: '<path d="M20 14.4A8.4 8.4 0 0 1 9.6 4a8.4 8.4 0 1 0 10.4 10.4Z"/>',
  share: '<circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="6" r="2.6"/><circle cx="17.5" cy="18" r="2.6"/><path d="m8.4 10.8 6.8-3.6M8.4 13.2l6.8 3.6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2.4"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>',
};

function icon(name, size = 18) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}

/* ------------------------------ 数据刷新 ------------------------------ */

// 预热：一次并行把所有页面要用的 GET 接口灌进内存缓存，切页时无需再等网络。
// 返回 Promise，配套加载屏按完成比例推进进度条。
let warmPromise = null;
let warmRefs = 0;

function warmTargets(role) {
  const common = [
    '/api/books?q=&cat=&sort=new&page=1',
    '/api/messages',
    '/api/my/books',
    '/api/my/borrows',
  ];
  if (role === 'admin') {
    return common.concat([
      '/api/admin/overview',
      '/api/admin/books?status=all&q=',
      '/api/admin/books?status=pending&q=',
      '/api/admin/borrows?status=pending',
      '/api/admin/users?q=',
      '/api/admin/logs',
    ]);
  }
  return role ? common : [];
}

function applyWarmData(siteData, meData) {
  if (siteData?.site) {
    state.site = siteData.site;
    state.categories = siteData.categories;
    state.quota = siteData.quota;
    state.stats = siteData.stats;
  }
  if (meData) {
    state.me = meData.user;
    state.unread = meData.unread;
    if (meData.quota) state.quota = meData.quota;
  }
}

function warmCache({ force = false, onProgress } = {}) {
  if (warmPromise) {
    warmRefs += 1;
    return warmPromise;
  }

  // 第一阶段：站点配置与身份（决定后续要预热哪些页面）
  warmPromise = (async () => {
    let done = 0;
    let siteError = null;
    const [siteData, meData] = await Promise.all([
      api('/api/site', { fresh: force }).catch((error) => {
        siteError = error;
        return null;
      }),
      api('/api/me', { fresh: force }).catch(() => null),
    ]);
    applyWarmData(siteData, meData);
    if (siteData?.site) saveSiteSnapshot(siteData);
    done += 2;

    // 第二阶段：按角色并行预热所有页面数据
    const rest = warmTargets(state.me?.role || null);
    const total = 2 + rest.length;
    onProgress?.(done, total, '/api/me');

    const results = await Promise.all(
      rest.map((path) =>
        api(path, { fresh: force })
          .catch(() => null) // 单个接口失败不该拖垮整个预热
          .then((data) => {
            done += 1;
            onProgress?.(done, total, path);
            return data;
          })
      )
    );

    if (!siteData && !state.site) {
      // 请求失败时把底层原因带出去，页面才能给出准确的提示与重试建议
      const error = new Error(siteError?.message || '无法读取站点配置');
      error.status = siteError?.status;
      error.network = siteError?.network;
      throw error;
    }
    return [siteData, meData, ...results];
  })()
    .finally(() => {
      warmPromise = null;
      warmRefs = 0;
    });

  return warmPromise;
}

async function refreshSite({ fresh = false } = {}) {
  const data = await api('/api/site', { fresh });
  state.site = data.site;
  state.categories = data.categories;
  state.quota = data.quota;
  state.stats = data.stats;
  saveSiteSnapshot(data);
  applyBranding();
  return data;
}

async function refreshMe({ fresh = false } = {}) {
  const data = await api('/api/me', { fresh });
  state.me = data.user;
  state.unread = data.unread;
  if (data.quota) state.quota = data.quota;
  applyBranding();
  return data;
}

function applyBranding() {
  const site = state.site;
  if (!site) return;
  document.title = `${site.name} · 图书流转`;
  const hex = /^#[0-9a-fA-F]{6}$/.test(site.accent || '') ? site.accent : '#2f5d50';
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  document.documentElement.style.setProperty('--accent', hex);
  document.documentElement.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.10)`);
  document.documentElement.style.setProperty('--accent-line', `rgba(${r}, ${g}, ${b}, 0.30)`);
  const fav = document.getElementById('site-favicon');
  if (fav) {
    const iconValue = site.icon || '📚';
    fav.href = /^(https?:|data:)/.test(iconValue)
      ? iconValue
      : `data:image/svg+xml,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">${iconValue}</text></svg>`
        )}`;
  }
}

/* ------------------------------ 路由与外壳 ------------------------------ */

let seq = 0;
const begin = () => ++seq;
const alive = (my) => my === seq;

function routeInfo() {
  const raw = (location.hash || '').replace(/^#/, '');
  const segs = raw.split('?')[0].split('/').filter(Boolean);
  return { page: segs[0] || '', tab: segs[1] || '', id: segs[1] || '' };
}

const go = (hash) => {
  if (location.hash === hash) navigate();
  else location.hash = hash;
};

// 页面层级：数字越大越「深 / 越靠右」。用来给转场定方向——
// 前进时新页自右滑入、旧页向左退，后退时反向，同级页签切换只做淡入。
const ROUTE_ORDER = { login: 0, browse: 10, messages: 20, console: 30, admin: 30, book: 40 };
const routeKey = () => {
  const { page, tab, id } = routeInfo();
  return page === 'book' ? `book:${id}` : `${page}:${tab}`;
};
let paintedRoute = '';
const routeDirection = () => {
  if (!paintedRoute) return 'fade';
  const from = paintedRoute.split(':')[0];
  const to = routeKey().split(':')[0];
  if (from === to) return 'fade';
  const a = ROUTE_ORDER[from] ?? 10;
  const b = ROUTE_ORDER[to] ?? 10;
  if (a === b) return 'fade';
  return b > a ? 'fwd' : 'back';
};

// 路由切换统一走转场：支持 View Transitions 时用浏览器原生转场，否则直接渲染
const navigate = () => {
  const dir = routeDirection();
  return window.Motion ? window.Motion.transition(render, dir) : render();
};

function brandMarkup(size = 'md') {
  const site = state.site;
  const value = site.icon || '📚';
  const isImage = /^(https?:|data:)/.test(value);
  return `<span class="brand-mark brand-mark-${size}">${isImage ? `<img src="${esc(value)}" alt="" />` : esc(value)}</span>`;
}

function shell(active, inner, opts = {}) {
  const me = state.me;
  const site = state.site;
  const admin = me && me.role === 'admin';
  const unread = state.unread > 0 ? `<span class="nav-badge" id="nav-unread">${state.unread > 99 ? '99+' : state.unread}</span>` : '';
  const quotaWarn =
    state.quota && state.quota.restricted && !admin
      ? `<div class="banner banner-warn">${icon('alert', 18)}<div><b>普通用户操作已暂停</b><p>${esc(state.quota.warningText)}</p></div></div>`
      : '';

  return `
  <header class="topbar">
    <div class="topbar-in">
      <a class="brand" href="#/browse">
        ${brandMarkup()}
        <span class="brand-text"><strong>${esc(site.name)}</strong><small>${esc(site.tagline)}</small></span>
      </a>
      <nav class="nav">
        <a class="nav-link ${active === 'browse' ? 'is-active' : ''}" href="#/browse" title="借阅">${icon('book')}<span>借阅</span></a>
        <a class="nav-link ${active === 'messages' ? 'is-active' : ''}" href="#/messages" title="站内信">${icon('mail')}<span>站内信</span>${unread}</a>
        ${
          admin
            ? `<a class="nav-link ${active === 'admin' ? 'is-active' : ''}" href="#/admin/overview" title="管理后台">${icon('shield')}<span>管理后台</span></a>`
            : `<a class="nav-link ${active === 'console' ? 'is-active' : ''}" href="#/console/mine" title="我的后台">${icon('grid')}<span>我的后台</span></a>`
        }
      </nav>
      <div class="userbox">
        ${themeToggleMarkup()}
        <button class="user-chip" id="user-chip" aria-haspopup="true">
          <span class="avatar" style="--h:${(me.username || '').length * 47 % 360}">${esc((me.displayName || me.username).slice(0, 1))}</span>
          <span class="user-name">${esc(me.displayName)}</span>
          ${icon('chevronDown', 16)}
        </button>
        <div class="menu" id="user-menu" hidden>
          <div class="menu-head">
            <b>${esc(me.displayName)}</b>
            <span>@${esc(me.username)} · ${admin ? '管理员' : '读者'}</span>
          </div>
          <button type="button" data-act="account">${icon('key', 16)} 修改密码</button>
          <button type="button" data-act="logout">${icon('logout', 16)} 退出登录</button>
        </div>
      </div>
    </div>
  </header>
  ${quotaWarn}
  <main class="page ${opts.wide ? 'page-wide' : ''}">${inner}</main>
  <footer class="foot">${esc(site.footer)}</footer>`;
}

function bindTopbar() {
  const chip = document.getElementById('user-chip');
  const menu = document.getElementById('user-menu');
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => btn.addEventListener('click', () => toggleTheme(btn)));
  if (!chip || !menu) return;
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  });
  menu.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'logout') {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      state.me = null;
      state.unread = 0;
      cacheClear(); // 清掉上一位读者的数据，避免退出后仍读到他/她的列表
      go('#/login');
    }
    if (act === 'account') openPasswordModal();
  });
}

document.addEventListener('click', () => {
  const menu = document.getElementById('user-menu');
  if (menu) menu.hidden = true;
});

async function render({ quiet = false, transition = false } = {}) {
  if (!state.site) return;
  quietPaint = quiet;
  noEnter = quiet || transition;
  // 站点配置走缓存：命中时瞬时返回；未命中也不 await，先把页面画出来，
  // 配置在后台补（额度/维护状态的变化不影响本次渲染的骨架）
  refreshSite().catch(() => {});
  const { page, tab, id } = routeInfo();
  const loggedIn = !!state.me;
  const isAdmin = loggedIn && state.me.role === 'admin';

  if (!loggedIn && page !== 'login') return go('#/login');
  if (loggedIn && page === 'login') return go('#/browse');

  if (state.site.maintenance && !isAdmin) return paint(maintenancePage());
  if (loggedIn && state.quota?.exhausted && !isAdmin) return paint(exhaustedPage());

  document.body.classList.add('is-loading');
  try {
    if (page === 'login') await viewLogin();
    else if (page === 'browse') await viewBrowse();
    else if (page === 'book') await viewBookDetail(id);
    else if (page === 'messages') await viewMessages();
    else if (page === 'console') {
      if (isAdmin) return go('#/admin/overview');
      await viewConsole(tab || 'mine');
    } else if (page === 'admin') {
      if (!isAdmin) return go('#/console/mine');
      await viewAdmin(tab || 'overview');
    } else go(loggedIn ? '#/browse' : '#/login');
  } catch (error) {
    if (error?.status === 401) {
      state.me = null;
      return go('#/login');
    }
    failToast(error);
  } finally {
    quietPaint = false;
    noEnter = false;
    paintedRoute = routeKey();
    document.body.classList.remove('is-loading');
    if (state.hideBootAfterRender) {
      state.hideBootAfterRender = false;
      hideBoot();
    }
  }
}

/* -------------------------------- 登录页 -------------------------------- */

function noticeShell(title, text, extra = '') {
  return `
  <div class="notice-page">
    <div class="notice-card">
      ${brandMarkup('lg')}
      <h1>${esc(title)}</h1>
      <p>${esc(text)}</p>
      ${extra}
    </div>
    <p class="login-foot">${esc(state.site.footer)}</p>
  </div>`;
}

function maintenancePage() {
  return noticeShell('站点维护中', state.site.maintenanceText || '请稍后访问。');
}

function exhaustedPage() {
  const q = state.quota;
  return noticeShell(
    q.exhaustedTitle,
    q.exhaustedText,
    `<div class="notice-meter"><div class="meter"><span style="width:100%"></span></div><small>额度 ${q.used.toLocaleString()} / ${q.total.toLocaleString()}（${fmtPct(q.percent)}%）</small></div>
     <div class="notice-actions">
       <button class="btn ghost" type="button" id="notice-logout">退出登录</button>
     </div>`
  );
}

async function viewLogin() {
  const my = begin();
  const site = state.site;
  const quota = state.quota;

  if (quota?.exhausted && !state.adminEntry) {
    if (!alive(my)) return;
    paint(
      noticeShell(
        quota.exhaustedTitle,
        quota.exhaustedText,
        `<div class="notice-meter"><div class="meter"><span style="width:100%"></span></div><small>额度 ${quota.used.toLocaleString()} / ${quota.total.toLocaleString()}（100%）</small></div>
         <div class="notice-actions"><button class="btn primary" id="admin-entry">管理员登录</button></div>`
      )
    );
    document.getElementById('admin-entry')?.addEventListener('click', () => {
      state.adminEntry = true;
      render();
    });
    return;
  }

  const mode = state.loginMode;
  const regOpen = site.registerOpen;
  const iconValue = site.icon || '📚';
  const isImage = /^(https?:|data:)/.test(iconValue);
  const quote = '书犹药也，善读之可以医愚。';

  if (!alive(my)) return;
  app.innerHTML = `
  <div class="login">
    <section class="login-art">
      <div class="art-inner">
        <div class="art-brand">
          <span class="art-mark">${isImage ? `<img src="${esc(iconValue)}" alt="" />` : esc(iconValue)}</span>
          <div>
            <h1>${esc(site.name)}</h1>
            <p>${esc(site.tagline)}</p>
          </div>
        </div>
        <div class="art-books" aria-hidden="true">
          <span class="spine s1"></span><span class="spine s2"></span><span class="spine s3"></span>
          <span class="spine s4"></span><span class="spine s5"></span>
        </div>
        <blockquote class="art-quote">「${quote}」<cite>—— 刘向《说苑》</cite></blockquote>
        <div class="art-stats">
          <div><b data-count>${state.stats.kinds}</b><span>在架书目</span></div>
          <div><b data-count>${state.stats.copies}</b><span>可借册数</span></div>
          <div><b data-count>${state.stats.users}</b><span>社区读者</span></div>
        </div>
      </div>
    </section>
    <section class="login-main">
      <div class="login-corner">${themeToggleMarkup()}</div>
      <div class="login-card">
        <div class="login-head">
          <h2>${mode === 'register' ? '加入书舍' : '欢迎回来'}</h2>
          <p>${mode === 'register' ? '注册后即可借阅，也可以把自己的书分享出来' : '登录后开始浏览与借阅'}</p>
        </div>
        ${
          quota?.restricted
            ? `<div class="banner banner-warn banner-inline">${icon('alert', 16)}<div><b>普通用户操作已暂停</b><p>${esc(quota.warningText)}</p></div></div>`
            : ''
        }
        <div class="seg" role="tablist" data-active="${mode}">
          <button class="seg-btn ${mode === 'login' ? 'is-active' : ''}" data-mode="login" type="button">登录</button>
          <button class="seg-btn ${mode === 'register' ? 'is-active' : ''}" data-mode="register" type="button" ${regOpen ? '' : 'disabled'}>注册</button>
        </div>
        <form id="auth-form" class="stack" novalidate>
          ${
            mode === 'register'
              ? `<label class="field"><span>昵称</span><input name="displayName" autocomplete="nickname" placeholder="其他人看到的名字" maxlength="24" /></label>`
              : ''
          }
          <label class="field"><span>用户名</span><input name="username" autocomplete="username" placeholder="请输入用户名" required maxlength="24" /></label>
          <label class="field"><span>密码</span><input name="password" type="password" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}" placeholder="请输入密码" required /></label>
          ${mode === 'register' ? `<p class="hint">用户名 3-24 位中文、字母、数字或下划线，密码至少 6 位。</p>` : ''}
          <p class="form-error" id="auth-error" hidden></p>
          <button class="btn primary btn-block btn-lg" type="submit">${mode === 'register' ? '注册并登录' : '登录'}</button>
        </form>
        ${
          regOpen
            ? ''
            : `<div class="closed-note">${icon('alert', 16)}<span>${esc(site.closedNote || '本站已关闭注册，请联系管理员开通账号。')}</span></div>`
        }
        <p class="login-tip">${
          state.adminEntry ? '额度已用尽，仅管理员可进入后台调整。' : '读者与管理员使用同一入口登录。'
        }</p>
      </div>
      <p class="login-foot">${esc(site.footer)}</p>
    </section>
  </div>`;

  window.Motion?.afterPaint?.();
  app.querySelector('.login')?.classList.add('view-enter');
  app.querySelectorAll('[data-theme-toggle]').forEach((btn) => btn.addEventListener('click', () => toggleTheme(btn)));

  app.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) {
        toast(site.closedNote || '本站已关闭注册', 'warn');
        return;
      }
      state.loginMode = btn.dataset.mode;
      navigate();
    });
  });

  const form = document.getElementById('auth-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = document.getElementById('auth-error');
    errorBox.hidden = true;
    const data = Object.fromEntries(new FormData(form));
    const submit = form.querySelector('button[type=submit]');
    const wasRegister = state.loginMode === 'register';
    submit.disabled = true;
    submit.textContent = '处理中…';
    // 立刻盖加载屏：登录接口本身也要 1~3 秒，不让用户干瞪着表单
    showBoot('正在验证身份…');
    if (bootBar) bootBar.style.width = '4%';
    try {
      const path = wasRegister ? '/api/auth/register' : '/api/auth/login';
      const result = await api(path, { method: 'POST', body: data });
      state.me = result.user;
      state.unread = result.unread || 0;
      state.loginMode = 'login';
      // 登录后立刻把各页面数据预热好，进去后切页就不再等网络
      if (bootStatus) bootStatus.textContent = '正在准备你的书架…';
      await warmCache({ force: true, onProgress: paintBoot }).catch(() => {});
      toast(wasRegister ? '注册成功，欢迎加入' : `欢迎回来，${result.user.displayName}`);
      state.hideBootAfterRender = true;
      go('#/browse');
    } catch (error) {
      hideBoot();
      errorBox.hidden = false;
      errorBox.textContent = error.message;
      submit.disabled = false;
      submit.textContent = wasRegister ? '注册并登录' : '登录';
    }
  });
}

/* -------------------------------- 借阅页 -------------------------------- */

const greeting = () => {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
};

const catOf = (code) => state.categories.find((c) => c.code === code) || { code, name: code, desc: '' };

function coverHtml(book, size = '') {
  const [c1, c2] = CAT_COLORS[book.category] || CAT_COLORS.Z;
  const short = SHORT_CAT[book.category] || book.category;
  const meta =
    size === 'sm'
      ? ''
      : `<span class="cover-meta">${book.available_copies > 0 ? `可借 ${book.available_copies}` : '已借完'}</span>`;
  return `<div class="cover ${size}" style="--c1:${c1};--c2:${c2}">
    <span class="cover-cat">${esc(short)}</span>
    <span class="cover-letter">${esc(book.category)}</span>
    ${meta}
  </div>`;
}

function bookCard(book, index = 0) {
  const cat = catOf(book.category);
  return `<article class="book" data-id="${book.id}" ${staggerStyle(index)} tabindex="0">
    ${coverHtml(book)}
    <div class="book-body">
      <h3 class="book-title" title="${esc(book.title)}">${esc(book.title)}</h3>
      <p class="book-author">${esc(book.author)}</p>
      <div class="book-meta">
        <span class="holder">${icon('user', 14)} ${esc(book.holder_name)}</span>
        <span class="dot"></span>
        <span>共 ${book.total_copies} 册</span>
        ${book.title_group > 1 ? `<span class="tag tag-quiet">同名合 ${book.title_group} 处</span>` : ''}
      </div>
      <div class="book-foot">
        <span class="tag" title="${esc(cat.name)}">${esc(book.category)} · ${esc(SHORT_CAT[book.category] || cat.name)}</span>
        <button class="btn btn-sm ${book.available_copies > 0 ? 'primary' : 'ghost'}" data-borrow ${book.available_copies > 0 ? '' : 'disabled'}>
          ${book.available_copies > 0 ? '借阅' : '已借完'}
        </button>
      </div>
    </div>
  </article>`;
}

function skeletonCards(n = 6) {
  return Array.from({ length: n })
    .map(() => `<div class="book skeleton"><div class="sk-cover"></div><div class="sk-line"></div><div class="sk-line short"></div></div>`)
    .join('');
}

async function viewBrowse() {
  const my = begin();
  const site = state.site;
  const me = state.me;
  const quota = state.quota;
  const admin = me.role === 'admin';
  const showQuota = site.showQuota && quota.enabled;

  // 首次书架数据若已预热，直接一次性画出来（不再先骨架后内容地闪两次）
  // 同时算一份内容签名，后续拿到同一份数据时跳过重绘，避免卡片入场动画重播
  const gridSigOf = (data) =>
    data.list.map((b) => `${b.id}:${b.available_copies}/${b.total_copies}`).join(',') + `|${data.total}`;
  const firstParams = new URLSearchParams({
    q: state.filters.q,
    cat: state.filters.cat,
    sort: state.filters.sort,
    page: String(state.filters.page),
  });
  const firstCached = cacheRead(`/api/books?${firstParams}`, GET_TTL);
  const initialGrid = firstCached
    ? firstCached.list.length
      ? firstCached.list.map((book, i) => bookCard(book, i)).join('')
      : `<div class="empty">${icon('book', 32)}<h3>还没有找到书</h3><p>换个关键词，或者由你来贡献第一本。</p><button class="btn primary" data-empty-contribute>贡献图书</button></div>`
    : skeletonCards();

  const shellHtml = shell(
    'browse',
    `<section class="hero">
      <div class="hero-main">
        <p class="eyebrow">社区图书馆 · 借阅台</p>
        <h1>${greeting()}，${esc(me.displayName)}</h1>
        <p class="hero-sub">${esc(site.noticeText || site.tagline)}</p>
      </div>
      <div class="hero-side">
        <div class="hero-stat"><b data-count>${state.stats.kinds}</b><span>在架书目</span></div>
        <div class="hero-stat"><b data-count>${state.stats.copies}</b><span>可借册数</span></div>
        <div class="hero-stat"><b data-count>${state.stats.borrowing}</b><span>借阅中</span></div>
      </div>
      ${
        showQuota
          ? `<div class="quota-widget ${quota.restricted ? 'is-warn' : ''}">
               <div class="quota-top"><span>站点操作额度</span><b>${fmtPct(quota.percent)}%</b></div>
               <div class="meter"><span style="width:${Math.min(100, quota.percent)}%"></span></div>
               <small>已用 ${quota.used.toLocaleString()} / ${quota.total.toLocaleString()} 次 · 达到 ${quota.threshold}% 时暂停普通用户操作</small>
             </div>`
          : ''
      }
    </section>

    <section class="toolbar">
      <label class="search">
        ${icon('search', 18)}
        <input id="book-search" type="search" placeholder="搜索书名 / 作者 / 持有人" value="${esc(state.filters.q)}" />
      </label>
      <select id="book-sort" class="select">
        <option value="new" ${state.filters.sort === 'new' ? 'selected' : ''}>最新上架</option>
        <option value="title" ${state.filters.sort === 'title' ? 'selected' : ''}>按书名</option>
        <option value="available" ${state.filters.sort === 'available' ? 'selected' : ''}>可借优先</option>
      </select>
      <button class="btn primary" id="contribute-btn">${icon('plus', 16)} 贡献图书</button>
    </section>

    <div class="chip-row" id="cat-chips">
      <button class="chip ${state.filters.cat === '' ? 'is-active' : ''}" data-cat="">全部</button>
      ${state.categories
        .filter((c) => c.enabled)
        .map(
          (c) =>
            `<button class="chip ${state.filters.cat === c.code ? 'is-active' : ''}" data-cat="${c.code}" title="${esc(c.name)}：${esc(c.desc)}">
               <b>${c.code}</b>${esc(SHORT_CAT[c.code] || '')}
             </button>`
        )
        .join('')}
    </div>
    <div class="cat-note" id="cat-note"></div>

    <div class="grid" id="book-grid">${initialGrid}</div>
    <div class="grid-foot" id="grid-foot"></div>`,
    { wide: true }
  );

  if (!alive(my)) return;
  paint(shellHtml);

  const grid = document.getElementById('book-grid');
  const foot = document.getElementById('grid-foot');
  const note = document.getElementById('cat-note');
  // 首屏若已用缓存画好，标记签名，让 loadBooks 不再重复写一遍
  if (firstCached) grid.dataset.sig = gridSigOf(firstCached);

  const updateNote = () => {
    const cat = state.filters.cat ? catOf(state.filters.cat) : null;
    const compact = window.matchMedia('(max-width: 760px)').matches;
    note.innerHTML = cat
      ? `<b>${cat.code} ${esc(cat.name)}</b><span>${esc(cat.desc)}</span>`
      : `<span class="muted">${
          compact
            ? '按《中图法》22 个基本大类筛选，左右滑动查看全部类别。'
            : '按《中国图书馆分类法》22 个基本大类筛选：A 马列 · B 哲学 · C 社科 · D 政法 · E 军事 · F 经济 · G 文教 · H 语言 · I 文学 · J 艺术 · K 史地 · N 自科 · O 数理 · P 天文 · Q 生物 · R 医药 · S 农业 · T 工业 · U 交通 · V 航空 · X 环境 · Z 综合'
        }</span>`;
  };
  updateNote();

  const gridHtmlOf = (data) =>
    data.list.length
      ? data.list.map((book, i) => bookCard(book, i)).join('')
      : `<div class="empty">${icon('book', 32)}<h3>还没有找到书</h3><p>换个关键词，或者由你来贡献第一本。</p><button class="btn primary" data-empty-contribute>贡献图书</button></div>`;

  const footHtmlOf = (data, loaded) =>
    data.total > loaded
      ? `<button class="btn ghost" id="load-more">加载更多（${loaded}/${data.total}）</button>`
      : data.total > 0
      ? `<span class="muted">共 ${data.total} 种图书</span>`
      : '';

  const paintGrid = (data) => {
    const sig = gridSigOf(data);
    if (grid.dataset.sig === sig) return false; // 内容没变，不重绘（也就不会重播入场动画）
    grid.dataset.sig = sig;
    grid.innerHTML = gridHtmlOf(data);
    return true;
  };

  const bindLoadMore = () => {
    document.getElementById('load-more')?.addEventListener('click', () => {
      state.filters.page += 1;
      loadBooks(true);
    });
  };

  const loadBooks = async (append = false) => {
    const params = new URLSearchParams({
      q: state.filters.q,
      cat: state.filters.cat,
      sort: state.filters.sort,
      page: String(state.filters.page),
    });
    const url = `/api/books?${params}`;

    if (!append) {
      const cached = cacheRead(url, GET_TTL);
      if (cached) {
        // 缓存命中：直接画好就收工。再走一次 api() 拿到的还是同一份缓存，
        // 白重绘一次会让卡片入场动画重播，看起来就是「动画两次」。
        state.books = cached;
        paintGrid(cached);
        foot.innerHTML = footHtmlOf(cached, cached.list.length);
        bindLoadMore();
        return;
      }
      grid.innerHTML = skeletonCards();
      grid.dataset.sig = '';
    }

    try {
      const data = await api(url);
      state.books = data;
      if (append) {
        const before = grid.querySelectorAll('.book').length;
        grid.insertAdjacentHTML('beforeend', data.list.map((book, i) => bookCard(book, before + i)).join(''));
        grid.dataset.sig = ''; // 追加后签名不再代表整列表
      } else {
        paintGrid(data);
      }
      const loaded = append ? grid.querySelectorAll('.book').length : data.list.length;
      foot.innerHTML = footHtmlOf(data, loaded);
      bindLoadMore();
    } catch (error) {
      grid.innerHTML = `<div class="empty">${icon('alert', 30)}<h3>加载失败</h3><p>${esc(error.message)}</p></div>`;
      grid.dataset.sig = '';
    }
  };

  await loadBooks();

  let timer = null;
  document.getElementById('book-search').addEventListener('input', (e) => {
    state.filters.q = e.target.value.trim();
    state.filters.page = 1;
    clearTimeout(timer);
    timer = setTimeout(() => loadBooks(), 320);
  });

  document.getElementById('book-sort').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    state.filters.page = 1;
    loadBooks();
  });

  document.getElementById('cat-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat]');
    if (!chip) return;
    state.filters.cat = chip.dataset.cat;
    state.filters.page = 1;
    document.querySelectorAll('#cat-chips .chip').forEach((el) => el.classList.toggle('is-active', el === chip));
    updateNote();
    loadBooks();
  });

  const startContribute = () => {
    if (!admin && (quota.restricted || quota.exhausted)) {
      toast('当前站点额度受限，暂时无法提交贡献', 'warn');
      return;
    }
    openContributeModal();
  };
  document.getElementById('contribute-btn').addEventListener('click', startContribute);

  grid.addEventListener('click', (e) => {
    if (e.target.closest('[data-empty-contribute]')) return startContribute();
    const card = e.target.closest('.book[data-id]');
    if (!card) return;
    const book = state.books.list.find((b) => String(b.id) === card.dataset.id);
    if (!book) return;
    if (e.target.closest('[data-borrow]')) {
      if (!admin && quota.restricted) return toast('站点额度受限，借阅申请已暂停', 'warn');
      return openBorrowModal(book);
    }
    go(`#/book/${book.id}`);
  });
  grid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.book[data-id]');
    if (!card) return;
    e.preventDefault();
    go(`#/book/${card.dataset.id}`);
  });
}

/* ------------------------------- 借阅弹窗 ------------------------------- */

function openBorrowModal(book) {
  const max = Math.max(1, Math.min(book.available_copies, state.site.maxCopies));
  const days = state.site.borrowDays;
  const m = openModal({
    title: '申请借阅',
    subtitle: '借阅需要管理员审批，审批结果会通过站内信通知你',
    body: `
      <div class="modal-book">
        ${coverHtml(book, 'sm')}
        <div>
          <h4>${esc(book.title)}</h4>
          <p>${esc(book.author)} · ${esc(catOf(book.category).name)}</p>
          <p class="muted">持有人 ${esc(book.holder_name)} · 可借 ${book.available_copies} 册</p>
        </div>
      </div>
      <div class="form-grid">
        <label class="field"><span>借阅册数</span>
          <select name="quantity" class="select">
            ${Array.from({ length: max }, (_, i) => i + 1)
              .map((n) => `<option value="${n}">${n} 册</option>`)
              .join('')}
          </select>
        </label>
        <label class="field"><span>借阅期限</span><input value="${days > 0 ? days + ' 天（以审批日计）' : '不限'}" disabled /></label>
      </div>
      <label class="field"><span>给管理员的留言（选填）</span>
        <textarea name="note" rows="2" maxlength="200" placeholder="例如：周五下班后来取"></textarea>
      </label>
      <p class="hint">同一本书在归还前只能申请一次；审批通过后按应还日期归还。</p>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="borrow-submit">提交申请</button>`,
  });

  m.root.querySelector('#borrow-submit').addEventListener('click', async () => {
    const quantity = Number(m.root.querySelector('[name=quantity]').value);
    const note = m.root.querySelector('[name=note]').value;
    const btn = m.root.querySelector('#borrow-submit');
    btn.disabled = true;
    try {
      await api('/api/borrows', { method: 'POST', body: { bookId: book.id, quantity, note } });
      m.close();
      toast('借阅申请已提交，等待管理员审批');
      await refreshMe().catch(() => {});
      render();
    } catch (error) {
      btn.disabled = false;
      failToast(error);
    }
  });
}

function openBookDetail(book) {
  go(`#/book/${book.id}`);
}

/* ------------------------------- 图书详情页 ------------------------------- */

async function viewBookDetail(id) {
  const my = begin();
  let data;
  try {
    data = await api(`/api/books/${id}`);
  } catch (error) {
    if (!alive(my)) return;
    if (error?.status === 404) {
      paint(
        shell(
          'browse',
          `<div class="empty" style="margin-top: 48px">${icon('book', 32)}<h3>这本书不在架上</h3><p>可能已被下架或删除，去书库看看别的。</p><a class="btn primary" href="#/browse">返回借阅台</a></div>`
        )
      );
      return;
    }
    throw error;
  }
  if (!alive(my)) return;
  const { book, related = [], sameCategory = [] } = data;
  const cat = catOf(book.category);
  const admin = state.me.role === 'admin';
  const restricted = !admin && (state.quota?.restricted || state.quota?.exhausted);

  const relatedRows = related.length
    ? `<div class="related-list">${related
        .map(
          (r) => `<a class="related-row" href="#/book/${r.id}">
            <span class="related-badge">${icon('book', 15)}</span>
            <span class="related-main"><b>${esc(r.holder_name)}</b><small>共 ${r.total_copies} 册 · 可借 ${r.available_copies} 册</small></span>
            <span class="related-go">${r.available_copies > 0 ? '可借' : '已借完'}${icon('chevronRight', 14)}</span>
          </a>`
        )
        .join('')}</div>`
    : `<p class="muted">暂无其他持有人收录这本书。</p>`;

  const sameCards = sameCategory.length
    ? `<div class="grid grid-tight">${sameCategory.map((b, i) => bookCard(b, i)).join('')}</div>`
    : '';

  if (!alive(my)) return;
  paint(
    shell(
      'browse',
      `<div class="detail-page">
        <nav class="detail-crumb">
          <a class="back-link" href="#/browse">${icon('arrowLeft', 16)} 借阅台</a>
          <span class="crumb-sep">/</span>
          <span class="crumb-current" title="${esc(book.title)}">${esc(book.title)}</span>
          <span class="crumbs-grow"></span>
          <button class="btn ghost btn-sm" id="share-book">${icon('share', 15)} 分享</button>
          <button class="btn ghost btn-sm" id="copy-link">${icon('copy', 15)} 复制链接</button>
        </nav>

        <div class="detail-grid">
          <aside class="detail-side">
            <div class="detail-cover">${coverHtml(book)}</div>
            <section class="panel detail-owner">
              <p class="eyebrow">持有人</p>
              <div class="owner-row">
                <span class="avatar avatar-lg" style="--h:${(book.holder_name || '').length * 47 % 360}">${esc(
                  (book.holder_name || '?').slice(0, 1)
                )}</span>
                <div><b>${esc(book.holder_name)}</b><small>共 ${book.total_copies} 册 · 可借 ${book.available_copies} 册</small></div>
              </div>
            </section>
            <dl class="detail-facts">
              <div><dt>图书分类</dt><dd>${esc(book.category)} · ${esc(SHORT_CAT[book.category] || cat.name)}</dd></div>
              <div><dt>同名书目</dt><dd>${book.title_group > 1 ? `${book.title_group} 处` : '仅此一处'}</dd></div>
              <div><dt>上架时间</dt><dd>${fullDate(book.created_at)}</dd></div>
              <div><dt>最近更新</dt><dd>${fullDate(book.updated_at)}</dd></div>
            </dl>
          </aside>

          <article class="detail-main">
            <div class="detail-tags">
              <span class="tag" title="${esc(cat.name)}">${esc(book.category)} · ${esc(cat.name)}</span>
              <span class="status ${book.available_copies > 0 ? 'st-ok' : 'st-warn'}">${
                book.available_copies > 0 ? `可借 ${book.available_copies} 册` : '已全部借出'
              }</span>
            </div>
            <h1 class="detail-title">${esc(book.title)}</h1>
            <p class="detail-author">${esc(book.author)}</p>

            <div class="detail-cta">
              <button class="btn primary btn-lg" id="detail-borrow" ${book.available_copies > 0 ? '' : 'disabled'}>
                ${icon('book', 17)} ${book.available_copies > 0 ? '申请借阅' : '暂无可借'}
              </button>
              <span class="muted detail-cta-note">${
                restricted ? '当前站点额度受限，普通用户暂不可借阅' : '借阅需管理员审批，结果会通过站内信通知'
              }</span>
            </div>

            <section class="panel detail-block">
              <div class="panel-head"><h3>内容简介</h3><p>由贡献者填写</p></div>
              <p class="detail-prose">${book.summary ? esc(book.summary) : '<span class="muted">这本书还没有简介，欢迎借阅后在站内信里和管理员聊聊它。</span>'}</p>
            </section>

            <section class="panel detail-block">
              <div class="panel-head"><h3>分类说明</h3><p>《中国图书馆分类法》第 ${esc(book.category)} 大类</p></div>
              <div class="detail-cat">
                <span class="cat-code" style="--c1:${(CAT_COLORS[book.category] || CAT_COLORS.Z)[0]}">${esc(book.category)}</span>
                <div><b>${esc(cat.name)}</b><p>${esc(cat.desc || '暂无分类说明')}</p></div>
              </div>
            </section>

            <section class="detail-block detail-related">
              <div class="panel-head"><h3>同名书目</h3><p>同一本书的其他持有人，可就近借阅</p></div>
              ${relatedRows}
            </section>

            ${sameCards ? `<section class="detail-block detail-more"><div class="panel-head"><h3>同类推荐</h3><p>${esc(cat.name)}</p></div>${sameCards}</section>` : ''}
          </article>
        </div>
      </div>`,
      { wide: true }
    )
  );

  document.title = `${book.title} · ${state.site.name}`;

  const copy = async () => {
    const url = `${location.origin}${location.pathname}#/book/${book.id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('链接已复制，可以分享给其他读者');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('链接已复制');
      } catch {
        toast(url, 'warn');
      }
      ta.remove();
    }
  };

  document.getElementById('copy-link')?.addEventListener('click', copy);
  document.getElementById('share-book')?.addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}#/book/${book.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${book.title} · ${state.site.name}`, text: `《${book.title}》${book.author}`, url });
        return;
      } catch {
        /* 用户取消时退回复制 */
      }
    }
    copy();
  });
  document.getElementById('detail-borrow')?.addEventListener('click', () => {
    if (restricted) return toast('站点额度受限，借阅申请已暂停', 'warn');
    openBorrowModal(book);
  });

  app.querySelector('.detail-page')?.addEventListener('click', (e) => {
    const card = e.target.closest('.book[data-id]');
    if (!card) return;
    const target = sameCategory.find((b) => String(b.id) === card.dataset.id);
    if (e.target.closest('[data-borrow]')) {
      if (restricted) return toast('站点额度受限，借阅申请已暂停', 'warn');
      if (target) openBorrowModal(target);
      return;
    }
    go(`#/book/${card.dataset.id}`);
  });
}

/* ------------------------------- 贡献弹窗 ------------------------------- */

function openContributeModal() {
  const site = state.site;
  const me = state.me;
  const enabledCats = state.categories.filter((c) => c.enabled);
  const m = openModal({
    title: '贡献图书',
    subtitle: site.autoApprove ? '本站已开启「贡献免审」，提交后立即上架' : '提交后需要管理员审核，通过后才会出现在借阅列表',
    size: 'lg',
    body: `
      <div class="form-grid">
        <label class="field"><span>书名 <i>*</i></span><input name="title" maxlength="80" placeholder="例如：活着" /></label>
        <label class="field"><span>作者 <i>*</i></span><input name="author" maxlength="60" placeholder="例如：余华" /></label>
      </div>
      <div class="form-grid">
        <label class="field"><span>持有人</span><input name="holderName" value="${esc(me.username)}" maxlength="24" /></label>
        <label class="field"><span>剩余数量（册）</span><input name="copies" type="number" min="1" max="99" value="1" /></label>
      </div>
      <label class="field"><span>图书类型（《中图法》A-Z 分类）<i>*</i></span>
        <select name="category" class="select" id="contribute-cat">
          ${enabledCats
            .map((c) => `<option value="${c.code}" ${c.code === 'I' ? 'selected' : ''}>${c.code} · ${esc(c.name)}</option>`)
            .join('')}
        </select>
      </label>
      <div class="cat-pick" id="cat-pick"></div>
      <label class="field"><span>图书简介（选填）</span>
        <textarea name="summary" rows="3" maxlength="400" placeholder="一句话介绍这本书，方便其他读者判断"></textarea>
      </label>
      <div class="callout">
        ${icon('alert', 16)}
        <div>
          <b>关于分类</b>
          <p>《中国图书馆分类法》是我国图书馆通用的分类体系，把图书分为五大部类、22 个基本大类，用一个大写字母表示。字母 L、M、W 未被使用，因此书库的字母分类共 22 类。</p>
        </div>
      </div>
      <p class="hint">同名书籍会自动并入同一书目并累加册数；持有人默认为你本人，也可以填写其他读者的用户名。</p>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="contribute-submit">${
      site.autoApprove ? '立即上架' : '提交审核'
    }</button>`,
  });

  const pick = m.root.querySelector('#cat-pick');
  const select = m.root.querySelector('#contribute-cat');
  const paintCat = () => {
    const cat = catOf(select.value);
    pick.innerHTML = `<span class="cat-code" style="--c1:${(CAT_COLORS[cat.code] || CAT_COLORS.Z)[0]}">${cat.code}</span>
      <div><b>${esc(cat.name)}</b><p>${esc(cat.desc)}</p></div>`;
  };
  select.addEventListener('change', paintCat);
  paintCat();

  m.root.querySelector('#contribute-submit').addEventListener('click', async () => {
    const btn = m.root.querySelector('#contribute-submit');
    const data = {
      title: m.root.querySelector('[name=title]').value,
      author: m.root.querySelector('[name=author]').value,
      holderName: m.root.querySelector('[name=holderName]').value,
      copies: Number(m.root.querySelector('[name=copies]').value),
      category: select.value,
      summary: m.root.querySelector('[name=summary]').value,
    };
    btn.disabled = true;
    try {
      const result = await api('/api/books', { method: 'POST', body: data });
      m.close();
      toast(result.status === 'approved' ? '已上架，感谢分享！' : '已提交，等待管理员审核');
      await Promise.all([refreshMe({ fresh: true }).catch(() => {}), refreshSite({ fresh: true }).catch(() => {})]);
      render();
    } catch (error) {
      btn.disabled = false;
      failToast(error);
    }
  });
}

/* -------------------------------- 站内信 -------------------------------- */

async function viewMessages() {
  const my = begin();
  const data = await api('/api/messages');
  if (!alive(my)) return;
  const list = data.list || [];
  state.unread = data.unread;
  let activeId = list.find((m) => !m.read_at)?.id || list[0]?.id || null;

  const renderList = () =>
    list.length
      ? list
          .map(
            (msg) => `<button class="msg-item ${msg.id === activeId ? 'is-active' : ''} ${msg.read_at ? '' : 'is-unread'}" data-msg="${msg.id}">
              <span class="msg-dot"></span>
              <span class="msg-item-main">
                <span class="msg-item-top"><b>${esc(msg.title)}</b><small>${timeAgo(msg.created_at)}</small></span>
                <span class="msg-item-sub">${esc(msg.from_name)} · ${esc(msg.body.slice(0, 40))}</span>
              </span>
            </button>`
          )
          .join('')
      : `<div class="msg-empty">${icon('inbox', 26)}<p>还没有站内信</p></div>`;

  const active = list.find((m) => m.id === activeId);

  paint(
    shell(
      'messages',
      `<div class="page-head">
        <div><p class="eyebrow">站内信</p><h1>消息中心</h1><p class="page-sub">审批结果与管理员通知都会出现在这里</p></div>
        <div class="head-actions">
          <button class="btn ghost" id="read-all">全部标记已读</button>
          ${
            state.site.allowUserMessage || state.me.role === 'admin'
              ? `<button class="btn primary" id="compose">${icon('send', 16)} 写站内信</button>`
              : ''
          }
        </div>
      </div>
      <div class="msg-layout">
        <div class="msg-list" id="msg-list">${renderList()}</div>
        <div class="msg-reader" id="msg-reader">
          ${
            active
              ? `<div class="msg-reader-head">
                   <div><h2>${esc(active.title)}</h2><p>${esc(active.from_name)} · ${dateTime(active.created_at)}</p></div>
                   <button class="icon-btn" data-del="${active.id}" title="删除">${icon('trash', 16)}</button>
                 </div>
                 <div class="msg-body">${esc(active.body).replace(/\n/g, '<br>')}</div>`
              : `<div class="empty">${icon('inbox', 30)}<h3>暂无消息</h3><p>审批结果会通过站内信送达。</p></div>`
          }
        </div>
      </div>`
    )
  );

  document.getElementById('msg-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-msg]');
    if (!btn) return;
    const id = Number(btn.dataset.msg);
    activeId = id;
    const msg = list.find((m) => m.id === id);
    if (msg && !msg.read_at) {
      msg.read_at = Date.now();
      state.unread = Math.max(0, state.unread - 1);
      syncUnreadBadge();
      markRead(id);
    }
    document.querySelectorAll('.msg-item').forEach((el) => el.classList.toggle('is-active', Number(el.dataset.msg) === id));
    btn.classList.remove('is-unread');
    document.getElementById('msg-reader').innerHTML = `
      <div class="msg-reader-head">
        <div><h2>${esc(msg.title)}</h2><p>${esc(msg.from_name)} · ${dateTime(msg.created_at)}</p></div>
        <button class="icon-btn" data-del="${msg.id}" title="删除">${icon('trash', 16)}</button>
      </div>
      <div class="msg-body">${esc(msg.body).replace(/\n/g, '<br>')}</div>`;
  });

  document.getElementById('msg-reader').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (!del) return;
    await api(`/api/messages/${del.dataset.del}`, { method: 'DELETE' }).catch(failToast);
    render();
  });

  document.getElementById('read-all')?.addEventListener('click', async () => {
    await api('/api/messages/read-all', { method: 'POST' }).catch(failToast);
    state.unread = 0;
    render();
  });

  document.getElementById('compose')?.addEventListener('click', openComposeModal);
}

function markRead(id) {
  api(`/api/messages/${id}/read`, { method: 'POST' }).catch(() => {});
}

function syncUnreadBadge() {
  const badge = document.getElementById('nav-unread');
  if (!badge) return;
  if (state.unread > 0) badge.textContent = state.unread > 99 ? '99+' : String(state.unread);
  else badge.remove();
}

function openComposeModal() {
  const admin = state.me.role === 'admin';
  const m = openModal({
    title: '写站内信',
    subtitle: admin ? '可以填写用户名单独发送，或在管理后台群发' : '消息将发送给管理员',
    body: `<label class="field"><span>收件人</span><input name="to" value="${admin ? '' : 'admin'}" ${admin ? '' : 'disabled'} placeholder="${admin ? '用户名，如 suwan' : '管理员'}" /></label>
      <label class="field"><span>标题</span><input name="title" maxlength="80" /></label>
      <label class="field"><span>内容</span><textarea name="body" rows="5" maxlength="1000"></textarea></label>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="send-msg">发送</button>`,
  });
  m.root.querySelector('#send-msg').addEventListener('click', async () => {
    const btn = m.root.querySelector('#send-msg');
    btn.disabled = true;
    try {
      await api('/api/messages/send', {
        method: 'POST',
        body: {
          to: m.root.querySelector('[name=to]').value || 'admin',
          title: m.root.querySelector('[name=title]').value,
          body: m.root.querySelector('[name=body]').value,
        },
      });
      m.close();
      toast('已发送');
    } catch (error) {
      btn.disabled = false;
      failToast(error);
    }
  });
}

/* ------------------------------ 我的后台 ------------------------------ */

async function viewConsole(tab) {
  const my = begin();
  const [booksData, borrowsData] = await Promise.all([api('/api/my/books'), api('/api/my/borrows')]);
  if (!alive(my)) return;

  const books = booksData.list || [];
  const borrows = borrowsData.list || [];
  const activeTab = tab === 'borrows' ? 'borrows' : 'mine';
  const remindDays = state.site?.remindDays || 3;
  const activeCount = borrows.filter((b) => b.status === 'approved').length;
  const dueCount = borrows.filter((b) => {
    const info = dueInfo(b);
    return !!info && info.days <= remindDays;
  }).length;
  const waitingReturn = borrows.filter((b) => b.status === 'return_pending').length;

  const booksTable = books.length
    ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>书名</th><th>分类</th><th>册数</th><th>状态</th><th>借出</th><th class="ta-r">操作</th></tr></thead>
        <tbody>${books
          .map((b) => {
            const [label, tone] = BOOK_STATUS[b.status] || ['未知', 'muted'];
            const lent = b.status === 'approved' ? b.total_copies - b.available_copies : 0;
            return `<tr>
              <td><b>${esc(b.title)}</b><div class="cell-sub">${esc(b.author)}</div></td>
              <td><span class="tag">${b.category} · ${esc(SHORT_CAT[b.category] || '')}</span></td>
              <td>${b.available_copies} / ${b.total_copies}</td>
              <td><span class="status st-${tone}">${label}</span></td>
              <td>${lent}</td>
              <td class="ta-r row-actions">
                ${['approved', 'archived', 'pending'].includes(b.status) ? `<button class="link" data-edit-book="${b.id}">编辑</button>` : ''}
                ${
                  b.status === 'approved'
                    ? `<button class="link" data-archive="${b.id}" data-next="archived">下架</button>`
                    : b.status === 'archived'
                    ? `<button class="link" data-archive="${b.id}" data-next="approved">上架</button>`
                    : ''
                }
                <button class="link danger" data-del-book="${b.id}">删除</button>
              </td>
            </tr>`;
          })
          .join('')}</tbody></table></div>`
    : `<div class="empty">${icon('book', 30)}<h3>还没有贡献过图书</h3><p>把你的书分享出来，让它在社区里继续被阅读。</p><button class="btn primary" data-console-contribute>贡献图书</button></div>`;

  const borrowsTable = borrows.length
    ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>书名</th><th>持有人</th><th>数量</th><th>状态</th><th>申请时间</th><th>应还日期</th><th class="ta-r">操作</th></tr></thead>
        <tbody>${borrows
          .map((b) => {
            const [label, tone] = BORROW_STATUS[b.status] || ['未知', 'muted'];
            return `<tr>
              <td><b>${esc(b.title)}</b><div class="cell-sub">${esc(b.author)}</div></td>
              <td>${esc(b.holder_name)}</td>
              <td>${b.quantity} 册</td>
              <td><span class="status st-${tone}">${label}</span></td>
              <td>${fullDate(b.created_at)}</td>
              <td>${b.due_at ? `${fullDate(b.due_at)} ${dueChip(b)}` : '—'}</td>
              <td class="ta-r row-actions">
                ${b.status === 'pending' ? `<button class="link danger" data-cancel="${b.id}">撤销申请</button>` : ''}
                ${b.status === 'approved' ? `<button class="link" data-return="${b.id}">申请归还</button>` : ''}
                ${b.status === 'return_pending' ? `<span class="muted">等待管理员确认</span>` : ''}
              </td>
            </tr>`;
          })
          .join('')}</tbody></table></div>`
    : `<div class="empty">${icon('inbox', 30)}<h3>还没有借阅记录</h3><p>去借阅页挑一本喜欢的书吧。</p><a class="btn primary" href="#/browse">去借阅</a></div>`;

  paint(
    shell(
      'console',
      `<div class="page-head">
        <div>
          <p class="eyebrow">我的后台</p>
          <h1>你好，${esc(state.me.displayName)}</h1>
          <p class="page-sub">普通用户可以管理自己贡献的图书，并查看借阅记录、提交归还申请。</p>
        </div>
        <div class="head-actions"><button class="btn primary" id="console-contribute">${icon('plus', 16)} 贡献图书</button></div>
      </div>
      <div class="mini-stats">
        <div class="mini-stat"><b data-count>${activeCount}</b><span>借阅中</span></div>
        <div class="mini-stat ${dueCount ? 'is-warn' : ''}"><b data-count>${dueCount}</b><span>临近 / 已过到期</span></div>
        <div class="mini-stat"><b data-count>${waitingReturn}</b><span>待确认归还</span></div>
        <p class="mini-note">${
          dueCount
            ? `有 ${dueCount} 本已进入到期提醒期（剩余 ${remindDays} 天内或已逾期），请尽快提交归还申请。`
            : `借阅到期前 ${remindDays} 天会通过站内信提醒你。`
        }</p>
      </div>
      <div class="tabs">
        <button class="tab-btn ${activeTab === 'mine' ? 'is-active' : ''}" data-tab="mine">我贡献的图书 <span>${books.length}</span></button>
        <button class="tab-btn ${activeTab === 'borrows' ? 'is-active' : ''}" data-tab="borrows">我的借阅 <span>${borrows.length}</span></button>
      </div>
      <section class="panel panel-plain">
        ${activeTab === 'mine' ? booksTable : borrowsTable}
      </section>
      <p class="hint console-hint">需要更多权限（审批借阅、管理全部图书与用户）？请联系管理员开通。</p>`
    )
  );

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => go(`#/console/${btn.dataset.tab}`));
  });
  document.getElementById('console-contribute')?.addEventListener('click', openContributeModal);
  document.querySelectorAll('[data-console-contribute]').forEach((btn) => btn.addEventListener('click', openContributeModal));

  app.querySelectorAll('[data-edit-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const book = books.find((b) => String(b.id) === btn.dataset.editBook);
      if (book) openMyBookModal(book);
    });
  });
  app.querySelectorAll('[data-archive]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/my/books/${btn.dataset.archive}/status`, { method: 'POST', body: { status: btn.dataset.next } });
        toast(btn.dataset.next === 'archived' ? '已下架' : '已重新上架');
        render();
      } catch (error) {
        failToast(error);
      }
    });
  });
  app.querySelectorAll('[data-del-book]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: '删除图书', text: '删除后书目将从书库移除，且不可恢复。确定继续？', confirmText: '删除', danger: true })))
        return;
      try {
        await api(`/api/my/books/${btn.dataset.delBook}`, { method: 'DELETE' });
        toast('已删除');
        render();
      } catch (error) {
        failToast(error);
      }
    });
  });
  app.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/borrows/${btn.dataset.cancel}/cancel`, { method: 'POST' });
        toast('已撤销申请');
        render();
      } catch (error) {
        failToast(error);
      }
    });
  });
  app.querySelectorAll('[data-return]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: '申请归还', text: '提交后请把书交还持有人，管理员确认后完成归还。确定提交？', confirmText: '提交申请' })))
        return;
      try {
        await api(`/api/borrows/${btn.dataset.return}/return`, { method: 'POST' });
        toast('归还申请已提交');
        render();
      } catch (error) {
        failToast(error);
      }
    });
  });
}

function openMyBookModal(book) {
  const m = openModal({
    title: '编辑图书',
    body: `<label class="field"><span>书名</span><input name="title" value="${esc(book.title)}" maxlength="80" /></label>
      <label class="field"><span>作者</span><input name="author" value="${esc(book.author)}" maxlength="60" /></label>
      <label class="field"><span>剩余数量（册）</span><input name="copies" type="number" min="1" max="99" value="${book.total_copies}" /></label>
      <label class="field"><span>简介</span><textarea name="summary" rows="3" maxlength="400">${esc(book.summary)}</textarea></label>
      <p class="hint">已借出的册数不会被改动，总数不能低于已借出数量。</p>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="save-my-book">保存</button>`,
  });
  m.root.querySelector('#save-my-book').addEventListener('click', async () => {
    try {
      await api(`/api/my/books/${book.id}`, {
        method: 'PATCH',
        body: {
          title: m.root.querySelector('[name=title]').value,
          author: m.root.querySelector('[name=author]').value,
          copies: Number(m.root.querySelector('[name=copies]').value),
          summary: m.root.querySelector('[name=summary]').value,
        },
      });
      m.close();
      toast('已保存');
      render();
    } catch (error) {
      failToast(error);
    }
  });
}

/* ------------------------------- 管理后台 ------------------------------- */

const ADMIN_NAV = [
  ['overview', '概览', 'grid'],
  ['books', '图书管理', 'book'],
  ['reviews', '贡献审批', 'check'],
  ['borrows', '借阅审批', 'inbox'],
  ['users', '用户管理', 'users'],
  ['messages', '站内信群发', 'send'],
  ['settings', '站点设置', 'gear'],
  ['quota', '额度与注册', 'shield'],
  ['categories', '分类管理', 'tag'],
  ['logs', '操作日志', 'history'],
];

async function viewAdmin(tab) {
  const my = begin();
  state.adminTab = tab;
  const title = (ADMIN_NAV.find((n) => n[0] === tab) || ADMIN_NAV[0])[1];
  const inner = `<div class="admin">
    <aside class="side">
      <div class="side-title">管理后台<span>${esc(state.site.name)}</span></div>
      ${ADMIN_NAV.map(
        ([key, label, ico]) =>
          `<a class="side-link ${key === tab ? 'is-active' : ''}" href="#/admin/${key}">${icon(ico, 17)}<span>${label}</span></a>`
      ).join('')}
    </aside>
    <section class="admin-main" id="admin-main">
      <div class="admin-head"><div><p class="eyebrow">管理后台</p><h1>${title}</h1></div></div>
      <div class="panel panel-plain"><div class="skeleton-block"></div></div>
    </section>
  </div>`;
  if (!alive(my)) return;
  paint(shell('admin', inner, { wide: true }));
  await renderAdminTab(tab);
}

async function renderAdminTab(tab) {
  const main = document.getElementById('admin-main');
  if (!main) return;
  const head = (sub, actions = '') =>
    `<div class="admin-head"><div><p class="eyebrow">管理后台</p><h1>${(ADMIN_NAV.find((n) => n[0] === tab) || ADMIN_NAV[0])[1]}</h1><p class="page-sub">${sub}</p></div><div class="head-actions">${actions}</div></div>`;

  if (tab === 'overview') {
    const data = await api('/api/admin/overview');
    const s = data.stats;
    const q = data.quota;
    main.innerHTML =
      head('站点运行状态与待办事项') +
      `<div class="stat-grid">
        <div class="stat-card"><span>注册读者</span><b>${s.users}</b><small>另有 ${s.admins} 位管理员</small></div>
        <div class="stat-card"><span>在架书目</span><b>${s.kinds}</b><small>共 ${s.copies} 册 · 可借 ${s.available} 册</small></div>
        <div class="stat-card accent"><span>待审借阅</span><b>${s.pendingBorrows}</b><small>借阅中 ${s.borrowing} · 待归还 ${s.returning}</small></div>
        <div class="stat-card accent"><span>待审贡献</span><b>${s.pendingBooks}</b><small>未读站内信 ${s.messages} 条</small></div>
      </div>
      <div class="overview-grid">
        <section class="panel">
          <div class="panel-head"><h3>额度使用</h3><span class="muted">阈值 ${q.threshold}%</span></div>
          <div class="quota-big">
            <div class="quota-num">${fmtPct(q.percent)}<span>%</span></div>
            <div class="meter meter-lg"><span style="width:${Math.min(100, q.percent)}%"></span><i style="left:${q.threshold}%"></i></div>
            <p class="muted">已用 ${q.used.toLocaleString()} / ${q.total.toLocaleString()} 次 · 剩余 ${q.remaining.toLocaleString()} 次</p>
            <div class="quota-state ${q.exhausted ? 'bad' : q.restricted ? 'warn' : 'ok'}">
              ${q.exhausted ? '额度已耗尽，站点已对普通用户停止服务' : q.restricted ? '已达阈值，普通用户写操作已暂停' : '正常，普通用户可正常使用'}
            </div>
          </div>
          <div class="panel-actions">
            <a class="btn ghost btn-sm" href="#/admin/quota">调整额度</a>
            <button class="btn ghost btn-sm" id="reset-quota">重置已用额度</button>
            <button class="btn ghost btn-sm" id="seed-demo">导入示例数据</button>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h3>最近动态</h3><a class="link" href="#/admin/logs">全部日志</a></div>
          <ul class="timeline">
            ${
              data.logs.length
                ? data.logs
                    .map(
                      (log) => `<li><span class="tl-dot"></span><div><b>${esc(log.action)}</b><p>${esc(log.detail)}</p><small>${esc(log.actor_name)} · ${timeAgo(log.created_at)}</small></div></li>`
                    )
                    .join('')
                : '<li class="muted">暂无记录</li>'
            }
          </ul>
        </section>
      </div>
      <section class="panel">
        <div class="panel-head"><h3>最近借阅</h3><a class="link" href="#/admin/borrows">查看全部</a></div>
        ${
          data.recentBorrows.length
            ? `<div class="table-wrap"><table class="table"><thead><tr><th>读者</th><th>书名</th><th>数量</th><th>状态</th><th>时间</th></tr></thead><tbody>
              ${data.recentBorrows
                .map((b) => {
                  const [label, tone] = BORROW_STATUS[b.status] || ['未知', 'muted'];
                  return `<tr><td>${esc(b.display_name || b.username)}</td><td>${esc(b.title)}</td><td>${b.quantity}</td><td><span class="status st-${tone}">${label}</span></td><td>${timeAgo(b.created_at)}</td></tr>`;
                })
                .join('')}
            </tbody></table></div>`
            : '<div class="empty small">暂无借阅记录</div>'
        }
      </section>`;

    main.querySelector('#reset-quota')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: '重置额度', text: '将「已用额度」归零，站点立即恢复正常。确定继续？', confirmText: '重置' }))) return;
      try {
        await api('/api/admin/quota/reset', { method: 'POST' });
        toast('已重置');
        await refreshSite({ fresh: true });
        renderAdminTab('overview');
      } catch (error) {
        failToast(error);
      }
    });
    main.querySelector('#seed-demo')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: '导入示例数据', text: '将创建 3 位演示读者与 15 本示例图书（仅用于体验与演示）。确定导入？', confirmText: '导入' })))
        return;
      try {
        const r = await api('/api/admin/demo', { method: 'POST' });
        toast('示例数据已导入');
        await Promise.all([refreshSite({ fresh: true }), refreshMe({ fresh: true }).catch(() => {})]);
        renderAdminTab('overview');
      } catch (error) {
        failToast(error);
      }
    });
    return;
  }

  if (tab === 'books' || tab === 'reviews') {
    const status = tab === 'reviews' ? 'pending' : state.booksStatus;
    const q = state.booksQuery;
    const data = await api(`/api/admin/books?status=${status === 'all' ? 'all' : status}&q=${encodeURIComponent(q)}`);
    const list = data.list || [];

    if (tab === 'reviews') {
      main.innerHTML =
        head('普通用户提交的图书贡献，通过后立即上架') +
        (list.length
          ? `<div class="review-grid">${list
              .map(
                (b) => `<article class="review-card">
                  ${coverHtml(b, 'sm')}
                  <div class="review-main">
                    <h4>${esc(b.title)}</h4>
                    <p class="muted">${esc(b.author)} · ${b.category} ${esc(catOf(b.category).name)}</p>
                    <p class="review-summary">${esc(b.summary || '（未填写简介）')}</p>
                    <div class="review-meta"><span>持有人 ${esc(b.holder_name)}</span><span>${b.total_copies} 册</span><span>${timeAgo(b.created_at)}</span></div>
                    <div class="row-actions">
                      <button class="btn primary btn-sm" data-review="${b.id}" data-approve="1">通过并上架</button>
                      <button class="btn ghost btn-sm" data-review="${b.id}" data-approve="0">驳回</button>
                    </div>
                  </div>
                </article>`
              )
              .join('')}</div>`
          : `<div class="empty">${icon('check', 30)}<h3>没有待审核的贡献</h3><p>所有提交都已处理完毕。</p></div>`);
    } else {
      const tabs = [
        ['all', '全部'],
        ['approved', '在架'],
        ['pending', '待审核'],
        ['archived', '已下架'],
        ['rejected', '已驳回'],
      ];
      main.innerHTML =
        head('管理全部书目、库存与上下架状态', `<button class="btn primary" id="add-book">${icon('plus', 16)} 新增图书</button>`) +
        `<div class="filters">
          <div class="seg-tabs">${tabs
            .map(([key, label]) => `<button class="seg-tab ${status === key ? 'is-active' : ''}" data-status="${key}">${label}</button>`)
            .join('')}</div>
          <label class="search search-sm">${icon('search', 16)}<input id="admin-book-search" placeholder="搜索书名 / 作者 / 持有人" value="${esc(q)}" /></label>
        </div>
        <section class="panel panel-plain">
          ${
            list.length
              ? `<div class="table-wrap"><table class="table">
                  <thead><tr><th>书名</th><th>分类</th><th>持有人</th><th>库存</th><th>状态</th><th>借出</th><th class="ta-r">操作</th></tr></thead>
                  <tbody>${list
                    .map((b) => {
                      const [label, tone] = BOOK_STATUS[b.status] || ['未知', 'muted'];
                      return `<tr>
                        <td><b>${esc(b.title)}</b><div class="cell-sub">${esc(b.author)}</div></td>
                        <td><span class="tag">${b.category} · ${esc(SHORT_CAT[b.category] || '')}</span></td>
                        <td>${esc(b.holder_name)}</td>
                        <td>${b.available_copies} / ${b.total_copies}</td>
                        <td><span class="status st-${tone}">${label}</span></td>
                        <td>${b.active_borrows || 0}</td>
                        <td class="ta-r row-actions">
                          <button class="link" data-edit-admin-book="${b.id}">编辑</button>
                          ${
                            b.status === 'pending'
                              ? `<button class="link" data-review="${b.id}" data-approve="1">通过</button>`
                              : b.status === 'approved'
                              ? `<button class="link" data-set-status="${b.id}" data-next="archived">下架</button>`
                              : b.status === 'archived'
                              ? `<button class="link" data-set-status="${b.id}" data-next="approved">上架</button>`
                              : ''
                          }
                          <button class="link danger" data-del-admin-book="${b.id}">删除</button>
                        </td></tr>`;
                    })
                    .join('')}</tbody></table></div>`
              : `<div class="empty small">没有符合条件的图书</div>`
          }
        </section>`;
    }

    main.querySelectorAll('[data-status]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.booksStatus = btn.dataset.status;
        renderAdminTab('books');
      })
    );
    const search = main.querySelector('#admin-book-search');
    if (search) {
      let t = null;
      search.addEventListener('input', (e) => {
        clearTimeout(t);
        t = setTimeout(() => {
          state.booksQuery = e.target.value.trim();
          renderAdminTab('books');
        }, 320);
      });
    }
    main.querySelector('#add-book')?.addEventListener('click', () => openAdminBookModal(null));
    main.querySelectorAll('[data-edit-admin-book]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const book = list.find((b) => String(b.id) === btn.dataset.editAdminBook);
        if (book) openAdminBookModal(book);
      })
    );
    main.querySelectorAll('[data-review]').forEach((btn) =>
      btn.addEventListener('click', () => reviewBook(Number(btn.dataset.review), btn.dataset.approve === '1'))
    );
    main.querySelectorAll('[data-set-status]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/admin/books/${btn.dataset.setStatus}`, { method: 'PATCH', body: { status: btn.dataset.next } });
          toast(btn.dataset.next === 'archived' ? '已下架' : '已上架');
          renderAdminTab(tab);
        } catch (error) {
          failToast(error);
        }
      })
    );
    main.querySelectorAll('[data-del-admin-book]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '删除图书', text: '删除后不可恢复，确定继续？', confirmText: '删除', danger: true }))) return;
        try {
          await api(`/api/admin/books/${btn.dataset.delAdminBook}`, { method: 'DELETE' });
          toast('已删除');
          renderAdminTab(tab);
        } catch (error) {
          failToast(error);
        }
      })
    );
    return;
  }

  if (tab === 'borrows') {
    const status = state.borrowsStatus;
    const data = await api(`/api/admin/borrows?status=${status}`);
    const list = data.list || [];
    const tabs = [
      ['pending', '待审批'],
      ['approved', '借阅中'],
      ['return_pending', '待归还'],
      ['returned', '已归还'],
      ['rejected', '已驳回'],
      ['all', '全部'],
    ];
    main.innerHTML =
      head('借阅申请只能由管理员审批；归还也需管理员确认') +
      `<div class="filters"><div class="seg-tabs">${tabs
        .map(([key, label]) => `<button class="seg-tab ${status === key ? 'is-active' : ''}" data-bstatus="${key}">${label}</button>`)
        .join('')}</div></div>
      <section class="panel panel-plain">
        ${
          list.length
            ? `<div class="table-wrap"><table class="table">
                <thead><tr><th>读者</th><th>书名</th><th>数量</th><th>状态</th><th>申请时间</th><th>应还</th><th class="ta-r">操作</th></tr></thead>
                <tbody>${list
                  .map((b) => {
                    const [label, tone] = BORROW_STATUS[b.status] || ['未知', 'muted'];
                    return `<tr>
                      <td><b>${esc(b.display_name || b.username)}</b><div class="cell-sub">@${esc(b.username)}</div></td>
                      <td>${esc(b.title)}<div class="cell-sub">${esc(b.author)} · 持有人 ${esc(b.holder_name)}</div></td>
                      <td>${b.quantity} 册</td>
                      <td><span class="status st-${tone}">${label}</span></td>
                      <td>${dateTime(b.created_at)}</td>
                      <td>${b.due_at ? `${fullDate(b.due_at)} ${dueChip(b)}` : '—'}</td>
                      <td class="ta-r row-actions">
                        ${b.status === 'pending' ? `<button class="link" data-borrow-review="${b.id}" data-approve="1">批准</button><button class="link danger" data-borrow-review="${b.id}" data-approve="0">驳回</button>` : ''}
                        ${b.status === 'return_pending' || b.status === 'approved' ? `<button class="link" data-confirm-return="${b.id}">确认归还</button>` : ''}
                        ${b.note ? `<span class="muted" title="${esc(b.note)}">留言</span>` : ''}
                      </td></tr>`;
                  })
                  .join('')}</tbody></table></div>`
            : `<div class="empty small">该状态下暂无记录</div>`
        }
      </section>`;
    main.querySelectorAll('[data-bstatus]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.borrowsStatus = btn.dataset.bstatus;
        renderAdminTab('borrows');
      })
    );
    main.querySelectorAll('[data-borrow-review]').forEach((btn) =>
      btn.addEventListener('click', () => reviewBorrow(Number(btn.dataset.borrowReview), btn.dataset.approve === '1'))
    );
    main.querySelectorAll('[data-confirm-return]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '确认归还', text: '确认读者已归还图书？库存将自动加回。', confirmText: '确认归还' }))) return;
        try {
          await api(`/api/admin/borrows/${btn.dataset.confirmReturn}/return`, { method: 'POST' });
          toast('已确认归还');
          await refreshSite({ fresh: true });
          renderAdminTab('borrows');
        } catch (error) {
          failToast(error);
        }
      })
    );
    return;
  }

  if (tab === 'users') {
    const data = await api(`/api/admin/users?q=${encodeURIComponent(state.usersQuery)}`);
    const list = data.list || [];
    main.innerHTML =
      head('新增账号、调整角色、重置密码或停用账号', `<button class="btn primary" id="add-user">${icon('plus', 16)} 新增用户</button>`) +
      `<div class="filters"><label class="search search-sm">${icon('search', 16)}<input id="user-search" placeholder="搜索用户名或昵称" value="${esc(state.usersQuery)}" /></label></div>
      <section class="panel panel-plain">
        <div class="table-wrap"><table class="table">
          <thead><tr><th>用户</th><th>角色</th><th>状态</th><th>贡献</th><th>借阅中</th><th>注册时间</th><th>最近登录</th><th class="ta-r">操作</th></tr></thead>
          <tbody>${list
            .map(
              (u) => `<tr>
                <td><b>${esc(u.display_name || u.username)}</b><div class="cell-sub">@${esc(u.username)}</div></td>
                <td>${u.role === 'admin' ? '<span class="status st-info">管理员</span>' : '<span class="status st-muted">读者</span>'}</td>
                <td>${u.status === 'active' ? '<span class="status st-ok">正常</span>' : '<span class="status st-danger">已停用</span>'}</td>
                <td>${u.book_count}</td>
                <td>${u.borrow_count}</td>
                <td>${fullDate(u.created_at)}</td>
                <td>${u.last_login_at ? timeAgo(u.last_login_at) : '—'}</td>
                <td class="ta-r row-actions">
                  <button class="link" data-edit-user="${u.id}">编辑</button>
                  <button class="link danger" data-del-user="${u.id}">删除</button>
                </td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div>
      </section>`;
    main.querySelector('#add-user').addEventListener('click', () => openUserModal(null));
    const search = main.querySelector('#user-search');
    let t = null;
    search.addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        state.usersQuery = e.target.value.trim();
        renderAdminTab('users');
      }, 320);
    });
    main.querySelectorAll('[data-edit-user]').forEach((btn) =>
      btn.addEventListener('click', () => openUserModal(list.find((u) => String(u.id) === btn.dataset.editUser)))
    );
    main.querySelectorAll('[data-del-user]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '删除用户', text: '删除后该账号无法登录，其贡献的书目会保留。确定继续？', confirmText: '删除', danger: true }))) return;
        try {
          await api(`/api/admin/users/${btn.dataset.delUser}`, { method: 'DELETE' });
          toast('已删除');
          renderAdminTab('users');
        } catch (error) {
          failToast(error);
        }
      })
    );
    return;
  }

  if (tab === 'messages') {
    main.innerHTML =
      head('向全部读者或单个用户发送站内信') +
      `<div class="overview-grid">
        <section class="panel">
          <div class="panel-head"><h3>发送站内信</h3></div>
          <form id="broadcast-form" class="stack">
            <label class="field"><span>收件人</span>
              <select class="select" name="to">
                <option value="all">全部读者</option>
              </select>
            </label>
            <p class="hint">群发面向全部正常状态的读者；如需单独发送，请使用顶栏「站内信 → 写站内信」并填写对方用户名。</p>
            <label class="field"><span>标题</span><input name="title" maxlength="80" /></label>
            <label class="field"><span>内容</span><textarea name="body" rows="6" maxlength="2000"></textarea></label>
            <div class="row-actions"><button class="btn primary" type="submit">发送</button></div>
          </form>
        </section>
        <section class="panel">
          <div class="panel-head"><h3>说明</h3></div>
          <ul class="tips">
            <li>群发只会发送给状态正常的普通读者，管理员不会收到。</li>
            <li>审批借阅、贡献审核等系统通知会自动发送，无需手动补发。</li>
            <li>用户可在「站内信」中查看并删除消息。</li>
          </ul>
        </section>
      </div>`;
    main.querySelector('#broadcast-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const payload = Object.fromEntries(new FormData(form));
      try {
        const r = await api('/api/admin/broadcast', { method: 'POST', body: payload });
        toast(`已发送给 ${r.count} 位读者`);
        form.reset();
      } catch (error) {
        failToast(error);
      }
    });
    return;
  }

  if (tab === 'settings') {
    const site = state.site;
    main.innerHTML =
      head('站点名称、图标、配色、公告与借阅规则，保存后全站立即生效') +
      `<form id="settings-form" class="stack">
        <section class="panel">
          <div class="panel-head"><h3>站点身份</h3><p>显示在登录页、顶栏与浏览器标签上</p></div>
          <div class="form-grid">
            <label class="field"><span>站点名称</span><input name="site.name" value="${esc(site.name)}" maxlength="30" /></label>
            <label class="field"><span>站点标语</span><input name="site.tagline" value="${esc(site.tagline)}" maxlength="60" /></label>
          </div>
          <div class="form-grid">
            <div class="field"><span>站点图标</span>
              <div class="icon-picker">
                <span class="icon-preview" id="icon-preview">${/^(https?:|data:)/.test(site.icon) ? `<img src="${esc(site.icon)}" alt="" />` : esc(site.icon)}</span>
                <input name="site.icon" id="site-icon-input" value="${esc(site.icon)}" maxlength="400000" placeholder="Emoji 或图片地址" />
                <label class="btn ghost btn-sm upload-btn">${icon('upload', 14)} 上传<input type="file" id="icon-file" accept="image/*" hidden /></label>
              </div>
              <p class="hint">支持 Emoji（如 📚）或 64×64 的 PNG/SVG，上传会自动压缩为 Data URL。</p>
            </div>
            <label class="field"><span>主题色</span>
              <div class="color-picker"><input type="color" id="accent-color" value="${esc(site.accent)}" /><input name="site.accent" id="accent-hex" value="${esc(site.accent)}" maxlength="7" /></div>
            </label>
          </div>
          <label class="field"><span>页脚文字</span><input name="site.footer" value="${esc(site.footer)}" maxlength="80" /></label>
        </section>

        <section class="panel">
          <div class="panel-head"><h3>首页公告</h3><p>显示在借阅页标题下方，可留空</p></div>
          <div class="form-grid">
            <label class="field"><span>公告标题</span><input name="site.noticeTitle" value="${esc(site.noticeTitle)}" maxlength="30" /></label>
            <label class="field"><span>公告内容</span><input name="site.noticeText" value="${esc(site.noticeText)}" maxlength="200" /></label>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3>功能开关</h3><p>关闭后对应入口立即隐藏或失效</p></div>
          <div class="switch-list">
            ${switchRow('site.showQuota', '向读者展示额度进度', '在借阅页展示站点操作额度使用百分比', site.showQuota)}
            ${switchRow('site.allowUserMessage', '允许读者给管理员发站内信', '关闭后读者只能接收系统通知', site.allowUserMessage)}
            ${switchRow('site.darkMode', '允许深色阅读模式', '读者可在右上角切换浅色 / 深色，默认跟随系统', site.darkMode)}
            ${switchRow('site.maintenance', '维护模式', '开启后除管理员外全站显示维护公告', site.maintenance)}
            ${switchRow('contribute.autoApprove', '贡献免审批', '开启后读者贡献的图书直接上架，无需管理员审核', site.autoApprove)}
          </div>
          <label class="field"><span>维护公告文案</span><input name="site.maintenanceText" value="${esc(site.maintenanceText)}" maxlength="120" /></label>
        </section>

        <section class="panel">
          <div class="panel-head"><h3>借阅规则</h3><p>借阅始终需要管理员审批，此处只调整数量与期限</p></div>
          <div class="form-grid">
            <label class="field"><span>单次最多借阅册数</span><input type="number" name="borrow.maxCopies" min="1" max="20" value="${site.maxCopies}" /></label>
            <label class="field"><span>借阅期限（天，0 为不限）</span><input type="number" name="borrow.days" min="0" max="365" value="${site.borrowDays}" /></label>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3>到期提醒</h3><p>每天 09:00 自动检查，通过站内信提醒读者；同一笔借阅只提醒一次</p></div>
          <div class="switch-list">
            ${switchRow('remind.enabled', '启用到期提醒', '关闭后定时任务不再发送提醒', site.remindEnabled)}
          </div>
          <div class="form-grid">
            <label class="field"><span>提前提醒天数</span><input type="number" name="remind.days" min="1" max="30" value="${site.remindDays}" /></label>
            <label class="field"><span>即将到期标题</span><input name="remind.title" value="${esc(site.remindTitle)}" maxlength="40" /></label>
          </div>
          <label class="field"><span>逾期标题</span><input name="remind.overdueTitle" value="${esc(site.remindOverdueTitle)}" maxlength="40" /></label>
          <button type="button" class="btn ghost btn-sm" id="run-reminders">${icon('refresh', 14)} 立即检查并发送</button>
        </section>

        <div class="save-bar"><button class="btn primary btn-lg" type="submit">保存设置</button><span class="muted">改动会写入数据库并立即生效</span></div>
      </form>`;

    const iconInput = main.querySelector('#site-icon-input');
    const preview = main.querySelector('#icon-preview');
    const refreshPreview = () => {
      const v = iconInput.value.trim();
      preview.innerHTML = /^(https?:|data:)/.test(v) ? `<img src="${esc(v)}" alt="" />` : esc(v || '📚');
    };
    iconInput.addEventListener('input', refreshPreview);
    main.querySelector('#icon-file').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 200 * 1024) return toast('图片请小于 200KB', 'warn');
      const reader = new FileReader();
      reader.onload = () => {
        iconInput.value = String(reader.result);
        refreshPreview();
        toast('图片已载入，保存后生效');
      };
      reader.readAsDataURL(file);
    });
    const color = main.querySelector('#accent-color');
    const hex = main.querySelector('#accent-hex');
    color.addEventListener('input', () => {
      hex.value = color.value;
    });
    hex.addEventListener('input', () => {
      if (/^#[0-9a-fA-F]{6}$/.test(hex.value)) color.value = hex.value;
    });

    main.querySelector('#run-reminders')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '检查中…';
      try {
        const result = await api('/api/admin/reminders/run', { method: 'POST' });
        toast(
          result.sent
            ? `已发送 ${result.sent} 条提醒（临近 ${result.dueSoon || 0} · 逾期 ${result.overdue || 0}）`
            : '没有需要提醒的借阅'
        );
        await refreshMe().catch(() => {});
      } catch (error) {
        failToast(error);
      } finally {
        btn.disabled = false;
        btn.innerHTML = `${icon('refresh', 14)} 立即检查并发送`;
      }
    });

    main.querySelector('#settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const patch = collectForm(e.currentTarget);
      try {
        await api('/api/admin/settings', { method: 'PUT', body: patch });
        toast('设置已保存');
        await refreshSite({ fresh: true });
        render();
      } catch (error) {
        failToast(error);
      }
    });
    return;
  }

  if (tab === 'quota') {
    const q = state.quota;
    const site = state.site;
    main.innerHTML =
      head('控制额度阈值、额度耗尽告示，以及是否永久关闭注册') +
      `<div class="stat-grid">
        <div class="stat-card ${q.restricted ? 'accent' : ''}"><span>当前用量</span><b>${fmtPct(q.percent)}%</b><small>${q.used.toLocaleString()} / ${q.total.toLocaleString()}</small></div>
        <div class="stat-card"><span>触发阈值</span><b>${q.threshold}%</b><small>达到后暂停普通用户写操作</small></div>
        <div class="stat-card"><span>当前状态</span><b class="stat-text ${q.exhausted ? 'bad' : q.restricted ? 'warn' : 'ok'}">${q.exhausted ? '额度耗尽' : q.restricted ? '已限流' : '正常'}</b><small>管理员不受影响</small></div>
        <div class="stat-card"><span>注册状态</span><b class="stat-text">${site.registerOpen ? '开放' : '已关闭'}</b><small>${site.registerOpen ? '读者可自助注册' : '仅管理员可新增'}</small></div>
      </div>
      <form id="quota-form" class="stack">
        <section class="panel">
          <div class="panel-head"><h3>注册开关</h3><p>关闭后注册入口立即失效，注册页显示关闭说明；可随时重新开启</p></div>
          <div class="switch-list">
            ${switchRow('reg.open', '开放自助注册', '关闭后仅管理员能在用户管理中创建账号', site.registerOpen)}
          </div>
          <label class="field"><span>关闭注册提示文案</span><input name="reg.closedNote" value="${esc(site.closedNote)}" maxlength="120" /></label>
        </section>

        <section class="panel">
          <div class="panel-head"><h3>操作额度</h3><p>每次写操作（注册、贡献、借阅、审批、设置修改等）计 1 次</p></div>
          <div class="switch-list">
            ${switchRow('quota.enabled', '启用额度保护', '关闭后不再限流与拦截', q.enabled)}
          </div>
          <div class="form-grid">
            <label class="field"><span>总额度（次）</span><input type="number" name="quota.total" min="1" value="${q.total}" /></label>
            <label class="field"><span>触发阈值（%）默认 5</span><input type="number" name="quota.threshold" min="0.1" max="100" step="0.1" value="${q.threshold}" /></label>
          </div>
          <div class="quota-inline">
            <div>
              <div class="meter meter-lg"><span style="width:${Math.min(100, q.percent)}%"></span><i style="left:${q.threshold}%"></i></div>
              <p class="muted">已用 ${q.used.toLocaleString()} 次 · 剩余 ${q.remaining.toLocaleString()} 次 · 阈值线位于 ${q.threshold}%</p>
            </div>
            <button type="button" class="btn ghost btn-sm" id="reset-quota-2">重置已用额度</button>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3>告示文案</h3><p>达到阈值与额度耗尽时分别展示</p></div>
          <label class="field"><span>限流提示（{percent} 会替换为当前百分比）</span><textarea name="quota.warningText" rows="2" maxlength="300">${esc(q.warningTemplate)}</textarea></label>
          <div class="form-grid">
            <label class="field"><span>耗尽告示标题</span><input name="quota.exhaustedTitle" value="${esc(q.exhaustedTitle)}" maxlength="40" /></label>
            <label class="field"><span>管理员提示</span><input value="调整总额度或重置已用额度即可恢复" disabled /></label>
          </div>
          <label class="field"><span>耗尽告示内容</span><textarea name="quota.exhaustedText" rows="3" maxlength="400">${esc(q.exhaustedText)}</textarea></label>
        </section>

        <div class="save-bar"><button class="btn primary btn-lg" type="submit">保存额度设置</button></div>
      </form>`;
    main.querySelector('#reset-quota-2').addEventListener('click', async () => {
      if (!(await confirmDialog({ title: '重置额度', text: '将已用额度归零？', confirmText: '重置' }))) return;
      try {
        await api('/api/admin/quota/reset', { method: 'POST' });
        toast('已重置');
        await refreshSite({ fresh: true });
        render();
      } catch (error) {
        failToast(error);
      }
    });
    main.querySelector('#quota-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/settings', { method: 'PUT', body: collectForm(e.currentTarget) });
        toast('已保存');
        await refreshSite({ fresh: true });
        render();
      } catch (error) {
        failToast(error);
      }
    });
    return;
  }

  if (tab === 'categories') {
    const cats = state.categories;
    main.innerHTML =
      head('《中图法》22 个基本大类，可改名、改说明或停用某一类') +
      `<form id="cat-form" class="stack">
        <section class="panel panel-plain">
          <div class="table-wrap"><table class="table cat-table">
            <thead><tr><th style="width:64px">字母</th><th style="width:34%">类名</th><th>说明</th><th style="width:90px">启用</th></tr></thead>
            <tbody>${cats
              .map(
                (c) => `<tr data-code="${c.code}">
                  <td><span class="cat-code" style="--c1:${(CAT_COLORS[c.code] || CAT_COLORS.Z)[0]}">${c.code}</span></td>
                  <td><input class="input" name="name-${c.code}" value="${esc(c.name)}" maxlength="60" /></td>
                  <td><input class="input" name="desc-${c.code}" value="${esc(c.desc)}" maxlength="200" /></td>
                  <td><label class="switch"><input type="checkbox" name="enabled-${c.code}" ${c.enabled ? 'checked' : ''} /><span class="switch-track"></span></label></td>
                </tr>`
              )
              .join('')}</tbody>
          </table></div>
        </section>
        <div class="save-bar"><button class="btn primary btn-lg" type="submit">保存分类</button><span class="muted">停用后该分类不再出现在筛选与贡献表单中，已有图书不受影响</span></div>
      </form>`;
    main.querySelector('#cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const categories = state.categories.map((c) => ({
        code: c.code,
        name: main.querySelector(`[name="name-${c.code}"]`).value,
        desc: main.querySelector(`[name="desc-${c.code}"]`).value,
        enabled: main.querySelector(`[name="enabled-${c.code}"]`).checked,
      }));
      try {
        await api('/api/admin/settings', { method: 'PUT', body: { categories } });
        toast('分类已保存');
        await refreshSite({ fresh: true });
        render();
      } catch (error) {
        failToast(error);
      }
    });
    return;
  }

  if (tab === 'logs') {
    const data = await api('/api/admin/logs');
    main.innerHTML =
      head('最近 100 条管理与用户关键操作') +
      `<section class="panel panel-plain">${
        data.list.length
          ? `<div class="table-wrap"><table class="table">
              <thead><tr><th style="width:160px">时间</th><th style="width:140px">操作人</th><th style="width:130px">动作</th><th>详情</th></tr></thead>
              <tbody>${data.list
                .map(
                  (l) =>
                    `<tr><td class="muted">${dateTime(l.created_at)}</td><td>${esc(l.actor_name)}</td><td><span class="tag">${esc(l.action)}</span></td><td>${esc(l.detail)}</td></tr>`
                )
                .join('')}</tbody></table></div>`
          : '<div class="empty small">暂无日志</div>'
      }</section>`;
    return;
  }
}

function switchRow(name, title, desc, checked) {
  return `<label class="switch-row">
    <div><b>${title}</b><p>${desc}</p></div>
    <input type="checkbox" name="${name}" ${checked ? 'checked' : ''} />
    <span class="switch-track"></span>
  </label>`;
}

function collectForm(form) {
  const patch = {};
  form.querySelectorAll('[name]').forEach((el) => {
    patch[el.name] = el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value;
  });
  return patch;
}

/* ------------------------------ 管理操作弹窗 ------------------------------ */

async function reviewBook(id, approve) {
  if (approve) {
    if (!(await confirmDialog({ title: '通过贡献', text: '通过后图书立即上架，读者可以申请借阅。', confirmText: '通过并上架' }))) return;
    try {
      await api(`/api/admin/books/${id}/review`, { method: 'POST', body: { approve: true } });
      toast('已通过');
      await refreshSite({ fresh: true });
      renderAdminTab('reviews');
    } catch (error) {
      failToast(error);
    }
    return;
  }
  const m = openModal({
    title: '驳回贡献',
    body: `<label class="field"><span>驳回原因（会通过站内信发给贡献者）</span><textarea name="note" rows="3" maxlength="200"></textarea></label>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn danger" id="reject-book">确认驳回</button>`,
  });
  m.root.querySelector('#reject-book').addEventListener('click', async () => {
    try {
      await api(`/api/admin/books/${id}/review`, {
        method: 'POST',
        body: { approve: false, note: m.root.querySelector('[name=note]').value },
      });
      m.close();
      toast('已驳回');
      renderAdminTab('reviews');
    } catch (error) {
      failToast(error);
    }
  });
}

function reviewBorrow(id, approve) {
  const m = openModal({
    title: approve ? '批准借阅' : '驳回借阅',
    subtitle: approve ? '批准后库存自动扣减，并生成应还日期' : '驳回原因会通过站内信发送给读者',
    body: `<label class="field"><span>${approve ? '借阅期限（天）' : '驳回原因'}</span>
        <input name="value" type="${approve ? 'number' : 'text'}" value="${approve ? state.site.borrowDays : ''}" maxlength="200" /></label>
      <p class="hint">${approve ? '留空或填 0 表示不设应还日期。' : '选填，建议说明原因。'}</p>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn ${approve ? 'primary' : 'danger'}" id="review-borrow">${
      approve ? '确认批准' : '确认驳回'
    }</button>`,
  });
  m.root.querySelector('#review-borrow').addEventListener('click', async () => {
    const raw = m.root.querySelector('[name=value]').value;
    try {
      await api(`/api/admin/borrows/${id}/review`, {
        method: 'POST',
        body: approve ? { approve: true, days: Number(raw) || 0 } : { approve: false, note: raw },
      });
      m.close();
      toast(approve ? '已批准，库存已扣减' : '已驳回');
      await refreshSite({ fresh: true });
      renderAdminTab('borrows');
    } catch (error) {
      failToast(error);
    }
  });
}

function openUserModal(user) {
  const isEdit = !!user;
  const m = openModal({
    title: isEdit ? '编辑用户' : '新增用户',
    body: `<div class="form-grid">
        <label class="field"><span>用户名</span><input name="username" value="${isEdit ? esc(user.username) : ''}" ${isEdit ? 'disabled' : ''} maxlength="24" /></label>
        <label class="field"><span>昵称</span><input name="displayName" value="${isEdit ? esc(user.display_name || user.username) : ''}" maxlength="24" /></label>
      </div>
      <div class="form-grid">
        <label class="field"><span>角色</span><select class="select" name="role">
          <option value="user" ${isEdit && user.role === 'user' ? 'selected' : ''}>普通读者</option>
          <option value="admin" ${isEdit && user.role === 'admin' ? 'selected' : ''}>管理员</option>
        </select></label>
        <label class="field"><span>状态</span><select class="select" name="status">
          <option value="active" ${!isEdit || user.status === 'active' ? 'selected' : ''}>正常</option>
          <option value="disabled" ${isEdit && user.status === 'disabled' ? 'selected' : ''}>停用</option>
        </select></label>
      </div>
      <label class="field"><span>${isEdit ? '重置密码（留空则不修改）' : '初始密码'}</span><input name="password" type="text" maxlength="40" placeholder="至少 6 位" /></label>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="save-user">保存</button>`,
  });
  m.root.querySelector('#save-user').addEventListener('click', async () => {
    const payload = {
      username: m.root.querySelector('[name=username]').value,
      displayName: m.root.querySelector('[name=displayName]').value,
      role: m.root.querySelector('[name=role]').value,
      status: m.root.querySelector('[name=status]').value,
      password: m.root.querySelector('[name=password]').value,
    };
    try {
      if (isEdit) await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/users', { method: 'POST', body: payload });
      m.close();
      toast('已保存');
      renderAdminTab('users');
    } catch (error) {
      failToast(error);
    }
  });
}

function openAdminBookModal(book) {
  const isEdit = !!book;
  const cats = state.categories;
  const m = openModal({
    title: isEdit ? '编辑图书' : '新增图书',
    subtitle: isEdit ? '' : '管理员新增的图书直接上架，无需审核',
    size: 'lg',
    body: `<div class="form-grid">
        <label class="field"><span>书名</span><input name="title" value="${isEdit ? esc(book.title) : ''}" maxlength="80" /></label>
        <label class="field"><span>作者</span><input name="author" value="${isEdit ? esc(book.author) : ''}" maxlength="60" /></label>
      </div>
      <div class="form-grid">
        <label class="field"><span>分类</span><select class="select" name="category">
          ${cats
            .map(
              (c) =>
                `<option value="${c.code}" ${isEdit && book.category === c.code ? 'selected' : ''}>${c.code} · ${esc(
                  SHORT_CAT[c.code] || c.name
                )}</option>`
            )
            .join('')}
        </select></label>
        <label class="field"><span>册数</span><input type="number" name="copies" min="1" max="999" value="${isEdit ? book.total_copies : 1}" /></label>
      </div>
      <label class="field"><span>持有人用户名</span><input name="holderName" value="${
        isEdit ? esc(book.holder_username || book.holder_name) : esc(state.me.username)
      }" maxlength="24" /></label>
      <label class="field"><span>简介</span><textarea name="summary" rows="3" maxlength="400">${isEdit ? esc(book.summary) : ''}</textarea></label>
      ${
        isEdit
          ? `<label class="field"><span>状态</span><select class="select" name="status">
              ${Object.entries(BOOK_STATUS)
                .map(([key, [label]]) => `<option value="${key}" ${book.status === key ? 'selected' : ''}>${label}</option>`)
                .join('')}
            </select></label>`
          : ''
      }`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="save-admin-book">保存</button>`,
  });
  m.root.querySelector('#save-admin-book').addEventListener('click', async () => {
    const payload = {
      title: m.root.querySelector('[name=title]').value,
      author: m.root.querySelector('[name=author]').value,
      category: m.root.querySelector('[name=category]').value,
      copies: Number(m.root.querySelector('[name=copies]').value),
      holderName: m.root.querySelector('[name=holderName]').value,
      summary: m.root.querySelector('[name=summary]').value,
    };
    if (isEdit) payload.status = m.root.querySelector('[name=status]').value;
    try {
      if (isEdit) await api(`/api/admin/books/${book.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/books', { method: 'POST', body: payload });
      m.close();
      toast('已保存');
      await refreshSite({ fresh: true });
      renderAdminTab(state.adminTab);
    } catch (error) {
      failToast(error);
    }
  });
}

function openPasswordModal() {
  const m = openModal({
    title: '修改密码',
    body: `<label class="field"><span>原密码</span><input type="password" name="oldPassword" autocomplete="current-password" /></label>
      <label class="field"><span>新密码</span><input type="password" name="newPassword" autocomplete="new-password" placeholder="至少 6 位" /></label>`,
    footer: `<button class="btn ghost" data-close>取消</button><button class="btn primary" id="save-pwd">保存</button>`,
  });
  m.root.querySelector('#save-pwd').addEventListener('click', async () => {
    try {
      await api('/api/auth/password', {
        method: 'POST',
        body: {
          oldPassword: m.root.querySelector('[name=oldPassword]').value,
          newPassword: m.root.querySelector('[name=newPassword]').value,
        },
      });
      m.close();
      toast('密码已更新');
    } catch (error) {
      failToast(error);
    }
  });
}

/* ------------------------------ 通用弹窗 ------------------------------ */

function openModal({ title, subtitle = '', body = '', footer = '', size = '' }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-mask" data-mask>
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div><h3>${title}</h3>${subtitle ? `<p>${subtitle}</p>` : ''}</div>
        <button class="icon-btn" data-close aria-label="关闭">${icon('close', 18)}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>
  </div>`;
  document.body.classList.add('modal-open');
  const mask = root.querySelector('[data-mask]');
  requestAnimationFrame(() => mask.classList.add('is-open'));

  let closing = false;
  const cleanup = () => {
    document.removeEventListener('keydown', onKey);
    // 若已有新的弹窗接管了 modal-root，则不要清空它
    if (!root.contains(mask)) return;
    root.innerHTML = '';
    document.body.classList.remove('modal-open');
  };
  const close = () => {
    if (closing) return;
    closing = true;
    if (reduceMotion()) return cleanup();
    mask.classList.add('is-closing');
    setTimeout(cleanup, 200);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  // 右上角 X 与 footer 的「取消」都用 data-close，必须全部绑定
  root.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  mask.addEventListener('mousedown', (e) => {
    if (e.target === e.currentTarget) close();
  });
  // 打开后把焦点交给第一个可输入元素，键盘操作更顺手
  setTimeout(() => {
    const field = root.querySelector('.modal-body input:not([disabled]), .modal-body textarea, .modal-body select');
    if (field) field.focus({ preventScroll: true });
  }, 90);
  return { root, close };
}

function confirmDialog({ title, text, confirmText = '确定', danger = false }) {
  return new Promise((resolve) => {
    const m = openModal({
      title,
      body: `<p class="confirm-text">${esc(text)}</p>`,
      footer: `<button class="btn ghost" data-no>取消</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(confirmText)}</button>`,
    });
    m.root.querySelector('[data-no]').addEventListener('click', () => {
      m.close();
      resolve(false);
    });
    m.root.querySelector('[data-yes]').addEventListener('click', () => {
      m.close();
      resolve(true);
    });
  });
}

/* ------------------------------- 启动 ------------------------------- */

/* 加载屏：启动与登录后各用一次，把「等网络」从每次切页前移到这一次 */
const bootEl = document.getElementById('boot');
const bootBar = bootEl?.querySelector('.boot-bar > i');
const bootStatus = bootEl?.querySelector('.boot-status');

const BOOT_LABELS = [
  ['/api/site', '读取站点设置…'],
  ['/api/me', '确认身份…'],
  ['/api/books', '整理书架…'],
  ['/api/messages', '收取站内信…'],
  ['/api/my/books', '汇总我的贡献…'],
  ['/api/my/borrows', '核对借阅记录…'],
  ['/api/admin/overview', '统计运行状态…'],
  ['/api/admin/books', '同步图书台账…'],
  ['/api/admin/borrows', '同步借阅台账…'],
  ['/api/admin/users', '加载读者名册…'],
  ['/api/admin/logs', '读取操作日志…'],
];

function bootLabel(path) {
  const hit = BOOT_LABELS.find(([prefix]) => path.startsWith(prefix));
  return hit ? hit[1] : '准备页面…';
}

function showBoot(text = '连接书舍…') {
  if (!bootEl) return;
  bootEl.style.display = '';
  bootEl.classList.remove('is-done');
  if (bootBar) bootBar.style.width = '6%';
  if (bootStatus) bootStatus.textContent = text;
}

function paintBoot(done, total, path) {
  if (!bootEl) return;
  const pct = total ? Math.round((done / total) * 100) : 100;
  if (bootBar) bootBar.style.width = `${6 + (pct / 100) * 94}%`;
  if (bootStatus) bootStatus.textContent = done >= total ? '就绪' : bootLabel(path);
}

function hideBoot() {
  if (!bootEl) return;
  if (bootBar) bootBar.style.width = '100%';
  if (bootStatus) bootStatus.textContent = '就绪';
  bootEl.classList.add('is-done');
  setTimeout(() => {
    bootEl.style.display = 'none';
  }, 460);
}

// 启动失败时：能拿到历史配置就先让它进站；完全拿不到才显示可重试的错误页
function recoverBoot(error) {
  const snap = readSiteSnapshot();
  if (snap) {
    applyWarmData(snap, null);
    applyTheme();
    window.addEventListener('hashchange', navigate);
    render().catch(() => {});
    hideBoot();
    toast('站点配置读取较慢，已用上次缓存进入', 'error');
    return true;
  }
  showBootError(error);
  return false;
}

function showBootError(error) {
  const status = error?.status;
  const retryable = error?.network || !status || status >= 500;
  const message = error?.network
    ? '网络连接失败，请检查网络后重试'
    : status === 403
    ? '访问被浏览器的安全校验拦截，请刷新页面或更换网络后重试'
    : status === 429
    ? '请求过于频繁，请稍等片刻再试'
    : status >= 500
    ? `站点服务暂时不可用（${status}），正在重试`
    : error?.message || '暂时无法读取站点配置';
  app.innerHTML = `<div class="notice-page"><div class="notice-card">
    <h1>暂时连不上书舍</h1>
    <p>${esc(message)}</p>
    <p class="muted">${retryable ? '正在自动为你重试…' : '请稍后再试'}</p>
    <button class="btn primary" id="boot-retry" style="margin-top:16px">重新连接</button>
  </div></div>`;
  applyTheme();
  hideBoot();

  document.getElementById('boot-retry')?.addEventListener('click', () => {
    sessionStorage.removeItem('bf-auto-retry');
    location.reload();
  });

  // 自动重试最多两次，避免在持续故障时无限刷新
  const tries = Number(sessionStorage.getItem('bf-auto-retry') || 0);
  if (retryable && tries < 2) {
    sessionStorage.setItem('bf-auto-retry', String(tries + 1));
    setTimeout(() => location.reload(), 2600);
  }
}

async function boot() {
  applyTheme();
  showBoot('连接书舍…');
  document.addEventListener('click', async (event) => {
    if (!event.target.closest('#notice-logout')) return;
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  });
  // 快捷键：T 切换深浅色（不在输入框内时生效）
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 't' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (!themeAllowed() || !state.site) return;
    toggleTheme();
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!localStorage.getItem(THEME_KEY) && state.site) applyTheme();
  });
  try {
    // 先预热：站点配置、身份、各页面数据全部并行拉取，进度条按完成数推进。
    // 12 秒兜底：网络太差时不把用户永远卡在加载屏，先放行，缺的数据由页面自己补。
    if (bootStatus) bootStatus.textContent = '连接书舍…';
    await Promise.race([
      warmCache({ onProgress: paintBoot }),
      new Promise((resolve) =>
        setTimeout(() => {
          if (bootStatus && !bootEl.classList.contains('is-done')) bootStatus.textContent = '网络较慢，先进入…';
          resolve(null);
        }, 12000)
      ),
    ]);
  } catch (error) {
    bootStatus.textContent = '连接失败';
    recoverBoot(error);
    return;
  }
  if (!state.site) {
    try {
      await refreshSite();
    } catch (error) {
      bootStatus.textContent = '连接失败';
      recoverBoot(error);
      return;
    }
  }
  // 正常进站：清掉自动重试计数
  sessionStorage.removeItem('bf-auto-retry');
  applyBranding();
  applyTheme();
  window.addEventListener('hashchange', navigate);
  await render();
  hideBoot();
}

boot();
