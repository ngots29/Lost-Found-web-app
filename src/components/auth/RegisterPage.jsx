import { useState } from 'react'
import { Link } from 'react-router-dom'
import { GraduationCap, Hash, Mail, User } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { isPcuEmail } from '../../lib/email.js'
import { isLettersAndSpaces, isPersonName } from '../../lib/registrationValidation.js'
import AuthLayout from './AuthLayout.jsx'
import { Alert, IconField, PasswordField } from './AuthFields.jsx'
const EMPTY = { full_name: '', lrn: '', strand_section: '', email: '', password: '', confirm: '' }
export default function RegisterPage() {
  const [f, setF] = useState(EMPTY), [err, setErr] = useState(''), [emailInUse, setEmailInUse] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState(false)
  const set = k => e => setF(previous => ({ ...previous, [k]: e.target.value }))
  const setLrn = e => setF(previous => ({ ...previous, lrn: e.target.value.replace(/\D/g, '').slice(0, 12) }))
  function check() {
    if (Object.values(f).some(v => !v.trim())) return 'Please fill in every field.'
    if (f.full_name.trim().length < 2 || !isPersonName(f.full_name)) return 'Use at least two letters for your full name. Spaces, hyphens, and apostrophes are allowed.'
    if (!/^\d{12}$/.test(f.lrn.trim())) return 'The LRN must be exactly 12 digits.'
    if (f.strand_section.trim().length < 2 || !isLettersAndSpaces(f.strand_section)) return 'Use at least two letters and spaces only for strand and section.'
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return 'Enter a valid school email address.'
    if (!isPcuEmail(f.email)) return 'Use your official @pcu.edu.ph email address.'
    if (f.password.length < 8) return 'The password must be at least 8 characters.'
    if (f.password !== f.confirm) return 'The passwords do not match.'
    return ''
  }
  async function submit(e) {
    e.preventDefault(); setEmailInUse(false)
    const problem = check(); if (problem) return setErr(problem)
    setErr(''); setBusy(true)
    try {
      const { data, error } = await supabase.auth.signUp({ email: f.email.trim().toLowerCase(), password: f.password,
        options: { data: { full_name: f.full_name.trim(), lrn: f.lrn.trim(), strand_section: f.strand_section.trim() } } })
      if (error) {
        if (/already registered|already been registered/i.test(error.message)) {
          setEmailInUse(true)
          return setErr('This email is already registered.')
        }
        return setErr(/database error/i.test(error.message) ? 'We could not register you. Your LRN or email may already be in use.' : error.message)
      }
      if (!data.user || data.user.identities?.length === 0) {
        setEmailInUse(true)
        return setErr('This email is already registered.')
      }
      setDone(true)
      if (data.session) await supabase.auth.signOut()
    } catch {
      setErr('Unable to submit your registration right now. Please check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  if (done) return (<AuthLayout eyebrow="Request access" title="Registration submitted" foot={<p><Link to="/login" className="style-RegisterPage-1">Back to log in</Link></p>}>
    <p role="status" className="style-RegisterPage-2">
      Your registration has been submitted successfully. Please wait for an administrator to approve your account before logging in.
    </p></AuthLayout>)
  return (<AuthLayout eyebrow="Request access" title="Register" subtitle="Submit your school information. An administrator reviews every request before you can log in."
    foot={<p>Already approved? <Link to="/login" className="style-RegisterPage-3">Log in</Link></p>}>
    <form onSubmit={submit} className="style-RegisterPage-4" noValidate><Alert err={err} />
      {emailInUse && <p className="style-RegisterPage-5">Already have an account? <Link to="/login" className="style-RegisterPage-6">Log in</Link> or <Link to="/reset-password" className="style-RegisterPage-7">reset your password</Link>.</p>}
      <IconField id="n" label="Full name" icon={User} required value={f.full_name} onChange={set('full_name')} autoComplete="name" />
      <IconField id="l" label="Learner Reference Number (LRN)" icon={Hash} required inputMode="numeric" maxLength={12} placeholder="12 digits" value={f.lrn} onChange={setLrn} />
      <IconField id="g" label="Strand and section" icon={GraduationCap} required placeholder="Strand" value={f.strand_section} onChange={set('strand_section')} />
      <IconField id="e" label="School email address" icon={Mail} type="email" required placeholder="name@pcu.edu.ph" value={f.email} onChange={set('email')} autoComplete="email" />
      <PasswordField id="p" label="Password (8+ characters)" required value={f.password} onChange={set('password')} autoComplete="new-password" />
      <PasswordField id="c" label="Confirm password" required value={f.confirm} onChange={set('confirm')} autoComplete="new-password" />
      <button className="btn style-RegisterPage-8" disabled={busy}>{busy ? 'Submitting…' : 'Submit registration'}</button></form></AuthLayout>)
}
