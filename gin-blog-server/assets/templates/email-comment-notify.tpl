{{template "base" .}}
{{define "content"}}
    <tr>
        <td class="wrapper">
            <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                <tr>
                    <td>
                        <p>👋&nbsp; {{.UserName}}，你好~</p>
                        <p>💬&nbsp; <strong>{{.Commenter}}</strong> {{.Action}}{{if .Title}}《{{.Title}}》{{end}}：</p>
                        <blockquote style="margin:16px 0;padding:12px 16px;border-left:4px solid #e5e7eb;background:#f9fafb;color:#374151;">
                            {{.Content}}
                        </blockquote>
                        <table role="presentation" border="0" cellpadding="0" cellspacing="0" class="btn btn-primary">
                            <tbody>
                            <tr>
                                <td align="center">
                                    <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                                        <tbody>
                                        <tr>
                                            <td><a href="{{.URL}}" target="_blank">查看并回复</a></td>
                                        </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                            </tbody>
                        </table>
                        <p>⚙️&nbsp; 不想再收到这类邮件？可以在站点后台关闭「评论邮件提醒」。</p>
                        <p>💃&nbsp; 按钮没反应？尝试将此 URL 粘贴到您的浏览器中：<a class='long-url'>{{.URL}}</a></p>
                    </td>
                </tr>
            </table>
        </td>
    </tr>
{{end}}
