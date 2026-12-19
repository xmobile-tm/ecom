# Copy to config.psd1 (git-ignored) and fill in. install-task.ps1 locks the file
# down to your Windows user. Never commit config.psd1 or paste it in chat.
@{
    # Telekom account (the one the balance belongs to).
    TelekomUsername = 'xmobile'
    TelekomPassword = 'CHANGE_ME'

    # Must equal TELEKOM_BALANCE_PUSH_SECRET in the server's .env.
    PushSecret      = 'CHANGE_ME'

    # Defaults are right for production; change only to test against another server.
    LoginUrl        = 'https://os.telecom.tm:5000/api/v1/auth/login'
    ClientUrl       = 'https://os.telecom.tm:5000/api/v1/clients/self'
    PushUrl         = 'https://xmobile.com.tm/api/telekom/balance'
}
