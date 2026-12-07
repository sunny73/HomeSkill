'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');
const { ensureDir } = require('./state');

const HOME_URL = 'https://mp.toutiao.com';
const PUBLISH_URL = 'https://mp.toutiao.com/profile_v4/graphic/publish';
const DEFAULT_CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function baseDir() {
  return path.join(os.homedir(), '.workbuddy', 'toutiao-publisher');
}

function resolveChrome(explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    DEFAULT_CHROME,
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (_) { /* ignore */ }
  }
  throw new Error('找不到 Chrome/Edge 可执行文件，请用 --chrome 指定路径');
}

async function launch(opts) {
  const profile = opts.profile || path.join(baseDir(), 'browser-profile');
  ensureDir(profile);
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: resolveChrome(opts.chrome),
    headless: Boolean(opts.headless),
    viewport: { width: 1440, height: 900 },
    args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
    timeout: 30000
  });
  return context;
}

async function hasSessionCookie(context) {
  try {
    const cookies = await context.cookies(['https://mp.toutiao.com', 'https://www.toutiao.com']);
    return cookies.some(c => ['sid_tt', 'sessionid', 'session_id', 'uid_tt', 'sid_guard'].includes(c.name) && c.value);
  } catch (_) {
    return false;
  }
}

async function loginState(page) {
  const url = page.url();
  const session = await hasSessionCookie(page.context());
  if (/(login|passport|sso|auth)/i.test(url)) {
    if (session) return { loggedIn: true, reason: '已在登录页但发现会话 Cookie，尝试继续' };
    return { loggedIn: false, reason: `跳转到登录页 ${url}` };
  }
  const userLink = await page.locator('a[href*="toutiao.com/c/user"]').count().catch(() => 0);
  if (userLink > 0 || session) return { loggedIn: true, reason: '发现用户主页链接或会话 Cookie' };
  const text = await page.evaluate(() => (document.body.innerText || '').slice(0, 2500)).catch(() => '');
  if (/扫码登录|手机号登录|登录\/注册/.test(text) && !/退出登录/.test(text)) {
    return { loggedIn: false, reason: '页面出现登录框' };
  }
  return { loggedIn: true, reason: '未发现登录页特征（若后续操作失败请重新 --init）' };
}

async function waitForLogin(page, seconds, log) {
  const deadline = Date.now() + seconds * 1000;
  let last = 0;
  while (Date.now() < deadline) {
    const s = await loginState(page);
    if (s.loggedIn) return s;
    if (Date.now() - last > 15000) {
      log('  等待登录中…请在浏览器窗口完成登录/验证');
      last = Date.now();
    }
    await page.waitForTimeout(2000);
  }
  return { loggedIn: false, reason: `等待 ${seconds}s 超时` };
}

async function closeMask(page) {
  const mask = page.locator('.byte-drawer-mask');
  if (await mask.count() > 0) {
    await page.keyboard.press('Escape').catch(() => {});
    await mask.first().click({ force: true, timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
}

async function fillTitle(page, title) {
  const selectors = [
    'textarea[placeholder*="请输入文章标题"]',
    'textarea[placeholder*="标题"]',
    'input[placeholder*="标题"]'
  ];
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if (await loc.count() > 0) {
      await loc.fill(title, { timeout: 8000 });
      await page.waitForTimeout(300);
      const value = await loc.inputValue().catch(() => '');
      if (value === title) return { ok: true, selector: sel };
    }
  }
  return { ok: false, reason: '找不到标题输入框' };
}

async function fillContent(page, article) {
  const editor = page.locator('.ProseMirror').first();
  if (await editor.count() === 0) return { ok: false, reason: '找不到 .ProseMirror 正文编辑器' };
  const injected = await page.evaluate((html) => {
    const el = document.querySelector('.ProseMirror');
    if (!el) return 0;
    el.innerHTML = html;
    ['input', 'change', 'selectionchange'].forEach(type => el.dispatchEvent(new Event(type, { bubbles: true })));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: el.innerText }));
    return (el.innerText || '').length;
  }, article.html);
  await page.waitForTimeout(700);
  let len = await editor.evaluate(el => (el.innerText || '').length);
  if (len < 20) {
    // React 状态未同步的兜底：真实键盘输入纯文本
    await editor.click({ force: true });
    await page.keyboard.insertText(article.plain);
    await page.waitForTimeout(500);
    len = await editor.evaluate(el => (el.innerText || '').length);
    return { ok: len >= 20, len, fallback: true, injected };
  }
  return { ok: true, len, injected };
}

async function uploadCover(page, coverPath, log) {
  try {
    const add = page.locator('div.article-cover-add').first();
    if (await add.count() === 0) return { ok: false, reason: '找不到封面区域（可能改版）' };
    await add.click({ force: true, timeout: 8000 });
    await page.waitForTimeout(1200);

    const local = page.locator('div.btn-upload-handle.upload-handler').first();
    if (await local.count() > 0) await local.click({ force: true, timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(800);

    let fileInput = page.locator('.btn-upload-handle.upload-handler input[type="file"]').first();
    if (await fileInput.count() === 0) {
      fileInput = page.locator('input[type="file"][accept*="image"]').first();
    }
    if (await fileInput.count() === 0) return { ok: false, reason: '找不到封面文件输入框' };
    await fileInput.setInputFiles(coverPath, { timeout: 10000 });
    await page.waitForTimeout(2500);

    const confirm = page.locator('button[data-e2e="imageUploadConfirm-btn"]').first();
    if (await confirm.count() > 0) await confirm.click({ force: true, timeout: 5000 });
    else {
      const clicked = await clickByText(page, ['确定', '确认', '使用图片'], ['button', '[role="button"]']);
      if (!clicked) return { ok: false, reason: '找不到封面上传确认按钮' };
    }
    await page.waitForTimeout(2500);
    log('  封面已上传');
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: String(e.message || e).slice(0, 200) };
  }
}

async function clickByText(page, texts, selectors) {
  return page.evaluate(({ texts, selectors }) => {
    const nodes = Array.from(document.querySelectorAll(selectors.join(',')));
    for (const text of texts) {
      for (const el of nodes) {
        const t = (el.innerText || el.textContent || '').trim();
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0) continue;
        if (t === text || t.includes(text)) {
          if (el.disabled) continue;
          el.click();
          return { text, tag: el.tagName, cls: String(el.className || '').slice(0, 120), fullText: t };
        }
      }
    }
    return null;
  }, { texts, selectors });
}

async function declareAi(page, enabled, log) {
  if (!enabled) return { skipped: true };
  const clicked = await clickByText(page, ['引用 AI', '引用AI', 'AI 生成', 'AI生成', '生成合成'],
    ['[role="checkbox"]', '[role="radio"]', 'label', 'span', 'button']);
  log(clicked ? `  AI 声明已勾选：${clicked.text}` : '  未找到 AI 声明选项，请在后台手动勾选');
  return { clicked };
}

const DRAFT_LIST_URL = 'https://mp.toutiao.com/profile_v4/manage/draft?from=creation';

async function draftListContains(context, title) {
  const page = await context.newPage();
  try {
    await page.goto(DRAFT_LIST_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
    const text = await page.evaluate(() => document.body.innerText || '').catch(() => '');
    return text.includes(title);
  } catch (_) {
    return false;
  } finally {
    await page.close().catch(() => {});
  }
}

async function saveDraft(page, article, log) {
  // 头条 2026-12 实测该版没有「存草稿」按钮，正文编辑后自动保存；
  // 以草稿箱列表页出现该标题为唯一可靠成功标志（页面 toast 可能误报「保存失败」）。
  for (const waitMs of [15000, 25000, 30000]) {
    await page.waitForTimeout(waitMs);
    if (await draftListContains(page.context(), article.title)) {
      log('  草稿箱已确认该标题（自动保存生效）');
      return { ok: true, signal: 'draft-list', url: page.url() };
    }
  }
  const body = await page.evaluate(() => document.body.innerText || '').catch(() => '');
  return {
    ok: false,
    uncertain: true,
    reason: /保存失败/.test(body)
      ? '页面提示「保存失败」，草稿箱也没找到该标题（检查标题字数、封面、作品声明）'
      : '等待 70s 后草稿箱仍未出现该标题，请人工确认',
    url: page.url(),
    bodyTail: body.slice(-300)
  };
}

async function screenshot(page, dir, name) {
  try {
    ensureDir(dir);
    const file = path.join(dir, `${name}-${Date.now()}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  } catch (_) { return null; }
}

async function diagnose(context, outFile) {
  const page = await context.newPage();
  await page.goto(PUBLISH_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(8000);
  const data = await page.evaluate(() => {
    const desc = (el) => ({
      tag: el.tagName,
      text: (el.innerText || el.textContent || '').trim().slice(0, 80),
      cls: String(el.className || '').slice(0, 160),
      placeholder: el.getAttribute('placeholder') || '',
      dataE2e: el.getAttribute('data-e2e') || '',
      role: el.getAttribute('role') || '',
      visible: el.getBoundingClientRect().width > 0
    });
    return {
      url: location.href,
      title: document.title,
      inputs: Array.from(document.querySelectorAll('input, textarea')).map(desc),
      editors: Array.from(document.querySelectorAll('[contenteditable="true"], .ProseMirror')).map(desc),
      buttons: Array.from(document.querySelectorAll('button, [role="button"]')).map(desc),
      fileInputs: Array.from(document.querySelectorAll('input[type="file"]')).map(desc),
      bodyHead: (document.body.innerText || '').slice(0, 1200)
    };
  });
  ensureDir(path.dirname(outFile));
  fs.writeFileSync(outFile, JSON.stringify(data, null, 2), 'utf8');
  await page.close();
  return { data, outFile };
}

async function publishOne(context, article, opts, log) {
  const page = await context.newPage();
  const shotDir = opts.shotDir || path.join(baseDir(), 'screenshots');
  try {
    log(`→ 打开发文页：${article.title}`);
    if (article.titleTruncated) log(`  ⚠ 原标题 ${Array.from(article.titleRaw).length} 字，已截断到 30 字以内`);
    await page.goto(PUBLISH_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3500);
    const state = await loginState(page);
    if (!state.loggedIn) {
      await screenshot(page, shotDir, 'login-required');
      return { ok: false, reason: `未登录：${state.reason}`, fatal: true };
    }
    await closeMask(page);

    await page.waitForSelector('textarea, .ProseMirror', { timeout: 30000 });
    const titleRes = await fillTitle(page, article.title);
    if (!titleRes.ok) throw new Error(titleRes.reason);
    log('  标题已填入');

    const contentRes = await fillContent(page, article);
    if (!contentRes.ok) throw new Error(`正文注入失败：${contentRes.reason}`);
    log(`  正文已注入（${contentRes.len} 字${contentRes.fallback ? '，使用纯文本兜底' : ''}）`);

    if (article.cover) {
      const coverRes = await uploadCover(page, article.cover, log);
      if (!coverRes.ok) log(`  ⚠ 封面未自动设置：${coverRes.reason}（可先存草稿后手动补）`);
    } else if (article.coverMissing) {
      log(`  ⚠ frontmatter 中封面文件不存在：${article.coverMissing}`);
    }

    await declareAi(page, opts.declareAi || article.declareAi, log);

    const result = await saveDraft(page, article, log);
    if (!result.ok) {
      const shot = await screenshot(page, shotDir, `draft-uncertain-${article.hash}`);
      if (shot) log(`  失败截图：${shot}`);
    }
    return result;
  } catch (e) {
    const shot = await screenshot(page, shotDir, `error-${article.hash}`);
    if (shot) log(`  错误截图：${shot}`);
    return { ok: false, reason: String(e.message || e).slice(0, 300) };
  } finally {
    await page.close().catch(() => {});
  }
}

async function loginWithEnv(page, opts, log) {
  const username = process.env.TOUTIAO_USERNAME || process.env.TOUTIAO_ACCOUNT || process.env.TOUTIAO_PHONE;
  const password = process.env.TOUTIAO_PASSWORD;
  if (!username || !password) {
    throw new Error('缺少环境变量 TOUTIAO_USERNAME / TOUTIAO_PASSWORD（不会打印变量值）');
  }
  log('已从环境变量读取账号与密码（不写入文件、不打印日志）');

  const shotDir = opts.shotDir || path.join(baseDir(), 'screenshots');
  try {
    await page.goto(HOME_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3000);
    if ((await loginState(page)).loggedIn) return { ok: true, reason: '已有登录态' };

    // 切到「密码登录」
    await page.getByText('密码登录', { exact: true }).first().click({ force: true, timeout: 10000 });
    await page.waitForTimeout(1500);

    const accountSel = 'input[placeholder="手机号/邮箱"]';
    const passwordSel = 'input[type="password"], input[placeholder="密码"]';
    await page.locator(accountSel).first().fill(username, { timeout: 10000 });
    await page.locator(passwordSel).first().fill(password, { timeout: 10000 });
    log('账号与密码已填入');

    // 勾选用户协议
    await page.evaluate(() => {
      const el = document.querySelector('span.web-login-confirm-info__checkbox[role="checkbox"]');
      if (el && el.getAttribute('aria-checked') !== 'true') el.click();
    });

    // 点「登录」
    const submitted = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b =>
        (b.innerText || '').trim() === '登录' && b.getBoundingClientRect().width > 0 && !b.disabled
      );
      if (!btn) return false;
      btn.click();
      return true;
    });
    if (!submitted) throw new Error('找不到「登录」按钮');
    log('已提交登录表单');

    await page.waitForTimeout(4000);
    const body = await page.evaluate(() => document.body.innerText || '').catch(() => '');
    if (/滑块|拖动|安全验证|短信验证码|图形验证码/.test(body)) {
      const shot = await screenshot(page, shotDir, 'login-challenge');
      log('⚠ 出现验证码/安全验证，需要人工处理（请勿用 --headless）');
      if (shot) log(`  验证截图：${shot}`);
    }
    const res = await waitForLogin(page, opts.wait || 180, log);
    if (!res.loggedIn) {
      const shot = await screenshot(page, shotDir, 'login-env-failed');
      if (shot) log(`  失败截图：${shot}`);
      return { ok: false, reason: res.reason };
    }
    log('环境变量登录成功，会话已保存');
    return { ok: true, reason: res.reason };
  } catch (e) {
    const shot = await screenshot(page, shotDir, 'login-env-error');
    if (shot) log(`  错误截图：${shot}`);
    return { ok: false, reason: String(e.message || e).slice(0, 300) };
  }
}

module.exports = {
  HOME_URL, PUBLISH_URL, baseDir,
  launch, loginState, waitForLogin, screenshot, loginWithEnv,
  diagnose, publishOne
};
