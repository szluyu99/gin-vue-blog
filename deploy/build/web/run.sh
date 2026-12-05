#!/usr/bin/env sh

# 将模板 conf 配置文件注入对应环境变量, 生成到指定文件夹
set -eu
if [ "$USE_HTTPS" = "true" ]; then
	envsubst '${SERVER_NAME} ${BACKEND_HOST} ${SERVER_PORT}' < /etc/nginx/conf.d/default.conf.ssl.template > /etc/nginx/conf.d/default.conf
else
	envsubst '${SERVER_NAME} ${BACKEND_HOST} ${SERVER_PORT}' < /etc/nginx/conf.d/default.conf.template > /etc/nginx/conf.d/default.conf
fi
# 可选的「后台独立域名」: 只有 ADMIN_SERVER_NAME 非空、且不和主域名相同时才生成。
# 相同的话 server_name 会重复, 后台继续走主域名的 /admin 即可。
ADMIN_SERVER_NAME="${ADMIN_SERVER_NAME:-}"
if [ -n "$ADMIN_SERVER_NAME" ] && [ "$ADMIN_SERVER_NAME" != "$SERVER_NAME" ]; then
	if [ "$USE_HTTPS" = "true" ]; then
		envsubst '${ADMIN_SERVER_NAME} ${BACKEND_HOST} ${SERVER_PORT}' < /etc/nginx/conf.d/admin.conf.ssl.template > /etc/nginx/conf.d/admin.conf
	else
		envsubst '${ADMIN_SERVER_NAME} ${BACKEND_HOST} ${SERVER_PORT}' < /etc/nginx/conf.d/admin.conf.template > /etc/nginx/conf.d/admin.conf
	fi
else
	rm -f /etc/nginx/conf.d/admin.conf
fi
# rm /etc/nginx/conf.d/default.conf.template
# rm /etc/nginx/conf.d/default.conf.ssl.template
exec "$@"
