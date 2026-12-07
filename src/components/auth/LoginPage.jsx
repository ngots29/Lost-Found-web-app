import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { isPcuEmail } from '../../lib/email.js'
import AuthLayout from './AuthLayout.jsx'
import { Alert, IconField, PasswordField } from './AuthFields.jsx'
export default function LoginPage() {
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const nav = useNavigate()
  async function submit(e) {
    e.preventDefault(); setErr('')
    if (!isPcuEmail(email)) return setErr('Use your official @pcu.edu.ph email address.')
    setBusy(true)
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: pw })
      if (error) {
        const detail = error.message?.toLowerCase() ?? ''
        if (error.code === 'email_not_confirmed' || detail.includes('email not confirmed')) {
          return setErr('This account is not activated for sign-in. Contact an administrator to check its approval and activation.')
        }
        if (error.code === 'invalid_credentials' || detail.includes('invalid login credentials')) {
          return setErr('Email or password is incorrect. Use the email you registered with, or reset your password.')
        }
        return setErr(error.message || 'Unable to sign in. Check your connection and try again.')
      }
      const { data: p, error: profileError } = await supabase.from('profiles').select('role,status,active,rejection_reason').eq('id', data.user.id).maybeSingle()
      if (profileError) {
        await supabase.auth.signOut()
        return setErr('Unable to verify your student account. Please try again.')
      }
      const deny = async message => { await supabase.auth.signOut(); setErr(message) }
      if (!p) return deny('No school profile is linked to this account. Please register or contact the school office.')
      if (p.status === 'pending') return deny('Your account is awaiting administrator approval.')
      if (p.status === 'rejected') return deny(`Your registration request has been rejected. Please review the administrator's reason: ${p.rejection_reason}`)
      if (p.status !== 'approved') return deny('Your account has not been approved by an administrator.')
      if (p.active === false) return deny('Your access has been revoked. Contact the school office.')
      if (p.role !== 'student') return deny('This sign-in is for students. Staff use the staff website.')
      nav('/dashboard', { replace: true })
    } catch {
      setErr('Unable to sign in right now. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (<AuthLayout eyebrow="Access your account" title="Log in" subtitle="Enter your credentials to reach the campus lost & found registry."
    foot={<p>Don’t have an account? <Link to="/register" className="style-LoginPage-1">Register now</Link></p>}>
    <form onSubmit={submit} className="style-LoginPage-2"><Alert err={err} />
      <IconField id="e" label="Email address" icon={Mail} type="email" required placeholder="name@pcu.edu.ph" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" />
      <PasswordField id="p" label="Password" required placeholder="Enter your password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" />
      <p className="style-LoginPage-3"><Link to="/reset-password" className="style-LoginPage-4">Forgot password?</Link></p>
      <button className="btn style-LoginPage-5" disabled={busy}>{busy ? 'Signing in…' : 'Log in'}</button></form></AuthLayout>)
}
