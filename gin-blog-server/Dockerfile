# 多架构构建时在构建机架构上编译, 把 GOOS/GOARCH 指到目标平台,
# 避免在 QEMU 里跑整个 Go 编译; 两个二进制都是纯 Go (sqlite 用 modernc)。
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /gvb

COPY go.mod go.mod
COPY go.sum go.sum
RUN go env -w GO111MODULE=on \
    && go env -w GOPROXY=https://goproxy.cn,direct \
    && go mod download
COPY . .
RUN cd cmd && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -o server .
# 权限数据(资源/菜单/角色)以代码为准, 由 generate-data 初始化, 见 docker-entrypoint.sh
RUN cd cmd/generate-data && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -o /gvb/cmd/generate-data-bin .

FROM alpine:3.25
ENV WORK_PATH /gvb
WORKDIR ${WORK_PATH}
COPY --from=0 ${WORK_PATH}/cmd/server .
COPY --from=0 ${WORK_PATH}/cmd/generate-data-bin ./generate-data
COPY --from=0 ${WORK_PATH}/config.docker.yml .
COPY --from=0 ${WORK_PATH}/assets/ip2region.xdb ./assets/ip2region.xdb
COPY --from=0 ${WORK_PATH}/assets/templates ./assets/templates
COPY docker-entrypoint.sh /docker-entrypoint.sh
# 健康检查走 /healthz(会 ping 一次数据库)。SERVER_PORT 在 compose 里带冒号(如 :8765),
# 这里先去掉冒号再拼 URL
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --retries=3 CMD sh -c 'port=`echo ${SERVER_PORT:-8765} | tr -d :`; wget -qO- "http://127.0.0.1:$port/api/healthz" > /dev/null || exit 1'
RUN chmod a+x /docker-entrypoint.sh
EXPOSE 8765

ENTRYPOINT ["/docker-entrypoint.sh"]