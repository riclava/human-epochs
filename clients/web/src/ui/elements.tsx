import { createElement } from 'react'
import type { ComponentPropsWithRef, JSX } from 'react'

// Keep the element semantics and DOM refs available to feature components.
export function element<Tag extends keyof JSX.IntrinsicElements>(tag: Tag) {
  return (props: ComponentPropsWithRef<Tag>) => createElement(tag, props)
}

export const Box = element('div')
export const Inline = element('span')
export const Main = element('main')
export const Section = element('section')
export const Article = element('article')
export const Nav = element('nav')
export const Aside = element('aside')
export const Header = element('header')
export const Footer = element('footer')
export const PageTitle = element('title')
export const Paragraph = element('p')
export const SmallText = element('small')
export const Strong = element('strong')
export const Code = element('code')
export const Quote = element('blockquote')
export const UnorderedList = element('ul')
export const OrderedList = element('ol')
export const ListItem = element('li')
export const DescriptionList = element('dl')
export const Term = element('dt')
export const Description = element('dd')
export const Time = element('time')
export const Figure = element('figure')
export const FigureCaption = element('figcaption')
export const Image = element('img')
export const Highlight = element('mark')
export const KeyboardKey = element('kbd')
export const DecorativeMark = element('i')

type HeadingProps = ComponentPropsWithRef<'h1'> & { level: 1 | 2 | 3 | 4 | 5 | 6 }

export function Heading({ level, ...props }: HeadingProps) {
  return createElement(`h${level}`, props)
}
