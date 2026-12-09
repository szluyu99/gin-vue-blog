package utils

import (
	"bytes"
	"crypto/tls"
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"github.com/k3a/html2text"
	"github.com/thanhpk/randstr"
	"github.com/vanng822/go-premailer/premailer"
	"gopkg.in/gomail.v2"
	"html/template"
	"io"
	"log/slog"
	"net"
	"net/smtp"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// 注册的核心思想即发送邮件的同时创建code存储在本地redis中，当用户点击验证链接时即向sever发出code数据，如果这个数据在redis中存在，则验证成功，否则失败
type EmailData struct {
	URL      template.URL // 验证链接
	UserName string       // 用户名即邮箱地址
	Subject  string       // 邮件主题
	Template string       // 模板文件名, 为空时用注册邮件模板

	// 评论/回复提醒模板用到的字段, 其它模板不用时留空即可
	Commenter string // 触发者昵称
	Action    string // 评论了你的文章 / 回复了你的评论
	Title     string // 文章标题
	Content   string // 评论内容(已反转义, 模板会再转义)
}

// 将邮箱地址转换成小写，并去除空格
// 格式化邮件地址可以防止写错大小写重复注册，同时给用户预留犯错空间，输入空格和大小写错误也能正常处理
func Format(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// 生成随机字符串
func GetCode() string {
	code := randstr.String(24)
	return code
}

// 生成注册验证链接
// baseURL 由调用方按 SITE_URL / 请求 Host 拼好, 不再用 Server.Port:
// 之前 docker 部署时生成的是 localhost:8765 的链接, 收件人根本打不开。
func GetEmailVerifyURL(baseURL, info string) string {
	return fmt.Sprintf("%s/api/email/verify?info=%s", strings.TrimRight(baseURL, "/"), url.QueryEscape(info))
}

// 生成注册邮件数据
func GetEmailData(email, info, baseURL string) *EmailData {
	return &EmailData{
		URL:      template.URL(GetEmailVerifyURL(baseURL, info)),
		UserName: email,
		Subject:  "请完成帐号注册",
		Template: "email-verify.tpl",
	}
}

// 生成重置密码邮件数据
// resetURL 是前端页面地址(带一次性 code), 由 handle 层按 SITE_URL / 请求 Host 拼好
func GetResetPasswordEmailData(email, resetURL string) *EmailData {
	return &EmailData{
		URL:      template.URL(resetURL),
		UserName: email,
		Subject:  "重置你的账号密码",
		Template: "email-reset-password.tpl",
	}
}

// 解析一封邮件用到的模板: base + styles + 指定模板
//
// 不能把整个目录一起 ParseFiles: 每封邮件都 {{define "content"}}, 同名定义
// 后解析的会覆盖前面的, 结果是所有邮件都渲染成同一封。只解析当前这封即可。
func ParseEmailTemplate(dir, name string) (*template.Template, error) {
	return template.ParseFiles(
		filepath.Join(dir, "base.tpl"),
		filepath.Join(dir, "style.tpl"),
		filepath.Join(dir, name),
	)
}

// 发送邮件
/*
SMTP 连接默认校验服务器证书。

以前写死 InsecureSkipVerify: true, 465 / STARTTLS 等于没加密:
中间人随便出一张证书就能拿到 SMTP 授权码, 以及邮件里的重置密码链接。
gomail 只在 TLSConfig 为 nil 时才自己填 ServerName, 这里自己建就要带上。
*/
func newSMTPDialer(host string, port int, user, pass string, insecureSkipVerify bool) *gomail.Dialer {
	d := gomail.NewDialer(host, port, user, pass)
	d.TLSConfig = &tls.Config{
		ServerName:         host,
		InsecureSkipVerify: insecureSkipVerify, // #nosec G402 -- 只在配置显式打开时跳过 (自签证书)
	}
	return d
}

// 发送邮件需要配置邮箱服务器信息， 可以在config.yaml中配置
// 以下情况会发生错误: 1. 邮箱配置错误,smtp信息错误 2. 修改模板后,解析模板失败!
func SendEmail(email string, data *EmailData) error {
	config := g.GetConfig().Email
	from := config.From
	Pass := config.SmtpPass
	User := config.SmtpUser
	to := email
	Host := config.Host
	Port := config.Port
	// 不要打印密码/验证码/重置链接: 这些都会进容器日志
	slog.Debug("准备发送邮件", "host", Host, "port", Port)

	tmplName := data.Template
	if tmplName == "" {
		tmplName = "email-verify.tpl"
	}

	var body bytes.Buffer
	// 解析模板
	tmpl, err := ParseEmailTemplate(AssetsPath("templates"), tmplName)
	if err != nil {
		return errors.New("解析模板失败")
	}

	// 把html数据存储在body中, 第二个参数是模板名称, 第三个参数把占位符换成 data
	if err := tmpl.ExecuteTemplate(&body, tmplName, &data); err != nil {
		return errors.New("渲染邮件模板失败")
	}
	//为了确保html文件在各个邮件客户端都能正常显示，把html转换成内联模式
	htmlString := body.String()
	// 内联失败就用原始 html 发, 以前忽略错误, prem 为 nil 时直接 panic
	htmlline := htmlString
	if prem, err := premailer.NewPremailerFromString(htmlString, nil); err == nil {
		if inlined, err := prem.Transform(); err == nil {
			htmlline = inlined
		}
	}
	m := gomail.NewMessage() // 使用gomail库发送邮件

	// 设定m头
	m.SetHeader("From", from)
	m.SetHeader("To", to)
	m.SetHeader("Subject", data.Subject)

	// 设定html体 内容
	m.SetBody("text/html", htmlline)
	m.AddAlternative("text/plain", html2text.HTML2Text(body.String()))

	//配置SMTP连接
	d := newSMTPDialer(Host, Port, User, Pass, config.InsecureSkipVerify)
	return sendMessage(d, m)
}

/*
SMTP 发送必须整段有超时

gomail 只给 TCP 建连设了 10s, 之后的 TLS 握手和 SMTP 协议读写没有任何
deadline。SMTP 服务器过载、中间盒只放行 SYN、或 TLS 握手被卡住时,
开启邮箱验证的 POST /register 会一直等 sendMail, 请求永不返回, 每次还泄漏
一个连接 (找回密码虽在 goroutine 里, 同样永久泄漏)。

这里自己建连接并给整次发送设 deadline, 消息仍然交给 gomail 序列化,
被超时打断时由 net.Conn deadline 返回错误, 不会留下挂住的 goroutine。
*/
var smtpSendTimeout = 15 * time.Second

type smtpClientSender struct {
	client *smtp.Client
}

// Send 实现 gomail.Sender: 信封地址由 gomail 从消息头解析后传进来
func (s smtpClientSender) Send(from string, to []string, msg io.WriterTo) error {
	if err := s.client.Mail(from); err != nil {
		return err
	}
	for _, addr := range to {
		if err := s.client.Rcpt(addr); err != nil {
			return err
		}
	}
	w, err := s.client.Data()
	if err != nil {
		return err
	}
	if _, err := msg.WriteTo(w); err != nil {
		w.Close()
		return err
	}
	return w.Close()
}

// loginAuth 是 SMTP LOGIN 认证 (net/smtp 只带 PLAIN / CRAM-MD5)
type loginAuth struct {
	username, password, host string
}

func (a *loginAuth) Start(server *smtp.ServerInfo) (string, []byte, error) {
	// 和 gomail 一致: 明文连接上只在服务器明确支持 LOGIN 时才用
	if !server.TLS {
		advertised := false
		for _, mechanism := range server.Auth {
			if mechanism == "LOGIN" {
				advertised = true
				break
			}
		}
		if !advertised {
			return "", nil, errors.New("smtp: unencrypted connection")
		}
	}
	if server.Name != a.host {
		return "", nil, errors.New("smtp: wrong host name")
	}
	return "LOGIN", nil, nil
}

func (a *loginAuth) Next(fromServer []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	switch string(fromServer) {
	case "Username:":
		return []byte(a.username), nil
	case "Password:":
		return []byte(a.password), nil
	default:
		return nil, fmt.Errorf("smtp: unexpected server challenge: %s", fromServer)
	}
}

func dialSMTP(d *gomail.Dialer) (*smtp.Client, error) {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(d.Host, strconv.Itoa(d.Port)), smtpSendTimeout)
	if err != nil {
		return nil, err
	}
	if err := conn.SetDeadline(time.Now().Add(smtpSendTimeout)); err != nil {
		conn.Close()
		return nil, err
	}

	tlsConfig := d.TLSConfig
	if tlsConfig == nil {
		tlsConfig = &tls.Config{ServerName: d.Host}
	}
	if d.SSL {
		tlsConn := tls.Client(conn, tlsConfig)
		if err := tlsConn.Handshake(); err != nil {
			conn.Close()
			return nil, err
		}
		conn = tlsConn
	}

	client, err := smtp.NewClient(conn, d.Host)
	if err != nil {
		conn.Close()
		return nil, err
	}
	if d.LocalName != "" {
		if err := client.Hello(d.LocalName); err != nil {
			client.Close()
			return nil, err
		}
	}
	if !d.SSL {
		if ok, _ := client.Extension("STARTTLS"); ok {
			if err := client.StartTLS(tlsConfig); err != nil {
				client.Close()
				return nil, err
			}
		}
	}

	auth := d.Auth
	if auth == nil && d.Username != "" {
		if ok, mechanisms := client.Extension("AUTH"); ok {
			switch {
			case strings.Contains(mechanisms, "CRAM-MD5"):
				auth = smtp.CRAMMD5Auth(d.Username, d.Password)
			case strings.Contains(mechanisms, "LOGIN") && !strings.Contains(mechanisms, "PLAIN"):
				auth = &loginAuth{username: d.Username, password: d.Password, host: d.Host}
			default:
				auth = smtp.PlainAuth("", d.Username, d.Password, d.Host)
			}
		}
	}
	if auth != nil {
		if err := client.Auth(auth); err != nil {
			client.Close()
			return nil, err
		}
	}
	return client, nil
}

// sendMessage 建立带 deadline 的连接, 用 gomail 序列化消息后发送
func sendMessage(d *gomail.Dialer, m *gomail.Message) error {
	client, err := dialSMTP(d)
	if err != nil {
		return err
	}
	defer client.Close()

	if err := gomail.Send(smtpClientSender{client: client}, m); err != nil {
		return err
	}
	_ = client.Quit()
	return nil
}
