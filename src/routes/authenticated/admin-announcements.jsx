import { useEffect, useState } from 'react'
import { supabase } from '../../api/supabaseClient'
export default function AdminAnnouncements() {
  const [rows, setRows] = useState([]), [t, setT] = useState(''), [b, setB] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0)
  async function load() {
    setLoading(true)
    const { data, error } = await supabase.from('announcements').select('*').order('created_at', { ascending: false }).limit(20)
    setLoading(false)
    if (error) return setErr(`Could not load announcements: ${error.message}`)
    setErr(''); setRows(data ?? [])
  }
  useEffect(() => { load() }, [refresh])
  async function publish(e) {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true)
    const { error } = await supabase.rpc('publish_announcement', { p_title: t.trim(), p_body: b.trim() })
    setBusy(false)
    if (error) return setErr(error.message)
    setMsg('Announcement published to all students.'); setT(''); setB(''); await load()
  }
  return (<div className="style-admin-announcements-1"><h1 className="style-admin-announcements-2">Announcements</h1>
    <form onSubmit={publish} className="card style-admin-announcements-3"><label className="lbl" htmlFor="t">Title</label><input id="t" className="inp" required maxLength={80} value={t} onChange={e => setT(e.target.value)} />
      <label className="lbl style-admin-announcements-4" htmlFor="b">Message</label><textarea id="b" className="inp" rows={3} required value={b} onChange={e => setB(e.target.value)} />
      {err && <p role="alert" className="style-admin-announcements-5">{err}</p>}{msg && <p role="status" className="style-admin-announcements-6">{msg}</p>}<button className="btn style-admin-announcements-7" disabled={busy}>{busy ? 'Publishing…' : 'Publish'}</button></form>
    <div className="style-admin-announcements-8"><h2 className="style-admin-announcements-9">Notification history</h2><button className="btn-ghost style-admin-announcements-10" disabled={loading} onClick={() => setRefresh(n => n + 1)}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
    <div className="card style-admin-announcements-11">{rows.map(a => <div key={a.id} className="style-admin-announcements-12"><b>{a.title}</b><p className="style-admin-announcements-13">{a.body}</p><p className="style-admin-announcements-14">{new Date(a.created_at).toLocaleString()}</p></div>)}{loading && <p className="style-admin-announcements-15">Loading announcements…</p>}{!loading && !rows.length && !err && <p className="style-admin-announcements-16">Nothing published yet.</p>}</div></div>)
}
