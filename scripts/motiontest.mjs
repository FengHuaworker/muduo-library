// 动效层自检：验证氛围层、书架、木铎、转场、主题圆形揭示、3D 卡片与控制台报错
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_USER = process.env.ADMIN_USER || 'worker';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const OUT = path.resolve('screenshots/motion');
fs.mkdirSync(OUT, { recursive: true });
const problems = [];
const results = [];

function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + extra}`);
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function watch(page, tag) {
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`[${tag}] console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await watch(page, 'motion');

  /* ---------- 登录页 ---------- */
  await page.goto(`${BASE}/#/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth-form');
  await page.waitForTimeout(1400);

  check('氛围层已挂载', (await page.locator('.m-ambient').count()) === 1);
  check('纸纹层已挂载', (await page.locator('.m-grain').count()) === 1);
  check('书架已重建', (await page.locator('.art-books .m-spine').count()) === 12);
  check('木铎已挂载', (await page.locator('.m-bell').count()) === 1);
  check('引文逐字拆分', (await page.locator('.art-quote .m-ch').count()) > 8);
  await page.screenshot({ path: path.join(OUT, 'm01-login.png') });

  // 木铎摇响
  await page.fill('input[name=username]', ADMIN_USER);
  await page.fill('input[name=password]', ADMIN_PASS);
  await page.click('#auth-form button[type=submit]');
  await page.waitForTimeout(120);
  const ringing = await page.locator('.m-bell.is-ringing').count();
  check('提交时木铎摇响', ringing === 1, `count=${ringing}`);

  /* ---------- 借阅页 ---------- */
  await page.waitForSelector('.hero', { timeout: 20000 });
  await page.waitForTimeout(1200);
  check('导航下划线已挂载', (await page.locator('.m-nav-ind.is-on').count()) === 1);
  // 入场结束后会摘掉 m-reveal（避免残留的 transition-delay 影响滚动），
  // 这里只检查「视口内没有卡在隐藏状态的元素」：首屏外的元素要滚动才揭示，属正常
  const stuck = await page.evaluate(() => {
    const vh = window.innerHeight;
    return Array.from(document.querySelectorAll('.page *')).filter((el) => {
      if (getComputedStyle(el).opacity !== '0') return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < vh && r.height > 0;
    }).length;
  });
  check('视口内无卡住的隐藏元素', stuck === 0, `stuck=${stuck}`);
  const vtSupported = await page.evaluate(() => typeof document.startViewTransition === 'function');
  check('浏览器支持 View Transitions', vtSupported);
  await page.screenshot({ path: path.join(OUT, 'm02-browse.png'), fullPage: true });

  // 3D 卡片
  const card = page.locator('.book[data-id]').first();
  if ((await card.count()) > 0) {
    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.25);
    await page.waitForTimeout(160);
    const vars = await card.evaluate((el) => ({
      rx: el.style.getPropertyValue('--rx'),
      ry: el.style.getPropertyValue('--ry'),
      tilting: el.classList.contains('is-tilting'),
    }));
    check('卡片 3D 倾斜生效', vars.tilting && vars.rx !== '' && vars.ry !== '', JSON.stringify(vars));
    await page.screenshot({ path: path.join(OUT, 'm03-card-tilt.png') });
    await page.mouse.move(5, 5);
  } else {
    console.log('⚠ 书库为空，跳过 3D 卡片检查');
  }

  // 涟漪
  const chip = page.locator('#cat-chips .chip').nth(1);
  if ((await chip.count()) > 0) {
    await chip.click();
    await page.waitForTimeout(60);
    check('点击涟漪生成', (await page.locator('.m-ripple').count()) > 0);
    await page.waitForTimeout(700);
  }

  // 磁吸按钮
  const btn = page.locator('#contribute-btn');
  if ((await btn.count()) > 0) {
    const b = await btn.boundingBox();
    await page.mouse.move(b.x + b.width * 0.85, b.y + b.height * 0.8);
    await page.waitForTimeout(120);
    const mag = await btn.evaluate((el) => el.style.getPropertyValue('--bx'));
    check('磁吸按钮偏移生效', mag !== '' && mag !== '0px', `bx=${mag}`);
    await page.mouse.move(5, 5);
  }

  /* ---------- 详情页共享元素 ---------- */
  await page.goto(`${BASE}/#/browse`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const hasBooks = await page
    .waitForSelector('.book[data-id]', { timeout: 12000 })
    .then(() => true)
    .catch(() => false);
  if (!hasBooks) {
    console.log('⚠ 书库为空，跳过详情页转场与 3D 卡片检查');
  } else {
    const first = page.locator('.book[data-id]').first();
    await first.click();
    await page.waitForSelector('.detail-cover', { timeout: 20000 });
    await page.waitForTimeout(900);
    check('详情页渲染成功', (await page.locator('.detail-title').count()) === 1);
    const leftover = await page.evaluate(
      () => Array.from(document.querySelectorAll('.cover')).filter((c) => c.style.viewTransitionName).length
    );
    check('转场后封面命名已清理', leftover === 0, `leftover=${leftover}`);
    await page.screenshot({ path: path.join(OUT, 'm04-detail.png'), fullPage: true });
  }

  /* ---------- 主题圆形揭示 ---------- */
  await page.goto(`${BASE}/#/browse`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.hero');
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.locator('[data-theme-toggle]').first().click();
  await page.waitForTimeout(900);
  const after = await page.evaluate(() => document.documentElement.dataset.theme);
  check('主题切换生效', before !== after, `${before} -> ${after}`);
  const cls = await page.evaluate(() => document.documentElement.className);
  check('主题转场类已清理', !cls.includes('m-theme-vt'), cls);
  await page.screenshot({ path: path.join(OUT, 'm05-dark.png'), fullPage: true });

  /* ---------- 减弱动效 ---------- */
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p2 = await ctx2.newPage();
  await watch(p2, 'reduce');
  await p2.goto(`${BASE}/#/login`, { waitUntil: 'domcontentloaded' });
  await p2.waitForSelector('#auth-form');
  await p2.waitForTimeout(600);
  check('减弱动效下不挂氛围层', (await p2.locator('.m-ambient').count()) === 0);
  check('减弱动效下不挂纸纹层', (await p2.locator('.m-grain').count()) === 0);
  const quoteVisible = await p2.evaluate(() => {
    const el = document.querySelector('.art-quote');
    return el ? getComputedStyle(el).opacity : '0';
  });
  check('减弱动效下引文可见', quoteVisible === '1', quoteVisible);
  await p2.screenshot({ path: path.join(OUT, 'm06-reduced.png') });
  await ctx2.close();

  /* ---------- 移动端 ---------- */
  const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p3 = await ctx3.newPage();
  await watch(p3, 'mobile');
  await p3.goto(`${BASE}/#/login`, { waitUntil: 'domcontentloaded' });
  await p3.waitForSelector('#auth-form');
  await p3.waitForTimeout(800);
  const overflow = await p3.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('移动端无横向溢出', overflow <= 1, `overflow=${overflow}`);
  await p3.screenshot({ path: path.join(OUT, 'm07-mobile-login.png'), fullPage: true });
  await ctx3.close();

  await ctx.close();
} catch (error) {
  problems.push(`脚本异常: ${error.message}`);
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n动效自检：${results.length - failed.length}/${results.length} 通过`);
if (problems.length) {
  console.log('控制台问题：');
  problems.forEach((p) => console.log('  - ' + p));
} else {
  console.log('控制台无报错');
}
process.exit(failed.length || problems.length ? 1 : 0);
