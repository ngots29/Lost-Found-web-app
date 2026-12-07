import { useEffect, useState } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { supabase } from '../../api/supabaseClient'
import { signed } from '../../lib/photos'
import Status from '../../components/StatusBadge.jsx'

const FILTERS = ['', 'pending', 'approved', 'rejected', 'collected']
const LABELS = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected', collected: 'Released' }

function localDateTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}

export default function AdminClaims() {
  const [status, setStatus] = useState('pending')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState([])
  const [photoUrls, setPhotoUrls] = useState({})
  const [times, setTimes] = useState({})
  const [error, setError] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setPhotoError('')
      try {
        let query = supabase
          .from('claims')
          .select('*, item:items!claims_item_id_fkey(id,title,status,handover_state,item_photos(path)), claimant:profiles!claims_claimant_id_fkey(full_name,email,lrn,strand_section)')
          .order('created_at', { ascending: false })
          .limit(500)
        if (status) query = query.eq('status', status)
        const { data, error: loadError } = await query
        if (!active) return
        if (loadError) {
          setRows([])
          setPhotoUrls({})
          setError(`Could not load claims: ${loadError.message}`)
        } else {
          const claims = data ?? []
          setRows(claims)
          setError('')
          try {
            const paths = [...new Set(claims.map(claim => claim.item?.item_photos?.[0]?.path).filter(Boolean))]
            const urls = await signed(paths)
            if (active) setPhotoUrls(urls)
          } catch (photoLoadError) {
            if (active) {
              setPhotoUrls({})
              setPhotoError(`Could not load claim item photos: ${photoLoadError instanceof Error ? photoLoadError.message : String(photoLoadError)}`)
            }
          }
        }
      } catch (loadError) {
        if (!active) return
        setRows([])
        setPhotoUrls({})
        setError(`Could not load claims: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [status, refresh])

  async function decide(claim, approve) {
    if (claim.item?.status !== 'approved' || claim.item?.handover_state !== 'received') {
      setError('The item must be received by the LFO before its claim can be reviewed.')
      return
    }
    setBusyId(claim.id)
    setError('')
    setNotice('')
    try {
      const { error: actionError } = await supabase.rpc('decide_claim', {
        p_claim: claim.id,
        p_approve: approve,
        p_note: null
      })
      if (actionError) throw new Error(actionError.message)
      setNotice(approve ? 'Claim approved. Other pending claims for this item were rejected.' : 'Claim rejected and the claimant was notified.')
      setRefresh(value => value + 1)
    } catch (actionError) {
      setError(`Could not update claim: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally {
      setBusyId('')
    }
  }

  async function setPickup(claim) {
    const value = times[claim.id] ?? localDateTime(claim.agreed_for)
    const pickup = new Date(value)
    if (Number.isNaN(pickup.getTime()) || pickup.getTime() <= Date.now()) {
      setError('Choose a future pickup date and time.')
      return
    }
    setBusyId(claim.id)
    setError('')
    setNotice('')
    try {
      const { error: actionError } = await supabase.rpc('admin_set_schedule', {
        p_claim: claim.id,
        p_when: pickup.toISOString()
      })
      if (actionError) throw new Error(actionError.message)
      setNotice('Pickup time saved and the claimant was notified.')
      setRefresh(value => value + 1)
    } catch (actionError) {
      setError(`Could not set pickup time: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally {
      setBusyId('')
    }
  }

  async function release(claim) {
    if (!claim.agreed_for || new Date(claim.agreed_for).getTime() > now) {
      setError('The item can only be released at or after its scheduled pickup time.')
      return
    }
    if (!confirm(`Confirm that ${claim.claimant?.full_name || claim.claimant_name} collected “${claim.item?.title}” from the LFO?`)) return
    setBusyId(claim.id)
    setError('')
    setNotice('')
    try {
      const { error: actionError } = await supabase.rpc('confirm_collection', { p_claim: claim.id })
      if (actionError) throw new Error(actionError.message)
      setNotice('The release was recorded and both parties were notified.')
      setRefresh(value => value + 1)
    } catch (actionError) {
      setError(`Could not record release: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally {
      setBusyId('')
    }
  }

  const searchTerm = search.trim().toLowerCase()
  const shown = rows.filter(claim => [
    claim.item?.title,
    claim.claimant?.full_name,
    claim.claimant?.email,
    claim.claimant?.lrn,
    claim.description,
    claim.identifying_details
  ].filter(Boolean).join(' ').toLowerCase().includes(searchTerm))
  return (
    <div className="claim-page">
      <div className="claim-page__heading">
        <div>
          <h1>Ownership claims</h1>
          <p>Review ownership details, set pickup times, and record LFO releases.</p>
        </div>
        <button className="btn-ghost" disabled={loading} onClick={() => setRefresh(value => value + 1)}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <div className="card claim-filters">
        <input className="inp" aria-label="Search claims" placeholder="Search claimant, item, or details" value={search} onChange={event => setSearch(event.target.value)} />
        <select className="inp" aria-label="Claim status" value={status} onChange={event => setStatus(event.target.value)}>
          {FILTERS.map(value => <option key={value || 'all'} value={value}>{value ? LABELS[value] : 'All claims'}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="claim-page__error">{error}</p>}
      {notice && <p role="status" className="claim-page__notice">{notice}</p>}
      {photoError && <p role="alert" className="claim-page__error">{photoError}</p>}
      {loading ? <p role="status">Loading claims…</p> : !error && (
        <div className="claim-list">
          {shown.map(claim => {
            const readyForReview = claim.item?.status === 'approved' && claim.item?.handover_state === 'received'
            const scheduled = claim.agreed_for ? new Date(claim.agreed_for) : null
            const canRelease = claim.status === 'approved' && scheduled && scheduled.getTime() <= now
            const hasWorkflow = ['pending', 'approved', 'collected'].includes(claim.status)
            const photoPath = claim.item?.item_photos?.[0]?.path
            return (
              <article key={claim.id} className={`card claim-card admin-claim-card ${hasWorkflow ? '' : 'admin-claim-card--compact'}`}>
                <div className="admin-claim-card__photo">
                  {photoPath && photoUrls[photoPath]
                    ? <img src={photoUrls[photoPath]} alt={`Photo of ${claim.item?.title ?? 'claimed item'}`} />
                    : <div className="admin-claim-card__photo-empty"><ImageIcon size={28} aria-hidden="true" /><span>Photo unavailable</span></div>}
                </div>
                <div className="admin-claim-card__details">
                  <div className="claim-card__heading">
                    <h2>{claim.item?.title ?? 'Item no longer available'}</h2>
                    <Status s={claim.status} label={LABELS[claim.status] ?? claim.status} />
                  </div>
                  <p className="claim-card__meta">
                    {claim.claimant?.full_name ?? claim.claimant_name}
                    {claim.claimant?.email && ` · ${claim.claimant.email}`}
                    {claim.claimant?.lrn && ` · LRN ${claim.claimant.lrn}`}
                  </p>
                  <p className="claim-card__meta"><b>Submitted:</b> {new Date(claim.created_at).toLocaleString()}</p>
                  <div className="admin-claim-card__evidence">
                    <p><b>Description</b><span>{claim.description}</span></p>
                    <p><b>Identifying details</b><span>{claim.identifying_details}</span></p>
                  </div>
                  {claim.decision_note && <p className="admin-claim-card__note"><b>Decision note:</b> {claim.decision_note}</p>}
                </div>

                {hasWorkflow && <div className="admin-claim-card__workflow">
                  {claim.status === 'pending' && (
                    readyForReview ? (
                      <div className="claim-actions">
                        <button className="btn" disabled={busyId === claim.id} onClick={() => decide(claim, true)}>Approve claim</button>
                        <button className="btn-ghost claim-actions__reject" disabled={busyId === claim.id} onClick={() => decide(claim, false)}>Reject claim</button>
                      </div>
                    ) : <p role="status">Review becomes available after the LFO records receipt of the item.</p>
                  )}

                  {claim.status === 'approved' && readyForReview && (
                    <div className="claim-actions">
                      <label>
                        <span className="lbl">{claim.agreed_for ? 'Update pickup time' : 'Set pickup time'}</span>
                        <input
                          className="inp"
                          type="datetime-local"
                          min={localDateTime(Date.now() + 60000)}
                          value={times[claim.id] ?? localDateTime(claim.agreed_for)}
                          onChange={event => setTimes(current => ({ ...current, [claim.id]: event.target.value }))}
                        />
                      </label>
                      <button className="btn" disabled={busyId === claim.id} onClick={() => setPickup(claim)}>Save pickup time</button>
                      {scheduled && <p className="claim-card__meta">Pickup scheduled for {scheduled.toLocaleString()} at the LFO.</p>}
                      {claim.agreed_for && !canRelease && <p className="claim-card__meta">Release is available at the scheduled pickup time.</p>}
                      {canRelease && <button className="btn" disabled={busyId === claim.id} onClick={() => release(claim)}>Record LFO release</button>}
                    </div>
                  )}
                  {claim.status === 'approved' && !readyForReview && <p role="status">Pickup scheduling is available after the LFO records receipt of the item.</p>}
                  {claim.status === 'collected' && claim.collected_at && <p role="status">Released on {new Date(claim.collected_at).toLocaleString()}.</p>}
                </div>}
              </article>
            )
          })}
          {!shown.length && <p className="claim-empty-message" role="status">
            {searchTerm ? 'No claims match your search.' : status ? `No ${LABELS[status].toLowerCase()} claims.` : 'No claims yet.'}
          </p>}
        </div>
      )}
    </div>
  )
}
