#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { prepareArticle, parseFrontmatter } = require('./lib/markdown');
const state = require('./lib/state');
const browser = require('./lib/browser');

function parseArgs(argv) {
  const opts = {
    files: [], dir: null, limit: 1, dryRun: false, force: false,
    init: false, diagnose: false, headless: false, declareAi: false, loginWithEnv: false,
    chrome: null, profile: null, stateFile: null, wait: 300
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--file') opts.files.push(next());
    else if (a === '--dir') opts.dir = next();
    else if (a === '--limit') opts.limit = Math.max(1, parseInt(next(), 10) || 1);
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--init') opts.init = true;
    else if (a === '--login-with-env' || a === '--login-env') opts.loginWithEnv = true;
    else if (a === '--diagnose') opts.diagnose = true;
    else if (a === '--headless') opts.headless = true;
    else if (a === '--declare-ai') opts.declareAi = true;
    else if (a === '--chrome') opts.chrome = next();
    else if (a === '--profile') opts.profile = next();
    else if (a === '--state') opts.stateFile = next();
    else if (a === '--wait') opts.wait = Math.max(30, parseInt(next(), 10) || 300);
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!a.startsWith('--')) opts.files.push(a);
    else throw new Error(`未知参数：${a}`);
  }
  return opts;
}

const usage = `
用法：
  node publish.js --init                         扫码登录头条号（默认等 5 分钟）
  node publish.js --login-with-env               从 TOUTIAO_USERNAME / TOUTIAO_PASSWORD 自动登录
  node publish.js --diagnose                     导出当前发文页元素清单（改版后修选择器用）
  node publish.js --dir "D:/.../技术类" --limit 3 --dry-run    预览将要发布的文章
  node publish.js --dir "D:/.../技术类" --limit 3              真实保存草稿
  node publish.js --file "D:/.../某篇.md"                      只处理单篇

参数：
  --force        忽略已发布记录，重新处理
  --wait 900     登录等待秒数（默认 300；环境变量登录建议 180）
  --declare-ai   尝试勾选「引用 AI / AI 生成」声明（找不到会提示手动勾选）
  --headless     无头模式（仅建议已登录成功后使用）
  --chrome       指定 Chrome/Edge 路径
  --profile      指定浏览器配置目录（默认 ~/.workbuddy/toutiao-publisher/browser-profile）
  --state        指定发布记录 JSON（默认 ~/.workbuddy/toutiao-publisher/published.json）

说明：本工具只保存到头条号草稿箱，不会点击「发布」。
`;

function collectMarkdown(dir) {
  const out = [];
  if (!dir) return out;
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        if (/^(attachments|\.obsidian|\.git|node_modules|templates?|archive)$/i.test(name)) continue;
        walk(p);
      } else if (/\.md$/i.test(name) && !name.startsWith('_')) {
        const meta = parseFrontmatter(fs.readFileSync(p, 'utf8')).meta;
        if (meta.published === true || meta.status === 'published') continue;
        out.push(p);
      }
    }
  };
  walk(path.resolve(dir));
  return out.sort();
}

function logLine(msg) {
  const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  console.log(`[${t}] ${msg}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.init && !opts.loginWithEnv && !opts.diagnose && !opts.dryRun && !opts.files.length && !opts.dir)) {
    console.log(usage);
    return;
  }
  if (opts.publish) throw new Error('不支持直接发布，请到头条号草稿箱手动点「发布」');

  const stateFile = opts.stateFile || path.join(browser.baseDir(), 'published.json');
  state.ensureDir(path.dirname(stateFile));

  let context;
  try {
    if (opts.loginWithEnv) {
      context = await browser.launch(opts);
      const loginPage = await context.newPage();
      const res = await browser.loginWithEnv(loginPage, {
        ...opts,
        wait: opts.wait === 300 ? 180 : opts.wait,
        shotDir: path.join(browser.baseDir(), 'screenshots')
      }, logLine);
      await loginPage.close().catch(() => {});
      if (!res.ok) throw new Error(`环境变量登录失败：${res.reason}`);
      if (!opts.files.length && !opts.dir) return;
    }

    if (opts.init && !opts.loginWithEnv) {
      context = await browser.launch(opts);
      const page = await context.newPage();
      await page.goto(browser.HOME_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(3000);
      logLine(`当前页面：${page.url()}`);
      const shot = await browser.screenshot(page, path.join(browser.baseDir(), 'screenshots'), 'init-start');
      if (shot) logLine(`登录窗口截图：${shot}（可据此确认窗口是否正常显示）`);
      const now = await browser.loginState(page);
      if (now.loggedIn) {
        logLine(`登录态已就绪（${now.reason}）。配置目录：${opts.profile || path.join(browser.baseDir(), 'browser-profile')}`);
      } else {
        logLine(`请在打开的浏览器窗口扫码登录，最长等待 ${Math.round(opts.wait / 60)} 分钟…`);
        const res = await browser.waitForLogin(page, opts.wait, logLine);
        if (!res.loggedIn) {
          const failShot = await browser.screenshot(page, path.join(browser.baseDir(), 'screenshots'), 'init-timeout');
          if (failShot) logLine(`超时截图：${failShot}`);
          throw new Error(`登录失败：${res.reason}`);
        }
        logLine('登录成功，会话已保存到浏览器配置目录，后续无需重复登录。');
      }
      return;
    }

    if (opts.diagnose) {
      context = await browser.launch(opts);
      const out = path.join(browser.baseDir(), 'diagnose.json');
      const { data, outFile } = await browser.diagnose(context, out);
      logLine(`页面：${data.url} 标题：${data.title}`);
      logLine(`标题框候选 ${data.inputs.length} 个 / 按钮 ${data.buttons.length} 个 / 编辑器 ${data.editors.length} 个`);
      logLine(`元素清单已写入：${outFile}`);
      return;
    }

    const files = [...opts.files.map(p => path.resolve(p)), ...collectMarkdown(opts.dir)]
      .filter((p, i, arr) => arr.indexOf(p) === i)
      .filter(p => fs.existsSync(p));
    if (!files.length) throw new Error('没有找到待处理的 Markdown 文件');

    const records = state.load(stateFile);
    let articles = files.map(prepareArticle);
    if (!opts.force) {
      const pending = articles.filter(a => !state.isPublished(records, a));
      if (pending.length !== articles.length) {
        logLine(`跳过 ${articles.length - pending.length} 篇已入库文章（加 --force 可强制重跑）`);
        articles = pending;
      }
    }
    articles = articles.slice(0, opts.limit);
    if (!articles.length) {
      logLine('没有需要处理的文章。');
      return;
    }

    if (opts.dryRun) {
      logLine(`DRY RUN：${articles.length} 篇`);
      for (const a of articles) {
        console.log('\n' + '-'.repeat(60));
        console.log(`标题：${a.title}`);
        console.log(`字数：${a.plain.length}  封面：${a.cover || (a.coverMissing ? `缺失 ${a.coverMissing}` : '未设置')}  标签：${a.tags.join('/') || '无'}`);
        console.log(`摘要：${a.digest}`);
        console.log(`正文预览：${a.plain.slice(0, 120).replace(/\n/g, ' ')}…`);
        console.log(`hash：${a.hash}`);
      }
      console.log('-'.repeat(60) + '\n');
      return;
    }

    if (opts.files.length === 0 && opts.dir && articles.length > 1) {
      logLine('提醒：连续发文间隔 3～8 秒，避免短时间高密度发文；每天全体裁不超过 50 篇。');
    }

    if (!context) context = await browser.launch(opts);
    if (!opts.loginWithEnv) {
      const loginPage = await context.newPage();
      await loginPage.goto(browser.HOME_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await loginPage.waitForTimeout(2500);
      await loginPage.close();
    }

    let ok = 0, fail = 0, uncertain = 0;
    for (const article of articles) {
      const result = await browser.publishOne(context, article, {
        ...opts,
        shotDir: path.join(browser.baseDir(), 'screenshots')
      }, logLine);
      if (result.ok) {
        ok++;
        state.mark(stateFile, article, 'draft', { signal: result.signal, url: result.url });
        logLine(`✓ 已存草稿：${article.title}`);
      } else if (result.uncertain) {
        uncertain++;
        state.mark(stateFile, article, 'uncertain', { reason: result.reason });
        logLine(`? 状态不确定：${article.title} — ${result.reason}`);
      } else {
        fail++;
        logLine(`✗ 失败：${article.title} — ${result.reason}`);
        if (result.fatal) break;
      }
      if (articles.indexOf(article) < articles.length - 1) {
        const wait = 3000 + Math.floor(Math.random() * 5000);
        await new Promise(r => setTimeout(r, wait));
      }
    }
    logLine(`汇总：成功 ${ok} / 不确定 ${uncertain} / 失败 ${fail}。记录文件：${stateFile}`);
    if (uncertain || fail) process.exitCode = 1;
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

main().catch(e => {
  console.error(`[错误] ${e.message || e}`);
  process.exitCode = 1;
});
