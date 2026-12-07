'use strict';

const fs = require('fs');
const path = require('path');

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseScalar(raw) {
  const v = String(raw).trim();
  if (!v) return '';
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  if (/^(true|yes|1)$/i.test(v)) return true;
  if (/^(false|no|0)$/i.test(v)) return false;
  return v;
}

function parseFrontmatter(text) {
  const meta = {};
  const lines = text.split(/\r?\n/);
  if (lines[0].trim() !== '---') return { meta, body: text, hasFrontmatter: false };
  let i = 1;
  let currentKey = null;
  while (i < lines.length && lines[i].trim() !== '---') {
    const line = lines[i];
    const listMatch = line.match(/^\s*-\s+(.+?)\s*$/);
    if (listMatch && currentKey) {
      if (!Array.isArray(meta[currentKey])) meta[currentKey] = [];
      meta[currentKey].push(parseScalar(listMatch[1]));
    } else {
      const m = line.match(/^([A-Za-z_][\w\u4e00-\u9fa5-]*)\s*:\s*(.*)$/);
      if (m) {
        currentKey = m[1];
        const raw = m[2].trim();
        if (raw.startsWith('[') && raw.endsWith(']')) {
          meta[currentKey] = raw.slice(1, -1).split(',').map(x => parseScalar(x)).filter(Boolean);
        } else {
          meta[currentKey] = parseScalar(raw);
        }
      }
    }
    i++;
  }
  const end = i < lines.length ? i + 1 : i;
  return { meta, body: lines.slice(end).join('\n'), hasFrontmatter: true };
}

function inline(text) {
  let s = escapeHtml(text);
  // Obsidian wiki links / embeds -> plain text (本地图片不会以断链形式进入正文)
  s = s.replace(/!\[\[([^\]]+)\]\]/g, (_, p) => `【配图：${p.split('|')[0].split('/').pop()}】`);
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, p) => p.split('|').pop());
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt) => `【配图：${alt || '图片'}】`);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return s;
}

function joinSoftLines(lines) {
  return lines.reduce((acc, line) => {
    if (!acc) return line;
    const prev = acc.slice(-1);
    const needSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(line);
    return acc + (needSpace ? ' ' : '') + line;
  }, '');
}

function mdToHtml(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let i = 0;
  let listType = null;

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();

    if (!t) { closeList(); i++; continue; }

    // 代码块
    if (t.startsWith('```')) {
      closeList();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      out.push(`<pre>${escapeHtml(buf.join('\n'))}</pre>`);
      continue;
    }

    // 表格分隔行跳过；表格其余行降级为段落，避免头条编辑器渲染异常
    if (/^\|[\s:|-]+\|$/.test(t)) { i++; continue; }
    if (t.startsWith('|')) {
      closeList();
      out.push(`<p>${inline(t.replace(/^\||\|$/g, '').replace(/\|/g, ' ｜ '))}</p>`);
      i++;
      continue;
    }

    const h = t.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      closeList();
      const level = Math.min(h[1].length + 1, 4); // 正文从 h2 开始，h1 留给标题
      out.push(`<h${level}>${inline(h[2])}</h${level}>`);
      i++;
      continue;
    }

    const ul = t.match(/^[-*+]\s+(.+)$/);
    const ol = t.match(/^\d+[.)]\s+(.+)$/);
    if (ul || ol) {
      const wanted = ul ? 'ul' : 'ol';
      if (listType !== wanted) { closeList(); out.push(`<${wanted}>`); listType = wanted; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      i++;
      continue;
    }
    closeList();

    if (t.startsWith('> ')) {
      out.push(`<p>${inline(t.slice(2))}</p>`);
      i++;
      continue;
    }

    // 独立图片行 -> 图注占位，避免本地图片断链
    const onlyImg = t.match(/^!\[([^\]]*)\]\([^)]+\)$/);
    const onlyWikiImg = t.match(/^!\[\[([^\]]+)\]\]$/);
    if (onlyImg || onlyWikiImg) {
      const alt = onlyImg ? onlyImg[1] : onlyWikiImg[1].split('|')[0];
      out.push(`<p>【配图：${escapeHtml(alt)}】</p>`);
      i++;
      continue;
    }

    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6})\s|^\s*[-*+]\s|^\d+[.)]\s|^```|^\||^> /.test(lines[i])) {
      buf.push(lines[i].trim());
      i++;
    }
    if (buf.length) out.push(`<p>${inline(joinSoftLines(buf))}</p>`);
  }
  closeList();
  return out.join('\n');
}

function htmlToPlain(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h\d|li|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTitle(meta, body, filePath) {
  if (meta.title) return String(meta.title).trim();
  const m = body.match(/^#\s+(.+)$/m);
  if (m) return m[1].trim();
  return path.basename(String(filePath), path.extname(String(filePath)));
}

function extractDigest(meta, body, title) {
  if (meta.digest || meta.summary || meta.摘要) return String(meta.digest || meta.summary || meta.摘要).trim().slice(0, 120);
  const paragraphs = body.split(/\n\s*\n/).map(p => p.trim()).filter(p => p && !p.startsWith('#') && !p.startsWith('---'));
  return (paragraphs[0] || title).replace(/[*_`#\[\]]/g, '').slice(0, 120);
}

function prepareArticle(filePath) {
  const abs = path.resolve(filePath);
  const raw = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
  const { meta, body } = parseFrontmatter(raw);
  const titleRaw = extractTitle(meta, body, abs);
  // 头条标题硬上限 30 字；超限直接截断，避免「保存失败」
  const chars = Array.from(titleRaw);
  const title = chars.length > 30 ? chars.slice(0, 29).join('') + '…' : titleRaw;
  const html = mdToHtml(body.replace(/^#\s+.+$\n?/m, ''));
  const plain = htmlToPlain(html);
  const coverRaw = meta.cover || meta.image || meta.封面;
  const cover = coverRaw ? path.resolve(path.dirname(abs), String(coverRaw)) : null;
  const tags = Array.isArray(meta.tags) ? meta.tags
    : (meta.tags ? String(meta.tags).split(/[,，]/).map(s => s.trim()).filter(Boolean) : []);
  return {
    file: abs,
    title,
    titleRaw,
    titleTruncated: title !== titleRaw,
    digest: extractDigest(meta, body, title),
    html,
    plain,
    cover: cover && fs.existsSync(cover) ? cover : null,
    coverMissing: cover && !fs.existsSync(cover) ? cover : null,
    tags,
    declareAi: Boolean(meta.declareAi || meta.ai),
    hash: require('crypto').createHash('sha256').update(raw).digest('hex').slice(0, 16)
  };
}

module.exports = { parseFrontmatter, mdToHtml, htmlToPlain, prepareArticle };
