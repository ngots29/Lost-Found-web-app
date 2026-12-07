import { useAuth } from '../../lib/AuthContext.jsx'
export default function UserNotRegistered({ title = 'Access not available', message, reason }) {
  const { signOut } = useAuth()
  return (<div className="style-UserNotRegistered-1"><div className="card style-UserNotRegistered-2"><h1 className="style-UserNotRegistered-3">{title}</h1>
    <p className="style-UserNotRegistered-4">{message ?? 'This account is not linked to a school record. Contact the school office.'}</p>
    {reason && <p className="style-UserNotRegistered-5">Reason: {reason}</p>}<button className="btn" onClick={signOut}>Sign out</button></div></div>)
}
