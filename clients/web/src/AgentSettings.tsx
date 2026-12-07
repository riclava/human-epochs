import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { agentSettingsSchema, agentSettingsViewSchema, defaultAgentSettings,
  isDeepSeekEndpoint, modelBaseUrlSchema, saveAgentSettingsRequestSchema } from '../../../src/contracts/agent-settings'
import type { AgentSettingsView } from '../../../src/contracts/agent-settings'
import { ModelConnectionFields, RuntimeSettingsFields, settingKeys } from './AgentSettingsFields'
import type { ConnectionField, SettingKey } from './AgentSettingsFields'
import { HttpError, request } from './api'
import { SettingsDialog } from './SettingsDialog'
import { Button, Form } from './ui/controls'
import { Box, Footer, Paragraph } from './ui/elements'

const intro = '调整所有用户的在线模型运行参数。保存后在下一次请求尝试中生效。'
const connectionErrors: Record<ConnectionField, string> = {
  baseUrl: '请输入有效的 Base URL，例如 https://api.deepseek.com。',
  modelId: '请输入有效的模型 ID。',
  apiKey: '请输入有效的 API Key。',
}

function SettingsForm({ initial, userId, saving, onSavingChange, onUnauthorized, onReload }: {
  initial: AgentSettingsView
  userId: string
  saving: boolean
  onSavingChange: (saving: boolean) => void
  onUnauthorized: () => void
  onReload: () => void
}) {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState<Partial<Record<SettingKey, string>>>({})
  const [baseUrl, setBaseUrl] = useState(initial.connection.baseUrl)
  const [modelId, setModelId] = useState(initial.connection.modelId)
  const [apiKey, setApiKey] = useState('')
  const [invalid, setInvalid] = useState<Set<SettingKey>>(new Set())
  const [connectionError, setConnectionError] = useState<{ field: ConnectionField; message: string } | null>(null)
  const [status, setStatus] = useState<'idle' | 'saved' | 'error' | 'conflict'>('idle')
  const activeSave = useRef<AbortController | null>(null)
  const reloadButton = useRef<HTMLButtonElement>(null)
  const fieldToFocus = useRef<string | null>(null)
  useEffect(() => () => activeSave.current?.abort(), [])
  useEffect(() => { if (status === 'conflict') reloadButton.current?.focus() }, [status])
  useLayoutEffect(() => {
    if (!fieldToFocus.current) return
    const field = document.getElementById(fieldToFocus.current)
    fieldToFocus.current = null
    field?.focus({ preventScroll: true })
    field?.closest('[data-operations-field]')?.scrollIntoView({ block: 'nearest' })
  }, [connectionError, invalid])

  const value = (key: SettingKey) => draft[key] ?? String(saved.settings[key])
  const addressChanged = (modelBaseUrlSchema.safeParse(baseUrl).data ?? baseUrl) !== saved.connection.baseUrl
  const connectionChanged = addressChanged || modelId.trim() !== saved.connection.modelId || Boolean(apiKey.trim())
  const outputDefault = addressChanged ? isDeepSeekEndpoint(baseUrl) ? defaultAgentSettings.maxOutputTokens : 2_048 : saved.defaultOutputTokens
  const dirty = connectionChanged
    || settingKeys.some(key => value(key) !== String(saved.settings[key]))
  const locked = saving || status === 'conflict'

  function parseDraft() {
    const entries = settingKeys.map(key => [key, value(key) === '' ? NaN : Number(value(key))])
    return agentSettingsSchema.safeParse(Object.fromEntries(entries))
  }

  function showConnectionError(field: ConnectionField, message = connectionErrors[field]) {
    fieldToFocus.current = `settings-${field}`
    setConnectionError({ field, message })
  }

  function updateConnection(field: ConnectionField, value: string) {
    const setters = { baseUrl: setBaseUrl, modelId: setModelId, apiKey: setApiKey }
    setters[field](value)
    setConnectionError(null)
    setStatus('idle')
  }

  function updateSetting(key: SettingKey, value: string) {
    setDraft(current => ({ ...current, [key]: value }))
    if (invalid.has(key)) setInvalid(new Set([...invalid].filter(item => item !== key)))
    setStatus('idle')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dirty || activeSave.current || status === 'conflict') return
    const numeric = parseDraft()
    if (!numeric.success) {
      const errors = new Set(numeric.error.issues.map(issue => issue.path[0] as SettingKey))
      fieldToFocus.current = settingKeys.find(key => errors.has(key)) ?? null
      setInvalid(errors)
      return
    }
    const parsed = saveAgentSettingsRequestSchema.safeParse({ expectedRevision: saved.revision, settings: numeric.data, connection: connectionChanged ? {
      baseUrl, modelId, ...(apiKey.trim() ? { apiKey } : {}),
    } : undefined })
    if (!parsed.success) {
      showConnectionError(parsed.error.issues[0].path[1] as ConnectionField)
      return
    }

    const controller = new AbortController()
    activeSave.current = controller
    setStatus('idle')
    onSavingChange(true)
    try {
      const response = await request('/agent-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify(parsed.data), signal: controller.signal,
      })
      const snapshot = agentSettingsViewSchema.parse(await response.json())
      if (controller.signal.aborted) return
      setSaved(snapshot)
      setDraft({})
      setBaseUrl(snapshot.connection.baseUrl)
      setModelId(snapshot.connection.modelId)
      setApiKey('')
      setStatus('saved')
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof HttpError && (error.status === 401 || error.status === 403)) onUnauthorized()
      if (error instanceof HttpError && (error.status === 400 || error.status === 503)) {
        const detail = await error.response?.json().catch(() => null)
        if (controller.signal.aborted) return
        if ((detail?.field === 'baseUrl' || detail?.field === 'apiKey') && typeof detail.message === 'string') {
          showConnectionError(detail.field, detail.message)
          setStatus('idle')
          return
        }
      }
      setStatus(error instanceof HttpError && error.status === 409 ? 'conflict' : 'error')
    } finally {
      activeSave.current = null
      onSavingChange(false)
    }
  }

  function useDefaults() {
    setDraft(Object.fromEntries(settingKeys.map(key => [key, String(key === 'maxOutputTokens'
      ? outputDefault : defaultAgentSettings[key])])))
    setInvalid(new Set())
    setStatus('idle')
  }

  return (
    <Form className="operations-form" onSubmit={save} noValidate aria-busy={saving}>
      <Box className="operations-fields">
        <Paragraph className="operations-intro">{intro}</Paragraph>
        <ModelConnectionFields values={{ baseUrl, apiKey, modelId }} error={connectionError} addressChanged={addressChanged}
          hasApiKey={saved.connection.hasApiKey} readOnly={locked} onChange={updateConnection} />
        <RuntimeSettingsFields value={value} invalid={invalid} outputDefault={outputDefault} readOnly={locked} onChange={updateSetting} />
      </Box>
      <Footer className="operations-footer">
        <Box className="operations-save-feedback">
          <Paragraph role="status">
            {status === 'saved' ? '设置已保存。' : dirty ? '有未保存的更改。' : saved.revision === 0 ? '当前使用默认设置。' : '当前设置已保存。'}
          </Paragraph>
          {status === 'error' && <Paragraph className="operations-error" role="alert">无法保存设置。请检查网络连接后再次保存。</Paragraph>}
          {status === 'conflict' && <Paragraph className="operations-error" role="alert">另一处已保存设置。读取最新设置后再修改。</Paragraph>}
        </Box>
        <Box className="operations-actions">
          {status === 'conflict' ? <Button ref={reloadButton} type="button" className="primary" onClick={onReload}>读取最新设置</Button> : <>
            <Button type="button" className="quiet" disabled={saving} onClick={useDefaults}>使用默认值</Button>
            <Button type="submit" className="primary" disabled={saving || !dirty}>{saving ? '正在保存…' : '保存设置'}</Button>
          </>}
        </Box>
      </Footer>
    </Form>
  )
}

export function AgentSettings({ userId, onUnauthorized, onClose, returnFocus }: {
  userId: string
  onUnauthorized: () => void
  onClose: () => void
  returnFocus: () => HTMLElement | null
}) {
  const [snapshot, setSnapshot] = useState<AgentSettingsView | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const headingElement = useRef<HTMLHeadingElement>(null)

  function reload() {
    setSnapshot(null)
    setLoadError(false)
    setLoadAttempt(attempt => attempt + 1)
    headingElement.current?.focus()
  }

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await request('/agent-settings', { headers: { 'X-User-Id': userId }, signal: controller.signal })
        const loaded = agentSettingsViewSchema.parse(await response.json())
        if (!controller.signal.aborted) setSnapshot(loaded)
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof HttpError && (error.status === 401 || error.status === 403)) onUnauthorized()
        else setLoadError(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [userId, onUnauthorized, loadAttempt])

  return (
    <SettingsDialog panel="operations" titleRef={headingElement} busy={saving} onClose={onClose} returnFocus={returnFocus}>
      {snapshot ? <SettingsForm initial={snapshot} userId={userId} saving={saving} onSavingChange={setSaving}
        onUnauthorized={onUnauthorized} onReload={reload} /> : <Box className="operations-fields">
          <Paragraph className="operations-intro">{intro}</Paragraph>
          {loadError ? <Box className="operations-load-error">
            <Paragraph className="operations-error" role="alert">无法读取运营设置。请检查网络连接后重试。</Paragraph>
            <Button type="button" className="primary" onClick={reload}>重新读取设置</Button>
          </Box> : <Paragraph role="status">正在读取运营设置…</Paragraph>}
        </Box>}
    </SettingsDialog>
  )
}
