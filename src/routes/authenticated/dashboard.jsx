import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, PackageSearch, ClipboardList, FileCheck, PlusCircle } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { signed } from '../../lib/photos'
import PostCard from '../../components/PostCard.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatCard from '../../components/StatCard.jsx'
export default function StudentDashboard() {
  const { profile } = useAuth(), [c, setC] = useState(null), [recent, setRecent] = useState([]), [urls, setUrls] = useState({}), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true); setError('')
      const items = () => supabase.from('items').select('id', { count: 'exact', head: true })
      const results = await Promise.all([
        items().eq('type', 'found').eq('status', 'approved'),
        items().eq('type', 'lost').eq('status', 'approved'),
        items().eq('created_by', profile.id),
        items().eq('created_by', profile.id).eq('type', 'found').in('status', ['pending', 'approved']),
        supabase.from('items').select('*, categories(name), item_photos(path)').eq('status', 'approved').order('created_at', { ascending: false }).limit(5)
      ])
      if (!active) return
      const failures = results.filter(result => result.error).map(result => result.error.message)
      setC({ found: results[0].count ?? 0, lost: results[1].count ?? 0, mine: results[2].count ?? 0, foundWorkflow: results[3].count ?? 0 })
      const posts = results[4].data ?? []
      setRecent(posts)
      try {
        const photoUrls = await signed(posts.flatMap(item => item.item_photos.map(photo => photo.path)))
        if (active) setUrls(photoUrls)
      } catch (photoError) {
        failures.push(`Could not load post photos: ${photoError instanceof Error ? photoError.message : String(photoError)}`)
      }
      if (active) {
        setError(failures.length ? `Could not load all dashboard data: ${failures.join('; ')}` : '')
        setLoading(false)
      }
    }
    load().catch(loadError => {
      if (active) {
        setError(`Could not load dashboard data: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
        setLoading(false)
      }
    })
    return () => { active = false }
  }, [profile.id])
  return (<div className="style-dashboard-1 dashboard-page">{error && <p role="alert" className="style-dashboard-2">{error}</p>}<PageHeader eyebrow="Student dashboard" title={`Hello, ${profile.full_name?.split(' ')[0]}`} subtitle={[profile.strand_section, profile.lrn].filter(Boolean).join(' · ')}>
      <Link to="/browse" className="btn-ghost"><Search size={18} />Browse posts</Link><Link to="/report" className="btn"><PlusCircle size={18} />Post an item</Link></PageHeader>
    <div className="style-dashboard-4">
      <StatCard label="Found items" value={c?.found} hint="Approved and waiting" icon={PackageSearch} tone="blue" to="/browse" />
      <StatCard label="Lost reports" value={c?.lost} hint="Open reports on campus" icon={Search} tone="amber" to="/browse" />
      <StatCard label="Found-item workflow" value={c?.foundWorkflow} hint="Approval, turnover, and LFO status" icon={FileCheck} tone="purple" to="/my-posts" />
      <StatCard label="My posts" value={c?.mine} hint="All submissions" icon={ClipboardList} tone="gray" to="/my-posts" />
    </div>
    <div className="style-dashboard-5"><h2 className="style-dashboard-6">Recent posts</h2><Link to="/browse" className="style-dashboard-7">Browse all</Link></div>
    <div className="style-dashboard-8">{recent.map(i => <PostCard key={i.id} it={i} urls={urls} />)}{!loading && !recent.length && <p className="card style-dashboard-9">No posts yet.</p>}</div>
    {loading && <p role="status">Loading dashboard…</p>}</div>)
}
