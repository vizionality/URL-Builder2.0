# Sign-in emails

Supabase sends these (Authentication, Email templates), through Resend. They are edited there, not in this repo.

## Reset password
The app's own link, so it works in any browser and an email scanner that opens it doesn't use it up (see Forgotten
passwords in `.claude/rules/auth.md`). Subject: `Reset your VizionIQ password`. Body:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>Reset your password</title>
</head>
<body style="margin:0;padding:0;background:#f8f9fa;">
<div style="display:none;max-height:0;overflow:hidden;">Choose a new password for your account.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f8f9fa;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e9ecef;border-radius:16px;overflow:hidden;font-family:'Inter Tight',Inter,'Helvetica Neue',Helvetica,Arial,sans-serif;">
<tr><td bgcolor="#011533" style="background:#011533;padding:36px 36px 40px;">
<p style="margin:0 0 28px;font-size:16px;line-height:1.2;font-weight:600;color:#2de1b8;">VizionIQ</p>
<h1 style="margin:0;font-size:34px;line-height:1.1;font-weight:600;letter-spacing:-0.03em;color:#ffffff;">Reset your password</h1>
</td></tr>
<tr><td style="padding:32px 36px 36px;">
<p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:#3b444f;">We got a request to reset your VizionIQ password. Use the button to choose a new one.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#2de1b8" style="background:#2de1b8;border-radius:999px;">
<a href="https://app.vizionality.com/reset-password?token_hash={{ .TokenHash }}" style="display:inline-block;padding:15px 30px;font-size:16px;line-height:1.2;font-weight:600;color:#011533;text-decoration:none;">Reset password</a>
</td></tr></table>
<p style="margin:32px 0 6px;font-size:13px;line-height:1.5;color:#3b444f;">Button not working? Copy this link into your browser:</p>
<p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;"><a href="https://app.vizionality.com/reset-password?token_hash={{ .TokenHash }}" style="color:#0b7359;">https://app.vizionality.com/reset-password?token_hash={{ .TokenHash }}</a></p>
</td></tr>
<tr><td style="padding:20px 36px 24px;border-top:1px solid #e9ecef;">
<p style="margin:0;font-size:12px;line-height:1.6;color:#5b6570;">Didn't ask for this? You can ignore this email, and your password stays the same.<br>VizionIQ by <a href="https://vizionality.com" style="color:#5b6570;">Vizionality</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
```
