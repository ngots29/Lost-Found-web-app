import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { isPcuEmail } from '../../lib/email.js'
import Status from '../../components/StatusBadge.jsx'
const TABS = ['pending', 'approved', 'rejected', 'all']
export default function AdminStudents() {
  const [sp, setSp] = useSearchParams(), tab = TABS.includes(sp.get('status')) ? sp.get('status') : 'pending'
  const [rows, setRows] = useState([]), [q, setQ] = useState(''), [rej, setRej] = useState(null), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
  const load = async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase.from('profiles').select('*').eq('role', 'student').order('created_at', { ascending: false })
      if (error) {
        setRows([])
        return setErr(`Could not load student registrations: ${error.message}`)
      }
      setErr(''); setRows(data ?? [])
    } catch (loadError) {
      setRows([])
      setErr(`Could not load student registrations: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  async function review(id, approve) {
    if (!approve && reason.trim().length < 5) return setErr('Enter a rejection reason with at least 5 characters.')
    setBusy(true); setErr('')
    try {
      const { error } = await supabase.rpc('review_registration', { p_id: id, p_approve: approve, p_reason: approve ? null : reason.trim() })
      if (error) return setErr(error.message)
      setRej(null); setReason(''); await load()
    } catch (reviewError) {
      setErr(`Could not update registration: ${reviewError instanceof Error ? reviewError.message : String(reviewError)}`)
    } finally { setBusy(false) }
  }
  async function setActive(student, active) {
    const action = active ? 'reactivate' : 'deactivate'
    if (!confirm(`Are you sure you want to ${action} ${student.full_name || student.email}'s account?`)) return
    setBusy(true); setErr('')
    try {
      const { error } = await supabase.rpc('set_student_active', { p_id: student.id, p_active: active })
      if (error) return setErr(`Could not ${action} student: ${error.message}`)
      await load()
    } catch (actionError) {
      setErr(`Could not ${action} student: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally { setBusy(false) }
  }
  async function deleteStudent(student) {
    if (!confirm(`Permanently delete ${student.full_name || student.email}'s rejected account and all related posts, claims, and files? This cannot be undone.`)) return
    setBusy(true); setErr('')
    try {
      const { data, error } = await supabase.functions.invoke('delete-rejected-student', { body: { studentId: student.id } })
      if (error) {
        let message = error.message
        if (error.context instanceof Response) {
          const response = await error.context.json().catch(() => null)
          if (typeof response?.error === 'string') message = response.error
        }
        setErr(`Could not delete student: ${message}`)
        return
      }
      if (data?.success !== true) {
        setErr('The delete function did not confirm that the account was removed.')
        return
      }
      await load()
    } catch (deleteError) {
      setErr(`Could not delete student: ${deleteError instanceof Error ? deleteError.message : String(deleteError)}`)
    } finally {
      setBusy(false)
    }
  }
  const count = t => t === 'all' ? rows.length : rows.filter(r => r.status === t).length
  const shown = rows.filter(r => (tab === 'all' || r.status === tab) && [r.full_name, r.lrn, r.email].join(' ').toLowerCase().includes(q.toLowerCase()))
  return (<div className="style-admin-students-1"><h1 className="style-admin-students-2">Students</h1><p className="style-admin-students-3">Review registration requests. Only approved students can use the system.</p>
    <div className="style-admin-students-4"><div className="student-tabs">{TABS.map(t => <button key={t} onClick={() => setSp({ status: t })} className={`student-tab ${tab === t ? 'student-tab--active' : ''}`}>{t} ({count(t)})</button>)}</div>
      <button className="btn-ghost style-admin-students-5" disabled={loading} onClick={load}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      <input className="inp style-admin-students-6" aria-label="Search" placeholder="Search name, LRN or email" value={q} onChange={e => setQ(e.target.value)} /></div>
    {err && <p role="alert" className="style-admin-students-7">{err}</p>}
    <div className="card style-admin-students-9"><table className="style-admin-students-10"><thead className="style-admin-students-11"><tr>{['Full name', 'LRN', 'Strand-Section', 'Email', 'Registered', 'Status', ''].map(h => <th key={h} className="style-admin-students-12">{h}</th>)}</tr></thead>
      <tbody>{shown.map(r => [<tr key={r.id} className="style-admin-students-13"><td className="style-admin-students-14">{r.full_name ?? '—'}</td><td className="style-admin-students-15">{r.lrn ?? '—'}</td><td className="style-admin-students-16">{r.strand_section ?? '—'}</td>
        <td className="style-admin-students-17">{r.email}{!isPcuEmail(r.email) && <p className="style-admin-students-18">Requires @pcu.edu.ph</p>}</td>
        <td className="style-admin-students-19">{new Date(r.created_at).toLocaleDateString()}</td><td className="style-admin-students-20"><Status s={r.status} />{r.status === 'approved' && r.active === false && <p className="style-admin-students-21">Access paused</p>}{r.rejection_reason && <p className="style-admin-students-21">{r.rejection_reason}</p>}</td>
        <td className="style-admin-students-22"><div className="style-admin-students-23">{r.status !== 'approved' && <button className="btn style-admin-students-24" disabled={busy || !isPcuEmail(r.email)} onClick={() => review(r.id, true)}>Approve</button>}
          {r.status !== 'rejected' && <button className="btn-ghost style-admin-students-26" disabled={busy} onClick={() => { setRej(r.id); setReason('') }}>Reject</button>}
          {r.status === 'approved' && <button className="btn-ghost" disabled={busy} onClick={() => setActive(r, r.active === false)}>{r.active === false ? 'Reactivate' : 'Deactivate'}</button>}
          {r.status === 'rejected' && <button className="btn-ghost style-admin-students-delete" disabled={busy} onClick={() => deleteStudent(r)}><Trash2 size={16} />Delete</button>}</div></td></tr>,
        rej === r.id && <tr key={r.id + 'r'} className="style-admin-students-27"><td colSpan="8" className="style-admin-students-28"><label className="lbl" htmlFor={'rs' + r.id}>Reason shown to the student</label><textarea id={'rs' + r.id} rows={2} className="inp" value={reason} onChange={e => setReason(e.target.value)} />
          <div className="style-admin-students-29"><button className="btn style-admin-students-30" disabled={busy} onClick={() => review(r.id, false)}>Confirm rejection</button><button className="btn-ghost style-admin-students-31" onClick={() => setRej(null)}>Cancel</button></div></td></tr>])}
        {loading && !rows.length && <tr><td colSpan="7" className="style-admin-students-32">Loading registrations…</td></tr>}
        {!loading && !shown.length && <tr><td colSpan="7" className="style-admin-students-33">No {tab === 'all' ? '' : tab} registrations.</td></tr>}</tbody></table></div></div>)
}
