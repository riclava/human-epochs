import { Form as BaseForm } from '@base-ui/react/form'
import type { FormProps } from '@base-ui/react/form'
import type { ComponentPropsWithRef } from 'react'
import { element } from './elements'

export { Button } from '@base-ui/react/button'
export { Input } from '@base-ui/react/input'

// Forms use the browser's validation and FormData with project-managed errors.
export function Form({ noValidate = false, ...props }: FormProps & { ref?: ComponentPropsWithRef<'form'>['ref'] }) {
  return <BaseForm {...props} noValidate={noValidate} />
}

export const Link = element('a')
export const Label = element('label')
export const Fieldset = element('fieldset')
export const Legend = element('legend')
export const TextArea = element('textarea')
export const NativeSelect = element('select')
export const NativeOption = element('option')
export const Details = element('details')
export const Summary = element('summary')

export function FileInput(props: Omit<ComponentPropsWithRef<'input'>, 'type'>) {
  return <input {...props} type="file" />
}

export function Checkbox(props: Omit<ComponentPropsWithRef<'input'>, 'type'>) {
  return <input {...props} type="checkbox" />
}
