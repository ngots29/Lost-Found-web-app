import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Image as ImageIcon } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { signed } from '../../lib/photos'
import EmptyState from '../../components/EmptyState.jsx'
import Status from '../../components/StatusBadge.jsx'

const LABELS = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected', collected: 'Released' }

export default function MyClaims() {
  const { profile } = useAuth()
  const [rows, setRows] = useState([])
  const [photoUrls, setPhotoUrls] = useState({})
  const [error, setError] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setPhotoError('')
      try {
        const { data, error: loadError } = await supabase
          .from('claims')
          .select('*, item:items!claims_item_id_fkey(id,title,type,status,handover_state,item_photos(path))')
          .eq('claimant_id', profile.id)
          .order('created_at', { ascending: false })
        if (!active) return
        if (loadError) {
          setRows([])
          setError(`Could not load your claims: ${loadError.message}`)
        } else {
          setRows(data ?? [])
          setError('')
          try {
            const urls = await signed((data ?? []).flatMap(claim => claim.item?.item_photos?.map(photo => photo.path) ?? []))
            if (active) setPhotoUrls(urls)
          } catch (photoLoadError) {
            if (active) {
              setPhotoUrls({})
              setPhotoError(`Could not load photos for your claims: ${photoLoadError instanceof Error ? photoLoadError.message : String(photoLoadError)}`)
            }
          }
        }
      } catch (loadError) {
        if (!active) return
        setRows([])
        setPhotoUrls({})
        setError(`Could not load your claims: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [profile.id, refresh])

  return (
    <div className="claim-page">
      <div className="claim-page__heading">
        <div>
          <h1>My claims</h1>
          <p>Track administrator decisions and pickup arrangements for items you claim.</p>
        </div>
        <button className="btn-ghost" disabled={loading} onClick={() => setRefresh(value => value + 1)}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {error && <p role="alert" className="claim-page__error">{error}</p>}
      {photoError && <p role="alert" className="claim-page__error">{photoError}</p>}
      {loading ? <p role="status">Loading your claims…</p> : !error && (
        <div className="claim-list my-claims-list">
          {rows.map(claim => (
            <article key={claim.id} className="card claim-card my-claim-card">
              <div className="my-claim-card__photo">
                {claim.item?.item_photos?.[0]?.path && photoUrls[claim.item.item_photos[0].path]
                  ? <img src={photoUrls[claim.item.item_photos[0].path]} alt={`Photo of ${claim.item.title}`} />
                  : <div className="my-claim-card__photo-empty"><ImageIcon size={28} aria-hidden="true" /><span>Photo unavailable</span></div>}
              </div>
              <div className="my-claim-card__body">
                <div className="claim-card__heading">
                  <h2>{claim.item?.title ?? 'Item no longer available'}</h2>
                  <Status s={claim.status} label={LABELS[claim.status] ?? claim.status} />
                </div>
                <p className="claim-card__meta">Submitted {new Date(claim.created_at).toLocaleString()}</p>
                <p><b>Your description:</b> {claim.description}</p>
                <p><b>Identifying details:</b> {claim.identifying_details}</p>
                {claim.decision_note && <p><b>Administrator note:</b> {claim.decision_note}</p>}
                {claim.status === 'approved' && claim.agreed_for && (
                  <p role="status">Pickup is scheduled for {new Date(claim.agreed_for).toLocaleString()} at the Lost and Found Office.</p>
                )}
                {claim.status === 'approved' && !claim.agreed_for && (
                  <p role="status">Your claim is approved. The Lost and Found Office will arrange your pickup.</p>
                )}
                {claim.status === 'collected' && claim.collected_at && (
                  <p role="status">The item was released to you on {new Date(claim.collected_at).toLocaleString()}.</p>
                )}
                {claim.item && <Link className="btn-ghost" to={`/browse/${claim.item.id}`}>View item</Link>}
              </div>
            </article>
          ))}
          {!rows.length && <EmptyState>You haven’t submitted any claims yet.</EmptyState>}
        </div>
      )}
    </div>
  )
}
