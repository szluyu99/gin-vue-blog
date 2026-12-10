#!/bin/bash
#
# 备份数据库 + 上传文件。
#   ./backup.sh              # 输出到 deploy/backups/
#   ./backup.sh /path/to/dir # 指定输出目录
#
# MySQL 模式用 mysqldump, SQLite 模式复制数据库文件 (有 sqlite3 时用 .backup)。
# 上传文件一起打进同一个 tar.gz, 恢复用 ./restore.sh <archive>。

set -u

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$SCRIPT_DIR"

if [ ! -f start/.env ]; then
  echo "找不到 start/.env, 先在 deploy 目录跑一次 ./bootstrap.sh" >&2
  exit 1
fi

get_env() {
  grep "^$1=" "$SCRIPT_DIR/start/.env" | tail -1 | cut -d= -f2-
}

DATA_DIRECTORY=$(get_env DATA_DIRECTORY)
DATA_DIRECTORY=${DATA_DIRECTORY:-./gvb}
OUT_DIR=${1:-"$SCRIPT_DIR/backups"}
case "$OUT_DIR" in
  /*) ;;
  *) OUT_DIR="$SCRIPT_DIR/$OUT_DIR" ;;
esac
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
ARCHIVE="$OUT_DIR/gvb-backup-$TIMESTAMP.tar.gz"

mkdir -p "$OUT_DIR" || exit 1
WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT
mkdir -p "$WORK_DIR/db"

cd start

MODE=lite
if docker ps --format '{{.Names}}' | grep -qx gvb-mysql; then
  MODE=mysql
fi

if [ "$MODE" = "mysql" ]; then
  mysql_pwd=$(get_env MYSQL_ROOT_PASSWORD)
  echo "备份 MySQL 数据库 gvb ..."
  docker exec gvb-mysql mysqldump -uroot -p"$mysql_pwd" \
    --single-transaction --quick --routines --triggers --no-tablespaces gvb \
    > "$WORK_DIR/db/mysql.sql" || {
      echo "mysqldump 失败, 请确认 gvb-mysql 正在运行" >&2
      exit 1
    }
else
  db_file="$DATA_DIRECTORY/data/sqlite/gvb.db"
  if [ ! -f "$db_file" ]; then
    echo "找不到 SQLite 数据库 $db_file; 如果你用的是 MySQL, 请先启动 MySQL 容器" >&2
    exit 1
  fi
  echo "备份 SQLite 数据库 $db_file ..."
  if command -v sqlite3 > /dev/null 2>&1; then
    sqlite3 "$db_file" ".backup '$WORK_DIR/db/gvb.db'"
  else
    # 没有 sqlite3 时退回复制 db + WAL; 最好在低峰期跑, 避免正好撞上写入
    echo "[警告] 没有 sqlite3, 直接复制数据库文件 (建议低峰期执行)" >&2
    cp "$db_file" "$WORK_DIR/db/gvb.db"
    [ -f "$db_file-wal" ] && cp "$db_file-wal" "$WORK_DIR/db/gvb.db-wal"
    [ -f "$db_file-shm" ] && cp "$db_file-shm" "$WORK_DIR/db/gvb.db-shm"
  fi
fi

upload_dir="$DATA_DIRECTORY/file/uploaded"
if [ -d "$upload_dir" ]; then
  echo "打包上传文件 $upload_dir ..."
  tar -czf "$WORK_DIR/uploads.tar.gz" -C "$DATA_DIRECTORY/file" uploaded
fi

{
  echo "mode=$MODE"
  echo "created=$TIMESTAMP"
  echo "git=$(git -C "$SCRIPT_DIR/.." rev-parse --short HEAD 2>/dev/null || echo unknown)"
} > "$WORK_DIR/backup.info"

tar -czf "$ARCHIVE" -C "$WORK_DIR" . || exit 1
chmod 600 "$ARCHIVE"

# 校验和与备份放一起: restore.sh 解压前先比对, 传输中断 / 磁盘损坏的包能提前发现
if command -v sha256sum > /dev/null 2>&1; then
  sha256sum "$ARCHIVE" | awk '{print $1}' > "$ARCHIVE.sha256"
elif command -v shasum > /dev/null 2>&1; then
  shasum -a 256 "$ARCHIVE" | awk '{print $1}' > "$ARCHIVE.sha256"
else
  echo "[警告] 没有 sha256sum / shasum, 本次备份不带校验和" >&2
fi

echo "备份完成: $ARCHIVE"

# 定时备份会一直堆文件, 默认只留最近 10 份; KEEP_BACKUPS=0 表示不清理。
# pre-restore 目录是 restore.sh 的恢复前快照, 不和这里混在一起。
KEEP_BACKUPS=${KEEP_BACKUPS:-10}
case "$KEEP_BACKUPS" in
  ''|*[!0-9]*)
    echo "[警告] KEEP_BACKUPS=$KEEP_BACKUPS 不是数字, 跳过旧备份清理" >&2
    ;;
  *)
    if [ "$KEEP_BACKUPS" -gt 0 ]; then
      # 文件名带时间戳, 按修改时间倒序, 第 N+1 个开始就是旧的
      ls -1t "$OUT_DIR"/gvb-backup-*.tar.gz 2>/dev/null \
        | tail -n +$((KEEP_BACKUPS + 1)) \
        | while IFS= read -r old; do
            echo "清理旧备份: $old"
            rm -f "$old" "$old.sha256"
          done
    fi
    ;;
esac

echo "恢复: ./restore.sh $ARCHIVE"
