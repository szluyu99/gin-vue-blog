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

# 备份旁边有 .sha256 时先校验: 传输中断 / 磁盘损坏的包在解压前就拦下,
# 不要等到恢复一半才发现是坏文件
if [ -f "$ARCHIVE.sha256" ]; then
  expected=$(tr -d '[:space:]' < "$ARCHIVE.sha256")
  actual=""
  if command -v sha256sum > /dev/null 2>&1; then
    actual=$(sha256sum "$ARCHIVE" | awk '{print $1}')
  elif command -v shasum > /dev/null 2>&1; then
    actual=$(shasum -a 256 "$ARCHIVE" | awk '{print $1}')
  else
    echo "[警告] 没有 sha256sum / shasum, 跳过完整性校验" >&2
  fi
  if [ -n "$actual" ] && [ "$actual" != "$expected" ]; then
    echo "备份文件校验失败: $ARCHIVE (sha256 不匹配)" >&2
    echo "文件可能在传输 / 存储过程中损坏, 请换一份备份" >&2
    exit 1
  fi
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
# 恢复时旧的上传目录会改名留档, 每次都是全量一份, 只留最近几份避免占满磁盘
UPLOADED_KEEP_BACKUPS=${UPLOADED_KEEP_BACKUPS:-3}
case "$UPLOADED_KEEP_BACKUPS" in
  ''|*[!0-9]*) UPLOADED_KEEP_BACKUPS=3 ;;
esac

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

# 恢复是覆盖操作: 先把当前数据再备份一份, 万一拿错了备份文件还能退回来。
# 全新空库上恢复时 backup.sh 找不到数据库会失败, 这时只告警, 不阻止恢复。
# 每次恢复都会留一份快照, 只保留最近 3 份, 否则反复恢复会让 pre-restore 无限增长;
# 要调整可以设 PRE_RESTORE_KEEP_BACKUPS, 它转成 backup.sh 的 KEEP_BACKUPS。
PRE_RESTORE_KEEP_BACKUPS=${PRE_RESTORE_KEEP_BACKUPS:-3}
case "$PRE_RESTORE_KEEP_BACKUPS" in
  ''|*[!0-9]*) PRE_RESTORE_KEEP_BACKUPS=3 ;;
esac
if KEEP_BACKUPS=$PRE_RESTORE_KEEP_BACKUPS "$SCRIPT_DIR/backup.sh" "$SCRIPT_DIR/backups/pre-restore"; then
  echo "恢复前已备份当前数据: $SCRIPT_DIR/backups/pre-restore"
else
  echo "[警告] 恢复前备份当前数据失败, 继续恢复" >&2
fi

TIMESTAMP=$(date +%Y%m%d-%H%M%S)

# 数据目录里的文件是容器以 root 创建的, 宿主机用户不一定有权限删改。
# 用后端镜像 (alpine) 以 root 身份进去做文件操作, 两边目录都挂进去。
mkdir -p "$DATA_DIRECTORY"
DATA_ABS=$(CDPATH= cd -- "$DATA_DIRECTORY" && pwd)
IMAGE_TAG=$(get_env GVB_IMAGE_TAG)
IMAGE_TAG=${IMAGE_TAG:-latest}
IMAGE_OWNER=$(get_env GVB_IMAGE_OWNER)
IMAGE_OWNER=${IMAGE_OWNER:-szluyu99}
SERVER_IMAGE=$(docker inspect -f '{{.Config.Image}}' gvb-server 2>/dev/null || true)
[ -n "$SERVER_IMAGE" ] || SERVER_IMAGE="ghcr.io/$IMAGE_OWNER/gvb-server:$IMAGE_TAG"
in_data() {
  docker run --rm --entrypoint sh -e TS="$TIMESTAMP" -e UPLOADED_KEEP_BACKUPS="$UPLOADED_KEEP_BACKUPS" \
    -v "$DATA_ABS:/data" -v "$WORK_DIR:/backup:ro" \
    "$SERVER_IMAGE" -c "$1"
}

# 上传文件: 旧目录改名留档, 再解压备份
if [ -f "$WORK_DIR/uploads.tar.gz" ]; then
  in_data '
    set -e
    if [ -d /data/file/uploaded ]; then
      mv /data/file/uploaded "/data/file/uploaded.bak-$TS"
    fi
    mkdir -p /data/file
    tar -xzf /backup/uploads.tar.gz -C /data/file
    # 留档目录同样限量: 每次恢复都全量复制一份上传目录, 不清理会一直涨
    if [ "$UPLOADED_KEEP_BACKUPS" -gt 0 ]; then
      ls -1dt /data/file/uploaded.bak-* 2>/dev/null \
        | tail -n +$((UPLOADED_KEEP_BACKUPS + 1)) \
        | while IFS= read -r old; do rm -rf "$old"; done
    fi
  ' || exit 1
  echo "上传文件已恢复 (旧目录: $DATA_ABS/file/uploaded.bak-$TIMESTAMP)"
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
  if [ ! -f "$WORK_DIR/db/gvb.db" ]; then
    echo "备份里没有 SQLite 数据库文件" >&2
    exit 1
  fi
  in_data '
    set -e
    mkdir -p /data/data/sqlite
    rm -f /data/data/sqlite/gvb.db /data/data/sqlite/gvb.db-wal /data/data/sqlite/gvb.db-shm
    cp /backup/db/gvb.db /data/data/sqlite/gvb.db
    if [ -f /backup/db/gvb.db-wal ]; then cp /backup/db/gvb.db-wal /data/data/sqlite/gvb.db-wal; fi
    if [ -f /backup/db/gvb.db-shm ]; then cp /backup/db/gvb.db-shm /data/data/sqlite/gvb.db-shm; fi
  ' || exit 1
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
