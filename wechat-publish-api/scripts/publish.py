#!/usr/bin/env python3
"""上传封面+正文配图 -> 替换占位符 -> draft/add 建草稿 -> draft/get 校验图片存活。

用法（必须禁沙箱，微信 API 出站会被拦）：
  ACCESS_TOKEN=xxx  python publish.py
或让脚本自己取 token：
  WX_APPID=xxx WX_SECRET=yyy  python publish.py

改下面 HTML / ATT / IMG_ORDER / COVER / TITLE / AUTHOR / DIGEST 常量对齐你的文章。

头号坑（本 skill 存在的最大原因）：
  占位符 replace 必须用【单花括号】html.replace(f"{{IMG{idx}}}", url)
  （f-string 里 "{{" 转义成一个 "{"，得到 "{IMG1}"，与 md2wx.py 产物一致）。
  若误写成 "{{{{IMG{idx}}}}}"（四个花括号->双花括号 "{{IMG1}}"）会与 HTML 的单花括号对不上，
  .replace() 静默失败，草稿里留下 src="{IMG1}" 非法值 -> 微信清洗器整段删掉 -> 图片全不显示。
  脚本末尾有兜底：替换后仍残留 {IMGx} 立即报错退出。
"""
import os, sys, json, re, urllib.request, urllib.error

# ---- 配置区 ----
HTML  = os.environ.get("WX_HTML",  r"D:/path/to/output.html")
ATT   = os.environ.get("WX_ATT",   r"D:/path/to/attachments")   # 图片所在目录
IMG_ORDER = ["fig1.png", "fig2.png", "fig3.png"]                 # 与正文图片顺序一致 -> IMG1/IMG2/IMG3
COVER = "cover.png"                                              # 封面（png/jpg，建议 <64KB）
TITLE  = "文章标题"
AUTHOR = "英"          # !!! author <= 8 字符，中英文都算 1，超限报 45110
DIGEST = "摘要（建议 <=120 字）"

TOKEN = os.environ.get("ACCESS_TOKEN")
if not TOKEN:
    appid, secret = os.environ.get("WX_APPID"), os.environ.get("WX_SECRET")
    if not (appid and secret):
        print("ERROR: 需要 ACCESS_TOKEN，或 WX_APPID + WX_SECRET"); sys.exit(1)
    u = f"https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid={appid}&secret={secret}"
    d = json.loads(urllib.request.urlopen(u, timeout=30).read().decode())
    TOKEN = d.get("access_token")
    if not TOKEN:
        print("取 token 失败（常见 40164 IP白名单）:", d); sys.exit(1)


def _post_multipart(url, filepath):
    boundary = "----WxBoundary%d" % os.getpid()
    raw = open(filepath, "rb").read()
    body  = ("--%s\r\n" % boundary).encode()
    body += b'Content-Disposition: form-data; name="media"; filename="%s"\r\n' % os.path.basename(filepath).encode()
    body += b"Content-Type: image/png\r\n\r\n" + raw + b"\r\n"
    body += ("--%s--\r\n" % boundary).encode()
    req = urllib.request.Request(url, data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"}, method="POST")
    try:
        return json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode())


def upload_image(path):
    # add_material 对封面和正文图都可用（已验证正文图能存活，返回 http mmbiz 链，微信正文能显示）
    url = f"https://api.weixin.qq.com/cgi-bin/material/add_material?access_token={TOKEN}&type=image"
    return _post_multipart(url, path)


# 1) 封面 -> thumb_media_id
cover_res = upload_image(os.path.join(ATT, COVER))
print("cover:", cover_res)
thumb = cover_res.get("media_id")
if not thumb:
    print("封面上传失败:", cover_res); sys.exit(1)

# 2) 正文图上传 + 替换占位符（单花括号！）
html = open(HTML, encoding="utf-8").read()
for idx, name in enumerate(IMG_ORDER, 1):
    res = upload_image(os.path.join(ATT, name))
    url = res.get("url")
    if not url:
        print(f"图片 {name} 上传失败:", res); sys.exit(1)
    html = html.replace(f"{{IMG{idx}}}", url)
    print(f"IMG{idx} ({name}) -> {url[:75]}...")

# 兜底：占位符没换干净就别发（避免非法 src 被微信删掉、图片不显示）
_left = re.findall(r'\{IMG\d+\}', html)
if _left:
    print("错误: 以下占位符未被替换（检查 md2wx/publish 花括号是否一致）:", set(_left)); sys.exit(1)

# 3) draft/add（articles 是数组）
art = {"title": TITLE, "author": AUTHOR, "digest": DIGEST, "content": html,
       "thumb_media_id": thumb, "need_open_comment": 0, "only_fans_can_comment": 0}
draft_url = f"https://api.weixin.qq.com/cgi-bin/draft/add?access_token={TOKEN}"
payload = json.dumps({"articles": [art]}, ensure_ascii=False).encode()
req = urllib.request.Request(draft_url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
try:
    res = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    print("draft/add:", res)
except urllib.error.HTTPError as e:
    print("draft/add HTTP 错误:", e.read().decode()); sys.exit(1)

media_id = res.get("media_id")
if not media_id:
    print("建草稿失败（45110=author超8字 / 其他）:", res); sys.exit(1)
print("SUCCESS 新草稿 media_id:", media_id)

# 4) draft/get 校验图片是否真进了 content（关键验收：带src的<img>数 应等于图片数）
grp = urllib.request.Request(f"https://api.weixin.qq.com/cgi-bin/draft/get?access_token={TOKEN}",
                             data=json.dumps({"media_id": media_id}).encode(), method="POST")
try:
    g = json.loads(urllib.request.urlopen(grp, timeout=30).read().decode())
    c = (g.get("news_item") or [{}])[0].get("content", "")
    imgs = re.findall(r'<img[^>]+src="([^"]*)"', c)
    print("验证: content 长度", len(c), "| 带src的<img> 数", len(imgs), "| mmbiz 数", c.count("mmbiz"))
    if len(imgs) < len(IMG_ORDER):
        print("警告: 图片数不足，检查占位符花括号/正文中间是否混入 <img>")
except Exception as e:
    print("draft/get 验证失败:", repr(e))

print("\n完成。登录 mp.weixin.qq.com -> 草稿箱 -> 打开该标题 -> 右上角「发表」。")
