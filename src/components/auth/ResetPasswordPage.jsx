import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { MODE } from '../../lib/mode.js'
import AuthLayout from './AuthLayout.jsx'
import { Alert, IconField, PasswordField } from './AuthFields.jsx'

export default function ResetPasswordPage() {
  const { session, loading } = useAuth()
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('')
  const [err, setErr] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [updated, setUpdated] = useState(false)
  const loginPath = MODE === 'admin' ? '/admin/login' : '/login'

  async function requestReset(e) {
    e.preventDefault(); setErr(''); setMessage(''); setBusy(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: `${window.location.origin}/reset-password`
      })
      if (error) return setErr('Could not send a reset email. Check your connection and try again.')
      setMessage('If an account exists for that email, a password reset link is on the way.')
    } catch {
      setErr('Could not send a reset email. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function updatePassword(e) {
    e.preventDefault(); setErr(''); setMessage('')
    if (password.length < 8) return setErr('The password must be at least 8 characters.')
    if (password !== confirm) return setErr('The passwords do not match.')
    setBusy(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) return setErr('Could not update your password. Request a new reset link and try again.')
      const { error: signOutError } = await supabase.auth.signOut()
      if (signOutError) return setErr('Your password was updated, but we could not end the reset session. Close this page, then log in with your new password.')
      setUpdated(true)
      setMessage('Your password was updated. You can now log in.')
    } catch {
      setErr('Could not update your password. Request a new reset link and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (updated) return <AuthLayout variant={MODE === 'admin' ? 'admin' : undefined} eyebrow="Account recovery" title="Password updated"
    foot={<p><Link to={loginPath} className="style-ResetPasswordPage-1">Back to log in</Link></p>}>
    <p role="status" className="style-ResetPasswordPage-2">{message}</p></AuthLayout>

  return (<AuthLayout variant={MODE === 'admin' ? 'admin' : undefined} eyebrow="Account recovery" title={session ? 'Set a new password' : 'Reset your password'}
    subtitle={session ? 'Choose a new password for your account.' : 'We’ll email you a secure password reset link.'}
    foot={<p><Link to={loginPath} className="style-ResetPasswordPage-3">Back to log in</Link></p>}>
    {loading ? <p role="status" className="style-ResetPasswordPage-4">Checking your reset link…</p> : <form onSubmit={session ? updatePassword : requestReset} className="style-ResetPasswordPage-5">
      <Alert err={err} msg={message} />
      {session ? <>
        <PasswordField id="password" label="New password (8+ characters)" required value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
        <PasswordField id="confirm" label="Confirm new password" required value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" />
      </> : <IconField id="email" label="Email address" icon={Mail} type="email" required autoComplete="email" placeholder="name@pcu.edu.ph" value={email} onChange={e => setEmail(e.target.value)} />}
      <button className="btn style-ResetPasswordPage-6" disabled={busy}>{busy ? 'Please wait…' : session ? 'Update password' : 'Send reset link'}</button>
    </form>}</AuthLayout>)
}
