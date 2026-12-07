# HomeSkill

我的个人技能集（Home Skills）—— 收集在 WorkBuddy / 类 Agent 环境中可复用的 skill。

## 已收录

| 技能 | 说明 |
| --- | --- |
| [wechat-publish-api](wechat-publish-api/SKILL.md) | 把文章发布到微信公众号草稿：Markdown / Obsidian → 微信内联样式 HTML → 上传封面与正文配图 → 建草稿并校验配图存活 |
| [toutiao-publisher](toutiao-publisher/SKILL.md) | 把本地 Markdown 填入今日头条号后台并存草稿：Playwright + 本机 Chrome 持久化登录态，只存草稿不发布；含标题截断、自动保存验收、改版诊断 |

## 目录结构

每个子目录是一个独立 skill，包含：

- `SKILL.md`：技能说明、触发场景、API 流程与常见坑
- `scripts/`：可复用脚本（按文件顶部常量配置路径后直接运行）

## 用法

- 在 WorkBuddy 中直接触发对应 skill；
- 想本地复用脚本时，复制 `scripts/*.py` 到本地，按顶部常量改好路径 / 环境变量后运行即可。

## 维护

本仓库是技能归档。WorkBuddy 实际加载的 skill 仍在 `~/.workbuddy/skills/`；修改 skill 后记得同步到此处并提交。
