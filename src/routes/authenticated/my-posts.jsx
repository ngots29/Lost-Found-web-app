import { useEffect, useState } from 'react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { signed, uploadItemPhoto } from '../../lib/photos'
import PostCard from '../../components/PostCard.jsx'
const localInputMin = () => {
  const d = new Date(Date.now() + 60000)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}
export default function MyPosts() {
  const { profile } = useAuth()
  const [rows, setRows] = useState([]), [urls, setUrls] = useState({}), [err, setErr] = useState(''), [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0)
  const [uploadingId, setUploadingId] = useState(''), [handoverBusyId, setHandoverBusyId] = useState('')
  async function load() {
    setLoading(true)
    setLoadError('')
    try {
      const { data, error } = await supabase.from('items').select('*, categories(name), item_photos(path)').eq('created_by', profile.id).order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      const posts = data ?? []
      setRows(posts)
      try {
        setUrls(await signed(posts.flatMap(i => i.item_photos.map(p => p.path))))
      } catch (photoError) {
        setUrls({})
        setLoadError(`Could not load post photos: ${photoError instanceof Error ? photoError.message : String(photoError)}`)
      }
      setErr('')
    } catch (loadError) {
      setRows([])
      setUrls({})
      setLoadError(`Could not load your posts: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [refresh])
  async function act(fn, id, ask) {
    if (!confirm(ask)) return
    setBusy(true); setErr('')
    try {
      const { error } = await supabase.rpc(fn, { p_id: id })
      if (error) return setErr(error.message)
      await load()
    } catch (actionError) {
      setErr(`Could not update the post: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally { setBusy(false) }
  }
  async function deletePendingFound(item) {
    const retrying = item.status === 'withdrawn'
    const prompt = retrying
      ? 'Retry deleting this found-item report? It will be removed from My Posts and the pending review queue.'
      : 'Delete your found-item report? This cannot be undone, and it will be removed from My Posts and the pending review queue.'
    if (!confirm(prompt)) return

    setBusy(true); setErr('')
    try {
      const { data: paths, error: beginError } = await supabase.rpc('begin_found_post_deletion', { p_id: item.id })
      if (beginError) throw new Error(beginError.message)
      if (!Array.isArray(paths)) throw new Error('Could not retrieve the report photos for deletion. Please try again.')
      if (paths.length) {
        const { error: photoError } = await supabase.storage.from('item-photos').remove(paths)
        if (photoError) {
          await load()
          throw new Error(`The report was withdrawn, but its photos could not be deleted: ${photoError.message}. Retry the deletion from My Posts.`)
        }
      }
      const { error: finishError } = await supabase.rpc('finish_found_post_deletion', { p_id: item.id })
      if (finishError) {
        await load()
        throw new Error(`The photos were deleted, but the report could not be removed: ${finishError.message}. Retry the deletion from My Posts.`)
      }
      await load()
    } catch (deleteError) {
      setErr(`Could not delete the found-item post: ${deleteError instanceof Error ? deleteError.message : String(deleteError)}`)
    } finally {
      setBusy(false)
    }
  }
  async function attachPhoto(item, e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 5e6) return setErr('Choose an image under 5 MB.')
    if ((item.item_photos?.length ?? 0) >= 5) return setErr('This report already has the maximum of 5 photos.')
    setUploadingId(item.id); setErr('')
    try {
      const result = await uploadItemPhoto(item.id, profile.id, file)
      if (result.error) return setErr(result.error)
      await load()
    } catch (uploadError) {
      setErr(`Could not upload the photo: ${uploadError instanceof Error ? uploadError.message : String(uploadError)}`)
    } finally {
      setUploadingId('')
    }
  }
  async function submitAvailability(item, e) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const availableAt = new Date(data.get('available_at'))
    if (Number.isNaN(availableAt.getTime()) || availableAt.getTime() <= Date.now()) return setErr('Choose a future date and time.')
    setHandoverBusyId(item.id); setErr('')
    try {
      const { error } = await supabase.rpc('submit_handover_availability', {
        p_id: item.id,
        p_available_at: availableAt.toISOString(),
        p_note: data.get('handover_note')
      })
      if (error) return setErr(error.message)
      await load()
    } catch (actionError) {
      setErr(`Could not send availability: ${actionError instanceof Error ? actionError.message : String(actionError)}`)
    } finally { setHandoverBusyId('') }
  }
  return (<div><div className="style-my-posts-1"><h1 className="style-my-posts-2">My posts</h1><button className="btn-ghost style-my-posts-3" disabled={loading} onClick={() => setRefresh(n => n + 1)}>Refresh</button></div>{loadError && <p role="alert" className="style-my-posts-4">{loadError}</p>}{err && <p role="alert" className="style-my-posts-4">{err}</p>}
    {loading ? <p role="status" className="style-my-posts-5">Loading posts…</p> : <div className="style-my-posts-6">{rows.map(i => <PostCard key={i.id} it={i} urls={urls}>
      {i.type === 'found' && i.handover_state === 'awaiting_review' && i.status === 'pending' && <p className="style-my-posts-7">Submitted. Waiting for administrator review.</p>}
      {i.type === 'found' && i.handover_state === 'awaiting_review' && i.status === 'withdrawn' && <p role="status" className="style-my-posts-7">Deletion is waiting to finish. Retry below to remove this report and its photos.</p>}
      {i.type === 'found' && i.handover_state === 'awaiting_availability' && <div className="style-my-posts-8">
        <p className="style-my-posts-9">Approved. The LFO needs to receive the item before it is listed. Tell the LFO when you can bring it in.</p>
        <form onSubmit={e => submitAvailability(i, e)} className="style-my-posts-10">
          <div><label className="lbl" htmlFor={`available-${i.id}`}>When can you bring it to the LFO?</label><input id={`available-${i.id}`} name="available_at" type="datetime-local" min={localInputMin()} required className="inp" /></div>
          <div><label className="lbl" htmlFor={`handover-note-${i.id}`}>Optional note</label><input id={`handover-note-${i.id}`} name="handover_note" maxLength={500} className="inp" placeholder="Availability details" /></div>
          <button className="btn style-my-posts-11" disabled={handoverBusyId === i.id}>{handoverBusyId === i.id ? 'Sending…' : 'Send availability to the LFO'}</button>
        </form></div>}
      {i.type === 'found' && i.handover_state === 'awaiting_schedule_confirmation' && <div className="style-my-posts-12">
        <p>Availability sent for {new Date(i.handover_available_at).toLocaleString()}. Wait for the LFO to confirm the turnover schedule. You can update your availability until it is confirmed.</p>
        {i.handover_note && <p className="style-my-posts-13">Your note: {i.handover_note}</p>}
        <form onSubmit={e => submitAvailability(i, e)} className="style-my-posts-14">
          <div><label className="lbl" htmlFor={`available-${i.id}`}>Update your availability</label><input id={`available-${i.id}`} name="available_at" type="datetime-local" min={localInputMin()} required className="inp" /></div>
          <div><label className="lbl" htmlFor={`handover-note-${i.id}`}>Optional note</label><input id={`handover-note-${i.id}`} name="handover_note" maxLength={500} className="inp" defaultValue={i.handover_note ?? ''} /></div>
          <button className="btn style-my-posts-15" disabled={handoverBusyId === i.id}>{handoverBusyId === i.id ? 'Sending…' : 'Update availability'}</button>
        </form></div>}
      {i.type === 'found' && i.handover_state === 'awaiting_receipt' && <p className="style-my-posts-16">
        Turnover confirmed for {new Date(i.handover_available_at).toLocaleString()}. Please bring the item to the LFO then. Staff will inspect and confirm receipt.
      </p>}
      {i.type === 'found' && i.handover_state === 'received' && i.status === 'approved' && <p className="style-my-posts-17">Received by the LFO on {new Date(i.received_at).toLocaleString()}.</p>}
      {i.type === 'found' && i.status === 'returned' && <p className="style-my-posts-18">The LFO completed the return to the verified owner. The transaction is complete.</p>}
      {i.type === 'found' && i.status === 'pending' && !i.item_photos?.length && <div className="style-my-posts-19">
        <label htmlFor={`photo-${i.id}`} className="btn-ghost style-my-posts-20">{uploadingId === i.id ? 'Uploading…' : 'Attach a required item photo'}</label>
        <input id={`photo-${i.id}`} type="file" accept="image/*" className="style-my-posts-21" disabled={uploadingId === i.id} onChange={e => attachPhoto(i, e)} />
      </div>}
      <div className="style-my-posts-22">{i.status === 'approved' && i.type === 'lost' && <button className="btn style-my-posts-23" disabled={busy} onClick={() => act('mark_returned', i.id, 'Mark this item as returned?')}>Mark returned</button>}
        {i.type === 'lost' && i.status === 'approved' && <button className="style-my-posts-24" disabled={busy} onClick={() => act('withdraw_post', i.id, 'Withdraw this lost-item report?')}>Withdraw</button>}
        {profile.role === 'student' && i.type === 'found' && i.handover_state === 'awaiting_review' && ['pending', 'withdrawn'].includes(i.status) && <button className="btn-ghost" disabled={busy || uploadingId === i.id || handoverBusyId === i.id} onClick={() => deletePendingFound(i)}>{i.status === 'withdrawn' ? 'Retry delete' : 'Delete post'}</button>}</div></PostCard>)}
      {!rows.length && !loadError && <p className="card style-my-posts-25">You haven’t posted anything yet.</p>}</div>}</div>)
}
