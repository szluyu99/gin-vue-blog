#!/bin/bash

# 用法:
#   ./bootstrap.sh            # MySQL 四容器 + 源码构建 (默认, 与旧版一致)
#   ./bootstrap.sh lite       # SQLite 三容器 + 源码构建
#   ./bootstrap.sh pull       # MySQL 四容器 + 直接拉 GHCR 预构建镜像
#   ./bootstrap.sh lite pull  # SQLite 三容器 + 拉 GHCR 镜像
#   ./bootstrap.sh dev        # MySQL 四容器 + 本机 pnpm 打包前端
#   ./bootstrap.sh caddy      # 叠加 Caddy 自动 HTTPS (可与 lite / pull 组合)
#
# 第一次运行会生成 start/.env (数据库密码) 和 start/.env.secrets (签名密钥/初始管理员密码)。

DEPLOY_MODE=mysql   # mysql | lite
BUILD_MODE=build    # build | pull
LOCAL_BUILD=0
USE_CADDY=0

for arg in "$@"; do
  case "$arg" in
    lite) DEPLOY_MODE=lite ;;
    pull) BUILD_MODE=pull ;;
    dev) LOCAL_BUILD=1 ;;
    caddy) USE_CADDY=1 ;;
    -h|--help)
      sed -n '3,9p' "$0"
      exit 0
      ;;
    *)
      echo "未知参数: $arg (可用: lite / pull / dev / caddy)" >&2
      exit 1
      ;;
  esac
done

if [ "$LOCAL_BUILD" = "1" ] && [ "$BUILD_MODE" = "pull" ]; then
  echo "dev 和 pull 不能同时使用" >&2
  exit 1
fi

if [ "$LOCAL_BUILD" = "1" ]; then
  # 开发环境, 使用本机的 pnpm 环境打包 (相对于 start/Dockerfile 的路径)
  export WEB_BUILD_CONTEXT="../build/web"
  ./build_web.sh
else
  # 源码构建, 用 docker 里的 node 打包
  export WEB_BUILD_CONTEXT="../.."
fi

gen_secret() {
  if command -v openssl > /dev/null 2>&1; then
    openssl rand -hex 32
  else
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

# 本机独有的签名密钥 (JWT / session) 和管理员初始密码, 只在文件不存在时生成
# config.docker.yml 是 release 模式, 后端启动时会拒绝空值和仓库里的示例密钥
SECRET_FILE=start/.env.secrets
if [ ! -f "$SECRET_FILE" ]; then
  {
    echo "# 本机自动生成的密钥, 不要提交到仓库, 删掉后 bootstrap.sh 会重新生成"
    echo "# 注意: 更换 JWT_SECRET / SESSION_SALT 后所有已签发的 token 和 session 立即失效"
    echo "JWT_SECRET=$(gen_secret)"
    echo "SESSION_SALT=$(gen_secret)"
    echo "# 数据库里的管理员还是默认密码时, 首次启动会被重置成这个值"
    echo "INITIAL_ADMIN_PASSWORD=$(gen_secret | cut -c1-20)"
  } > "$SECRET_FILE"
  chmod 600 "$SECRET_FILE"
  echo "已生成 $SECRET_FILE"
fi

# 兼容旧版本生成的 .env.secrets: 补上管理员初始密码
if ! grep -q '^INITIAL_ADMIN_PASSWORD=' "$SECRET_FILE"; then
  echo "INITIAL_ADMIN_PASSWORD=$(gen_secret | cut -c1-20)" >> "$SECRET_FILE"
  echo "已给 $SECRET_FILE 补充 INITIAL_ADMIN_PASSWORD"
fi

# 读取 start/.env 里的值: shell 环境优先, 和 docker compose 的插值顺序一致。
# 模板里有 "SERVER_NAME=localhost # 域名" 这种行尾注释, 一并去掉。
env_value() {
  local value
  # 变量名都是脚本里写死的, 这里用 eval 取当前环境里的值 (dash 不支持 ${!name})
  eval "value=\${$1-}"
  if [ -n "$value" ]; then
    printf '%s' "$value"
    return
  fi
  grep "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- \
    | sed -e 's/[[:space:]]#.*$//' -e 's/[[:space:]]*$//'
}

# 数据库密码不再写死在仓库里: 从模板生成 .env 并填入随机密码
ENV_FILE="$(pwd)/start/.env"
if [ ! -f "$ENV_FILE" ]; then
  redis_pwd=$(gen_secret | cut -c1-24)
  mysql_pwd=$(gen_secret | cut -c1-24)
  sed -e "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=$redis_pwd|" \
      -e "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=$mysql_pwd|" \
      start/.env.example > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "已生成 $ENV_FILE (数据库密码随机生成)"
fi

# nginx 会挂载 start/server.crt 与 server.key; 文件不存在时 Docker 会把挂载点
# 建成目录, 之后真放了证书反而起不来(报 is a directory)。先放空占位文件,
# 需要 https 时直接覆盖内容即可。这两个是运行时文件, 已在 .gitignore 里,
# 真实证书和私钥不会因为 git add -A 被提交
for cert_file in start/server.crt start/server.key; do
  if [ -d "$cert_file" ]; then
    rmdir "$cert_file" 2>/dev/null || true
  fi
  if [ ! -e "$cert_file" ]; then
    : > "$cert_file"
  fi
done

# fork 部署: CI 把镜像推到 fork owner 的 GHCR 名下, compose 的镜像名要跟着走,
# 否则 pull 永远拉上游公共镜像 (private 包的 docker login 也不起作用)。
# 显式配置优先; 没有就从 origin 推断, 非 GitHub 远程 / tarball 部署退回上游
image_owner=$(env_value GVB_IMAGE_OWNER)
if [ -z "$image_owner" ]; then
  origin_url=$(git remote get-url origin 2>/dev/null || true)
  image_owner=$(printf '%s' "$origin_url" \
    | sed -nE 's#.*github\.com[:/]+([^/]+)/.*#\1#p' | tr 'A-Z' 'a-z')
fi
if [ -n "$image_owner" ]; then
  export GVB_IMAGE_OWNER="$image_owner"
  if [ "$image_owner" != "szluyu99" ]; then
    echo "按仓库地址使用镜像 owner: $image_owner (可在 .env 里用 GVB_IMAGE_OWNER 覆盖)"
  fi
fi

cd start
# 新版 Docker 的 compose 是插件形式(docker compose), 老版本是独立命令(docker-compose)
if docker compose version > /dev/null 2>&1; then
  COMPOSE="docker compose"
else
  COMPOSE="docker-compose"
fi

COMPOSE_FILES="-f docker-compose.yml"

# 从 caddy 模式切回普通模式: gvb-caddy 以 restart: always 常驻并占着 80/443,
# 新 compose 文件集合里没有这个服务时它不会被停掉, 重建的 gvb-web 绑定端口
# 会直接失败 (Bind for 0.0.0.0:80 failed)
if [ "$USE_CADDY" != "1" ] && docker inspect gvb-caddy > /dev/null 2>&1; then
  echo "检测到上次以 caddy 模式部署的 gvb-caddy, 先停止并删除 (否则 80/443 会被占用)" >&2
  docker stop gvb-caddy > /dev/null 2>&1 || true
  docker rm gvb-caddy > /dev/null 2>&1 || true
fi

if [ "$DEPLOY_MODE" = "mysql" ]; then
  COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.mysql.yml"
fi
if [ "$USE_CADDY" = "1" ]; then
  # Caddy 负责 TLS, nginx 只做回环端口的静态文件和反向代理。
  # 用 export 覆盖 .env 里的 USE_HTTPS, 避免 nginx 自己在容器里再开一套 https;
  # WEB_BIND / WEB_TLS_BIND 是 compose 插值, 必须在 shell 环境里导出。
  export USE_HTTPS=false
  export WEB_BIND=127.0.0.1:8080
  export WEB_TLS_BIND=127.0.0.1:8443

  # 后台独立域名: Caddy 只为 Caddyfile 里列出的站点申请证书, 不补这一段
  # 第二个域名根本不会被监听。站点地址不能为空, 所以按需拼一份生成文件,
  # 没配后台域名时仍然挂原模板。
  caddy_src=${CADDYFILE:-$(env_value CADDYFILE)}
  caddy_src=${caddy_src:-Caddyfile}
  admin_name=$(env_value ADMIN_SERVER_NAME)
  server_name=$(env_value SERVER_NAME)
  if [ -n "$admin_name" ] && [ "$admin_name" != "$server_name" ]; then
    caddy_gen=Caddyfile.generated
    if ! cp "$caddy_src" "$caddy_gen"; then
      echo "找不到 Caddyfile 模板 $caddy_src" >&2
      exit 1
    fi
    case "$caddy_src" in
      *internal*) tls_line="tls internal" ;;
      *) tls_line="" ;;
    esac
    {
      printf '\n# 后台独立域名: 由 bootstrap.sh 按 ADMIN_SERVER_NAME 生成\n%s {\n' "$admin_name"
      [ -n "$tls_line" ] && printf '\t%s\n' "$tls_line"
      # 保留原始 Host, nginx 靠 server_name 才能把请求分到后台那个 server 块
      printf '\tencode zstd gzip\n\treverse_proxy gvb-web:80 {\n\t\theader_up Host {host}\n\t}\n}\n'
    } >> "$caddy_gen"
    export CADDYFILE=$caddy_gen
    echo "Caddy 同时为后台域名 $admin_name 申请证书"
  fi

  COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.caddy.yml"
fi

# 不再先 stop/rm 所有容器: compose up 会只重建配置或镜像有变化的服务,
# 手动先停一遍等于多一次没必要的停机。
if [ "$BUILD_MODE" = "pull" ]; then
  echo "拉取 GHCR 预构建镜像并启动 ($DEPLOY_MODE 模式)"
  # 拉取失败不能继续: 本地通常已有同名旧镜像, compose up 会静默用它启动,
  # 脚本退出码还是 0, 用户会以为升级成功, 实际还是旧版本
  if ! $COMPOSE $COMPOSE_FILES pull; then
    echo "拉取镜像失败, 已停止, 避免继续用本地旧镜像启动。请检查网络 / GHCR 登录状态后重试" >&2
    exit 1
  fi
  $COMPOSE $COMPOSE_FILES up -d --no-build
else
  echo "从源码构建并启动 ($DEPLOY_MODE 模式)"
  $COMPOSE $COMPOSE_FILES up -d --build
fi
