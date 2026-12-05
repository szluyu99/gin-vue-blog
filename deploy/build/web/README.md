# 二次开发指南

## 方法一：不依赖本地 pnpm 环境进行打包

执行 `./bootstrap.sh`（MySQL 四容器）或 `./bootstrap.sh lite`（SQLite 三容器）。

## 方法二：依赖本地 pnpm 环境进行打包

执行 `./bootstrap.sh dev`

## 方法三：不构建，直接用 CI 产物

执行 `./bootstrap.sh pull` 或 `./bootstrap.sh lite pull`，拉 GHCR 上的 `gvb-web` / `gvb-server` 镜像。
