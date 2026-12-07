import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, Search, PackageSearch, AlertCircle, PackageCheck, Users, FileCheck, Tags, Megaphone, ChevronRight } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import PageHeader from '../../components/PageHeader.jsx'
import StatCard from '../../components/StatCard.jsx'
export default function AdminDashboard() {
  const [s, setS] = useState(null), [err, setErr] = useState('')
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const { data, error } = await supabase.rpc('admin_stats')
        if (!active) return
        if (error) setErr(`Could not load dashboard statistics: ${error.message}`)
        else { setS(data); setErr('') }
      } catch (loadError) {
        if (active) setErr(`Could not load dashboard statistics: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      }
    }
    load()
    return () => { active = false }
  }, [])
  const tools = [['/admin/students', 'Students', s ? `${s.pending_registrations} awaiting approval` : 'Registrations and accounts', Users], ['/admin/claims', 'Claims', s ? `${s.pending_claims} awaiting review` : 'Review ownership requests', FileCheck], ['/admin/categories', 'Item types', 'Manage the item type list', Tags], ['/admin/announcements', 'Announcements', 'Publish campus notices', Megaphone]]
  return (<div className="style-admin-index-1"><PageHeader eyebrow="Administrator" title="Admin Dashboard" subtitle="System-wide overview of lost and found activity."><Link to="/admin/posts" className="btn"><ClipboardList size={18} />Manage Posts</Link></PageHeader>
    {err && <p role="alert" className="style-admin-index-2">{err}</p>}
    <div className="style-admin-index-3">
      <StatCard label="Total reports" value={s?.total} hint="All submissions" icon={ClipboardList} tone="gray" to="/admin/posts" />
      <StatCard label="Lost" value={s?.lost} hint="Active lost reports" icon={Search} tone="amber" to="/admin/posts?status=approved" />
      <StatCard label="Found" value={s?.found} hint="Active found items" icon={PackageSearch} tone="blue" to="/admin/posts?status=approved" />
      <StatCard label="Found reports to review" value={s?.pending} hint="Awaiting your decision" icon={AlertCircle} tone="purple" to="/admin/posts?status=pending" />
      <StatCard label="Awaiting LFO handover" value={s?.awaiting_handover} hint="Confirm turnover schedules or receipt" icon={FileCheck} tone="blue" to="/admin/posts?status=pending" />
      <StatCard label="Pending claims" value={s?.pending_claims} hint="Ownership requests awaiting review" icon={FileCheck} tone="purple" to="/admin/claims?status=pending" />
      <StatCard label="Returned" value={s?.returned} hint="Handed back to owners" icon={PackageCheck} tone="green" to="/admin/posts?status=returned" /></div>
    <div className="style-admin-index-4">
      <section className="card style-admin-index-5"><h2 className="style-admin-index-6">Needs your attention</h2>
        <p className="style-admin-index-7">Registration requests{s ? ` · ${s.pending_registrations}` : ''}</p><p className="style-admin-index-8">{s?.pending_registrations > 0 ? 'Students are waiting for account approval.' : 'No registrations are waiting.'}</p>{s?.pending_registrations > 0 && <Link to="/admin/students?status=pending" className="btn style-admin-index-9">Review requests</Link>}
        <p className="style-admin-index-10">Found reports awaiting review{s ? ` · ${s.pending}` : ''}</p><p className="style-admin-index-11">{s?.pending > 0 ? 'Decide whether each item can be accepted by the LFO.' : 'No reports are waiting for review.'}</p>{s?.pending > 0 && <Link to="/admin/posts?status=pending" className="btn style-admin-index-12">Review reports</Link>}
        <p className="style-admin-index-13">LFO handovers in progress{s ? ` · ${s.awaiting_handover}` : ''}</p><p className="style-admin-index-14">{s?.awaiting_handover > 0 ? 'Review submitted availability, confirm turnover schedules, and record physical receipt.' : 'No handovers need action.'}</p>{s?.awaiting_handover > 0 && <Link to="/admin/posts?status=pending" className="btn">Manage handovers</Link>}</section>
      <section className="card style-admin-index-15"><h2 className="style-admin-index-16">Admin tools</h2><div className="style-admin-index-17">{tools.map(([to, t, d, Icon]) => <Link key={to} to={to} className="style-admin-index-18">
        <span className="style-admin-index-19"><Icon size={18} /></span><span className="style-admin-index-20"><b className="style-admin-index-21">{t}</b><span className="style-admin-index-22">{d}</span></span><ChevronRight size={18} className="style-admin-index-23" /></Link>)}</div></section></div></div>)
}
