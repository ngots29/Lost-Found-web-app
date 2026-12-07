import { useEffect, useState } from 'react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
import DefaultAvatar from '../../components/DefaultAvatar.jsx'
export default function Profile() {
  const { profile, updateProfile } = useAuth(), [url, setUrl] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    async function loadAvatar() {
      setUrl(''); setErr('')
      if (!profile.avatar_url) return
      try {
        const { data, error } = await supabase.storage.from('avatars').createSignedUrl(profile.avatar_url, 3600)
        if (!active) return
        if (error) setErr(`Could not load your profile photo: ${error.message}`)
        else setUrl(data?.signedUrl ?? '')
      } catch (loadError) {
        if (active) setErr(`Could not load your profile photo: ${loadError instanceof Error ? loadError.message : String(loadError)}`)
      }
    }
    loadAvatar()
    return () => { active = false }
  }, [profile.avatar_url])
  async function upload(e) {
    const input = e.target, f = input.files?.[0]
    input.value = ''
    setErr(''); if (!f) return
    if (!f.type.startsWith('image/') || f.size > 3e6) return setErr('Choose an image under 3 MB.')
    const path = `${profile.id}/avatar-${Date.now()}.${f.name.split('.').pop().replace(/\W/g, '')}`
    setBusy(true)
    try {
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, f)
      if (uploadError) throw new Error(uploadError.message)
      const { error: updateError } = await supabase.from('profiles').update({ avatar_url: path, profile_completed: true }).eq('id', profile.id)
      if (updateError) {
        const { error: cleanupError } = await supabase.storage.from('avatars').remove([path])
        throw new Error(`${updateError.message}${cleanupError ? ` (uploaded photo cleanup failed: ${cleanupError.message})` : ''}`)
      }
      updateProfile({ avatar_url: path, profile_completed: true })
      const { data, error: signedUrlError } = await supabase.storage.from('avatars').createSignedUrl(path, 3600)
      if (signedUrlError) setErr(`Your profile was updated, but the photo preview could not be loaded: ${signedUrlError.message}`)
      else setUrl(data?.signedUrl ?? '')
      if (profile.avatar_url && profile.avatar_url !== path) {
        const { error: removeError } = await supabase.storage.from('avatars').remove([profile.avatar_url])
        if (removeError) setErr(`Your new photo was saved, but the previous photo could not be removed: ${removeError.message}`)
      }
    } catch (uploadError) {
      setErr(`Could not update your profile photo: ${uploadError instanceof Error ? uploadError.message : String(uploadError)}`)
    } finally { setBusy(false) }
  }
  const Ro = ({ l, v }) => <div className="style-profile-1"><label className="lbl">{l}</label><input className="inp style-profile-2" readOnly value={v ?? ''} /></div>
  return (<div className="style-profile-3"><h1 className="style-profile-4">My profile</h1><div className="card style-profile-5">
    <div className="style-profile-6">{url ? <img src={url} alt="Profile" className="style-profile-7" /> : <DefaultAvatar className="style-profile-8" />}
      <label className="btn style-profile-9">{busy ? 'Uploading…' : 'Change photo'}<input type="file" accept="image/*" className="style-profile-10" disabled={busy} onChange={upload} /></label></div>
    {err && <p role="alert" className="style-profile-11">{err}</p>}
    <Ro l="Full name" v={profile.full_name} />{profile.role === 'student' && <><Ro l="LRN" v={profile.lrn} /><Ro l="Strand-Section" v={profile.strand_section} /></>}<Ro l="Email" v={profile.email} />
  </div></div>)
}
