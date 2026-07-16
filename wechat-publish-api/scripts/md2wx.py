#!/usr/bin/env python3
"""Markdown(Obsidian) -> 微信公众号内联样式 HTML 转换器（可复用模板）。

用法：改下面的 SRC / OUT / FIG_CAPTIONS 三个常量即可，或用环境变量覆盖：
  MD2WX_SRC=输入.md  MD2WX_OUT=输出.html  python md2wx.py

产物约定（务必与 publish.py 对齐）：
  - 图片占位符是【单花括号】: {IMG1} {IMG2} ... 由 publish.py 用 replace 填真实图链。
    !!! 千万别把占位符写成双花括号 {{IMGx}}，否则 publish.py 的 replace 对不上、
        草稿里会留下非法 src 被微信整段删掉，导致"图片不显示"（本 skill 的头号坑）。
  - 所有配图统一放在正文末尾（每张一个 <p>图题<br><img src="{IMGk}"></p>）。
    正文中间只放纯文本图注（不出现任何 <img>），可读性好也更稳。
  - 不输出原生 <ol>/<ul>（微信编辑器渲染有 bug：空行/序号错乱），改手动编号/圆点 <p>。
  - Markdown 表格分隔行 |----| 在收集行循环里逐行跳过（分隔行在第 2 行，不是第 1 行）。
  - content 不支持 <style> 块：所有样式内联到标签上。
"""
import re, os

SRC = os.environ.get("MD2WX_SRC", r"D:/path/to/input.md")
OUT = os.environ.get("MD2WX_OUT", r"D:/path/to/output.html")
# 文末每张图的图题，按图片在正文出现顺序；不够会自动用「【图N】」兜底
FIG_CAPTIONS = ["【图1】", "【图2】", "【图3】"]

# 配色（可按需改）
C_MAIN = "#26215C"; C_ACCENT = "#534AB7"; C_H3 = "#3C3489"; C_BODY = "#3f3f3f"


def inline(s):
    s = re.sub(r'`([^`]+)`', r'<code style="background:#f5f5f5;padding:2px 5px;border-radius:3px;font-size:14px;color:#c7254e;">\1</code>', s)
    s = re.sub(r'\*\*(.+?)\*\*', rf'<strong style="color:{C_MAIN};">\1</strong>', s)
    s = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', rf'<a href="\2" style="color:{C_ACCENT};">\1</a>', s)
    s = re.sub(r'(?<!["=])(https?://[^\s<]+)', rf'<a href="\1" style="color:{C_ACCENT};">\1</a>', s)
    return s


def main():
    text = open(SRC, encoding="utf-8").read()
    if text.startswith("---"):                       # 去 frontmatter
        parts = text.split("---", 2)
        if len(parts) == 3:
            text = parts[2]
    lines = text.split("\n")

    out = []
    i = 0; n = len(lines); img_count = 0; ol_count = 0
    in_ul = in_ol = False

    def close_lists():
        nonlocal in_ul, in_ol, ol_count
        in_ul = in_ol = False; ol_count = 0

    SEP = re.compile(r'^\|[\s:|-]+\|$')

    while i < n:
        raw = lines[i].rstrip()
        # 表格：收集连续 | 行，逐行跳过分隔行
        if raw.startswith("|") and raw.endswith("|") and "|" in raw[1:-1]:
            rows = []
            while i < n and lines[i].strip().startswith("|"):
                line = lines[i].strip()
                if SEP.match(line):
                    i += 1; continue
                rows.append([c.strip() for c in line.strip("|").split("|")])
                i += 1
            if not rows:
                continue
            html = '<table style="border-collapse:collapse;width:100%;font-size:14px;margin:14px 0;">'
            html += '<thead><tr>' + ''.join(f'<th style="border:1px solid #ddd;padding:8px;background:#f2f0fb;font-weight:bold;color:{C_MAIN};">{inline(c)}</th>' for c in rows[0]) + '</tr></thead><tbody>'
            for r in rows[1:]:
                html += '<tr>' + ''.join(f'<td style="border:1px solid #ddd;padding:8px;color:{C_BODY};">{inline(c)}</td>' for c in r) + '</tr>'
            html += '</tbody></table>'
            close_lists(); out.append(html); continue

        # 图片 ![[xxx]]：正文里只放纯文本图注，真实图统一放文末（关键：正文中间不出现 <img>）
        if re.match(r'^!\[\[(.+?)\]\]$', raw):
            img_count += 1; close_lists()
            out.append(f'<p style="font-size:13px;color:#999;margin:8px 0;text-align:center;">【图{img_count}】（见文末附图）</p>')
            i += 1; continue

        if raw.startswith("### "):
            close_lists(); out.append(f'<h3 style="font-size:17px;font-weight:bold;color:{C_H3};margin:24px 0 10px;">{inline(raw[4:])}</h3>')
        elif raw.startswith("## "):
            close_lists(); out.append(f'<h2 style="font-size:20px;font-weight:bold;color:{C_MAIN};margin:28px 0 12px;border-bottom:1px solid #eee;padding-bottom:6px;">{inline(raw[3:])}</h2>')
        elif raw.startswith("# "):
            close_lists(); out.append(f'<h1 style="font-size:22px;font-weight:bold;color:{C_MAIN};margin:0 0 16px;">{inline(raw[2:])}</h1>')
        elif raw.startswith("> "):
            close_lists(); out.append(f'<blockquote style="border-left:4px solid {C_ACCENT};padding:10px 15px;background:#f7f6fd;color:#5F5E5A;margin:12px 0;font-size:14px;line-height:1.7;">{inline(raw[2:])}</blockquote>')
        elif re.match(r'^\d+\.\s', raw):                      # 有序列表 -> 手动编号 <p>
            in_ul = False; in_ol = True; ol_count += 1
            item = re.sub(r'^\d+\.\s', '', raw)
            out.append(f'<p style="font-size:15px;line-height:1.8;color:{C_BODY};margin:6px 0;"><span style="display:inline-block;min-width:22px;font-weight:bold;color:{C_ACCENT};">{ol_count}.</span>{inline(item)}</p>')
        elif raw.startswith("- "):                            # 无序列表 -> 手动圆点 <p>
            if in_ol:
                ol_count = 0; in_ol = False
            in_ul = True
            out.append(f'<p style="font-size:15px;line-height:1.8;color:{C_BODY};margin:6px 0;"><span style="display:inline-block;min-width:22px;font-weight:bold;color:{C_ACCENT};">•</span>{inline(raw[2:])}</p>')
        elif raw.strip() == "":
            close_lists()
        elif raw.strip() == "---":
            close_lists(); out.append('<hr style="border:none;border-top:1px solid #eee;margin:20px 0;">')
        else:
            close_lists(); out.append(f'<p style="font-size:15px;line-height:1.8;color:{C_BODY};margin:10px 0;">{inline(raw)}</p>')
        i += 1
    close_lists()

    # 文末统一放配图；占位符是【单花括号】{IMGk}
    if img_count:
        out.append('<p><strong>附图</strong></p>')
        for k in range(1, img_count + 1):
            cap = FIG_CAPTIONS[k - 1] if k - 1 < len(FIG_CAPTIONS) else f"【图{k}】"
            out.append(f'<p>{cap}<br><img src="{{IMG{k}}}" ></p>')

    html = "\n".join(out)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, "w", encoding="utf-8").write(html)
    print("images:", img_count, "html_bytes:", len(html))
    print("written:", OUT)


if __name__ == "__main__":
    main()
