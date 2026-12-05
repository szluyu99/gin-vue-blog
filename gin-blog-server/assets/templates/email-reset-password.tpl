{{template "base" .}}
{{define "content"}}
    <tr>
        <td class="wrapper">
            <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                <tr>
                    <td>
                        <p>👋&nbsp; 你好~ {{.UserName}} ~ </p>
                        <p>🔑&nbsp; 我们收到了重置你账号密码的请求。点击下面的按钮设置新密码。</p>
                        <table role="presentation" border="0" cellpadding="0" cellspacing="0" class="btn btn-primary">
                            <tbody>
                            <tr>
                                <td align="center">
                                    <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                                        <tbody>
                                        <tr>
                                            <td><a href="{{.URL}}" target="_blank">重置密码</a></td>
                                        </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                            </tbody>
                        </table>
                        <p>⏳&nbsp; 链接 15 分钟内有效，且只能使用一次。</p>
                        <p>🙈&nbsp; 如果这不是你本人操作，忽略这封邮件即可，你的密码不会被修改。</p>
                        <p>💃&nbsp; 按钮没反应？尝试将此 URL 粘贴到您的浏览器中：<a class='long-url'>{{.URL}}</a></p>
                    </td>
                </tr>
            </table>
        </td>
    </tr>
{{end}}
