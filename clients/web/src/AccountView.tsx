import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { passwordMinLength, type AccountCommand, type User } from '../../../src/contracts/session'
import { HttpError, request } from './api'
import { EmailVerification } from './EmailVerification'
import { ReviewReminders } from './ReviewReminders'
import { SettingsDialog } from './SettingsDialog'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Form, Input, Label, Link } from './ui/controls'
import { Box, Heading, Inline, Paragraph, Section } from './ui/elements'

type Section = 'name' | 'password' | 'delete'
type Outcome = { section: Section; kind: 'error'; text: string; wrongPassword: boolean }
  | { section: Section; kind: 'done'; text: string }

const failureText = (error: unknown, section: Section) => {
  if (error instanceof HttpError && error.status === 403) return '密码不正确。请重新输入。'
  if (error instanceof HttpError && error.status === 400) {
    return section === 'name' ? '名字不能为空，也不能超过 40 个字。' : '请检查填写的密码后重试。'
  }
  return '暂时无法保存。请检查网络连接后重试。'
}

export function AccountView({ user, onUnauthorized, onAccountChanged, onAccountDeleted, onClose, returnFocus }: {
  user: User
  onUnauthorized: () => void
  onAccountChanged: () => void
  onAccountDeleted: () => void
  onClose: () => void
  returnFocus: () => HTMLElement | null
}) {
  const [pending, setPending] = useState<Section | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [confirmation, setConfirmation] = useState<'password' | 'delete' | null>(null)
  const passwordTrigger = useRef<HTMLButtonElement>(null)
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const currentPassword = useRef<HTMLInputElement>(null)
  const deletePassword = useRef<HTMLInputElement>(null)
  const passwordError = outcome?.section === 'password' && outcome.kind === 'error' ? outcome : null
  useEffect(() => {
    if (passwordError?.wrongPassword && confirmation === 'password') currentPassword.current?.focus()
  }, [passwordError, confirmation])

  function closePassword() {
    setConfirmation(null)
    setOutcome(current => current?.section === 'password' && current.kind === 'error' ? null : current)
  }

  function closeDelete() {
    setConfirmation(null)
    setOutcome(null)
  }

  async function run(section: Section, command: AccountCommand) {
    if (pending) return
    setPending(section)
    setOutcome(null)
    try {
      await request('/account/commands', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': user.id }, body: JSON.stringify(command),
      })
      if (section === 'delete') return onAccountDeleted()
      setOutcome({ section, kind: 'done', text: section === 'name' ? '名字已更新。' : '密码已更新。其他设备上的登录已退出。' })
      if (section === 'name') onAccountChanged()
      else setConfirmation(null)
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) return onUnauthorized()
      setOutcome({ section, kind: 'error', text: failureText(error, section), wrongPassword: error instanceof HttpError && error.status === 403 })
    } finally {
      setPending(null)
    }
  }

  const value = (event: FormEvent<HTMLFormElement>, name: string) => String(new FormData(event.currentTarget).get(name) ?? '')
  const message = (section: Section) => outcome?.section === section
    ? <Paragraph id={`account-${section}-message`} role={outcome.kind === 'error' ? 'alert' : 'status'}
      className={outcome.kind === 'error' ? 'form-error' : 'form-done'}>{outcome.text}</Paragraph>
    : null
  const errorFor = (section: Section) => outcome?.section === section && outcome.kind === 'error'
  const describedBy = (section: Section) => errorFor(section) ? `account-${section}-message` : undefined

  return <SettingsDialog panel="account" busy={!!pending} onClose={onClose} returnFocus={returnFocus}>
    <Box className="account-settings">
      <Box className="account-identity">
        <Inline className="account-identity-avatar" aria-hidden="true">{Array.from(user.displayName)[0]}</Inline>
        <Box className="account-identity-details">
          <Paragraph className="account-identity-email"><Inline>登录邮箱：</Inline>{user.email}</Paragraph>
          <EmailVerification user={user} onUnauthorized={onUnauthorized} onVerified={onAccountChanged} />
        </Box>
      </Box>
      <Form className="account-form account-name-form" onSubmit={event => {
        event.preventDefault()
        void run('name', { operation: 'rename', displayName: value(event, 'displayName').trim() })
      }}>
        <Label htmlFor="account-name">名字</Label>
        <Box className="account-name-controls">
          <Input id="account-name" name="displayName" required maxLength={40} defaultValue={user.displayName} autoComplete="nickname"
            aria-invalid={errorFor('name') || undefined} aria-describedby={describedBy('name')} />
          <Button type="submit" className="primary" disabled={!!pending}>{pending === 'name' ? '正在保存…' : '保存名字'}</Button>
        </Box>
        {message('name')}
      </Form>
      <Box className="account-settings-rows">
        <Section className="account-setting-row account-password-row" aria-labelledby="account-password-title">
          <Box className="account-setting-copy">
            <Heading level={3} id="account-password-title">密码</Heading>
            <Paragraph role="status" className="form-done">{outcome?.section === 'password' && outcome.kind === 'done' ? outcome.text : ''}</Paragraph>
          </Box>
          <Button type="button" ref={passwordTrigger} aria-haspopup="dialog" aria-disabled={!!pending || undefined} onClick={() => {
            if (pending) return
            setOutcome(current => current?.section === 'password' ? null : current)
            setConfirmation('password')
          }}>修改密码</Button>
        </Section>
        <ReviewReminders userId={user.id} onUnauthorized={onUnauthorized} />
        <Section className="account-setting-row" aria-labelledby="account-export-title">
          <Box className="account-setting-copy">
            <Heading level={3} id="account-export-title">导出数据</Heading>
            <Paragraph>下载一份 JSON 文件，包含你的对话、材料全文、记忆、学习目标和复习记录。</Paragraph>
          </Box>
          <Link className="button-link" href="/api/account/export" download>下载我的数据</Link>
        </Section>
      </Box>
      <Section className="account-setting-row account-delete-row" aria-labelledby="account-delete-title">
        <Box className="account-setting-copy">
          <Heading level={3} id="account-delete-title">删除账号</Heading>
          <Paragraph>你的对话、材料、记忆和复习记录会全部删除，无法恢复。</Paragraph>
        </Box>
        <Button type="button" ref={deleteTrigger} className="danger" aria-haspopup="dialog" disabled={!!pending} onClick={() => {
          setOutcome(null)
          setConfirmation('delete')
        }}>删除账号…</Button>
      </Section>
    </Box>
    <Modal open={confirmation === 'password'} onOpenChange={open => { if (!open) closePassword() }} busy={!!pending}
      className="ui-dialog" aria-labelledby="account-password-dialog-title"
      aria-describedby="account-password-consequence" initialFocus={currentPassword} finalFocus={passwordTrigger}>
      <DialogHeading id="account-password-dialog-title" title="修改密码" />
      <Form className="ui-dialog-form" aria-busy={pending === 'password'} onSubmit={event => {
        event.preventDefault()
        void run('password', { operation: 'change_password', currentPassword: value(event, 'current'), newPassword: value(event, 'next') })
      }} onChange={() => { if (passwordError) setOutcome(null) }}>
        <Box className="ui-dialog-body account-confirmation-body">
          <Paragraph id="account-password-consequence" className="ui-dialog-note">修改后，其他设备上的登录会退出，这台设备保持登录。</Paragraph>
          <Box className="ui-dialog-fields account-password-fields">
            <Box>
              <Label htmlFor="account-current-password">当前密码</Label>
              <Input ref={currentPassword} type="password" id="account-current-password" name="current" required maxLength={1024}
                autoComplete="current-password" readOnly={pending === 'password'} aria-invalid={passwordError?.wrongPassword || undefined}
                aria-describedby={passwordError?.wrongPassword ? 'account-password-message' : undefined} />
              {passwordError?.wrongPassword && message('password')}
            </Box>
            <Box>
              <Label htmlFor="account-new-password">新密码</Label>
              <Input type="password" id="account-new-password" name="next" required minLength={passwordMinLength} maxLength={1024}
                autoComplete="new-password" readOnly={pending === 'password'} aria-describedby="account-new-password-hint" />
              <Paragraph id="account-new-password-hint" className="field-hint">至少 {passwordMinLength} 位。</Paragraph>
            </Box>
          </Box>
          {passwordError && !passwordError.wrongPassword && message('password')}
        </Box>
        <Box className="ui-dialog-actions">
          <Button type="button" className="quiet" disabled={!!pending} onClick={closePassword}>取消</Button>
          <Button type="submit" className="primary" disabled={!!pending}>{pending === 'password' ? '正在保存…' : '保存新密码'}</Button>
        </Box>
      </Form>
    </Modal>
    <Modal open={confirmation === 'delete'} onOpenChange={open => { if (!open) closeDelete() }} busy={!!pending}
      className="ui-dialog" aria-labelledby="account-delete-dialog-title" aria-describedby="account-delete-consequence"
      initialFocus={deletePassword} finalFocus={deleteTrigger}>
      <DialogHeading id="account-delete-dialog-title" title="删除账号？" />
      <Form className="ui-dialog-form" onSubmit={event => {
        event.preventDefault()
        void run('delete', { operation: 'delete', password: value(event, 'password') })
      }}>
        <Box className="ui-dialog-body account-confirmation-body">
          <Paragraph id="account-delete-consequence" className="ui-dialog-note ui-dialog-note-danger">
            {user.email} 的对话、材料、记忆和复习记录会全部删除，无法恢复。请输入密码确认。
          </Paragraph>
          <Box className="ui-dialog-fields">
            <Label htmlFor="account-delete-password">密码</Label>
            <Input ref={deletePassword} type="password" id="account-delete-password" name="password" required maxLength={1024}
              autoComplete="current-password" aria-invalid={errorFor('delete') || undefined} aria-describedby={describedBy('delete')} />
            {message('delete')}
          </Box>
        </Box>
        <Box className="ui-dialog-actions">
          <Button type="button" className="quiet" disabled={!!pending} onClick={closeDelete}>取消</Button>
          <Button type="submit" className="ui-dialog-danger" disabled={!!pending}>{pending === 'delete' ? '正在删除…' : '永久删除账号'}</Button>
        </Box>
      </Form>
    </Modal>
  </SettingsDialog>
}
