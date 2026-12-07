import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { HttpError, request } from './api'
import { ForgotPasswordForm } from './AccountRecovery'
import { SignUpForm } from './SignUpForm'
import { Button, Details, Form, Input, Label, Summary } from './ui/controls'
import { Code, Heading, Main, PageTitle, Paragraph, Section } from './ui/elements'

const loginErrors = {
  credentials: '邮箱或密码有误。请核对后再登录。',
  format: '请检查邮箱格式和密码，再试一次。',
  unavailable: '暂时无法登录。请检查网络连接后重试。',
}

type Mode = 'sign-in' | 'sign-up' | 'forgot'
const modeTitles: Record<Mode, string> = { 'sign-in': '登录', 'sign-up': '注册', forgot: '找回密码' }

export function LoginPage({ onSuccess, notice }: { onSuccess: () => void; notice?: string }) {
  const [mode, setMode] = useState<Mode>('sign-in')
  const [offers, setOffers] = useState({ open: false, passwordReset: false })
  // Coming back to sign-in puts focus on the button that left it.
  const returnFrom = useRef<Mode | null>(null)
  const signUpButton = useRef<HTMLButtonElement>(null)
  const forgotButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void request('/registration', { signal: controller.signal })
      .then(response => response.json() as Promise<{ open: boolean; passwordReset: boolean }>)
      .then(setOffers, () => {})
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (mode !== 'sign-in' || !returnFrom.current) return
    ;(returnFrom.current === 'forgot' ? forgotButton : signUpButton).current?.focus()
  }, [mode])
  const backToSignIn = () => {
    returnFrom.current = mode
    setMode('sign-in')
  }

  return (
    <Main id="main" className="login-page">
      <PageTitle>{modeTitles[mode] + ' · Throughline'}</PageTitle>
      <Section className="login-form-panel" aria-labelledby="login-title">
        {mode === 'sign-up' ? <SignUpForm onSuccess={onSuccess} onSignIn={backToSignIn} />
          : mode === 'forgot' ? <ForgotPasswordForm onSignIn={backToSignIn} />
          : <SignInForm onSuccess={onSuccess} notice={notice} switchTo={<>
            {offers.passwordReset && <Paragraph className="login-switch">
              <Button ref={forgotButton} type="button" className="link-button" onClick={() => setMode('forgot')}>忘记密码？</Button></Paragraph>}
            {offers.open && <Paragraph className="login-switch">还没有账号？
              <Button ref={signUpButton} type="button" className="link-button" onClick={() => setMode('sign-up')}>注册</Button></Paragraph>}
          </>} />}
        {import.meta.env.DEV && mode === 'sign-in' && (
          <Details className="dev-accounts">
            <Summary>开发体验账号</Summary>
            <Paragraph>邮箱 <Code>alice@example.test</Code> 或 <Code>bob@example.test</Code></Paragraph>
            <Paragraph>密码 <Code>Throughline-demo-1!</Code></Paragraph>
          </Details>
        )}
      </Section>
    </Main>
  )
}

function SignInForm({ onSuccess, notice, switchTo }: { onSuccess: () => void; notice?: string; switchTo: ReactNode }) {
  const [error, setError] = useState<keyof typeof loginErrors | null>(null)
  const [pending, setPending] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const email = useRef<HTMLInputElement>(null)
  const submitButton = useRef<HTMLButtonElement>(null)
  const fieldError = error === 'credentials' || error === 'format'

  useEffect(() => {
    if (notice) title.current?.focus()
  }, [notice])

  useEffect(() => {
    if (fieldError) email.current?.focus()
    else if (error) submitButton.current?.focus()
  }, [fieldError, error])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    setPending(true)
    setError(null)
    try {
      await request('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(form.get('email')).trim(), password: form.get('password') }),
      })
      onSuccess()
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 401) setError('credentials')
      else if (cause instanceof HttpError && cause.status === 400) setError('format')
      else setError('unavailable')
      setPending(false)
    }
  }
  return (
    <Form onSubmit={submit} onChange={() => setError(null)} aria-busy={pending}>
      <Heading level={1} id="login-title" ref={title} tabIndex={-1} aria-describedby={notice ? 'login-intro' : undefined}>登录</Heading>
      {notice && <Paragraph className="form-intro" id="login-intro">{notice}</Paragraph>}
      <Label htmlFor="email">邮箱</Label>
      <Input ref={email} type="email" id="email" name="email" required autoComplete="username" maxLength={254}
        placeholder="name@example.com" readOnly={pending}
        aria-invalid={fieldError || undefined} aria-describedby={fieldError ? 'login-error' : undefined} />
      <Label htmlFor="password">密码</Label>
      <Input type="password" id="password" name="password" required autoComplete="current-password" maxLength={1024}
        readOnly={pending} aria-invalid={fieldError || undefined} aria-describedby={fieldError ? 'login-error' : undefined} />
      {error && <Paragraph id="login-error" className="form-error" role="alert">{loginErrors[error]}</Paragraph>}
      <Button ref={submitButton} type="submit" className="primary" disabled={pending}>{pending ? '正在登录…' : '进入对话'}</Button>
      {switchTo}
    </Form>
  )
}
