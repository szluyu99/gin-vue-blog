#!/bin/bash

# 用 = 而不是 ==: == 是 bash 扩展, 用 sh(dash) 执行时会报错并被当成 false,
# 导致 `sh bootstrap.sh dev` 静默走到生产分支
if [ "$1" = "dev" ]; then
  # 开发环境, 使用本机的 pnpm 环境打包 (相对于 start/Dockerfile 的路径)
  export WEB_BUILD_CONTEXT="../build/web"
  ./build_web.sh
else
  # 生产环境, 使用 docker 容器的 node 打包
  export WEB_BUILD_CONTEXT="../.."
fi

# 清理旧容器
./clean_docker.sh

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

# 数据库密码不再写死在仓库里: 从模板生成 .env 并填入随机密码
ENV_FILE=start/.env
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
# 需要 https 时直接覆盖内容即可。
for cert_file in start/server.crt start/server.key; do
  if [ -d "$cert_file" ]; then
    rmdir "$cert_file" 2>/dev/null || true
  fi
  if [ ! -e "$cert_file" ]; then
    : > "$cert_file"
  fi
done

# 启动新容器
cd start
# 新版 Docker 的 compose 是插件形式(docker compose), 老版本是独立命令(docker-compose)
if docker compose version > /dev/null 2>&1; then
  docker compose up -d --build
else
  docker-compose up -d --build
fi
