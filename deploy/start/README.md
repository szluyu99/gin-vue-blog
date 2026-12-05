# 启动方式

建议在 `deploy` 目录执行 `bootstrap.sh`，它会生成密钥、选择 compose 配置并启动。
也可以进入本目录手动执行：

```bash
# 三容器 + SQLite (默认)
docker compose up -d

# 四容器 + MySQL
docker compose -f docker-compose.yml -f docker-compose.mysql.yml up -d

# 用 GHCR 预构建镜像 (不本地构建)
docker compose pull && docker compose up -d --no-build
```

> 前提是 `start/.env` 和 `start/.env.secrets` 已经存在（第一次跑 `bootstrap.sh` 时生成），
> 否则 compose 会报错。旧版 Docker 没有 compose 插件时，把 `docker compose` 换成 `docker-compose`。

服务之间按 compose 服务名互连（`gvb-server`、`gvb-redis`、`gvb-mysql`），
不再固定网段和 IP；数据、上传文件都在 `${DATA_DIRECTORY}` 下。
