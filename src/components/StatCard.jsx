import { Link } from 'react-router-dom'
const TONES = { gray: 'stat-icon--gray', amber: 'stat-icon--amber', blue: 'stat-icon--blue', purple: 'stat-icon--purple', green: 'stat-icon--green' }
export default function StatCard({ label, value, hint, icon: Icon, tone = 'gray', to }) {
  const body = (<><div className="style-StatCard-1"><p className="style-StatCard-2">{label}</p>
    <span className={`stat-icon ${TONES[tone]}`}><Icon size={18} /></span></div>
    <p className="style-StatCard-3">{value ?? '–'}</p>{hint && <p className="style-StatCard-4">{hint}</p>}</>)
  return to ? <Link to={to} className="card stat-card">{body}</Link> : <div className="card stat-card">{body}</div>
}
