import { useEffect, useRef } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/AuthContext.jsx'
import { isPcuEmail } from '../../lib/email.js'
import { MODE } from '../../lib/mode.js'
import UserNotRegistered from './UserNotRegistered.jsx'
export default function AuthGate({ children }) {
  const { session, profile, loading, profileError, reload } = useAuth(), loc = useLocation()
  const navigate = useNavigate()
  const previousStatus = useRef(profile?.status)
  useEffect(() => {
    const wasPending = previousStatus.current === 'pending'
    previousStatus.current = profile?.status
    if (MODE === 'student' && wasPending && profile?.role === 'student' && profile.status === 'approved' && profile.active !== false) {
      navigate('/dashboard', { replace: true })
    }
  }, [profile?.role, profile?.status, profile?.active, navigate])
  if (loading) return <p className="style-AuthGate-1">Loading…</p>
  if (profileError) return <div className="style-AuthGate-2"><div className="card style-AuthGate-3">
    <h1 className="style-AuthGate-4">Can’t verify your account</h1>
    <p role="alert" className="style-AuthGate-5">Your profile could not be loaded. Check your connection and try again.</p>
    <button className="btn" onClick={reload}>Try again</button></div></div>
  if (!session) return <Navigate to={loc.pathname.startsWith('/admin') ? '/admin/login' : '/login'} replace />
  if (!profile) return <UserNotRegistered />
  if (profile.role === 'student' && !isPcuEmail(profile.email)) return <UserNotRegistered title="School email required" message="Student accounts must use an @pcu.edu.ph email address. Contact the school office for help." />
  if (profile.status === 'pending') return <UserNotRegistered title="Awaiting approval" message="Your account is awaiting administrator approval." />
  if (profile.status === 'rejected') return <UserNotRegistered title="Registration rejected" message="Your registration request has been rejected. Please review the administrator's reason." reason={profile.rejection_reason} />
  if (profile.status !== 'approved') return <UserNotRegistered title="Approval required" message="Your account has not been approved by an administrator." />
  if (profile.active === false) return <UserNotRegistered message="Your access has been revoked. Contact the school office." />
  if (MODE === 'student' && profile.role !== 'student') return <UserNotRegistered message="Staff accounts sign in on the staff website." />
  if (MODE === 'admin' && profile.role === 'student') return <UserNotRegistered message="This is the staff website. Students use the student website." />
  return children
}
export function RequireRole({ role }) {
  const { profile } = useAuth()
  if (profile.role !== role) return <Navigate to={profile.role === 'admin' ? '/admin' : profile.role === 'security' ? '/security' : '/dashboard'} replace />
  return <Outlet />
}
