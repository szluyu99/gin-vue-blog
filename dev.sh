#!/usr/bin/env bash
# 本地端到端联调用: 一键启动 / 重启 Redis + 后端 + 博客前台 + 博客后台
# 用法: ./dev.sh [start|stop|restart|fresh|status|seed|logs <name>] [--force] [--demo]
# 日志与 pid 放在 .dev/ 下, 已 gitignore

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$ROOT/.dev"
LOG_DIR="$RUN_DIR/log"
REDIS_CONTAINER="gvb-dev-redis"
# 机器上已经有服务占着默认端口时可以用环境变量覆盖, 例如:
#   FRONT_PORT=8890 REDIS_PORT=6380 REDIS_IMAGE=registry-mirror.baidu-int.com/redis:7.0-alpine ./dev.sh start
REDIS_IMAGE="${REDIS_IMAGE:-redis:7.0-alpine}"

# sqlite 库文件: 后端工作目录是 cmd/, 配置里写的是相对路径 gvb.db
DB_FILE="$ROOT/gin-blog-server/cmd/gvb.db"

SERVER_PORT="${SERVER_PORT:-8765}"
FRONT_PORT="${FRONT_PORT:-8888}"
ADMIN_PORT="${ADMIN_PORT:-8889}"
REDIS_PORT="${REDIS_PORT:-6379}"

mkdir -p "$LOG_DIR"

# --force: pid 文件丢了时按端口强杀; --demo: 灌基础数据时顺带灌样例内容
FORCE=''
DEMO=''
parse_flags() {
  local arg
  for arg in "$@"; do
    case "$arg" in
      --force) FORCE='--force' ;;
      --demo) DEMO=1 ;;
      '') ;;
      *) echo "未知参数: $arg" >&2; exit 1 ;;
    esac
  done
}

info() { printf '\033[32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31m==>\033[0m %s\n' "$*" >&2; exit 1; }

# 端口是否已被监听
port_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && exec 3>&- && return 0
  return 1
}

# 等端口起来, 超时返回 1
wait_port() {
  local port=$1 name=$2 timeout=${3:-60} i=0
  while [ "$i" -lt "$timeout" ]; do
    port_open "$port" && return 0
    i=$((i + 1))
    sleep 1
  done
  warn "$name 等待 ${timeout}s 仍未监听 $port, 看日志: ./dev.sh logs $name"
  return 1
}

pid_file() { echo "$RUN_DIR/$1.pid"; }

alive() {
  local f
  f="$(pid_file "$1")"
  [ -f "$f" ] && kill -0 "$(cat "$f")" 2>/dev/null
}

# setsid 让进程自成进程组, 停止时可以整组杀掉
# (pnpm dev 会派生 vite 子进程, 只杀父进程会留下孤儿占着端口)
# 注意 setsid 自己会 fork, 所以不能直接记录 $!, 那是个转瞬即逝的中间进程;
# 让被拉起的 bash 自己写下 $$ 再 exec, pid 才是真正的服务进程, 也是新进程组的组长
spawn() {
  local name=$1 dir=$2 pf i=0
  shift 2
  pf="$(pid_file "$name")"
  rm -f "$pf"
  # 三处重定向都是必须的, 否则从脚本/工具里调用 ./dev.sh start 会看起来"卡住":
  #   1. 被拉起的服务: stdin 接 /dev/null, stdout/stderr 进日志文件
  #   2. 外层子 shell 自己也要脱开调用方的 stdout —— 实测这个子 shell 会残留下来
  #      (ppid=1, 一直睡着), 手里还攥着调用方的 stdout 管道, 调用方等不到 EOF 就一直挂着
  (cd "$dir" && setsid bash -c 'echo $$ >"$1"; shift; exec "$@"' bash "$pf" "$@" \
    </dev/null >"$LOG_DIR/$name.log" 2>&1 &) </dev/null >/dev/null 2>&1
  while [ ! -s "$pf" ] && [ "$i" -lt 50 ]; do
    i=$((i + 1))
    sleep 0.1
  done
  [ -s "$pf" ] || die "$name 启动失败, 看日志: ./dev.sh logs $name"
}

# 只靠 /proc 找监听某端口的进程, 不依赖 ss / lsof
#
# 精简版 ss: /proc/net/tcp{,6} 里找 st=0A(LISTEN) 且本地端口匹配的行, 取它的 inode,
# 再去 /proc/*/fd 里找哪个进程持有这个 socket inode。
# 容器镜像里经常没装 ss 和 lsof, 之前这种环境下 port_owner 永远返回空,
# 报错信息就变成"可能不在当前 PID 命名空间", 把人往错方向带
port_owner_proc() {
  local port=$1 hexport inode pid
  hexport="$(printf '%04X' "$port")"
  for f in /proc/net/tcp /proc/net/tcp6; do
    [ -r "$f" ] || continue
    while read -r _ local_addr _ st _ _ _ _ _ inode _; do
      [ "$st" = "0A" ] || continue
      [ "${local_addr##*:}" = "$hexport" ] || continue
      for fd in /proc/[0-9]*/fd/*; do
        if [ "$(readlink "$fd" 2>/dev/null)" = "socket:[$inode]" ]; then
          pid="${fd#/proc/}"
          echo "${pid%%/*}"
          return 0
        fi
      done
    done < "$f"
  done
  return 1
}

# 查端口被谁占着, 返回 "pid/命令" 或空串
port_owner() {
  local port=$1 out=''
  if command -v ss >/dev/null 2>&1; then
    out="$(ss -ltnpH "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*,fd=[0-9]*' | head -1 | cut -d= -f2 | cut -d, -f1)"
  fi
  if [ -z "$out" ] && command -v lsof >/dev/null 2>&1; then
    out="$(lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null | head -1)"
  fi
  if [ -z "$out" ]; then
    out="$(port_owner_proc "$port" || true)"
  fi
  [ -z "$out" ] && return 1
  echo "$out/$(ps -p "$out" -o comm= 2>/dev/null)"
}

# 端口被别的进程占着就直接报错, 否则 vite 会自动换端口, 联调地址对不上
ensure_free() {
  local port=$1 name=$2 owner
  port_open "$port" && ! alive "$name" || return 0
  # 查不到占用者说明进程不在当前 PID 命名空间里(容器内外混用), 只能到对应环境里停
  owner="$(port_owner "$port" || echo '查不到进程, 可能不在当前 PID 命名空间')"
  die "端口 $port 被 $owner 占用($name 要用), 处理掉再启动, 或 ./dev.sh stop --force"
}

# Redis: 已在跑就复用; 否则优先本机 redis-server, 再退回 docker
start_redis() {
  if port_open "$REDIS_PORT"; then
    info "Redis 已在 $REDIS_PORT 运行, 复用"
    return 0
  fi
  if command -v redis-server >/dev/null 2>&1; then
    info "启动本机 redis-server"
    spawn redis "$ROOT" redis-server --port "$REDIS_PORT" --save ''
  elif command -v docker >/dev/null 2>&1; then
    info "本机没有 redis-server, 用 docker 起一个 ($REDIS_IMAGE)"
    docker image inspect "$REDIS_IMAGE" >/dev/null 2>&1 || docker pull "$REDIS_IMAGE" >/dev/null
    docker rm -f "$REDIS_CONTAINER" >/dev/null 2>&1
    docker run -d --name "$REDIS_CONTAINER" -p "$REDIS_PORT:6379" "$REDIS_IMAGE" >/dev/null \
      || die "docker 启动 Redis 失败"
    touch "$RUN_DIR/redis.docker"
  else
    die "需要 Redis 但既没有 redis-server 也没有 docker, 后端会启动失败"
  fi
  wait_port "$REDIS_PORT" redis 30
}

# 后端: 先编译再跑二进制, 这样 pid 就是真正的服务进程, 停止/重启不会留孤儿
# 工作目录必须是 cmd/, 配置里的 ../config.yml、gvb.db、../public/uploaded 都是相对它的
start_server() {
  info "编译后端"
  (cd "$ROOT/gin-blog-server" && go build -o "$RUN_DIR/gvb-server" ./cmd) \
    || die "后端编译失败"
  info "启动后端 :$SERVER_PORT"
  spawn server "$ROOT/gin-blog-server/cmd" "$RUN_DIR/gvb-server"
  wait_port "$SERVER_PORT" server 30
}

# 前端: .env.development 里 VITE_USE_MOCK 默认是 true(纯前端预览用),
# 联调要打到真后端, 所以在命令行覆盖 —— vite 里 shell 环境变量优先级高于 .env 文件
start_web() {
  local name=$1 dir=$2 port=$3
  [ -d "$dir/node_modules" ] || {
    info "$name 安装依赖"
    (cd "$dir" && pnpm install) || die "$name pnpm install 失败"
  }
  info "启动 $name :$port (VITE_USE_MOCK=false)"
  # vite.config 里的端口是写死的, 端口被覆盖时(--port)要一起传给 vite, 否则还是去抢默认端口
  spawn "$name" "$dir" env VITE_USE_MOCK=false pnpm dev --port "$port" --strictPort
  wait_port "$port" "$name" 60
}

stop_one() {
  local name=$1 f pid
  f="$(pid_file "$name")"
  [ -f "$f" ] || return 0
  pid="$(cat "$f")"
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
    for _ in 1 2 3 4 5; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    kill -KILL "-$pid" 2>/dev/null
    # 杀不掉就把 pid 文件留着: 删了之后 alive() 恒为假, status 会显示成
    # "非本脚本启动", stop 也再也管不到它, 只能手动去找进程
    if kill -0 "$pid" 2>/dev/null; then
      warn "$name (pid $pid) 没有停掉, 保留 pid 文件; 需要时手动 kill -9 $pid"
      return 1
    fi
    info "已停止 $name (pid $pid)"
  fi
  rm -f "$f"
}

do_stop() {
  stop_one admin
  stop_one front
  stop_one server
  stop_one redis
  # pid 文件丢了(手动删过, 或进程是别的环境起的)时按端口兜底,
  # 会杀掉占着这四个端口的任意进程, 所以要显式加 --force
  if [ "${1:-}" = "--force" ]; then
    local owner pid
    for port in "$ADMIN_PORT" "$FRONT_PORT" "$SERVER_PORT"; do
      port_open "$port" || continue
      owner="$(port_owner "$port" || true)"
      pid="${owner%%/*}"
      if [ -n "$pid" ]; then
        kill -TERM "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
        sleep 1
        kill -KILL "-$pid" 2>/dev/null
        info "已强制停止占用 $port 的进程 $owner"
      else
        warn "端口 $port 仍被占用但查不到进程, 可能不在当前 PID 命名空间"
      fi
    done
  fi
  if [ -f "$RUN_DIR/redis.docker" ]; then
    docker rm -f "$REDIS_CONTAINER" >/dev/null 2>&1 && info "已停止 Redis 容器"
    rm -f "$RUN_DIR/redis.docker"
  fi
}

# 初始化基础数据(菜单/资源/角色/默认用户/网站配置), 可重复执行, 已存在的会跳过
#
# --demo 再灌一批样例内容(分类/标签/文章/评论/留言/友链): 空库能验证"服务起得来",
# 但列表分页、归档分组、评论回复这些必须有内容才看得出问题
do_seed() {
  info "初始化基础数据"
  (cd "$ROOT/gin-blog-server/cmd" && sh generate_data.sh) || die "初始化基础数据失败"
  if [ -n "$DEMO" ]; then
    info "灌入样例内容"
    (cd "$ROOT/gin-blog-server/cmd/generate-data" && go run main.go -t demo) \
      || die "样例内容初始化失败"
  fi
  info "默认账号: admin / 123456, guest / 123456"
}

do_start() {
  command -v go >/dev/null 2>&1 || die "未找到 go"
  command -v pnpm >/dev/null 2>&1 || die "未找到 pnpm"

  start_redis
  # 每次启动都对账一次基础数据: 切换分支后新增的接口资源 / 菜单 / 角色要同步到库里,
  # 否则后台接口会因为资源表里没有而 404 或权限不对。脚本可重复执行, 已存在的跳过。
  do_seed

  ensure_free "$SERVER_PORT" server
  ensure_free "$FRONT_PORT" front
  ensure_free "$ADMIN_PORT" admin
  start_server
  start_web front "$ROOT/gin-blog-front" "$FRONT_PORT"
  start_web admin "$ROOT/gin-blog-admin" "$ADMIN_PORT"

  echo
  info "全部就绪"
  echo "  博客前台  http://localhost:$FRONT_PORT"
  echo "  博客后台  http://localhost:$ADMIN_PORT   (admin / 123456)"
  echo "  后端接口  http://localhost:$SERVER_PORT/api"
  echo "  Swagger   http://localhost:$SERVER_PORT/swagger/index.html"
  echo "  日志      ./dev.sh logs [server|front|admin|redis]"
}

do_status() {
  local name port
  for entry in "redis:$REDIS_PORT" "server:$SERVER_PORT" "front:$FRONT_PORT" "admin:$ADMIN_PORT"; do
    name="${entry%%:*}"
    port="${entry##*:}"
    if port_open "$port"; then
      if alive "$name"; then
        printf '  %-7s 运行中  端口 %-5s pid %s\n' "$name" "$port" "$(cat "$(pid_file "$name")")"
      elif [ "$name" = redis ] && [ -f "$RUN_DIR/redis.docker" ]; then
        printf '  %-7s 运行中  端口 %-5s docker 容器 %s\n' "$name" "$port" "$REDIS_CONTAINER"
      else
        printf '  %-7s 运行中  端口 %-5s (非本脚本启动)\n' "$name" "$port"
      fi
    else
      printf '  %-7s 未运行  端口 %s\n' "$name" "$port"
    fi
  done
}

# 从零开始: 库文件挪走 + 清 Redis, 再走一遍首次启动(建表 + 灌基础数据)
#
# 库不删而是备份成 gvb.db.bak: 里面通常是攒了一阵子的测试数据(文章/评论),
# 手一抖就没了。*.db 已经在 gin-blog-server/.gitignore 里, 不会进仓库
# 上传的图片留着不动, 数据库里对它们的引用没了, 但文件本身无害
do_fresh() {
  do_stop "$FORCE"
  if [ -f "$DB_FILE" ]; then
    mv -f "$DB_FILE" "$DB_FILE.bak"
    info "旧库已备份为 $(basename "$DB_FILE").bak, 要恢复就把它改回来"
  fi

  # 我们自己起的 Redis 已经随 do_stop 一起没了, 新起的就是空的;
  # 复用的外部 Redis 得手动清掉 DB 7, 否则点赞/浏览量/在线用户还是旧的
  if port_open "$REDIS_PORT"; then
    if command -v redis-cli >/dev/null 2>&1; then
      redis-cli -n 7 flushdb >/dev/null 2>&1 && info "已清空外部 Redis 的 DB 7"
    else
      warn "外部 Redis 在跑但没有 redis-cli, DB 7 里的旧数据(点赞/浏览量)还留着"
    fi
  fi

  do_start
}

cmd="${1:-start}"
shift || true

case "$cmd" in
  start)
    parse_flags "$@"
    do_start
    ;;
  fresh)
    parse_flags "$@"
    do_fresh
    ;;
  stop)
    parse_flags "$@"
    do_stop "$FORCE"
    ;;
  restart)
    parse_flags "$@"
    do_stop "$FORCE"
    do_start
    ;;
  status) do_status ;;
  seed)
    parse_flags "$@"
    do_seed
    ;;
  logs)
    name="${1:-server}"
    [ -f "$LOG_DIR/$name.log" ] || die "没有 $name 的日志"
    tail -f "$LOG_DIR/$name.log"
    ;;
  *)
    echo "用法: ./dev.sh [start|stop|restart|fresh|status|seed|logs <name>] [--force] [--demo]"
    echo "      fresh            从零启动: 旧库备份为 gvb.db.bak, 清 Redis, 重新建表灌数据"
    echo "      --force          stop / restart / fresh 可加, pid 文件丢了时按端口强杀"
    echo "      --demo           start / fresh / seed 可加, 额外灌一批样例文章/评论/留言/友链"
    exit 1
    ;;
esac
