#!/bin/bash
# 清理本项目构建的 Docker 容器

stop_and_remove_container() {
  container_name=$1
  # 精确匹配: 前缀查询会把 gvb-web-copy 之类的容器也当成目标
  if docker ps -a --format '{{.Names}}' | grep -qx "$container_name"; then
    docker stop $container_name
    docker rm $container_name
    echo "已经停止并删除容器 $container_name"
  else
    echo "未找到容器 $container_name"
  fi
}

# Caddy 模式会多一个容器, 不清理的话它继续占着 80/443, 下次 bootstrap 起不来
stop_and_remove_container "gvb-caddy"
stop_and_remove_container "gvb-web"
stop_and_remove_container "gvb-server"
stop_and_remove_container "gvb-redis"
stop_and_remove_container "gvb-mysql"

echo "本项目相关 Docker 容器清理完成"