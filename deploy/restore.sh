#!/bin/bash
#
# 从 ./backup.sh 生成的 tar.gz 恢复数据库和上传文件。
#   ./restore.sh backups/gvb-backup-20261205-120000.tar.gz
#   ./restore.sh <archive> -y    # 跳过确认 (CI / 脚本里用)
#
# 会先停掉 gvb-server, 替换数据后再启动。旧的 uploaded 目录会改名留档。

set -u

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$SCRIPT_DIR"

if [ $# -lt 1 ]; then
  echo "用法: $0 <backup.tar.gz> [-y]" >&2
  exit 1
fi

ARCHIVE=$1
case "$ARCHIVE" in
  /*) ;;
  *) ARCHIVE="$SCRIPT_DIR/$ARCHIVE" ;;
esac
if [ ! -f "$ARCHIVE" ]; then
  echo "备份文件不存在: $ARCHIVE" >&2
  exit 1
fi

YES=0
if [ "${2:-}" = "-y" ] || [ "${2:-}" = "--yes" ]; then
  YES=1
fi
if [ "$YES" != "1" ] && [ -t 0 ]; then
  printf "恢复 %s 会覆盖当前数据库和上传文件, 继续? [y/N] " "$ARCHIVE"
  read -r answer
  case "$answer" in
    y|Y|yes|YES) ;;
    *) echo "已取消" >&2; exit 1 ;;
  esac
fi

get_env() {
  grep "^$1=" "$SCRIPT_DIR/start/.env" | tail -1 | cut -d= -f2-
}
DATA_DIRECTORY=$(get_env DATA_DIRECTORY)
DATA_DIRECTORY=${DATA_DIRECTORY:-./gvb}
SERVER_PORT=$(get_env SERVER_PORT)
SERVER_PORT=${SERVER_PORT:-8765}

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT
tar -xzf "$ARCHIVE" -C "$WORK_DIR" || exit 1

if [ ! -f "$WORK_DIR/backup.info" ]; then
  echo "不是 backup.sh 生成的备份 (缺 backup.info)" >&2
  exit 1
fi
MODE=$(grep '^mode=' "$WORK_DIR/backup.info" | cut -d= -f2)
case "$MODE" in
  mysql|lite) ;;
  *) echo "未知备份类型: $MODE" >&2; exit 1 ;;
esac

cd start
if docker compose version > /dev/null 2>&1; then
  COMPOSE="docker compose"
else
  COMPOSE="docker-compose"
fi
COMPOSE_FILES="-f docker-compose.yml"
if [ "$MODE" = "mysql" ]; then
  COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.mysql.yml"
fi

echo "停止 gvb-server ..."
$COMPOSE $COMPOSE_FILES stop gvb-server > /dev/null 2>&1 || true

TIMESTAMP=$(date +%Y%m%d-%H%M%S)

# 上传文件: 旧目录改名留档, 再解压备份
if [ -f "$WORK_DIR/uploads.tar.gz" ]; then
  upload_dir="$DATA_DIRECTORY/file/uploaded"
  if [ -d "$upload_dir" ]; then
    mv "$upload_dir" "$upload_dir.bak-$TIMESTAMP"
  fi
  mkdir -p "$DATA_DIRECTORY/file"
  tar -xzf "$WORK_DIR/uploads.tar.gz" -C "$DATA_DIRECTORY/file"
  echo "上传文件已恢复 (旧目录: $upload_dir.bak-$TIMESTAMP)"
fi

if [ "$MODE" = "mysql" ]; then
  mysql_pwd=$(get_env MYSQL_ROOT_PASSWORD)
  echo "启动 gvb-mysql 并等待就绪 ..."
  $COMPOSE $COMPOSE_FILES up -d --no-build gvb-mysql
  status=starting
  for _ in $(seq 60); do
    status=$(docker inspect -f '{{.State.Health.Status}}' gvb-mysql 2>/dev/null || echo missing)
    [ "$status" = "healthy" ] && break
    sleep 2
  done
  if [ "$status" != "healthy" ]; then
    echo "gvb-mysql 没有就绪 (health=$status)" >&2
    exit 1
  fi
  echo "导入 MySQL 备份 ..."
  docker exec -i gvb-mysql mysql -uroot -p"$mysql_pwd" \
    -e "DROP DATABASE IF EXISTS gvb; CREATE DATABASE gvb CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;" || exit 1
  docker exec -i gvb-mysql mysql -uroot -p"$mysql_pwd" gvb < "$WORK_DIR/db/mysql.sql" || exit 1
else
  db_dir="$DATA_DIRECTORY/data/sqlite"
  if [ ! -f "$WORK_DIR/db/gvb.db" ]; then
    echo "备份里没有 SQLite 数据库文件" >&2
    exit 1
  fi
  mkdir -p "$db_dir"
  rm -f "$db_dir/gvb.db" "$db_dir/gvb.db-wal" "$db_dir/gvb.db-shm"
  cp "$WORK_DIR/db/gvb.db" "$db_dir/gvb.db"
  [ -f "$WORK_DIR/db/gvb.db-wal" ] && cp "$WORK_DIR/db/gvb.db-wal" "$db_dir/gvb.db-wal"
  [ -f "$WORK_DIR/db/gvb.db-shm" ] && cp "$WORK_DIR/db/gvb.db-shm" "$db_dir/gvb.db-shm"
  echo "SQLite 数据库已恢复"
fi

# 数据库已经回到备份时刻, Redis 里的配置/页面缓存和点赞计数也要一起清掉,
# 否则页面会继续读到恢复前的缓存。要在启动 gvb-server 之前清, 后端启动时会从
# counter_snapshot 把计数补回来, 清晚了会把刚补的又删掉。
redis_pwd=$(get_env REDIS_PASSWORD)
if docker ps --format '{{.Names}}' | grep -qx gvb-redis; then
  docker exec gvb-redis redis-cli --no-auth-warning -a "$redis_pwd" -n 7 FLUSHDB > /dev/null 2>&1 \
    && echo "Redis 缓存已清理" \
    || echo "[警告] Redis 清理失败, 可能有旧缓存残留" >&2
fi

echo "启动整站 ..."
$COMPOSE $COMPOSE_FILES up -d --no-build

for _ in $(seq 60); do
  curl -sf "http://127.0.0.1:$SERVER_PORT/api/config" > /dev/null && break
  sleep 2
done
if curl -sf "http://127.0.0.1:$SERVER_PORT/api/config" > /dev/null; then
  echo "恢复完成, 后端已就绪"
else
  echo "数据已恢复, 但后端还没就绪; 用 docker compose logs gvb-server 看一下" >&2
  exit 1
fi
