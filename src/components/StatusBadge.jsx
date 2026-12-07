import { pill } from '../lib/photos'
export default function Status({ s, label = s }) { return <span className={`status-badge ${pill(s)}`}>{label}</span> }
