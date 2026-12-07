import { useEffect, useState } from 'react'
import { supabase } from '../../api/supabaseClient'
export default function AdminCategories() {
  const [rows, setRows] = useState([]), [name, setName] = useState(''), [err, setErr] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0)
  async function load() {
    setLoading(true)
    try {
      const { data, error } = await supabase.from('categories').select('*').order('name')
      if (error) throw new Error(error.message)
      setErr(''); setRows(data ?? [])
    } catch (loadError) {
      setErr(`Could not load item types: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [refresh])
  async function add(e) {
    e.preventDefault()
    const value = name.trim()
    if (value.length < 2) return setErr('Enter an item type with at least 2 characters.')
    setBusy(true)
    const { error } = await supabase.from('categories').insert({ name: value })
    setBusy(false)
    if (error) return setErr(`Could not add item type: ${error.message}`)
    setName(''); await load()
  }
  async function del(id) {
    if (!confirm('Delete this item type?')) return
    setBusy(true); setErr('')
    try {
      const { data, error } = await supabase.from('categories').delete().eq('id', id).select('id')
      if (error) {
        const message = error.code === '23503'
          ? 'This item type is still used by posts and cannot be deleted.'
          : error.message
        throw new Error(message)
      }
      if (!data?.length) throw new Error('The item type was not deleted; it may already be gone or you may not have permission.')
      await load()
    } catch (deleteError) {
      setErr(`Could not delete item type: ${deleteError instanceof Error ? deleteError.message : String(deleteError)}`)
    } finally {
      setBusy(false)
    }
  }
  return (<div className="style-admin-categories-1"><div className="style-admin-categories-2"><h1 className="style-admin-categories-3">Item types</h1><button className="btn-ghost style-admin-categories-4" disabled={loading} onClick={() => setRefresh(n => n + 1)}>Refresh</button></div><form onSubmit={add} className="style-admin-categories-5"><input className="inp" required minLength={2} maxLength={40} placeholder="New item type" aria-label="New item type" value={name} onChange={e => setName(e.target.value)} /><button className="btn" disabled={busy || loading}>{busy ? 'Saving…' : 'Add'}</button></form>
    {err && <p className="style-admin-categories-6">{err}</p>}
    <div className="card style-admin-categories-7">{loading && <p className="style-admin-categories-8">Loading item types…</p>}{!loading && !rows.length && !err && <p className="style-admin-categories-9">No item types yet.</p>}{rows.map(c => <div key={c.id} className="style-admin-categories-10"><span>{c.name}</span><button className="style-admin-categories-11" disabled={busy} onClick={() => del(c.id)}>Delete</button></div>)}</div></div>)
}
