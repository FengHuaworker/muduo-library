// 《中国图书馆分类法》（中图法）22 个基本大类。
// 这是国内图书馆通用的 A-Z 字母分类体系：五大部类之下设 22 个基本大类，
// 每个大类用一个大写拉丁字母标识，字母 L、M、W 在该体系中未使用。
export const DEFAULT_CATEGORIES = [
  { code: 'A', name: '马克思主义、列宁主义、毛泽东思想、邓小平理论', desc: '经典作家的著作、生平传记及其研究。', enabled: true },
  { code: 'B', name: '哲学、宗教', desc: '哲学理论、各国哲学、逻辑学、伦理学、美学、心理学与宗教。', enabled: true },
  { code: 'C', name: '社会科学总论', desc: '社会科学理论与方法、统计学、社会学、人口学、管理学。', enabled: true },
  { code: 'D', name: '政治、法律', desc: '政治理论、国际关系、中国共产党与各国政治、法律。', enabled: true },
  { code: 'E', name: '军事', desc: '军事理论、军事史、战略战术、兵器与军队建设。', enabled: true },
  { code: 'F', name: '经济', desc: '经济学、世界经济、农业与工业经济、财政金融、贸易。', enabled: true },
  { code: 'G', name: '文化、科学、教育、体育', desc: '文化事业、新闻出版、图书馆学、教育、体育。', enabled: true },
  { code: 'H', name: '语言、文字', desc: '语言学、汉语、各语种学习与字典、词典。', enabled: true },
  { code: 'I', name: '文学', desc: '文学理论、中国文学、各国文学、小说散文诗歌。', enabled: true },
  { code: 'J', name: '艺术', desc: '艺术理论、绘画、书法、音乐、舞蹈、戏剧、影视。', enabled: true },
  { code: 'K', name: '历史、地理', desc: '史学理论、中国史、世界史、人物传记、地理游记。', enabled: true },
  { code: 'N', name: '自然科学总论', desc: '自然科学理论与方法、科技史、科学普及读物。', enabled: true },
  { code: 'O', name: '数理科学和化学', desc: '数学、力学、物理学、化学、晶体学。', enabled: true },
  { code: 'P', name: '天文学、地球科学', desc: '天文学、测绘学、地球物理、地质、气象、海洋。', enabled: true },
  { code: 'Q', name: '生物科学', desc: '普通生物学、细胞学、遗传学、生理学、植物学、动物学。', enabled: true },
  { code: 'R', name: '医药、卫生', desc: '预防医学、基础医学、临床医学、中医、药学。', enabled: true },
  { code: 'S', name: '农业科学', desc: '农业基础科学、农艺学、园艺、林业、畜牧、水产。', enabled: true },
  { code: 'T', name: '工业技术', desc: '一般工业技术、矿业、冶金、机械、电子、计算机、建筑。', enabled: true },
  { code: 'U', name: '交通运输', desc: '综合运输、铁路、公路、水路、航空运输。', enabled: true },
  { code: 'V', name: '航空、航天', desc: '航空、航天技术与飞行器、宇航医学。', enabled: true },
  { code: 'X', name: '环境科学、安全科学', desc: '环境科学理论、灾害防治、环境监测与保护、安全科学。', enabled: true },
  { code: 'Z', name: '综合性图书', desc: '丛书、百科全书、类书、年鉴、辞典、目录索引。', enabled: true },
];

export const DEFAULT_SETTINGS = {
  'site.name': '木铎书舍',
  'site.tagline': '让每一本书，遇见下一位读者',
  'site.icon': '📚',
  'site.accent': '#2f5d50',
  'site.footer': '木铎书舍 · 社区图书流转平台',
  'site.noticeTitle': '借阅须知',
  'site.noticeText': '每人每次最多借 3 册，借期 30 天；到期前请在「我的借阅」提交归还申请。',
  'site.showQuota': '1',
  'site.allowUserMessage': '1',
  'site.darkMode': '1',
  'site.maintenance': '0',
  'site.maintenanceText': '站点正在维护，请稍后访问。',
  'reg.open': '1',
  'reg.closedNote': '本站已关闭注册，如需账号请联系管理员开通。',
  'quota.enabled': '1',
  'quota.total': '100000',
  'quota.used': '0',
  'quota.threshold': '5',
  'quota.warningText': '站点操作额度已使用 {percent}%，为保护站点资源，普通用户的注册、贡献、借阅与归还操作已暂时停止，管理员不受影响。',
  'quota.exhaustedTitle': '站点额度已用尽',
  'quota.exhaustedText': '本站本计费周期的操作额度已耗尽，暂时停止对外服务。管理员可在「管理后台 · 额度与注册」调整额度后恢复。',
  'borrow.maxCopies': '3',
  'borrow.days': '30',
  'contribute.autoApprove': '0',
  'remind.enabled': '1',
  'remind.days': '3',
  'remind.title': '借阅即将到期',
  'remind.overdueTitle': '借阅已逾期',
  'categories': JSON.stringify(DEFAULT_CATEGORIES),
};

export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    last_login_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    title_key TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Z',
    summary TEXT NOT NULL DEFAULT '',
    holder_id INTEGER,
    holder_name TEXT NOT NULL,
    total_copies INTEGER NOT NULL DEFAULT 1,
    available_copies INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    review_note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS borrows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT NOT NULL DEFAULT '',
    review_note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    due_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id INTEGER,
    from_name TEXT NOT NULL DEFAULT '系统',
    to_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'system',
    read_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  // 到期提醒去重：同一笔借阅的同一类提醒（due / overdue）只发一次
  `CREATE TABLE IF NOT EXISTS reminders (
    borrow_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (borrow_id, kind)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_books_status ON books(status)`,
  `CREATE INDEX IF NOT EXISTS idx_books_titlekey ON books(title_key)`,
  `CREATE INDEX IF NOT EXISTS idx_books_holder ON books(holder_id)`,
  `CREATE INDEX IF NOT EXISTS idx_borrows_user ON borrows(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_borrows_status ON borrows(status)`,
  `CREATE INDEX IF NOT EXISTS idx_msg_to ON messages(to_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
];
