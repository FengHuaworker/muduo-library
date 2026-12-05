/* ==========================================================================
   木铎书舍 · 动效层（motion.js）
   纯表现层：不参与任何业务逻辑，全部通过事件委托与 paint 后的钩子工作。
   对外只暴露三个入口：Motion.transition / Motion.theme / Motion.afterPaint。
   ========================================================================== */

(() => {
  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduce = () => mqReduce.matches;
  const fine = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ------------------------------ 一次性氛围层 ------------------------------ */

  function mountAmbient() {
    if (reduce() || $('.m-ambient')) return;
    const ambient = document.createElement('div');
    ambient.className = 'm-ambient';
    ambient.setAttribute('aria-hidden', 'true');
    ambient.innerHTML = '<i></i><i></i><i></i>';
    const grain = document.createElement('div');
    grain.className = 'm-grain';
    grain.setAttribute('aria-hidden', 'true');
    document.body.prepend(grain, ambient);
  }

  /* ------------------------------ 顶栏滚动态 ------------------------------ */

  function syncTopbar() {
    const bar = $('.topbar');
    if (bar) bar.classList.toggle('is-scrolled', window.scrollY > 6);
  }
  window.addEventListener('scroll', syncTopbar, { passive: true });

  /* ------------------------------ 导航下划线 ------------------------------ */

  function mountNavIndicator() {
    const nav = $('.topbar .nav');
    if (!nav) return;
    let ind = $('.m-nav-ind', nav);
    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'm-nav-ind';
      ind.setAttribute('aria-hidden', 'true');
      nav.appendChild(ind);
    }
    const place = (el) => {
      if (!el) return ind.classList.remove('is-on');
      ind.style.width = `${el.offsetWidth - 26}px`;
      ind.style.transform = `translateX(${el.offsetLeft + 13}px)`;
      ind.classList.add('is-on');
    };
    const active = () => $('.nav-link.is-active', nav);
    place(active());
    if (nav.dataset.mNav === '1') return;
    nav.dataset.mNav = '1';
    nav.addEventListener('pointerover', (e) => {
      const link = e.target.closest('.nav-link');
      if (link) place(link);
    });
    nav.addEventListener('pointerleave', () => place(active()));
  }

  /* ------------------------------ 涟漪 ------------------------------ */

  const RIPPLE_HOST =
    '.btn, .chip, .nav-link, .tab-btn, .side-link, .icon-btn, .user-chip, .seg-btn';

  document.addEventListener('pointerdown', (e) => {
    if (reduce()) return;
    const host = e.target.closest(RIPPLE_HOST);
    if (!host || host.disabled) return;
    const rect = host.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.2;
    const ripple = document.createElement('span');
    ripple.className = 'm-ripple';
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left}px`;
    ripple.style.top = `${e.clientY - rect.top}px`;
    host.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    setTimeout(() => ripple.remove(), 900);
  });

  /* ------------------------------ 卡片 3D + 聚光 ------------------------------ */

  // getBoundingClientRect 会强制回流，指针每动一下都算一次会明显掉帧。
  // 这里按「元素 + 滚动位置」缓存，滚动或尺寸变化后自动失效。
  const rectCache = new WeakMap();
  let cacheScrollX = -1;
  let cacheScrollY = -1;
  let cacheW = 0;
  let cacheH = 0;

  function rectOf(el) {
    if (cacheScrollX !== window.scrollX || cacheScrollY !== window.scrollY) {
      rectCache.delete(el);
      cacheScrollX = window.scrollX;
      cacheScrollY = window.scrollY;
    }
    if (cacheW !== window.innerWidth || cacheH !== window.innerHeight) {
      rectCache.delete(el);
      cacheW = window.innerWidth;
      cacheH = window.innerHeight;
    }
    let rect = rectCache.get(el);
    if (!rect) {
      rect = el.getBoundingClientRect();
      rectCache.set(el, rect);
    }
    return rect;
  }

  let tiltTarget = null;
  let pointerTarget = null;
  let pointerX = 0;
  let pointerY = 0;
  let pointerType = 'mouse';

  function flushPointer() {
    pointerRaf = 0;
    const e = { x: pointerX, y: pointerY, type: pointerType };
    if (reduce() || !fine()) return;

    // 磁吸按钮
    const btn = pointerTarget?.closest?.('.btn.primary');
    if (btn) {
      const r = rectOf(btn);
      const dx = (e.x - (r.left + r.width / 2)) / (r.width / 2);
      const dy = (e.y - (r.top + r.height / 2)) / (r.height / 2);
      btn.style.setProperty('--bx', `${(dx * 6).toFixed(2)}px`);
      btn.style.setProperty('--by', `${(dy * 5).toFixed(2)}px`);
    }

    // 图书卡片 3D
    const card = pointerTarget?.closest?.('.book');
    if (card !== tiltTarget) {
      if (tiltTarget) releaseTilt(tiltTarget);
      tiltTarget = card;
      if (card) card.classList.add('is-tilting');
    }
    if (card) {
      const r = rectOf(card);
      const px = (e.x - r.left) / r.width;
      const py = (e.y - r.top) / r.height;
      card.style.setProperty('--rx', `${((0.5 - py) * 13).toFixed(2)}deg`);
      card.style.setProperty('--ry', `${((px - 0.5) * 16).toFixed(2)}deg`);
      card.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    }
  }

  let pointerRaf = 0;

  document.addEventListener(
    'pointermove',
    (e) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      pointerType = e.pointerType;
      pointerTarget = e.target;
      if (!pointerRaf) pointerRaf = requestAnimationFrame(flushPointer);

      // 面板聚光：只写 CSS 变量，读缓存矩形
      const panel = e.target.closest?.('.panel');
      if (panel) {
        const r = rectOf(panel);
        panel.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(0)}px`);
        panel.style.setProperty('--my', `${(e.clientY - r.top).toFixed(0)}px`);
      }
    },
    { passive: true }
  );

  function releaseTilt(card) {
    card.classList.remove('is-tilting');
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
  }

  document.addEventListener(
    'pointerout',
    (e) => {
      const btn = e.target.closest?.('.btn.primary');
      if (btn && !btn.contains(e.relatedTarget)) {
        btn.style.setProperty('--bx', '0px');
        btn.style.setProperty('--by', '0px');
      }
      const card = e.target.closest?.('.book');
      if (card && !card.contains(e.relatedTarget) && card === tiltTarget) {
        releaseTilt(card);
        tiltTarget = null;
      }
    },
    true
  );

  /* ------------------------------ 滚动揭示 ------------------------------ */

  let revealObserver = null;

  function ensureObserver() {
    if (revealObserver || !('IntersectionObserver' in window)) return revealObserver;
    revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target;
          el.classList.add('is-in');
          revealObserver.unobserve(el);
          // 入场结束后摘掉揭示类，避免残留的 transition-delay 与 transform 影响后续滚动
          el.addEventListener(
            'transitionend',
            () => {
              el.classList.remove('m-reveal');
              el.style.removeProperty('--rd');
            },
            { once: true }
          );
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.06 }
    );
    return revealObserver;
  }

  const REVEAL_SELECTOR = [
    '.page > .hero',
    '.page > .toolbar',
    '.page > .chip-row',
    '.page > .cat-note',
    '.page > .grid-foot',
    '.page .panel',
    '.page .stat-card',
    '.page .detail-block',
    '.page .admin-head',
    '.page .side',
    '.page .empty',
    '.notice-card',
  ].join(', ');

  function mountReveal(skipVisible = false) {
    if (reduce()) return;
    const io = ensureObserver();
    if (!io) return;
    let index = 0;
    $$(REVEAL_SELECTOR).forEach((el) => {
      if (el.dataset.mReveal === '1') return;
      el.dataset.mReveal = '1';
      const rect = el.getBoundingClientRect();
      const above = rect.top < window.innerHeight * 0.92;
      // 转场驱动的渲染：首屏不挂揭示（否则会和转场叠成两次淡入），
      // 交给转场结束后的 settleIn() 做统一落定；首屏之外仍按滚动揭示。
      if (above && skipVisible) return;
      el.style.setProperty('--rd', `${above ? Math.min(index++ * 55, 330) : 0}ms`);
      el.classList.add('m-reveal');
      io.observe(el);
    });
  }

  /* ------------------------------ 转场后落定 ------------------------------ */

  // 转场只负责「整页滑入」；这一步在转场结束后让内容块错峰浮现，
  // 形成「页面到位 → 内容落定」的两段节奏，而不是所有东西一起砸出来。
  function settleIn() {
    if (reduce()) return;
    const surface = $('#app > .page, #app > .login, #app > .notice-page');
    if (!surface) return;
    // 这里的 root 已经是 .page 本身，选择器不能再带 .page 前缀
    const items = $$(
      '.hero, .toolbar, .chip-row, .cat-note, .panel, .stat-card, .book, .detail-block, .notice-card, .msg-layout, .admin-head',
      surface
    );
    let i = 0;
    items.forEach((el) => {
      if (i >= 14) return;
      const rect = el.getBoundingClientRect();
      if (rect.top > window.innerHeight) return; // 屏幕外交给滚动揭示
      el.style.setProperty('--sd', `${Math.min(i++ * 22, 176)}ms`);
      el.classList.add('m-settle');
      el.addEventListener(
        'animationend',
        () => {
          el.classList.remove('m-settle');
          el.style.removeProperty('--sd');
        },
        { once: true }
      );
    });
  }

  /* ------------------------------ 登录页装饰 ------------------------------ */

  const SPINES = [
    { left: 3, w: 30, h: 132, c: '#c9a227', r: -3 },
    { left: 10.5, w: 24, h: 150, c: '#7d9478', r: 1.5 },
    { left: 17.5, w: 34, h: 168, c: '#e7dcc6', r: -1 },
    { left: 26, w: 26, h: 140, c: '#b4552d', r: 2 },
    { left: 32.5, w: 30, h: 160, c: '#3f7161', r: -2 },
    { left: 41, w: 22, h: 126, c: '#a8693f', r: 1 },
    { left: 47, w: 36, h: 172, c: '#d8c9a3', r: -1.5 },
    { left: 56, w: 28, h: 146, c: '#8c4a3f', r: 2.5 },
    { left: 63, w: 26, h: 156, c: '#5b7a8c', r: -2 },
    { left: 70, w: 32, h: 138, c: '#c9a227', r: 1.2 },
    { left: 78, w: 24, h: 164, c: '#6b4a2f', r: -1 },
    { left: 85, w: 30, h: 128, c: '#7d9478', r: 2 },
  ];

  const BELL_SVG = `
    <svg viewBox="0 0 78 104" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M39 2v14" stroke="rgba(246,241,227,.75)" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="39" cy="18" r="4.2" fill="rgba(246,241,227,.85)"/>
      <path d="M39 21c-13 0-20 11-20 26 0 14-4 21-9 27h58c-5-6-9-13-9-27 0-15-7-26-20-26Z"
            fill="rgba(246,241,227,.92)"/>
      <path d="M39 21c-13 0-20 11-20 26 0 14-4 21-9 27h12c4-8 6-17 6-28 0-12 4-20 11-25Z"
            fill="rgba(33,30,25,.14)"/>
      <path d="M14 74h50" stroke="rgba(33,30,25,.22)" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M39 34v26" stroke="rgba(47,93,80,.35)" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="39" cy="84" r="6" fill="rgba(201,162,39,.95)"/>
    </svg>`;

  function decorateLogin() {
    const art = $('.login-art');
    if (!art || art.dataset.mDecor === '1') return;
    art.dataset.mDecor = '1';

    if (!reduce()) {
      const ink = document.createElement('div');
      ink.className = 'm-ink';
      ink.setAttribute('aria-hidden', 'true');
      art.appendChild(ink);

      const sheets = document.createElement('div');
      sheets.className = 'm-sheets';
      sheets.setAttribute('aria-hidden', 'true');
      sheets.innerHTML = Array.from({ length: 9 })
        .map((_, i) => {
          const left = 6 + ((i * 11) % 88);
          const dur = 13 + ((i * 7) % 11);
          const delay = -((i * 3.7) % dur);
          const dx = i % 2 ? 60 : -60;
          const rot = i % 2 ? 240 : -200;
          return `<i style="left:${left}%;animation-duration:${dur}s;animation-delay:${delay}s;--dx:${dx}px;--rot:${rot}deg"></i>`;
        })
        .join('');
      art.appendChild(sheets);
    }

    // 木铎
    const bell = document.createElement('div');
    bell.className = 'm-bell';
    bell.setAttribute('aria-hidden', 'true');
    bell.innerHTML = `${BELL_SVG}<span class="m-bell-wave"></span><span class="m-bell-wave"></span>`;
    art.appendChild(bell);

    // 书架：替换原有 5 本书脊
    const shelf = $('.art-books', art);
    if (shelf) {
      shelf.innerHTML =
        `<span class="m-shelf"></span>` +
        SPINES.map(
          (s, i) =>
            `<span class="m-spine" style="left:${s.left}%;width:${s.w}px;height:${s.h}px;background-color:${s.c};--r:${s.r}deg;--d:${i}"></span>`
        ).join('');
    }

    // 引文逐字浮现
    const quote = $('.art-quote', art);
    if (quote && !reduce()) {
      const cite = $('cite', quote);
      const text = quote.textContent.replace(cite ? cite.textContent : '', '').trim();
      quote.textContent = '';
      [...text].forEach((ch, i) => {
        const span = document.createElement('span');
        span.className = 'm-ch';
        span.style.setProperty('--ci', i);
        span.textContent = ch === ' ' ? '\u00a0' : ch;
        quote.appendChild(span);
      });
      if (cite) quote.appendChild(cite);
    }
  }

  // 登录提交时摇响木铎
  document.addEventListener(
    'click',
    (e) => {
      if (!e.target.closest('#auth-form button[type=submit]')) return;
      const bell = $('.m-bell');
      if (!bell || reduce()) return;
      bell.classList.remove('is-ringing');
      void bell.offsetWidth;
      bell.classList.add('is-ringing');
    },
    true
  );

  /* ------------------------------ 封面共享元素 ------------------------------ */

  let armedCover = null;
  let armedId = '';

  function clearCoverNames() {
    $$('.cover').forEach((c) => {
      if (c.style.viewTransitionName) c.style.viewTransitionName = '';
    });
    armedCover = null;
  }

  document.addEventListener(
    'click',
    (e) => {
      const card = e.target.closest('.book[data-id]');
      if (!card || e.target.closest('[data-borrow]')) return;
      const cover = $('.cover', card);
      if (!cover) return;
      clearCoverNames();
      armedCover = cover;
      armedId = card.dataset.id;
      cover.style.viewTransitionName = 'bf-cover';
    },
    true
  );

  /* ------------------------------ 页面转场 ------------------------------ */

  let activeTransition = null;

  async function transition(run, dir = 'fade') {
    const supported = typeof document.startViewTransition === 'function';
    if (!supported || reduce() || document.body.classList.contains('modal-open')) return run();

    if (activeTransition) {
      try {
        activeTransition.skipTransition();
      } catch {
        /* 已结束 */
      }
    }

    const root = document.documentElement;
    const navCls = dir === 'fwd' ? 'm-nav-fwd' : dir === 'back' ? 'm-nav-back' : '';
    // 方向类必须在 startViewTransition 之前挂上，伪元素的动画样式是那时读的
    root.classList.add('m-vt');
    if (navCls) root.classList.add(navCls);
    let settled = false;
    let vt;
    let updateDone = null;
    try {
      // 明确告知渲染层「本次由转场驱动」：页面自身的淡入与卡片错峰要关掉，
      // 否则转场一次 + 入场一次，看起来就是切页动画播了两遍。
      updateDone = run({ transition: true });
      vt = document.startViewTransition(() => updateDone);
    } catch {
      root.classList.remove('m-vt');
      if (navCls) root.classList.remove(navCls);
      return run();
    }
    activeTransition = vt;

    // ready / updateCallbackDone 在转场被跳过时都会 reject，必须各自兜住，
    // 否则会成为未处理的 Promise 拒绝并在控制台报 "Transition was skipped"。
    vt.ready.catch(() => {});
    vt.updateCallbackDone.catch(() => {});

    // 慢网络保护：
    // 旧页面在转场期间是一张静态快照，数据迟迟不到就会一直冻着。
    // 但动画时长必须从「数据就绪」开始算——之前从转场开始就计时 600ms，
    // 线上一次接口往返就要 300ms，动画常播到一半被 skipTransition 掐掉，
    // 看起来就像「切页没动画」。
    let guard = 0;
    const hardStop = setTimeout(() => {
      if (settled) return;
      try {
        vt.skipTransition();
      } catch {
        /* 忽略 */
      }
    }, 2500);

    vt.updateCallbackDone
      .then(() => {
        // 页面已经画好，此时再给动画留足 900ms，保证滑入能完整播完
        guard = setTimeout(() => {
          if (settled) return;
          try {
            vt.skipTransition();
          } catch {
            /* 忽略 */
          }
        }, 900);
      })
      .catch(() => {});

    try {
      await vt.finished;
    } catch {
      /* 被跳过或中断时仍要保证业务渲染完成 */
    } finally {
      // skipTransition 时 finished 会提前 resolve，DOM 可能还没更新完；
      // 落定动画必须等页面的异步数据渲染结束，否则会漏掉列表项
      if (updateDone) await updateDone.catch(() => {});
      settled = true;
      clearTimeout(guard);
      clearTimeout(hardStop);
      root.classList.remove('m-vt');
      if (navCls) root.classList.remove(navCls);
      if (activeTransition === vt) activeTransition = null;
      clearCoverNames();
      settleIn();
    }
  }

  /* ------------------------------ 主题圆形揭示 ------------------------------ */

  async function theme(apply, origin) {
    const supported = typeof document.startViewTransition === 'function';
    if (!supported || reduce()) return apply();

    const root = document.documentElement;
    root.classList.add('m-theme-vt');
    let vt;
    try {
      vt = document.startViewTransition(() => {
        apply();
      });
    } catch {
      root.classList.remove('m-theme-vt');
      return apply();
    }

    try {
      await vt.ready;
      const rect = origin?.getBoundingClientRect?.();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const y = rect ? rect.top + rect.height / 2 : 0;
      const end = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`],
        },
        {
          duration: 620,
          easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
          pseudoElement: '::view-transition-new(root)',
        }
      );
      await vt.finished;
    } catch {
      /* 跳过时静默降级 */
    } finally {
      root.classList.remove('m-theme-vt');
    }
  }

  /* ------------------------------ paint 后钩子 ------------------------------ */

  function afterPaint(opts = {}) {
    mountAmbient();
    syncTopbar();
    mountNavIndicator();
    decorateLogin();
    // 转场驱动、或静默重画：首屏内容不该再走一次揭示淡入
    mountReveal(opts.skipVisible || document.documentElement.classList.contains('m-vt'));

    // 详情页封面接住共享元素
    const detailCover = $('.detail-cover .cover');
    if (detailCover && armedId) {
      clearCoverNames();
      detailCover.style.viewTransitionName = 'bf-cover';
    } else if (!detailCover) {
      clearCoverNames();
      armedId = '';
    }
  }

  window.Motion = { transition, theme, afterPaint };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAmbient, { once: true });
  } else {
    mountAmbient();
  }
})();
