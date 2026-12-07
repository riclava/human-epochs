import { agentSettingLimits, deepSeekContextTokens, defaultAgentSettings, isDeepSeekEndpoint } from '../../../src/contracts/agent-settings'
import { Input, Label } from './ui/controls'
import { Box, Heading, Inline, Paragraph, Section } from './ui/elements'

export type ConnectionField = 'baseUrl' | 'modelId' | 'apiKey'
export type SettingKey = keyof typeof agentSettingLimits

type Field = { key: SettingKey; label: string; unit: string; description?: string }
const groups: { id: string; title: string; description: string; fields: Field[] }[] = [
  {
    id: 'generation', title: '模型生成', description: '控制每次调用可生成的内容量。',
    fields: [{ key: 'maxOutputTokens', label: '输出上限', unit: 'Token' }],
  },
  {
    id: 'context', title: '上下文与材料', description: '控制发送给模型的历史和原文。',
    fields: [
      { key: 'historyBytes', label: '历史预算', unit: '字节', description: '按较早的完整问答裁剪，保留当前问题。' },
      { key: 'inlineSourceChars', label: '原文直传阈值', unit: '字符', description: '超过阈值时，先提供来源目录，再由模型按需读取原文。' },
    ],
  },
  {
    id: 'execution', title: '执行预算', description: '每次尝试最多运行 90 秒。',
    fields: [
      { key: 'modelTimeoutSeconds', label: '单次模型超时', unit: '秒' },
      { key: 'maxModelCalls', label: '长材料模型调用上限', unit: '次', description: '包含用于生成最终回复的一次调用。' },
      { key: 'maxToolCalls', label: '长材料工具调用上限', unit: '次' },
    ],
  },
]
export const settingKeys = groups.flatMap(group => group.fields.map(field => field.key))
const formatNumber = new Intl.NumberFormat('zh-CN')

const connectionFields = [
  { key: 'baseUrl', label: 'Base URL', type: 'url', maxLength: 512 },
  { key: 'apiKey', label: 'API Key', type: 'password', maxLength: 4_096 },
  { key: 'modelId', label: '模型 ID', type: 'text', maxLength: 160 },
] as const

export function ModelConnectionFields({ values, error, addressChanged, hasApiKey, readOnly, onChange }: {
  values: Record<ConnectionField, string>
  error: { field: ConnectionField; message: string } | null
  addressChanged: boolean
  hasApiKey: boolean
  readOnly: boolean
  onChange: (field: ConnectionField, value: string) => void
}) {
  const usesDeepSeek = isDeepSeekEndpoint(values.baseUrl)
  return <Section className="operations-connection" aria-labelledby="model-connection-heading">
    <Heading level={3} id="model-connection-heading">模型连接</Heading>
    <Paragraph>使用 OpenAI 兼容的 Chat Completions 接口。</Paragraph>
    <Box className="operations-connection-fields">
      {connectionFields.map(({ key, label, type, maxLength }) => {
        const id = `settings-${key}`
        const fieldError = error?.field === key ? error.message : undefined
        const hint = key === 'apiKey' ? addressChanged ? '请输入新地址对应的 API Key。'
          : hasApiKey ? '已配置。留空继续使用当前密钥。' : '尚未配置 API Key。'
          : key === 'modelId' && usesDeepSeek ? `模型上下文上限 ${formatNumber.format(deepSeekContextTokens)} Token` : undefined
        const descriptionIds = [hint && `${id}-hint`, fieldError && `${id}-error`].filter(Boolean).join(' ')
        return <Box key={key} data-operations-field="" className={key === 'baseUrl' ? 'operations-model-address' : undefined}>
          <Label htmlFor={id}>{label}</Label>
          <Input id={id} type={type} value={values[key]} required={key !== 'apiKey'} maxLength={maxLength} readOnly={readOnly}
            autoComplete={key === 'apiKey' ? 'new-password' : 'off'} spellCheck={false}
            aria-invalid={!!fieldError || undefined} aria-describedby={descriptionIds || undefined}
            onChange={event => onChange(key, event.target.value)} />
          {hint && <Paragraph id={`${id}-hint`}>{hint}</Paragraph>}
          {fieldError && <Paragraph id={`${id}-error`} className="operations-error" role="alert">{fieldError}</Paragraph>}
        </Box>
      })}
    </Box>
  </Section>
}

export function RuntimeSettingsFields({ value, invalid, outputDefault, readOnly, onChange }: {
  value: (key: SettingKey) => string
  invalid: ReadonlySet<SettingKey>
  outputDefault: number
  readOnly: boolean
  onChange: (key: SettingKey, value: string) => void
}) {
  return <Box className="operations-groups">
    {groups.map(({ id, title, description, fields }) => (
      <Section className="operations-group" key={id} aria-labelledby={`${id}-heading`}>
        <Box className="operations-group-heading">
          <Heading level={3} id={`${id}-heading`}>{title}</Heading>
          <Paragraph>{description}</Paragraph>
        </Box>
        {fields.map(({ key, label, unit, description }) => {
          const { min, max } = agentSettingLimits[key]
          const hasError = invalid.has(key)
          const defaultValue = key === 'maxOutputTokens' ? outputDefault : defaultAgentSettings[key]
          return <Box className="operations-setting-row" key={key} data-operations-field="">
            <Box className="operations-setting-copy">
              <Label htmlFor={key}>{label}</Label>
              {description && <Paragraph id={`${key}-description`}>{description}</Paragraph>}
              <Paragraph className="operations-range" id={`${key}-range`}>
                {`${formatNumber.format(min)}–${formatNumber.format(max)} ${unit}，`}
                <Inline>{`默认 ${formatNumber.format(defaultValue)}`}</Inline>
              </Paragraph>
            </Box>
            <Box className="operations-setting-input">
              <Input id={key} type="number" inputMode="numeric" required min={min} max={max} step="1"
                value={value(key)} readOnly={readOnly} aria-invalid={hasError || undefined}
                aria-describedby={`${key}-range${description ? ` ${key}-description` : ''}${hasError ? ` ${key}-error` : ''}`}
                onChange={event => onChange(key, event.target.value)} />
              <Inline aria-hidden="true">{unit}</Inline>
            </Box>
            {hasError && <Paragraph id={`${key}-error`} className="operations-error" role="alert">请输入范围内的整数。</Paragraph>}
          </Box>
        })}
      </Section>
    ))}
  </Box>
}
