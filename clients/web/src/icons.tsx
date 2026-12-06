import type { ReactNode } from 'react'

// Outline icons drawn on a 24 × 24 grid with the text colour, so their states come from CSS colour alone.
const outline = (paths: ReactNode, strokeWidth = 1.5) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>

export const icons = {
  newConversation: outline(<path d="M12 20h8M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />),
  search: outline(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>),
  today: outline(<><circle cx="12" cy="12" r="3.5" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /></>),
  library: outline(<><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h3A1.5 1.5 0 0 1 10 5.5v13A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5z" />
    <path d="m13.2 6.3 2.9-.8a1.5 1.5 0 0 1 1.8 1l3 11a1.5 1.5 0 0 1-1 1.9l-2.9.8a1.5 1.5 0 0 1-1.8-1.1l-3-11a1.5 1.5 0 0 1 1-1.8Z" /><path d="M4 8h6M4 16h6" /></>),
  conversation: outline(<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.1A8 8 0 1 1 20 12Z" />),
  sidebar: outline(<><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" /></>),
  details: outline(<><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M14.5 4.5v15" /></>),
  folder: outline(<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Zm0 3h17" />),
  share: outline(<path d="M12 15V3m-4 4 4-4 4 4M7 11H6a2 2 0 0 0-2 2v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a2 2 0 0 0-2-2h-1" />),
  account: outline(<><circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.5a7 7 0 0 1 14 0" /></>),
  settings: outline(<><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>),
  copy: outline(<><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></>),
  check: outline(<path d="m5 12.5 4.5 4.5L19 7.5" />, 1.75),
  book: outline(<path d="M12 6.5C10.5 5.2 8.3 4.5 5.5 4.5H4v14h1.5c2.8 0 5 .7 6.5 2 1.5-1.3 3.7-2 6.5-2H20v-14h-1.5c-2.8 0-5 .7-6.5 2Zm0 0v14" />),
  materialAdd: outline(<path d="M12 5v14M5 12h14" />, 1.75),
  materialFile: outline(<><path d="M6 3.5h8l4 4v13H6zM14 3.5v4h4" /><path d="M9 12.5h6M9 16h6" /></>),
  materialPaste: outline(<path d="M9 5H5.5v15.5h13V5H15m-6-1.5h6v4H9zM9 11.5h6M9 15.5h6" />),
  materialLink: outline(<><path d="m10 8 2.5-2.5a3.5 3.5 0 0 1 5 5L15 13m-1 3-2.5 2.5a3.5 3.5 0 0 1-5-5L9 11" /><path d="m9.5 14.5 5-5" /></>),
  materialClose: outline(<path d="m6 6 12 12M18 6 6 18" />, 1.75),
  arrowDown: outline(<path d="M12 5v14m-5-5 5 5 5-5" />),
  bookmark: outline(<path d="M6.5 20V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v14l-5.5-3.5L6.5 20Z" />),
  arrowRight: outline(<path d="M5 12h14m-5-5 5 5-5 5" />),
}
