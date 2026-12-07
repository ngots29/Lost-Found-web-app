import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { signed } from '../../lib/photos'
import Status from '../../components/StatusBadge.jsx'
import ClaimItemModal from '../../components/ClaimItemModal.jsx'
const CLAIM_LABELS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', collected: 'Released' }
export default function PostDetail() {
  const { postId } = useParams(), { profile } = useAuth()
  const [it, setIt] = useState(null), [urls, setUrls] = useState({}), [missing, setMissing] = useState(false), [claimOpen, setClaimOpen] = useState(false)
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [claimError, setClaimError] = useState(''), [claim, setClaim] = useState(null)
  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true); setError(''); setClaimError(''); setMissing(false); setIt(null); setClaim(null)
      let data, itemError
      try {
        ;({ data, error: itemError } = await supabase.from('items').select('*, categories(name), item_photos(path)').eq('id', postId).maybeSingle())
      } catch (loadError) {
        if (active) {
          setError(`Could not load this post: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
          setLoading(false)
        }
        return
      }
      if (!active) return
      if (itemError) { setError(`Could not load this post: ${itemError.message}`); setLoading(false); return }
      if (!data) { setMissing(true); setLoading(false); return }
      setIt(data)
      try {
        setUrls(await signed(data.item_photos.map(p => p.path)))
      } catch (photoError) {
        if (active) setError(`Could not load item photos: ${photoError instanceof Error ? photoError.message : String(photoError)}`)
      }
      if (active && profile.role === 'student' && data.created_by !== profile.id && data.type === 'found' && data.status === 'approved' && data.handover_state === 'received') {
        try {
          const { data: existingClaim, error: claimLoadError } = await supabase.from('claims').select('id,status').eq('item_id', postId).eq('claimant_id', profile.id).maybeSingle()
          if (!active) return
          if (claimLoadError) setClaimError(`Could not check your claim status: ${claimLoadError.message}`)
          else setClaim(existingClaim)
        } catch (claimLoadError) {
          if (active) setClaimError(`Could not check your claim status: ${claimLoadError instanceof Error ? claimLoadError.message : String(claimLoadError)}`)
        }
      }
      if (active) setLoading(false)
    }
    load()
    return () => { active = false }
  }, [postId, profile.id, profile.role])
  if (loading) return <p role="status" className="style-browse--postId-2">Loading…</p>
  if (missing) return <p className="card style-browse--postId-1">This post is not available.</p>
  if (!it) return <p role="alert" className="card style-browse--postId-1">{error || 'This post could not be loaded.'}</p>
  const owner = it.created_by === profile.id, student = profile.role === 'student'
  const canClaim = student && !owner && it.type === 'found' && it.status === 'approved' && it.handover_state === 'received'
  return (<div className="style-browse--postId-3"><Link to="/browse" className="style-browse--postId-4">← Back to browse</Link>
    <div className="card style-browse--postId-5"><div className="style-browse--postId-6"><h1 className="style-browse--postId-7">{it.title}</h1><span className="style-browse--postId-8">{it.type}</span><Status s={it.status} /></div>
      {it.item_photos.length > 0 && <div className="style-browse--postId-9">{it.item_photos.map(p => urls[p.path] && <img key={p.path} src={urls[p.path]} alt="" className="style-browse--postId-10" />)}</div>}
      <dl className="style-browse--postId-11">{[['Item type', it.categories?.name], ['Color', it.color], ['Date', it.occurred_on], ['Building', it.building], ['Area', it.area]].filter(r => r[1]).map(([k, v]) => <div key={k}><dt className="style-browse--postId-12">{k}</dt><dd className="style-browse--postId-13">{v}</dd></div>)}</dl>
      <p>{it.description}</p>
      {it.rejection_reason && owner && <p className="style-browse--postId-14">Reason: {it.rejection_reason}</p>}</div>
    {error && <p role="alert" className="style-browse--postId-16">{error}</p>}
    {claimError && <p role="alert" className="style-browse--postId-16">{claimError}</p>}
    {canClaim && (claim
      ? <p role="status" className="style-browse--postId-15">You submitted a claim. Status: <Status s={claim.status} label={CLAIM_LABELS[claim.status] ?? claim.status} /> <Link to="/my-claims">View all claims</Link></p>
      : !claimError && <div className="style-browse--postId-15"><button type="button" className="btn" onClick={() => setClaimOpen(true)}>Claim Item</button></div>)}
    {claimOpen && <ClaimItemModal item={it} onClose={() => setClaimOpen(false)} onSubmitted={claimId => setClaim({ id: claimId, status: 'pending' })} />}
    {student && it.type === 'lost' && !owner && it.status === 'approved' && <p className="style-browse--postId-16">Found this item? <Link className="style-browse--postId-17" to="/report?type=found">Post it as a found item</Link>.</p>}
    {owner && it.type === 'found' && it.handover_state === 'received' && <p className="style-browse--postId-18">This item has been received by the Lost and Found Office.</p>}</div>)
}
