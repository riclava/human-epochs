import type { PracticeQuestion } from '../../../src/contracts/conversation'
import { Fieldset, Label, Legend } from './ui/controls'
import { ListItem, UnorderedList } from './ui/elements'
import './practice-choices.css'

type ChoiceQuestion = Extract<PracticeQuestion, { options: string[] }>

export function PracticeChoices({ question }: { question: ChoiceQuestion }) {
  return <UnorderedList className="practice-choices">
    {question.options.map(option => <ListItem key={option}>{option}</ListItem>)}
  </UnorderedList>
}

export function PracticeChoiceField({ question, descriptionId, value, disabled, onChange }: {
  question: ChoiceQuestion; descriptionId: string; value: string; disabled: boolean; onChange: (value: string) => void
}) {
  const selected = value.split(',')
  const multiple = question.type === 'multiple_choice'

  return <Fieldset className="practice-choice-field" disabled={disabled} aria-describedby={descriptionId}>
    <Legend>{multiple ? '选择所有正确答案' : '选择一个答案'}</Legend>
    {question.options.map((option, index) => {
      const position = String(index + 1)
      return <Label className="practice-choice" key={option}>
        <input type={multiple ? 'checkbox' : 'radio'} name="practice-choice" value={position} checked={selected.includes(position)}
          onChange={event => {
            const checked = event.target.checked
            onChange(multiple ? question.options.map((_, i) => String(i + 1))
              .filter(number => number === position ? checked : selected.includes(number)).join(',') : position)
          }} />
        <span>{option}</span>
      </Label>
    })}
  </Fieldset>
}
