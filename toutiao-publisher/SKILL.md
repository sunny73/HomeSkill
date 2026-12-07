---
name: toutiao-publisher
description: 把本地 Markdown 文章批量填入今日头条号后台并保存为草稿。当用户说「发头条」「发到今日头条」「头条草稿」「把 Obsidian 文章发头条」时使用。基于 Playwright + 本机 Chrome 的持久化登录配置，不依赖头条官方 API（个人号没有）。只保存到草稿箱，不点击发布。
agent_created: true
---

# 今日头条草稿自动填写（toutiao-publisher)

## 能做什么 / 不能做什么
- ✅ 扫描本地 Markdown 目录（含 frontmatter）→ 自动填入头条号图文发布页 → **保存草稿**
- ✅ 首次扫码登录一次，会话保存在独立浏览器配置里，后续免登录
- ✅ 支持封面本地图片上传、`declareAi` AI 声明勾选、失败截图、发布记录去重
- ❌ **没有官方发布 API**：头条号只给新闻媒体/国家机构开「内容源接入」，个人号只能走浏览器自动化
- ❌ **不会点「发布」**：草稿保存后由用户去后台审阅并点发布（避免不可逆误操作）
- ❌ 正文里的本地图片不上传，转为「【配图：xxx】」图注占位；只有 frontmatter 里的 `cover` 会作为封面上传

## 目录与状态（全部在本机）
- Skill 目录：`~/.workbuddy/skills/toutiao-publisher/`
- 浏览器配置：`~/.workbuddy/toutiao-publisher/browser-profile/`（含登录 Cookie，**不要提交到 git**）
- 发布记录：`~/.workbuddy/toutiao-publisher/published.json`
- 失败截图：`~/.workbuddy/toutiao-publisher/screenshots/`
- 页面元素诊断：`~/.workbuddy/toutiao-publisher/diagnose.json`
- 草稿箱列表：`https://mp.toutiao.com/profile_v4/manage/draft?from=creation`（验收以这里出现标题为准）

## 首次使用
```bash
cd ~/.workbuddy/skills/toutiao-publisher
node scripts/publish.js --init --wait 900
```
会打开一个 Chrome 窗口 → 扫码/手机号登录头条号 → 看到「登录成功」后会话即保存。`--wait` 是等待秒数，默认 300（5 分钟），登录慢可加大。

### 用环境变量自动登录（Cookie 过期时用）
先在本机设置（**不要把密码发到聊天里**）：
```bash
export TOUTIAO_USERNAME="你的手机号或邮箱"
export TOUTIAO_PASSWORD="你的密码"
```
然后：
```bash
node scripts/publish.js --login-with-env --wait 180
```
- 脚本读取 `TOUTIAO_USERNAME`（也兼容 `TOUTIAO_ACCOUNT` / `TOUTIAO_PHONE`）和 `TOUTIAO_PASSWORD`，点「密码登录」→ 填账号密码 → 勾选协议 → 提交。
- 密码只在运行时读取，**不写文件、不打印日志**。
- 遇到滑块/短信/图形验证码会截图并暂停，在浏览器窗口里手动过掉即可；**不要用 `--headless`**。
- 环境变量对同用户其他进程可见，安全性低于扫码会话；日常优先用扫码。

## 日常使用
```bash
# 1. 先 dry-run 看会处理哪些文章（不打开浏览器）
node scripts/publish.js --dir "D:/yingl/note2026_new/Outputs/04_各平台适配副本/今日头条" --limit 3 --dry-run

# 2. 确认无误后真实存草稿（默认非无头，便于观察）
node scripts/publish.js --dir "D:/yingl/note2026_new/Outputs/04_各平台适配副本/今日头条" --limit 3

# 单篇
node scripts/publish.js --file "D:/.../某篇.md"

# 强制重跑已入库文章
node scripts/publish.js --file "D:/.../某篇.md" --force

# AI 生成的文章：尝试勾选平台 AI 声明
node scripts/publish.js --dir "..." --declare-ai

# 头条改版、元素找不到时：导出当前页面元素清单
node scripts/publish.js --diagnose
```

## Markdown 约定（frontmatter 可选）
```markdown
---
title: 我的文章标题          # 不写则取第一个 # 标题，再退化为文件名
digest: 一句话摘要            # 不写则取第一段
cover: ./attachments/cover.png # 相对 md 文件所在目录
tags: [技术, AI]
declareAi: true               # 尝试勾选「引用 AI / AI 生成」声明
published: false              # 设为 true 或 status: published 会跳过
---

# 正文标题会被剔除（标题单独填到头条标题栏）

## 小节
正文段落……
```
- 标题硬上限 **30 字**，工具会自动截断并在日志提示；正文建议 300 字以上（太少头条可能不让存/发）。
- `attachments/`、`templates/`、`.obsidian/` 目录会被跳过；文件名以 `_` 开头的也会跳过。
- 表格会降级为「列 ｜ 列」段落，代码块保留为 `<pre>`，Obsidian `[[wiki链接]]` 转为纯文本。

## 页面选择器（来自实测项目，头条改版后需按 diagnose 结果更新）
- 发文页：`https://mp.toutiao.com/profile_v4/graphic/publish`
- 登录判断：`a[href*="toutiao.com/c/user"]` / URL 是否含 login|passport|sso|auth
- 标题：`textarea[placeholder*="请输入文章标题"]`
- 正文：`.ProseMirror`（innerHTML 注入 + input/change/compositionend 事件；失败时回退纯键盘输入）
- 封面：`.article-cover-add` → `.btn-upload-handle.upload-handler` → `input[type=file]` → `button[data-e2e='imageUploadConfirm-btn']`
- 保存草稿：**2026-12 实测该版没有「存草稿」按钮**，是自动保存；以侧边草稿列表出现该标题为成功标志，页面出现「保存失败」为失败。标题超过 30 字会被截断（头条硬限制，超限会保存失败）。
- 遮罩层：`.byte-drawer-mask`，按 ESC 关闭

## 验收与坑
- 日志出现 `✓ 已存草稿` 才算成功；出现 `? 状态不确定` 时**必须去草稿箱人工确认**，截图在 screenshots 目录。
- 页面底部 toast 偶尔显示「保存失败」但草稿其实已保存，所以验收只认草稿箱列表页是否出现该标题，不看 toast。
- 「点了保存却没反应」：多半是封面未设或作品声明未选；工具会提示封面问题，声明默认不动，请人工勾选。
- 标题输入框会被上传文件预填成文件名：`fillTitle` 会先清空再填，标题最终值有回读校验。
- 正文注入后回读 `innerText.length`，小于 20 字视为失败并回退到键盘输入纯文本。
- 记录按「文件路径 / hash / 标题」任一匹配去重；改了文章内容会生成新 hash，需 `--force` 才会重跑（默认仍按路径跳过）。
- 平台规则：每天全体裁发文上限 50 篇；同批重复内容属流量作弊；AI 生成内容必须声明；同一号发文之间工具随机间隔 3～8 秒。
- 出站网络与浏览器窗口由本机运行，不上传任何账号凭据；浏览器配置目录含 Cookie，**不要外传或提交**。

## 依赖
- Node.js 18+、`playwright-core`（已安装在本 skill 目录）
- 本机 Chrome（默认 `C:\Program Files\Google\Chrome\Application\chrome.exe`），可用 `--chrome` 指定，Edge 也可
