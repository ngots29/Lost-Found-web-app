import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../api/supabaseClient'
import { signed, uploadItemPhoto } from '../../lib/photos'
import PostCard from '../../components/PostCard.jsx'
const PAGE_SIZE = 50
const STATUSES = ['', 'pending', 'approved', 'rejected', 'returned', 'withdrawn']
const HANDOVER_LABELS = {
  awaiting_review: 'Waiting for administrator review',
  awaiting_availability: 'Approved — waiting for the reporter’s availability',
  awaiting_schedule_confirmation: 'Waiting for administrator to confirm the turnover schedule',
  awaiting_receipt: 'Turnover scheduled — waiting for physical receipt',
  received: 'Received by the LFO'
}
export default function AdminPosts() {
  const [sp, setSp] = useSearchParams(), status = sp.get('status') ?? '', [type, setType] = useState(''), [q, setQ] = useState('')
  const [rows, setRows] = useState([]), [urls, setUrls] = useState({}), [more, setMore] = useState(false), [loading, setLoading] = useState(true), [rej, setRej] = useState(null), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [uploadingId, setUploadingId] = useState('')
  const requestId = useRef(0)
  async function load(reset = true) {
    const currentRequest = ++requestId.current
    const from = reset ? 0 : rows.length
    setLoading(true)
    if (reset) { setRows([]); setUrls({}); setMore(false) }
    let query = supabase.from('items').select('*, categories(name), item_photos(path), profiles!items_created_by_fkey(full_name, strand_section, email, role)').order('created_at', { ascending: false }).order('id', { ascending: true })
    if (status) query = query.eq('status', status); if (type) query = query.eq('type', type)
    const t = q.replace(/[,()%*]/g, ' ').trim(); if (t) query = query.or(`title.ilike.%${t}%,description.ilike.%${t}%`)
    const { data, error } = await query.range(from, from + PAGE_SIZE - 1)
    if (currentRequest !== requestId.current) return
    if (error) {
      setErr(`Could not load posts: ${error.message}`)
      setLoading(false)
      return
    }
    const pageRows = data ?? []
    setErr('')
    setRows(current => reset ? pageRows : [...current, ...pageRows])
    setMore(pageRows.length === PAGE_SIZE)
    try {
      const pageUrls = await signed(pageRows.flatMap(i => i.item_photos.map(p => p.path)))
      if (currentRequest !== requestId.current) return
      setUrls(current => reset ? pageUrls : { ...current, ...pageUrls })
    } catch (photoError) {
      if (currentRequest === requestId.current) setErr(`Could not load post photos: ${photoError instanceof Error ? photoError.message : String(photoError)}`)
    }
    setLoading(false)
  }
  useEffect(() => {
    const h = setTimeout(() => load(true), 200)
    return () => { clearTimeout(h); requestId.current += 1 }
  }, [status, type, q])
  async function review(id, approve) {
    if (!approve && reason.trim().length < 5) return setErr('Enter a rejection reason with at least 5 characters.')
    setBusy(true); setErr('')
    try {
      const { error } = await supabase.rpc('review_post', { p_id: id, p_approve: approve, p_reason: approve ? null : reason.trim() })
      if (error) return setErr(error.message)
      setRej(null); setReason(''); await load(true)
    } catch (actionError) {
      setErr(`Could not update the report: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally { setBusy(false) }
  }
  async function runAction(name, args) {
    setBusy(true); setErr('')
    try {
      const { error } = await supabase.rpc(name, args)
      if (error) return setErr(error.message)
      await load(true)
    } catch (actionError) {
      setErr(`Could not complete the action: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally { setBusy(false) }
  }
  async function attachAdminPhoto(item, event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 5e6) return setErr('Choose an image under 5 MB.')
    setUploadingId(item.id); setErr('')
    try {
      const result = await uploadItemPhoto(item.id, item.created_by, file)
      if (result.error) throw new Error(result.error)
      await load(true)
    } catch (uploadError) {
      setErr(`Could not attach the item photo: ${uploadError instanceof Error ? uploadError.message : String(uploadError)}`)
    } finally { setUploadingId('') }
  }
  return (<div className="style-admin-posts-1"><h1 className="style-admin-posts-2">All Posts</h1><p className="style-admin-posts-3">Approve found reports, contact reporters about LFO turnover, and manage listings after receipt.</p>
    <div className="card style-admin-posts-4">
      <input className="inp" aria-label="Search" placeholder="Search posts" value={q} onChange={e => setQ(e.target.value)} />
      <select className="inp" aria-label="Status" value={status} onChange={e => setSp(e.target.value ? { status: e.target.value } : {})}>{STATUSES.map(s => <option key={s} value={s}>{s ? s[0].toUpperCase() + s.slice(1) : 'All statuses'}</option>)}</select>
      <select className="inp" aria-label="Type" value={type} onChange={e => setType(e.target.value)}><option value="">Lost & found</option><option value="lost">Lost</option><option value="found">Found</option></select></div>
    {err && <p role="alert" className="style-admin-posts-5">{err}</p>}
    <div className="style-admin-posts-6">{rows.map(i => {
      const reporter = i.profiles?.role === 'admin' ? i.profiles.full_name || 'LFO staff' : i.profiles?.full_name
      const hasReporterDetails = reporter || i.profiles?.strand_section || i.color || (i.type === 'found' && i.status === 'pending' && i.profiles?.role !== 'admin' && i.profiles?.email)
      return <PostCard key={i.id} it={i} urls={urls} className="admin-post-card">
      {hasReporterDetails && <p className="style-admin-posts-7">
        {reporter && <>By {reporter}</>}
        {i.profiles?.strand_section && <> · {i.profiles.strand_section}</>}
        {i.color && <> · {i.color}</>}
        {i.type === 'found' && i.status === 'pending' && i.profiles?.role !== 'admin' && i.profiles?.email && <> · <a className="style-admin-posts-8" href={`mailto:${i.profiles.email}`}>Email reporter</a></>}
      </p>}
      {i.type === 'found' && i.status === 'pending' && <div className="style-admin-posts-9">
        <p><b>Handover status:</b> {i.profiles?.role === 'admin' && i.handover_state === 'awaiting_review' ? 'Administrator entry — awaiting LFO listing' : HANDOVER_LABELS[i.handover_state] ?? 'Pending'}</p>
        {i.handover_state === 'awaiting_schedule_confirmation' && <>
          <p className="style-admin-posts-10">Reporter availability: {new Date(i.handover_available_at).toLocaleString()}</p>
          {i.handover_note && <p className="style-admin-posts-11">Reporter’s note: {i.handover_note}</p>}
        </>}
        {i.handover_state === 'awaiting_receipt' && <p className="style-admin-posts-12">Confirmed turnover: {new Date(i.handover_available_at).toLocaleString()}</p>}
        {i.profiles?.role === 'admin' && i.handover_state === 'awaiting_review' && !i.item_photos?.length && <div className="style-admin-posts-13">
          <p role="status">Attach a photo before this LFO-held item can be listed.</p>
          <label className="btn-ghost" htmlFor={`admin-photo-${i.id}`}>{uploadingId === i.id ? 'Uploading…' : 'Attach item photo'}</label>
          <input id={`admin-photo-${i.id}`} type="file" accept="image/*" className="style-my-posts-21" disabled={uploadingId === i.id || busy} onChange={event => attachAdminPhoto(i, event)} />
        </div>}
        {rej === i.id ? <div className="style-admin-posts-13"><label className="lbl" htmlFor={'r' + i.id}>Reason shown to the student</label>
          <textarea id={'r' + i.id} className="inp" rows={2} value={reason} onChange={e => setReason(e.target.value)} />
          <div className="style-admin-posts-14"><button className="btn style-admin-posts-15" disabled={busy} onClick={() => review(i.id, false)}>Confirm rejection</button>
            <button className="style-admin-posts-16" onClick={() => { setRej(null); setReason('') }}>Cancel</button></div></div>
        : <div className="style-admin-posts-17">
          {i.handover_state === 'awaiting_review' && (i.profiles?.role === 'admin'
            ? i.item_photos?.length > 0 && <button className="btn style-admin-posts-18" disabled={busy || !!uploadingId} onClick={() => runAction('publish_admin_found_item', { p_id: i.id })}>List item as received by LFO</button>
            : <button className="btn style-admin-posts-19" disabled={busy} onClick={() => review(i.id, true)}>Approve report and request handover</button>)}
          {i.handover_state === 'awaiting_schedule_confirmation' && <button className="btn style-admin-posts-20" disabled={busy} onClick={() => runAction('confirm_handover_schedule', { p_id: i.id })}>Confirm turnover schedule</button>}
          {i.handover_state === 'awaiting_receipt' && <button className="btn style-admin-posts-21" disabled={busy} onClick={() => runAction('receive_found_item', { p_id: i.id })}>Confirm item received by LFO</button>}
          {i.profiles?.role !== 'admin' && <button className="style-admin-posts-22" onClick={() => { setRej(i.id); setReason('') }}>Reject report</button>}
        </div>}
      </div>}
      {i.type === 'found' && i.handover_state === 'received' && i.status === 'approved' && i.received_at && <p className="style-admin-posts-23">LFO received {new Date(i.received_at).toLocaleString()}.</p>}
      {i.type === 'found' && i.status === 'returned' && <p className="style-admin-posts-24">Returned to its verified owner.</p>}
    </PostCard>
    })}
      {!rows.length && !loading && !err && <p className="card style-admin-posts-25">No posts match.</p>}</div>
    {loading && <p role="status" className="style-admin-posts-26">Loading posts…</p>}
    {more && <button className="btn style-admin-posts-27" disabled={loading} onClick={() => load(false)}>Load more</button>}</div>)
}
