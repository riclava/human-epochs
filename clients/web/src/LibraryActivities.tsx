import type { LibrarySectionProps } from './LibraryView'
import { activityHref, conversationTurnHref } from './routes'
import { matchesQuery } from './ui'

// Activities only open from here; claiming hints and asking happen on the activity's own page.
export function LibraryActivities({ initial, query }: Omit<LibrarySectionProps<'activity'>, 'onChange'>) {
  const shown = initial.activities.filter(item => matchesQuery(query, item.title))
  if (!initial.activities.length) return <div className="empty-state"><p className="empty-state-title">还没有活动</p>
    <p>讨论完一份课程材料后，可以从那轮回复接着做练习，练习会出现在这里。</p></div>
  if (!shown.length) return <p className="empty-state">没有找到「{query}」相关的活动。</p>
  return <ul className="object-list">{shown.map(item => <li key={item.activityId} className="object-row">
    <div className="object-main">
      <a className="object-title" href={activityHref(item.activityId)}>{item.title}</a>
      <p className="object-detail">已领 {item.hintsClaimed} / {item.hintsTotal} 条提示{item.discussion && <> · <a
        href={conversationTurnHref(item.discussion.conversationId, item.discussion.requestId)}>查看发起它的讨论</a></>}</p>
    </div>
  </li>)}</ul>
}
