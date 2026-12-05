const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_USER = process.env.ADMIN_USER || 'worker';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
let pass = 0;
let fail = 0;

function check(name, ok, extra = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name} ${extra}`);
  }
}

async function login(username, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return { cookie, status: res.status };
}

async function call(cookie, path, { method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

const admin = await login(ADMIN_USER, ADMIN_PASS);
const suwan = await login('suwan', 'book123456');
const anon = { cookie: '' };

console.log('\n[1] 认证与权限');
check('管理员登录成功', admin.status === 200);
check('普通读者登录成功', suwan.status === 200);
const wrong = await login('suwan', 'wrong-password');
check('错误密码被拒绝', wrong.status === 401);
const forbidden = await call(suwan.cookie, '/api/admin/books');
check('普通读者访问管理接口返回 403', forbidden.status === 403, `got ${forbidden.status}`);
const noAuth = await call(anon.cookie, '/api/borrows', { method: 'POST', body: { bookId: 1 } });
check('未登录借阅返回 401', noAuth.status === 401, `got ${noAuth.status}`);

console.log('\n[2] 同名图书自动合并');
const before = await call(suwan.cookie, '/api/my/books');
const target = before.data.list.find((b) => b.title === '边城');
check('存在示例书目《边城》', !!target);
const merged = await call(suwan.cookie, '/api/books', {
  method: 'POST',
  body: { title: '边城', author: '沈从文', category: 'I', copies: 1, holderName: 'suwan', summary: '同名合并测试' },
});
check('再次贡献返回 merged=true', merged.data.merged === true, JSON.stringify(merged.data));
const after = await call(suwan.cookie, '/api/my/books');
const mergedBook = after.data.list.filter((b) => b.title === '边城');
check('书目未新增副本行', mergedBook.length === 1, `rows=${mergedBook.length}`);
check('册数累加为 3', mergedBook[0]?.total_copies === 3, `total=${mergedBook[0]?.total_copies}`);

console.log('\n[3] 注册开关');
const closeRes = await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'reg.open': '0' } });
check('关闭注册设置成功', closeRes.status === 200);
const regBlocked = await call(anon.cookie, '/api/auth/register', {
  method: 'POST',
  body: { username: 'testuser001', password: 'book123456' },
});
check('关闭后注册被拒绝', regBlocked.status === 403 && regBlocked.data.code === 'REG_CLOSED', `${regBlocked.status}`);
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'reg.open': '1' } });
const regBack = await call(anon.cookie, '/api/auth/register', {
  method: 'POST',
  body: { username: 'testuser001', password: 'book123456' },
});
check('重新开启后可注册', regBack.status === 200, `${regBack.status}`);

console.log('\n[4] 贡献免审批开关');
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'contribute.autoApprove': '1' } });
const auto = await call(suwan.cookie, '/api/books', {
  method: 'POST',
  body: { title: '免审批测试书', author: '测试', category: 'Z', copies: 1, holderName: 'suwan' },
});
check('开启后贡献直接上架', auto.data.status === 'approved', JSON.stringify(auto.data));
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'contribute.autoApprove': '0' } });
const pending = await call(suwan.cookie, '/api/books', {
  method: 'POST',
  body: { title: '待审批测试书', author: '测试', category: 'Z', copies: 1, holderName: 'suwan' },
});
check('关闭后贡献进入待审核', pending.data.status === 'pending', JSON.stringify(pending.data));

console.log('\n[5] 额度阈值与耗尽');
let site = await call(admin.cookie, '/api/site');
const used = site.data.quota.used;
const total = Math.max(used * 4, used + 4);
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'quota.total': total, 'quota.threshold': '5' } });
site = await call(admin.cookie, '/api/site');
check('用量越过 5% 阈值后进入限流', site.data.quota.restricted === true, JSON.stringify(site.data.quota));
const blocked = await call(suwan.cookie, '/api/borrows', { method: 'POST', body: { bookId: target.id, quantity: 1 } });
check('限流时借阅返回 429', blocked.status === 429 && blocked.data.code === 'QUOTA_RESTRICTED', `${blocked.status}`);
const adminStillWorks = await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'quota.threshold': '5' } });
check('限流时管理员仍可操作', adminStillWorks.status === 200, `${adminStillWorks.status}`);

site = await call(admin.cookie, '/api/site');
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'quota.total': site.data.quota.used } });
site = await call(admin.cookie, '/api/site');
check('额度耗尽状态为 exhausted', site.data.quota.exhausted === true, JSON.stringify(site.data.quota));
const exhausted = await call(suwan.cookie, '/api/borrows', { method: 'POST', body: { bookId: target.id, quantity: 1 } });
check('耗尽后借阅返回 503', exhausted.status === 503 && exhausted.data.code === 'QUOTA_EXHAUSTED', `${exhausted.status}`);
const exhaustedReg = await call(anon.cookie, '/api/auth/register', {
  method: 'POST',
  body: { username: 'testuser002', password: 'book123456' },
});
check('耗尽后注册被拒绝', exhaustedReg.status === 503, `${exhaustedReg.status}`);

console.log('\n[6] 借阅与归还流程');
await call(admin.cookie, '/api/admin/quota/reset', { method: 'POST' });
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'quota.total': '100000', 'quota.threshold': '5' } });
const myBooks = await call(suwan.cookie, '/api/my/books');
const borrowTarget = (await call(suwan.cookie, '/api/books?q=乡土中国')).data.list[0];
const created = await call(suwan.cookie, '/api/borrows', { method: 'POST', body: { bookId: borrowTarget.id, quantity: 1, note: '接口测试' } });
check('提交借阅申请成功', created.status === 200 && created.data.status === 'pending', JSON.stringify(created.data));
const dup = await call(suwan.cookie, '/api/borrows', { method: 'POST', body: { bookId: borrowTarget.id, quantity: 1 } });
check('重复申请被拒绝', dup.status === 400, `${dup.status}`);
const list = await call(admin.cookie, '/api/admin/borrows?status=pending');
const pendingRow = list.data.list.find((b) => b.id === created.data.id);
check('管理员能看到待审申请', !!pendingRow);
const approved = await call(admin.cookie, `/api/admin/borrows/${created.data.id}/review`, { method: 'POST', body: { approve: true, days: 30 } });
check('审批通过成功', approved.status === 200);
const stock = (await call(suwan.cookie, '/api/books?q=乡土中国')).data.list[0];
check('审批后库存扣减', stock.available_copies === borrowTarget.available_copies - 1, `${borrowTarget.available_copies} -> ${stock.available_copies}`);
const ret = await call(suwan.cookie, `/api/borrows/${created.data.id}/return`, { method: 'POST' });
check('读者提交归还申请', ret.status === 200);
const adminReturn = await call(admin.cookie, `/api/admin/borrows/${created.data.id}/return`, { method: 'POST' });
check('管理员确认归还', adminReturn.status === 200);
const stock2 = (await call(suwan.cookie, '/api/books?q=乡土中国')).data.list[0];
check('归还后库存恢复', stock2.available_copies === borrowTarget.available_copies, `${stock2.available_copies}`);

console.log('\n[7] 详情页与到期提醒');
const detail = await call(suwan.cookie, `/api/books/${borrowTarget.id}`);
check(
  '详情接口返回同书目与同类推荐',
  detail.status === 200 && Array.isArray(detail.data.related) && Array.isArray(detail.data.sameCategory)
);
const d2 = await call(suwan.cookie, '/api/borrows', { method: 'POST', body: { bookId: borrowTarget.id, quantity: 1 } });
await call(admin.cookie, `/api/admin/borrows/${d2.data.id}/review`, { method: 'POST', body: { approve: true, days: 1 } });
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'remind.days': '3' } });
const run1 = await call(admin.cookie, '/api/admin/reminders/run', { method: 'POST' });
check('到期提醒可手动触发并发送', run1.status === 200 && run1.data.sent >= 1, JSON.stringify(run1.data));
const run2 = await call(admin.cookie, '/api/admin/reminders/run', { method: 'POST' });
check('同一笔借阅不会重复提醒', run2.data.sent === 0, `${run2.data.sent}`);
const inbox = await call(suwan.cookie, '/api/messages');
check('读者收到到期提醒站内信', (inbox.data.list || []).some((m) => String(m.title).includes('到期')));
await call(suwan.cookie, `/api/borrows/${d2.data.id}/return`, { method: 'POST' });
await call(admin.cookie, `/api/admin/borrows/${d2.data.id}/return`, { method: 'POST' });

await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'site.darkMode': '0' } });
let siteDark = await call(admin.cookie, '/api/site');
check('深色模式可被管理员关闭', siteDark.data.site.darkMode === false);
await call(admin.cookie, '/api/admin/settings', { method: 'PUT', body: { 'site.darkMode': '1' } });
siteDark = await call(admin.cookie, '/api/site');
check('深色模式可重新开启', siteDark.data.site.darkMode === true);

console.log('\n[8] 管理员自保护');
const selfDelete = await call(admin.cookie, '/api/admin/users/1', { method: 'DELETE' });
check('不能删除当前登录管理员', selfDelete.status === 400, `${selfDelete.status}`);
const selfDemote = await call(admin.cookie, '/api/admin/users/1', { method: 'PATCH', body: { role: 'user' } });
check('不能降级当前登录管理员', selfDemote.status === 400, `${selfDemote.status}`);

console.log('\n[9] 清理测试数据');
const allBooks = await call(admin.cookie, '/api/admin/books?status=all&q=测试书');
for (const b of allBooks.data.list || []) {
  await call(admin.cookie, `/api/admin/books/${b.id}`, { method: 'DELETE' });
}
const users = await call(admin.cookie, '/api/admin/users?q=testuser');
for (const u of users.data.list || []) {
  await call(admin.cookie, `/api/admin/users/${u.id}`, { method: 'DELETE' });
}
// 还原《边城》册数
const bc = (await call(admin.cookie, '/api/admin/books?status=all&q=边城')).data.list[0];
if (bc) await call(admin.cookie, `/api/admin/books/${bc.id}`, { method: 'PATCH', body: { copies: 2 } });
await call(admin.cookie, '/api/admin/quota/reset', { method: 'POST' });
console.log('  已清理');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
