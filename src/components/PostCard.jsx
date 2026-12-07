import { Link } from 'react-router-dom'
import Status from './StatusBadge.jsx'
export default function PostCard({ it, urls, children, className = '' }) {
  const p = it.item_photos?.[0]?.path
  const statusLabel = it.type !== 'found' ? it.status
    : it.status === 'returned' ? 'Returned to owner'
      : it.status === 'rejected' ? 'Rejected'
        : ({
          awaiting_review: 'Pending admin approval',
          awaiting_availability: 'Approved — awaiting turnover availability',
          awaiting_schedule_confirmation: 'Pending turnover schedule confirmation',
          awaiting_receipt: 'Turnover scheduled',
          received: 'Received by admin'
        }[it.handover_state] ?? it.status)
  return (<article className={`card style-PostCard-1 ${className}`}>
    {p && urls[p] ? <img src={urls[p]} alt="" className="style-PostCard-2" /> : <div className="style-PostCard-3" aria-label="No photo" />}
    <div className="style-PostCard-4"><div className="style-PostCard-5"><Link to={`/browse/${it.id}`} className="style-PostCard-6">{it.title}</Link><span className="style-PostCard-7">{it.type}</span><Status s={it.status} label={statusLabel} /></div>
      <p className="style-PostCard-8">{it.description}</p>
      <p className="style-PostCard-9">{[it.categories?.name, it.building, it.area, it.occurred_on, it.occurred_time?.slice(0, 5)].filter(Boolean).join(' · ')}</p>
      {it.rejection_reason && <p className="style-PostCard-10">Reason: {it.rejection_reason}</p>}{children}</div></article>)
}
