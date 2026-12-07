import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import { uploadItemPhoto } from '../../lib/photos'
export default function PostForm() {
  const [sp, setSp] = useSearchParams(), { profile } = useAuth(), nav = useNavigate(), canReportLost = profile.role === 'student', type = canReportLost && sp.get('type') !== 'found' ? 'lost' : 'found', found = type === 'found', isAdmin = profile.role === 'admin'
  const reportTypes = canReportLost ? [['lost', 'I lost something'], ['found', 'I found something']] : [['found', 'I found something']]
  const [cats, setCats] = useState([]), [files, setFiles] = useState([]), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [catsLoading, setCatsLoading] = useState(true), [catsError, setCatsError] = useState(''), [savedMessage, setSavedMessage] = useState('')
  const [restrictionUntil, setRestrictionUntil] = useState(profile.found_post_restricted_until), [restrictionLoading, setRestrictionLoading] = useState(false), [restrictionError, setRestrictionError] = useState(''), [now, setNow] = useState(Date.now())
  useEffect(() => {
    let active = true
    supabase.from('categories').select('*').order('name').then(({ data, error }) => {
      if (!active) return
      setCatsLoading(false)
      if (error) setCatsError(`Could not load item types: ${error.message}`)
      else setCats(data ?? [])
    }).catch(loadError => {
      if (!active) return
      setCatsLoading(false)
      setCatsError(`Could not load item types: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
    })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (profile.role !== 'student') {
      setRestrictionUntil(null)
      setRestrictionLoading(false)
      setRestrictionError('')
      return
    }
    let active = true
    setRestrictionLoading(found)
    setRestrictionError('')
    supabase.from('profiles').select('found_post_restricted_until').eq('id', profile.id).maybeSingle().then(({ data, error }) => {
      if (!active) return
      setRestrictionLoading(false)
      if (error) setRestrictionError(`Could not verify found-item posting access: ${error.message}`)
      else setRestrictionUntil(data?.found_post_restricted_until ?? null)
    }).catch(loadError => {
      if (!active) return
      setRestrictionLoading(false)
      setRestrictionError(`Could not verify found-item posting access: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
    })
    return () => { active = false }
  }, [profile.id, profile.role, found])
  const restricted = profile.role === 'student' && found && restrictionUntil && new Date(restrictionUntil).getTime() > now
  function pick(e) {
    const input = e.target, l = [...input.files]; setErr('')
    if (l.length > 5) { setFiles([]); input.value = ''; return setErr('You can upload up to 5 photos.') }
    if (l.some(x => !x.type.startsWith('image/') || x.size > 5e6)) { setFiles([]); input.value = ''; return setErr('Photos must be images under 5 MB each.') }
    setFiles(l)
  }
  async function submit(e) {
    e.preventDefault(); setErr(''); const d = Object.fromEntries(new FormData(e.target).entries())
    if (catsLoading || catsError || !cats.length) return setErr(catsError || 'Item types are unavailable. Please refresh and try again.')
    if (d.title.trim().length < 3 || d.description.trim().length < 10) return setErr('Add a title and a description of at least 10 characters.')
    if (d.occurred_on > new Date().toISOString().slice(0, 10)) return setErr('The date cannot be in the future.')
    if (found && !d.occurred_time) return setErr('Enter the time the item was found.')
    if (found && new Date(`${d.occurred_on}T${d.occurred_time}`) > new Date()) return setErr('The found date and time cannot be in the future.')
    if (found && !d.building.trim()) return setErr('Enter where the item was found.')
    if (!files.length) return setErr('Attach at least one photo of the item before posting.')
    if (found && profile.role === 'student' && restrictionError) return setErr(restrictionError)
    setBusy(true)
    try {
      if (found && profile.role === 'student') {
        const { data: account, error: accountError } = await supabase.from('profiles').select('found_post_restricted_until').eq('id', profile.id).maybeSingle()
        if (accountError) throw new Error(`Could not verify found-item posting access: ${accountError.message}`)
        const until = account?.found_post_restricted_until ?? null
        setRestrictionUntil(until)
        if (until && new Date(until).getTime() > Date.now()) {
          setErr(`You cannot submit another found-item report until ${new Date(until).toLocaleString()}.`)
          return
        }
      }
      const row = { type, title: d.title.trim(), description: d.description.trim(), category_id: +d.category_id, color: d.color || null, occurred_on: d.occurred_on || null, occurred_time: d.occurred_time || null,
        building: d.building || null, area: d.area || null, status: found ? 'pending' : 'approved', handover_state: found ? 'awaiting_review' : 'not_required' }
      const { data: it, error } = await supabase.from('items').insert(row).select('id').single()
      if (error) throw new Error(error.message)
      const photoErrors = []
      for (const f of files) {
        const result = await uploadItemPhoto(it.id, profile.id, f)
        if (result.error) photoErrors.push(result.error)
      }
      if (photoErrors.length) {
        setSavedMessage(`Your report was saved, but these photos could not be attached: ${photoErrors.join('; ')}. ${isAdmin ? 'Open All Posts to retry publishing after attaching a photo.' : 'Add a photo from My Posts before the LFO can receive the item.'}`)
        return
      }
      if (found && isAdmin) {
        const { error: publishError } = await supabase.rpc('publish_admin_found_item', { p_id: it.id })
        if (publishError) {
          setSavedMessage(`Your item and photo were saved, but automatic LFO publishing failed: ${publishError.message}. Retry from All Posts.`)
          return
        }
      }
      nav(isAdmin ? '/admin/posts?status=approved' : '/my-posts')
    } catch (submitError) {
      setErr(submitError instanceof Error ? submitError.message : String(submitError))
    } finally {
      setBusy(false)
    }
  }
  if (savedMessage) return <div className="card style-report-1"><h1 className="style-report-2">Post saved</h1>
    <p role="status" className="style-report-3">{savedMessage}</p>
    <Link to={isAdmin ? '/admin/posts?status=pending' : '/my-posts'} className="btn style-report-4">{isAdmin ? 'View pending posts' : 'View my posts'}</Link></div>
  return (<form onSubmit={submit} className="card report-form"><div className="report-type-tabs">{reportTypes.map(([k, l]) => <button type="button" key={k} onClick={() => setSp({ type: k })} className={`report-type-tab ${type === k ? 'report-type-tab--active' : ''}`}>{l}</button>)}</div>
    <h1 className="style-report-5">{found ? 'Post a found item' : 'Post a lost item'}</h1>
    <p className="style-report-6">{found ? (isAdmin ? 'Add an item already received by the LFO. After its photo uploads, it is listed without pending administrator approval.' : 'Submit the item photo and details. An administrator reviews the report, confirms a turnover time with you, and records receipt at the LFO.') : 'Your report is visible right away. We will notify you if an LFO-held found item exactly matches its category, name, color, and description.'}</p>
    {restricted && <p role="alert" className="style-report-7">Found-item posting is temporarily restricted until {new Date(restrictionUntil).toLocaleString()}.</p>}
    {profile.role === 'student' && found && restrictionUntil && !restricted && <p role="status" className="style-report-8">Your 24-hour found-item posting restriction has expired. You can submit a report again.</p>}
    {err && <p role="alert" className="style-report-9">{err}</p>}
    {catsError && <p role="alert" className="style-report-10">{catsError}</p>}
    {restrictionError && <p role="alert" className="style-report-10">{restrictionError}</p>}
    <div className="style-report-11">
      <div className="style-report-12"><label className="lbl" htmlFor="title">Item name</label><input id="title" name="title" required maxLength={80} className="inp" /></div>
      <div><label className="lbl" htmlFor="cat">Item type</label><select id="cat" name="category_id" required className="inp" disabled={catsLoading || !!catsError || !cats.length}><option value="">{catsLoading ? 'Loading…' : 'Choose…'}</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <div><label className="lbl" htmlFor="color">Color</label><input id="color" name="color" className="inp" /></div>
      <div className="style-report-13"><label className="lbl" htmlFor="desc">Description</label><textarea id="desc" name="description" required rows={3} className="inp" /></div>
      <div><label className="lbl" htmlFor="d">{found ? 'Date found' : 'Date lost'}</label><input id="d" name="occurred_on" type="date" required className="inp" /></div>
      <div><label className="lbl" htmlFor="t">{found ? 'Time found' : 'Approximate time'}</label><input id="t" name="occurred_time" type="time" required={found} className="inp" /></div>
      <div><label className="lbl" htmlFor="b">{found ? 'Location found' : 'Building'}</label><input id="b" name="building" required className="inp" /></div>
      <div><label className="lbl" htmlFor="a">Specific area</label><input id="a" name="area" className="inp" /></div>
      <div className="style-report-14"><label className="lbl" htmlFor="ph">Photos (required, up to 5)</label><input id="ph" type="file" accept="image/*" multiple required onChange={pick} className="inp" /><p className="style-report-15">{files.length ? `${files.length} selected` : 'Add at least one image. Each photo must be under 5 MB.'}</p></div></div>
    <button className="btn style-report-16" disabled={busy || catsLoading || !!catsError || !cats.length || (found && profile.role === 'student' && (restrictionLoading || !!restrictionError)) || restricted}>{busy ? 'Submitting…' : found ? isAdmin ? 'Add received item to LFO listings' : 'Submit found-item report' : 'Post lost item'}</button></form>)
}
