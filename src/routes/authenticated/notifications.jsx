import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Mail, MailOpen, Trash2 } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { notificationDestination } from '../../lib/notificationKinds.js'
import { signed } from '../../lib/photos.js'
import EmptyState from '../../components/EmptyState.jsx'
export default function Notifications() {
  const { profile } = useAuth(), [rows, setRows] = useState([]), [photoUrls, setPhotoUrls] = useState({}), [filter, setFilter] = useState('all'), [err, setErr] = useState(''), [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0), [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      let q = supabase.from('notifications').select('*, items:items!notifications_item_id_fkey(id,title,description,item_photos(path))').order('created_at', { ascending: false }).limit(50)
      if (profile.mute_optional) q = q.eq('important', true)
      try {
        const { data, error } = await q
        if (error) throw new Error(error.message)
        const nextRows = data ?? []
        const paths = nextRows.flatMap(n => n.kind === 'lost_found_match' ? (n.items?.item_photos ?? []).map(p => p.path) : [])
        let nextPhotoUrls = {}
        let photoError = ''
        try {
          nextPhotoUrls = await signed(paths)
        } catch (loadPhotoError) {
          photoError = `Could not load matching item photos: ${loadPhotoError instanceof Error ? loadPhotoError.message : String(loadPhotoError)}`
        }
        if (!active) return
        setRows(nextRows)
        setPhotoUrls(nextPhotoUrls)
        setErr(photoError)
        setLoading(false)
      } catch (loadError) {
        if (!active) return
        setLoading(false)
        setRows([])
        setPhotoUrls({})
        setErr(`Could not load notifications: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      }
    }
    load().catch(loadError => {
      if (active) {
        setLoading(false)
        setErr(`Could not load notifications: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      }
    })
    return () => { active = false }
  }, [profile.mute_optional, refresh])
  async function read(ids, markRead = true) {
    setBusy(true)
    setErr('')
    try {
      const { error } = await supabase.from('notifications').update({ read_at: markRead ? new Date().toISOString() : null }).in('id', ids)
      if (error) throw new Error(error.message)
      setRefresh(n => n + 1)
    } catch (readError) {
      setErr(`Could not update notifications: ${readError instanceof Error ? readError.message : String(readError)}`)
    } finally {
      setBusy(false)
    }
  }
  async function removeNotification(id) {
    if (!confirm('Permanently delete this notification?')) return
    setBusy(true)
    setErr('')
    try {
      const { data, error } = await supabase.from('notifications').delete().eq('id', id).select('id')
      if (error) throw new Error(error.message)
      if (!data?.length) throw new Error('The notification was not deleted; it may already be gone.')
      setRefresh(n => n + 1)
    } catch (deleteError) {
      setErr(`Could not delete notification: ${deleteError instanceof Error ? deleteError.message : String(deleteError)}`)
    } finally {
      setBusy(false)
    }
  }
  const shown = rows.filter(r => filter === 'all' || (filter === 'unread' ? !r.read_at : r.important))
  const unread = rows.filter(r => !r.read_at).map(r => r.id)
  return (<div className="style-notifications-1"><div className="style-notifications-2"><h1 className="style-notifications-3">Notifications{unread.length > 0 && ` (${unread.length} unread)`}</h1>
    <div className="style-notifications-4"><button className="btn-ghost style-notifications-5" disabled={loading} onClick={() => setRefresh(n => n + 1)}>Refresh</button><button className="btn style-notifications-6" disabled={!unread.length || busy} onClick={() => read(unread)}>Mark all read</button></div></div>
    {err && <p role="alert" className="style-notifications-7">{err}</p>}
    <div className="notification-filters">{['all', 'unread', 'important'].map(f => <button key={f} onClick={() => setFilter(f)} className={`notification-filter ${filter === f ? 'notification-filter--active' : ''}`}>{f}</button>)}</div>
    {loading ? <p role="status" className="style-notifications-8">Loading notifications…</p> : <div className="notification-list">{shown.map(n => <div key={n.id} className={`card notification-card ${n.read_at ? 'notification-card--read' : ''}`}><div className="style-notifications-9"><p>{n.body}</p>
      {n.kind === 'lost_found_match' && n.item_id && n.items && <div className="style-notifications-10">
        {n.items.item_photos?.[0]?.path && photoUrls[n.items.item_photos[0].path]
          ? <img src={photoUrls[n.items.item_photos[0].path]} alt={`Photo of ${n.items.title}`} className="style-notifications-11" />
          : <div className="style-notifications-12">Photo unavailable</div>}
        <div className="style-notifications-13"><h2 className="style-notifications-14">{n.items.title}</h2><p className="style-notifications-15">{n.items.description}</p>
          <Link className="btn style-notifications-16" to={`/browse/${n.item_id}`}>View found item</Link></div>
      </div>}
      {notificationDestination(n.kind, profile.role) && <Link className="style-notifications-16" to={notificationDestination(n.kind, profile.role)}>{profile.role === 'admin' ? 'Review claim' : 'View claim status'}</Link>}
      <p className="style-notifications-17">{new Date(n.created_at).toLocaleString()}{n.important && ' · Important'}</p></div>
      <div className="notification-card__actions">
        <button type="button" className="notification-card__action" aria-label={n.read_at ? 'Mark unread' : 'Mark read'} title={n.read_at ? 'Mark unread' : 'Mark read'} disabled={busy} onClick={() => read([n.id], !n.read_at)}>
          {n.read_at ? <Mail size={18} /> : <MailOpen size={18} />}
        </button>
        <button type="button" className="notification-card__action notification-card__action--delete" aria-label="Delete notification" title="Delete notification" disabled={busy} onClick={() => removeNotification(n.id)}>
          <Trash2 size={18} />
        </button>
      </div>
    </div>)}{!shown.length && <EmptyState>No notifications.</EmptyState>}</div>}</div>)
}
