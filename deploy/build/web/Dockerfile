# 与根目录 Dockerfile 使用同一个 nginx 版本
FROM nginx:1.30.8-alpine
# 这份是用于从本地的静态资源构建镜像的 Dockerfile

# 将 Nginx 配置文件模板拷到容器中
COPY default.conf.template /etc/nginx/conf.d/default.conf.template
COPY default.conf.ssl.template /etc/nginx/conf.d/default.conf.ssl.template
# 可选的后台独立域名(ADMIN_SERVER_NAME), 不配置时 run.sh 不会生成 admin.conf
COPY admin.conf.template /etc/nginx/conf.d/admin.conf.template
COPY admin.conf.ssl.template /etc/nginx/conf.d/admin.conf.ssl.template

# 静态资源 拷到容器
ADD dist_blog/ /usr/share/nginx/html/
ADD dist_admin/ /usr/share/nginx/html/admin

# 初始化脚本, 根据环境变量和模板生成 Nginx 配置文件
COPY ./run.sh /docker-entrypoint.sh
RUN chmod a+x /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]

# 每次容器启动时执行
CMD [ "nginx", "-g", "daemon off;" ]

EXPOSE 80
EXPOSE 443

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1/ > /dev/null || exit 1