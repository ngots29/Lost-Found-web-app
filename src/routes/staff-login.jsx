import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { supabase } from '../api/supabaseClient'
import AuthLayout from '../components/auth/AuthLayout.jsx'
import { Alert, IconField, PasswordField } from '../components/auth/AuthFields.jsx'
export default function AdminLogin() {
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), nav = useNavigate()
  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: pw })
      if (error) return setErr('Invalid email or password.')
      const { data: profile, error: profileError } = await supabase.from('profiles').select('role,status,active').eq('id', data.user.id).maybeSingle()
      if (profileError) {
        await supabase.auth.signOut()
        return setErr('Unable to verify staff access. Please try again or contact an administrator.')
      }
      if (!['admin', 'security'].includes(profile?.role) || profile?.status !== 'approved' || profile?.active === false) {
        await supabase.auth.signOut()
        return setErr('This account does not have staff access.')
      }
      nav(profile.role === 'admin' ? '/admin' : '/security', { replace: true })
    } catch {
      setErr('Unable to sign in right now. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (<AuthLayout variant="admin" eyebrow="Administrator portal" title="Administrator Sign In" subtitle="Use your staff account to continue.">
    <form onSubmit={submit} className="style-admin-login-1"><Alert err={err} />
      <IconField id="e" label="Email address" icon={Mail} type="email" required placeholder="staff email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" />
      <PasswordField id="p" label="Password" required placeholder="Enter your password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" />
      <p className="style-admin-login-2"><Link to="/reset-password" className="style-admin-login-3">Forgot password?</Link></p>
      <button className="btn style-admin-login-4" disabled={busy}>{busy ? 'Signing in…' : 'Sign In to Admin'}</button></form></AuthLayout>)
}
