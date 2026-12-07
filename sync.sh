#!/usr/bin/env bash
# 把 WorkBuddy 实际加载的 skill 同步到 HomeSkill 归档仓库。
# 方向固定：~/.workbuddy/skills/  ->  本仓库（README 约定的「工作副本 -> 归档」）。
# 只同步仓库里已收录的 skill（默认取两边同名目录的交集），避免误归档无关 skill。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="${WORKBUDDY_SKILLS_DIR:-/c/Users/Admin/.workbuddy/skills}"
DRY_RUN=0
COMMIT=0
PUSH=0
SKILLS=()

usage() {
  cat <<'EOF'
用法: ./sync.sh [选项]

默认只把文件同步到仓库，不提交、不推送。

选项:
  --dry-run          只列出差异，不改动任何文件
  --skill NAME       只同步指定 skill（可多次，默认同步两边同名的全部）
  --src DIR          指定 WorkBuddy skills 源目录（默认 ~/.workbuddy/skills）
  --commit           同步后自动 git commit
  --push             同步后自动 git commit + git push（含 --commit）
  -h, --help         显示本帮助

被排除的文件（不进归档）:
  node_modules/  __pycache__/  *.pyc  browser-profile/  published.json
  diagnose.json  screenshots/  .git/  *.log
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --commit)  COMMIT=1 ;;
    --push)    PUSH=1; COMMIT=1 ;;
    --skill)   SKILLS+=("$2"); shift ;;
    --src)     SRC="$2"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数: $1（用 --help 查看用法）" >&2; exit 1 ;;
  esac
  shift
done

if [ ! -d "$SRC" ]; then
  echo "源目录不存在: $SRC" >&2
  exit 1
fi

# 默认同步「仓库里已有 且 WorkBuddy 里也有」的 skill
if [ ${#SKILLS[@]} -eq 0 ]; then
  for entry in "$ROOT"/*/; do
    name="$(basename "$entry")"
    if [ -d "$SRC/$name" ]; then
      SKILLS+=("$name")
    fi
  done
fi

if [ ${#SKILLS[@]} -eq 0 ]; then
  echo "没有可同步的 skill（仓库与 WorkBuddy 无同名目录）。" >&2
  exit 1
fi

echo "源: $SRC"
echo "目标: $ROOT"
echo "待同步: ${SKILLS[*]}"
echo ""

EXCLUDES=(
  --exclude='node_modules'
  --exclude='__pycache__'
  --exclude='*.pyc'
  --exclude='browser-profile'
  --exclude='published.json'
  --exclude='diagnose.json'
  --exclude='screenshots'
  --exclude='.git'
  --exclude='*.log'
)

changed=0

for name in "${SKILLS[@]}"; do
  src="$SRC/$name"
  dst="$ROOT/$name"
  if [ ! -d "$src" ]; then
    echo "跳过 $name：源目录不存在" >&2
    continue
  fi
  mkdir -p "$dst"

  if [ "$DRY_RUN" -eq 1 ]; then
    echo "=== $name 差异（左=WorkBuddy 右=仓库）==="
    diff -qr "${EXCLUDES[@]}" "$src" "$dst" 2>/dev/null || true
    echo ""
    continue
  fi

  # tar 管道：只覆盖，不删除目标里源已删的文件（避免误删归档内容）
  tar "${EXCLUDES[@]}" -cf - -C "$src" . | tar -xf - -C "$dst"
  echo "已同步: $name"
  changed=1
done

if [ "$DRY_RUN" -eq 1 ]; then
  echo "预览完成，未改动任何文件。"
  exit 0
fi

if [ "$COMMIT" -eq 1 ]; then
  cd "$ROOT"
  git add -A
  if git diff --cached --quiet; then
    echo "没有需要提交的变更。"
  else
    git commit -m "chore: 同步 WorkBuddy skills ($(date '+%Y-%m-%d %H:%M'))"
    echo "已提交。"
    if [ "$PUSH" -eq 1 ]; then
      echo "推送中…"
      if ! git push origin master; then
        echo "推送失败。可稍后手动执行: git -C \"$ROOT\" push origin master" >&2
        exit 1
      fi
    fi
  fi
else
  echo "完成。如需提交，运行 ./sync.sh --commit（或 --push 一并推送）。"
fi
