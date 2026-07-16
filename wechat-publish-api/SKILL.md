---
name: wechat-publish-api
description: 通过微信公众号开放 API 把文章（封面+正文配图+排版）自动建成草稿。当用户要把文章/长文发到微信公众号、且提供了 AppID/AppSecret 或 access_token 时使用。覆盖 token、图片素材上传、正文占位符替换、draft/add 建草稿，以及 48001/IP白名单/item键名 等常见坑。注意：个人未认证订阅号通常没有 freepublish「发布」接口权限，流程以「API 建草稿 + 用户后台点发表」为稳定终点。
agent_created: true
---

# 微信公众号 API 建草稿（wechat-publish-api）

把一篇排版好的文章通过微信开放 API 自动建成公众号草稿。发布（粉丝可见但不推送）需 `freepublish/submit`，群发才推送；但**多数个人订阅号无发布接口权限**，所以脚本以「建好草稿」为成功终点，最后一步由用户去后台点「发表」。

## 前置条件
- 账号为**微信认证**的公众号（订阅号/服务号均可），否则接口无权限（报 48001）。
- 已知 **AppID + AppSecret**（或用户自取 `access_token`）。
- 公众号后台「基本配置 → IP白名单」已加入调用机器的**出口公网 IP**（否则 `40164 invalid ip`）。出口 IP 以微信报错返回值里的 `invalid ip x.x.x.x` 为准（脚本内 ipify 查到的不准）。

## 安全
- AppSecret 等同于账号密钥：**只走环境变量，禁止写入任何文件或记忆**，用完即弃。
- 优先让用户自己用 `cgi-bin/token` 取一个 2 小时有效的 `access_token` 给你，连 AppSecret 都不经手。

## 流程（Python 标准库即可，无需第三方包）
1. `GET cgi-bin/token?grant_type=client_credential&appid=&secret=` → `access_token`
2. `POST cgi-bin/material/add_material?access_token=&type=image`（**multipart/form-data**，字段名 `media`）→ 封面拿 `media_id`（作 `thumb_media_id`）；正文配图拿 `url`（塞进 content 的 `<img src>`）
3. 读正文 HTML（内联样式，微信 content **不支持 `<style>` 块**），把 `{{IMG1}}` 等占位符替换为上传得到的图片 `url`
4. `POST cgi-bin/draft/add?access_token=` body `{"articles":[{"title","author","digest","content","thumb_media_id","need_open_comment":0,"only_fans_can_comment":0}]}` → 返回 `media_id`（草稿）
5. （可选）`POST cgi-bin/freepublish/submit?access_token=` `{"media_id":...}`：成功返回 `publish_id`；**48001 即无权限，正常**，提示用户去草稿箱点「发表」。

## multipart 上传图片的关键写法（urllib 无现成 multipart，需手拼）
```
boundary = "----WxBoundary%d" % os.getpid()
body = b""
body += ("--%s\r\n" % boundary).encode()
body += b'Content-Disposition: form-data; name="media"; filename="x.png"\r\n'
body += b"Content-Type: image/png\r\n\r\n"
body += raw_bytes + b"\r\n"
body += ("--%s--\r\n" % boundary).encode()
req = urllib.request.Request(url, data=body, headers={"Content-Type":"multipart/form-data; boundary=%s"%boundary}, method="POST")
```

## 常见坑（已踩过，按坑的隐蔽程度排序）
- **🔴 头号坑·图片"不显示"的真凶＝占位符花括号数量不匹配**（2026-07-16 花了很久才定位）：
  - md2wx 用 f-string 写占位符 `f'src="{{IMG{k}}}"'` → 产物是**单**花括号 `{IMG1}`。
  - publish 若把替换误写成 `html.replace(f"{{{{IMG{idx}}}}}", url)`（四个 `{{`→**双**花括号 `{{IMG1}}`）就与 HTML 对不上，`.replace()` **静默失败**，草稿 content 里留下 `src="{IMG1}"` 非法值 → 微信清洗器把非法 src 整段删掉 → 正文图**全部 0 显示**。
  - **正确写法**：`html.replace(f"{{IMG{idx}}}", url)`（双 `{{`→单 `{`）。并加兜底：替换后 `re.findall(r'\{IMG\d+\}', html)` 若有残留立即 `sys.exit(1)`。
  - ⚠️ 别被表象带偏：曾误判为"微信删正文中间的图、只留末尾图"，其实和图片位置无关，就是花括号。
- **验收必须用 `draft/get` 回读**：建完草稿立刻 `draft/get` 数 `带src的<img>` 个数，应等于图片数；等于 0 基本就是上面的花括号坑或正文混入了非法 `<img>`。
- **`add_material` 对正文图同样可用**：曾以为"正文图必须用 `media/uploadimg` 且强制 https"，实测 `add_material?type=image` 返回的 `http://mmbiz.qpic.cn/...` 直接嵌 content 也能正常显示（已 draft/get 验证 3 图存活）。uploadimg 仅作备选。
- **🔴 author ≤ 8 字符（45110）**：`draft/add` 的 author 上限 8 字，中英文都算 1 个；"JavaGuide（整理）"会超限，用短名如「英」。
- **🔴 SVG 素材不收，必须转 PNG**：微信素材库只收 png/jpg。本机零安装方案＝Edge 无头截图：`msedge.exe --headless --screenshot=out.png --window-size=W,H "file://绝对路径.html"`（Edge 路径 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`；Git Bash 下用 `cygpath -w` 转 Windows 绝对路径，别传 `/d/...`）。封面建议 <64KB。
- **原生 `<ol>`/`<ul>` 微信编辑器渲染有 bug**（空行/序号错乱/显示成 0）：Markdown→HTML 时不要输出原生列表标签，改「带编号或圆点的 `<p>` 段落」。
- **Markdown 表格分隔行 `|----|` 要在收集行的循环里逐行跳过**（分隔行在第 2 行，不是第 1 行；只判首行不够），否则被渲染成一条数据行。用 `^\|[\s:|-]+\|$` 匹配跳过。
- **正文中间尽量不放 `<img>`**：图片统一放文末（每张一个 `<p>图题<br><img></p>`），正文里只留纯文本图注，最稳。
- **`draft/batchget` 返回列表键是 `item`，不是 `itemlist`**：遍历 `res.get("itemlist") or res.get("item")`。
- **`freepublish/submit` 48001**：该号无「发布」接口权限（个人订阅号常见），不是代码错；草稿已建好，让用户后台点发表即可。
- **IP 白名单 40164**：加微信报错里的出口 IP；白名单支持多条，可一次加多个。
- **必须 `dangerouslyDisableSandbox=true`**：微信 API 出站请求会被沙箱拦（取 token / 上传素材 / 建草稿全需禁沙箱）。
- **content 不支持 `<style>`**：所有样式必须内联到标签上。
- **digest 建议 ≤120 字**；标题普通长度即可。

## 完成后
- 告诉用户：登录 mp.weixin.qq.com → 草稿箱 → 找到该标题 → 打开 → 右上角「发表」（这是"发布"，粉丝访问可见但不推送；要推送给所有粉丝用「群发」，需认证服务号）。
- 如要全自动发表：让账号完成**微信认证**（300 元/年），认证后 `freepublish/submit` 直接通，重跑脚本即可。

## 参考脚本（本 skill 自带，已跑通）
`scripts/` 下有两个可直接复用的模板（Python 标准库，无第三方包）：
- **`scripts/md2wx.py`**：Obsidian/Markdown → 微信内联样式 HTML。已内置全部排版坑的规避（手动编号列表、表格分隔行跳过、图片统一放文末、占位符用**单花括号** `{IMGk}`）。改顶部 `SRC/OUT/FIG_CAPTIONS` 或用环境变量 `MD2WX_SRC/MD2WX_OUT`。
- **`scripts/publish.py`**：上传封面+正文图 → 替换占位符（**单花括号**，含残留兜底）→ `draft/add` → `draft/get` 校验图片存活数。改顶部 `HTML/ATT/IMG_ORDER/COVER/TITLE/AUTHOR/DIGEST`；token 用 `ACCESS_TOKEN` 环境变量，或给 `WX_APPID/WX_SECRET` 让脚本自取。

标准跑法：
```
python md2wx.py                 # 生成本地 HTML
# 取 token（需禁沙箱）后：
ACCESS_TOKEN=xxx python publish.py     # dangerouslyDisableSandbox=true
```
成功标志：publish 末尾打印「带src的<img> 数」== 图片数（如 3）。然后让用户去草稿箱点「发表」。
