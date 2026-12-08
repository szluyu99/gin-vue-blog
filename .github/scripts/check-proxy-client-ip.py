#!/usr/bin/env python3
"""校验反向代理链路没有把访客 IP 覆盖成代理容器自己的地址。

用法: check-proxy-client-ip.py <SQLite 目录> <登录用户名> <代理容器 IP>

CI 的 deploy-caddy 作业先通过 Caddy 走一次失败登录, 后端会把来源 IP 写进 login_log;
这里读该用户名的最后一条记录, 确认它不是 Caddy 容器的内网地址。
nginx 模板曾经把 X-Forwarded-For 覆盖成 $remote_addr, 于是所有访客都变成同一个
Caddy 容器 IP: 按 IP 的限流、登录失败锁定和访客统计会一起失准。
"""
import glob
import os
import sqlite3
import sys


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    db_dir, username, proxy_ip = sys.argv[1:]
    dbs = glob.glob(os.path.join(db_dir, '*.db'))
    if not dbs:
        sys.exit('找不到 SQLite 数据库: %s' % db_dir)

    conn = sqlite3.connect(max(dbs, key=os.path.getmtime))
    row = conn.execute(
        'select ip_address, ip_source from login_log where username = ? order by id desc limit 1',
        (username,),
    ).fetchone()
    if not row:
        sys.exit('login_log 里没有 %s 的记录' % username)

    ip, source = row
    print('login_log 来源 IP: %s (%s)' % (ip, source))
    if not ip:
        sys.exit('来源 IP 为空')
    if ip == proxy_ip:
        sys.exit('来源 IP 仍是代理容器 IP %s, X-Forwarded-For 被覆盖了' % proxy_ip)


if __name__ == '__main__':
    main()
