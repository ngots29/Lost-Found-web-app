import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../api/supabaseClient'
import { signed } from '../../lib/photos'
import PostCard from '../../components/PostCard.jsx'
const PAGE = 10
export default function Browse() {
  const [f, setF] = useState({ q: '', cat: '', type: '', sort: 'new' }), [cats, setCats] = useState([]), [rows, setRows] = useState([]), [urls, setUrls] = useState({}), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [catsError, setCatsError] = useState('')
  const requestId = useRef(0)
  useEffect(() => {
    let active = true
    supabase.from('categories').select('*').order('name').then(({ data, error }) => {
      if (!active) return
      if (error) setCatsError(`Could not load item types: ${error.message}`)
      else setCats(data ?? [])
    }).catch(error => {
      if (active) setCatsError(`Could not load item types: ${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false }
  }, [])
  async function load(reset) {
    const currentRequest = ++requestId.current
    setBusy(true); const from = reset ? 0 : rows.length
    let q = supabase.from('items').select('*, categories(name), item_photos(path)').in('status', ['approved', 'returned'])
    if (f.type) q = q.eq('type', f.type); if (f.cat) q = q.eq('category_id', f.cat)
    const t = f.q.replace(/[,()%*]/g, ' ').trim(); if (t) q = q.or(`title.ilike.%${t}%,description.ilike.%${t}%`)
    let data, error
    try {
      ;({ data, error } = await q.order('created_at', { ascending: f.sort === 'old' }).order('id', { ascending: true }).range(from, from + PAGE - 1))
    } catch (loadError) {
      if (currentRequest !== requestId.current) return
      setErr(`Could not load posts: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      setBusy(false)
      return
    }
    if (currentRequest !== requestId.current) return
    if (error) {
      setErr(`Could not load posts: ${error.message}`)
      if (reset) { setRows([]); setUrls({}); setMore(false) }
      setBusy(false)
      return
    }
    setErr('')
    const next = reset ? data ?? [] : [...rows, ...(data ?? [])]; setRows(next); setMore((data ?? []).length === PAGE)
    if (reset) setUrls({})
    try {
      const s = await signed((data ?? []).flatMap(i => i.item_photos.map(p => p.path)))
      if (currentRequest !== requestId.current) return
      setUrls(u => ({ ...u, ...s }))
    } catch (photoError) {
      if (currentRequest === requestId.current) setErr(`Could not load item photos: ${photoError instanceof Error ? photoError.message : String(photoError)}`)
    }
    if (currentRequest === requestId.current) setBusy(false)
  }
  useEffect(() => {
    const h = setTimeout(() => load(true), 250)
    return () => { clearTimeout(h); requestId.current += 1 }
  }, [f])
  const set = k => e => {
    const { value } = e.target
    setF(current => ({ ...current, [k]: value }))
  }
  return (<div><h1 className="style-browse-index-1">Browse posts</h1>
    <div className="card style-browse-index-2">
      <input className="inp style-browse-index-3" placeholder="Search title or description" aria-label="Search" value={f.q} onChange={set('q')} />
      <select className="inp" aria-label="Item type" value={f.cat} onChange={set('cat')}><option value="">All item types</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select className="inp" aria-label="Type" value={f.type} onChange={set('type')}><option value="">Lost & found</option><option value="lost">Lost</option><option value="found">Found</option></select>
      <select className="inp" aria-label="Sort" value={f.sort} onChange={set('sort')}><option value="new">Newest first</option><option value="old">Oldest first</option></select></div>
    {catsError && <p role="alert" className="style-browse-index-5">{catsError}</p>}
    {err && <p role="alert" className="style-browse-index-6">{err}</p>}
    <div className="style-browse-index-7">{rows.map(i => <PostCard key={i.id} it={i} urls={urls}>
      <div className="style-PostCard-5">
        <Link to={`/browse/${i.id}`} className="btn-ghost">View Details</Link>
      </div>
    </PostCard>)}{!rows.length && !busy && !err && <p className="card style-browse-index-8">No posts match.</p>}</div>
    {busy && <p role="status" className="style-browse-index-9">Loading posts…</p>}
    {more && <button className="btn style-browse-index-10" disabled={busy} onClick={() => load(false)}>Load more</button>}</div>)
}
