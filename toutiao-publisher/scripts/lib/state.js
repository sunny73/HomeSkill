'use strict';

const fs = require('fs');
const path = require('path');

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function load(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

function isPublished(records, article) {
  return records.some(r =>
    r.status === 'draft' && (r.file === article.file || r.hash === article.hash || r.title === article.title)
  );
}

function mark(file, article, status, extra) {
  ensureDir(path.dirname(file));
  const records = load(file);
  records.push(Object.assign({
    time: new Date().toISOString(),
    file: article.file,
    title: article.title,
    hash: article.hash,
    status
  }, extra || {}));
  fs.writeFileSync(file, JSON.stringify(records, null, 2) + '\n', 'utf8');
  return records;
}

module.exports = { load, mark, isPublished, ensureDir };
