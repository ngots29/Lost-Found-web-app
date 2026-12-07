import { useState } from 'react'
import { supabase } from '../../api/supabaseClient'
import { useAuth } from '../../lib/AuthContext.jsx'
export default function Settings() {
  const { profile } = useAuth(), [err, setErr] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  async function save(patch) {
    setBusy(true); setErr(''); setMessage('')
    try {
      const { error } = await supabase.from('profiles').update(patch).eq('id', profile.id)
      if (error) throw new Error(error.message)
      setMessage('Settings saved.')
    } catch (saveError) {
      setErr(`Could not save settings: ${saveError instanceof Error ? saveError.message : String(saveError)}`)
    } finally { setBusy(false) }
  }
  const Row = ({ title, text, on, field }) => <label className="style-settings-1"><span><b className="style-settings-2">{title}</b><span className="style-settings-3">{text}</span></span>
    <input type="checkbox" className="style-settings-4" checked={on} disabled={busy} onChange={e => save({ [field]: e.target.checked })} /></label>
  return (<div className="style-settings-5"><h1 className="style-settings-6">Settings</h1>{err && <p role="alert" className="style-settings-7">{err}</p>}{message && <p role="status">{message}</p>}
    <div className="card style-settings-8"><Row title="Silent mode" text="On by default. Turn it off to hear a short sound when a notification arrives (this page must stay open)." on={profile.silent_mode} field="silent_mode" />
      <Row title="Mute optional notifications" text="Hides general updates such as new posts." on={profile.mute_optional} field="mute_optional" /></div></div>)
}
