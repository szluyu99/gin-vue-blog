package utils

import (
	"bufio"
	"crypto/tls"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"gopkg.in/gomail.v2"
)

// 起一个只会最基本命令的 SMTPS 服务器, 证书是 httptest 自签的
func startFakeSMTPS(t *testing.T) (host string, port int) {
	t.Helper()
	hs := httptest.NewTLSServer(nil)
	cert := hs.TLS.Certificates[0]
	hs.Close()

	ln, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{cert}})
	assert.Nil(t, err)
	t.Cleanup(func() { ln.Close() })

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go serveFakeSMTP(conn)
		}
	}()

	addr := ln.Addr().(*net.TCPAddr)
	return "127.0.0.1", addr.Port
}

func serveFakeSMTP(conn net.Conn) {
	defer conn.Close()
	r := bufio.NewReader(conn)
	write := func(s string) { conn.Write([]byte(s + "\r\n")) }
	write("220 fake ESMTP")
	inData := false
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		if inData {
			if line == "." {
				inData = false
				write("250 queued")
			}
			continue
		}
		cmd := strings.ToUpper(strings.SplitN(line, " ", 2)[0])
		switch cmd {
		case "EHLO", "HELO":
			write("250-fake")
			write("250 AUTH PLAIN")
		case "AUTH":
			write("235 ok")
		case "MAIL", "RCPT", "RSET", "NOOP":
			write("250 ok")
		case "DATA":
			inData = true
			write("354 go")
		case "QUIT":
			write("221 bye")
			return
		default:
			write("502 ?")
		}
	}
}

func testMessage() *gomail.Message {
	m := gomail.NewMessage()
	m.SetHeader("From", "blog@example.com")
	m.SetHeader("To", "user@example.com")
	m.SetHeader("Subject", "hi")
	m.SetBody("text/plain", "hello")
	return m
}

// 默认必须校验证书: 自签 / 冒充的服务器连不上, 授权码不会发出去
func TestSMTPDialerVerifiesCertByDefault(t *testing.T) {
	host, port := startFakeSMTPS(t)

	d := newSMTPDialer(host, port, "user", "secret", false)
	d.SSL = true
	err := sendMessage(d, testMessage())
	assert.NotNil(t, err)
	assert.Contains(t, err.Error(), "certificate")
}

// 显式打开 InsecureSkipVerify 时 (自建服务器自签证书) 可以发出去
func TestSMTPDialerInsecureSkipVerifyOptIn(t *testing.T) {
	host, port := startFakeSMTPS(t)

	d := newSMTPDialer(host, port, "user", "secret", true)
	d.SSL = true
	assert.Nil(t, sendMessage(d, testMessage()))
}

// SMTP 服务器接受 TCP 连接后一句话都不回: 以前 gomail 只有建连超时,
// 协议读写会永远阻塞, 注册接口跟着挂住。整次发送必须有 deadline。
func TestSendMessageTimesOutOnSilentServer(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	assert.Nil(t, err)
	t.Cleanup(func() { ln.Close() })

	// 持续 accept 并持有连接, 但一个字节都不写
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				buf := make([]byte, 1)
				_, _ = c.Read(buf) // 读到客户端关闭 / deadline 为止, 保持连接打开
				c.Close()
			}(conn)
		}
	}()

	oldTimeout := smtpSendTimeout
	smtpSendTimeout = 300 * time.Millisecond
	t.Cleanup(func() { smtpSendTimeout = oldTimeout })

	addr := ln.Addr().(*net.TCPAddr)
	d := newSMTPDialer("127.0.0.1", addr.Port, "", "", false)
	d.SSL = false

	done := make(chan error, 1)
	go func() { done <- sendMessage(d, testMessage()) }()

	select {
	case err := <-done:
		assert.NotNil(t, err, "服务器不说话时应该超时报错")
	case <-time.After(3 * time.Second):
		t.Fatal("发送邮件没有超时, 一直阻塞")
	}
}
