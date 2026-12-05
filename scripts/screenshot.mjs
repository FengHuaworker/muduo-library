import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_USER = process.env.ADMIN_USER || 'worker';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const OUT = path.resolve('screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const problems = [];

async function shot(page, name, { full = true } = {}) {
  await page.waitForTimeout(320);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: full });
  console.log(`✓ ${name}`);
}

async function nav(page, hash, selector) {
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'networkidle' });
  if (selector) await page.waitForSelector(selector, { timeout: 20000 });
  await page.waitForTimeout(280);
}

async function login(page, username, password) {
  await page.goto(`${BASE}/#/login`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#auth-form');
  await page.fill('input[name=username]', username);
  await page.fill('input[name=password]', password);
  await page.click('#auth-form button[type=submit]');
  await page.waitForSelector('.hero', { timeout: 20000 });
  await page.waitForTimeout(300);
}

async function watch(page, tag) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`[${tag}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`[${tag}] JS 异常: ${err.message}`));
}

try {
  /* ------------------- 0. 管理员登录并导入示例数据 ------------------- */
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  await watch(admin, 'admin');
  await login(admin, ADMIN_USER, ADMIN_PASS);
  await admin.evaluate(async () => {
    await fetch('/api/admin/demo', { method: 'POST' });
  });
  await admin.reload({ waitUntil: 'networkidle' });

  /* ------------------- 1. 登录页 / 注册页 ------------------- */
  const guestCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const guest = await guestCtx.newPage();
  await watch(guest, 'guest');
  await guest.goto(`${BASE}/#/login`, { waitUntil: 'networkidle' });
  await guest.waitForSelector('#auth-form');
  await shot(guest, '01-login');

  await guest.click('[data-mode=register]');
  await guest.waitForTimeout(320);
  await shot(guest, '02-login-register');

  await guest.fill('input[name=displayName]', '周予');
  await guest.fill('input[name=username]', 'zhouyu');
  await guest.fill('input[name=password]', 'book123456');
  await guest.click('#auth-form button[type=submit]');
  const registered = await guest
    .waitForSelector('.hero', { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (!registered) {
    // 重复跑脚本时账号已存在，直接登录
    await guest.click('[data-mode=login]');
    await guest.waitForTimeout(300);
    await guest.fill('input[name=username]', 'zhouyu');
    await guest.fill('input[name=password]', 'book123456');
    await guest.click('#auth-form button[type=submit]');
    await guest.waitForSelector('.hero', { timeout: 20000 });
  }
  await shot(guest, '03-browse-new-user');

  /* ------------------- 2. 读者视角 ------------------- */
  const readerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const reader = await readerCtx.newPage();
  await watch(reader, 'reader');
  await login(reader, 'suwan', 'book123456');
  await reader.waitForSelector('.book');
  await reader.waitForTimeout(3000);
  await shot(reader, '04-browse');

  await reader.click('.book');
  await reader.waitForSelector('.detail-page');
  await reader.waitForTimeout(700);
  await shot(reader, '04b-book-detail');
  await reader.click('.back-link');
  await reader.waitForSelector('.book');
  await reader.waitForTimeout(500);

  await reader.click('[data-cat="I"]');
  await reader.waitForTimeout(800);
  await shot(reader, '05-browse-filter-category');
  await reader.click('[data-cat=""]');
  await reader.waitForTimeout(700);

  await reader.fill('#book-search', '余华');
  await reader.waitForTimeout(900);
  await shot(reader, '06-browse-search');
  await reader.fill('#book-search', '');
  await reader.waitForTimeout(800);

  // 借阅一本读者当前没有在借/待审的书，避免重复申请导致弹窗保持打开
  const borrowable = await reader.evaluate(async () => {
    const res = await fetch('/api/my/borrows');
    const data = await res.json().catch(() => ({ list: [] }));
    const busy = new Set(
      (data.list || [])
        .filter((b) => ['pending', 'approved', 'return_pending'].includes(b.status))
        .map((b) => b.book_id)
    );
    const card = Array.from(document.querySelectorAll('.book[data-id]')).find(
      (el) => !busy.has(Number(el.dataset.id)) && el.querySelector('[data-borrow]:not([disabled])')
    );
    return card ? card.dataset.id : null;
  });
  if (borrowable) {
    await reader.click(`.book[data-id="${borrowable}"] [data-borrow]`);
    await reader.waitForSelector('.modal');
    await shot(reader, '07-borrow-modal', { full: false });
    await reader.click('#borrow-submit');
    await reader.waitForTimeout(1100);
    await shot(reader, '08-borrow-submitted');
    // 无论成功与否都确保弹窗已关闭，后续步骤才能继续
    const stillOpen = await reader.locator('.modal-mask').count();
    if (stillOpen) {
      await reader.keyboard.press('Escape');
      await reader.waitForTimeout(400);
    }
  } else {
    console.log('⚠ 没有可借的书，跳过借阅弹窗截图');
  }

  await reader.click('#contribute-btn');
  await reader.waitForSelector('#contribute-submit');
  // 贡献一本示例库中没有的书，保证「贡献审批」页有待审项（同名同持有人会被自动并入已有书目）
  await reader.fill('.modal input[name=title]', '围城');
  await reader.fill('.modal input[name=author]', '钱锺书');
  await reader.selectOption('#contribute-cat', 'I');
  await reader.fill('.modal input[name=copies]', '2');
  await reader.fill('.modal textarea[name=summary]', '方鸿渐与赵辛楣的旅途，幽默又清醒地写尽人生的围城。');
  await shot(reader, '09-contribute-modal', { full: false });
  await reader.click('#contribute-submit');
  await reader.waitForTimeout(1100);
  await shot(reader, '10-contribute-submitted');

  await nav(reader, '#/messages', '.msg-layout');
  await reader.waitForTimeout(3000);
  await shot(reader, '11-messages');

  await nav(reader, '#/console/mine', '.tabs');
  await shot(reader, '12-console-mine');
  await nav(reader, '#/console/borrows', '.table');
  await shot(reader, '13-console-borrows');

  /* ------------------- 3. 管理员后台各页 ------------------- */
  await nav(admin, '#/admin/overview', '.stat-grid');
  await shot(admin, '14-admin-overview');

  await nav(admin, '#/admin/books', '.table-wrap');
  await shot(admin, '15-admin-books');

  await nav(admin, '#/admin/reviews', '.review-grid, .empty');
  await shot(admin, '16-admin-reviews');

  await nav(admin, '#/admin/borrows', '.table-wrap, .empty');
  await shot(admin, '17-admin-borrows');

  await nav(admin, '#/admin/users', '.table-wrap');
  await shot(admin, '18-admin-users');
  await admin.click('#add-user');
  await admin.waitForSelector('#save-user');
  await shot(admin, '18b-admin-add-user', { full: false });
  await admin.click('[data-close]');
  await admin.waitForTimeout(300);

  await nav(admin, '#/admin/settings', '#settings-form');
  await shot(admin, '19-admin-settings');

  await nav(admin, '#/admin/quota', '#quota-form');
  await shot(admin, '20-admin-quota');

  await nav(admin, '#/admin/categories', '#cat-form');
  await shot(admin, '21-admin-categories');

  await nav(admin, '#/admin/logs', '.table-wrap, .empty');
  await shot(admin, '22-admin-logs');

  /* ------------------- 4. 审批链路 ------------------- */
  await nav(admin, '#/admin/borrows', '.table-wrap, .empty');
  // 重复跑脚本时上一轮的借阅可能已审批完，这里允许没有待审批项
  if (await admin.locator('[data-borrow-review]').count()) {
    await admin.click('[data-borrow-review]');
    await admin.waitForSelector('#review-borrow');
    await shot(admin, '23-approve-borrow-modal', { full: false });
    await admin.click('#review-borrow');
    await admin.waitForTimeout(1100);
  } else {
    console.log('⚠ 没有待审批借阅，跳过借阅审批操作');
  }

  await nav(admin, '#/admin/reviews', '.review-grid, .empty');
  // 重复跑脚本时上一轮的贡献可能已被审批，这里允许没有待审项
  if (await admin.locator('[data-review][data-approve="1"]').count()) {
    await admin.click('[data-review][data-approve="1"]');
    await admin.waitForSelector('[data-yes]');
    await admin.click('[data-yes]');
    await admin.waitForTimeout(1100);
  } else {
    console.log('⚠ 没有待审贡献，跳过审批操作');
  }
  await shot(admin, '24-admin-reviews-done');

  await nav(reader, '#/messages', '.msg-layout');
  await shot(reader, '25-messages-after-approval');

  await nav(reader, '#/console/borrows', '.table');
  await reader.waitForTimeout(3200);
  await shot(reader, '26-console-borrowing');

  await admin.evaluate(async () => {
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'remind.days': '30' }),
    });
  });
  await reader.reload({ waitUntil: 'networkidle' });
  await reader.waitForSelector('.table');
  await reader.waitForTimeout(700);
  await shot(reader, '26b-console-due');
  const remind = await admin.evaluate(async () => (await fetch('/api/admin/reminders/run', { method: 'POST' })).json());
  console.log('  到期提醒接口:', JSON.stringify(remind));
  await nav(reader, '#/messages', '.msg-layout');
  await reader.waitForTimeout(600);
  await shot(reader, '26c-message-reminder');
  await nav(reader, '#/console/borrows', '.table');
  await reader.waitForTimeout(500);
  await admin.evaluate(async () => {
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'remind.days': '3' }),
    });
  });

  // 重复跑脚本时可能已没有「借阅中」的书可归还，这里允许跳过
  if (await reader.locator('[data-return]').count()) {
    await reader.click('[data-return]');
    await reader.waitForSelector('[data-yes]');
    await shot(reader, '27-return-confirm', { full: false });
    await reader.click('[data-yes]');
    await reader.waitForTimeout(1000);
  } else {
    console.log('⚠ 没有可归还的借阅，跳过归还流程');
  }

  await nav(admin, '#/admin/borrows', '.table-wrap, .empty');
  await admin.click('[data-bstatus="return_pending"]').catch(() => {});
  await admin.waitForTimeout(700);
  await shot(admin, '28-admin-return-pending');
  if (await admin.locator('[data-confirm-return]').count()) {
    await admin.click('[data-confirm-return]');
    await admin.waitForSelector('[data-yes]');
    await admin.click('[data-yes]');
    await admin.waitForTimeout(1000);
  } else {
    console.log('⚠ 没有待确认归还，跳过');
  }

  /* ------------------- 5. 额度阈值 / 耗尽 / 注册关闭 ------------------- */
  const quota = await admin.evaluate(async () => (await (await fetch('/api/site')).json()).quota);
  const restrictedTotal = Math.max(quota.used * 8, quota.used + 2);
  await admin.evaluate(async (total) => {
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'quota.total': total, 'quota.threshold': '5' }),
    });
  }, restrictedTotal);

  await nav(reader, '#/browse', '.book');
  await shot(reader, '29-quota-restricted');
  await reader.click('.book:has-text("人类简史") [data-borrow]');
  await reader.waitForTimeout(700);
  await shot(reader, '30-quota-blocked', { full: false });

  const q2 = await admin.evaluate(async () => (await (await fetch('/api/site')).json()).quota);
  await admin.evaluate(async (used) => {
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'quota.total': Math.max(1, used) }),
    });
  }, q2.used);

  const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const anon = await anonCtx.newPage();
  await watch(anon, 'anon');
  await anon.goto(`${BASE}/#/login`, { waitUntil: 'networkidle' });
  await anon.waitForTimeout(900);
  await shot(anon, '31-quota-exhausted-notice');

  await reader.reload({ waitUntil: 'networkidle' });
  await reader.waitForTimeout(900);
  await shot(reader, '32-quota-exhausted-user');

  await admin.evaluate(async () => {
    await fetch('/api/admin/quota/reset', { method: 'POST' });
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'quota.total': '100000', 'quota.threshold': '5' }),
    });
  });

  await admin.evaluate(async () => {
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'reg.open': '0' }),
    });
  });
  const closedCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const closed = await closedCtx.newPage();
  await watch(closed, 'closed');
  await closed.goto(`${BASE}/#/login`, { waitUntil: 'networkidle' });
  await closed.waitForSelector('#auth-form');
  await shot(closed, '33-login-register-closed');
  await admin.evaluate(async () => {
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ 'reg.open': '1' }),
    });
  });

  /* ------------------- 5.5 深色模式 ------------------- */
  const darkCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await darkCtx.addInitScript(() => localStorage.setItem('bf-theme', 'dark'));
  const dark = await darkCtx.newPage();
  await watch(dark, 'dark');
  await dark.goto(`${BASE}/#/login`, { waitUntil: 'networkidle' });
  await dark.waitForSelector('#auth-form');
  await dark.waitForTimeout(600);
  await shot(dark, '37-dark-login');
  await login(dark, 'suwan', 'book123456');
  await dark.waitForSelector('.book');
  await dark.waitForTimeout(1200);
  await shot(dark, '38-dark-browse');
  await dark.click('.book');
  await dark.waitForSelector('.detail-page');
  await dark.waitForTimeout(700);
  await shot(dark, '39-dark-detail');
  await nav(dark, '#/console/borrows', '.table');
  await dark.waitForTimeout(600);
  await shot(dark, '40-dark-console');

  /* ------------------- 6. 移动端 ------------------- */
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const mobile = await mobileCtx.newPage();
  await watch(mobile, 'mobile');
  await mobile.goto(`${BASE}/#/login`, { waitUntil: 'networkidle' });
  await mobile.waitForSelector('#auth-form');
  await shot(mobile, '34-mobile-login');
  await mobile.fill('input[name=username]', 'suwan');
  await mobile.fill('input[name=password]', 'book123456');
  await mobile.click('#auth-form button[type=submit]');
  await mobile.waitForSelector('.book', { timeout: 20000 });
  await shot(mobile, '35-mobile-browse');
  await nav(mobile, '#/console/borrows', '.table');
  await shot(mobile, '36-mobile-console');
} catch (error) {
  console.error('SCREENSHOT FAILED:', error.message);
  process.exitCode = 1;
} finally {
  if (problems.length) {
    console.log('\n--- 浏览器错误 ---');
    [...new Set(problems)].forEach((p) => console.log(p));
  } else {
    console.log('\n浏览器控制台无错误');
  }
  await browser.close();
}
