import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { Bell, ChevronsLeft, ChevronsRight, ClipboardList, FileCheck, LayoutDashboard, LifeBuoy, LogOut, Megaphone, Menu, PlusCircle, Search, Settings, Users } from 'lucide-react'
import { supabase } from '../api/supabaseClient'
import { useAuth } from '../lib/AuthContext.jsx'
import DefaultAvatar from './DefaultAvatar.jsx'
import Brand from './Brand.jsx'
const ACCOUNT = [['/settings', 'Settings', Settings], ['/help', 'Help & support', LifeBuoy]]
const MENUS = {
  admin: [['/admin', 'Dashboard', LayoutDashboard], ['/admin/students', 'Students', Users], ['/admin/posts', 'All posts', ClipboardList], ['/admin/claims', 'Claims', FileCheck], ['/report', 'Post an item', PlusCircle], ['/admin/announcements', 'Announcements', Megaphone]],
  student: [['/dashboard', 'Dashboard', LayoutDashboard], ['/browse', 'Browse posts', Search], ['/report', 'Post an item', PlusCircle], ['/my-posts', 'My posts', ClipboardList], ['/my-claims', 'My claims', FileCheck]],
  security: [['/security', 'LFO process', FileCheck]] }
const WORK = { admin: 'Administrator workspace', student: 'Student workspace', security: 'Security workspace' }
function beep() { try { const c = new AudioContext(), o = c.createOscillator(); o.connect(c.destination); o.frequency.value = 880; o.start(); o.stop(c.currentTime + 0.15) } catch { /* audio unavailable */ } }
function useUnread(p) {
  const [n, setN] = useState(0), [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    const count = async () => {
      try {
        let q = supabase.from('notifications').select('*', { count: 'exact', head: true }).is('read_at', null)
        if (p.mute_optional) q = q.eq('important', true)
        const { count: c, error: countError } = await q
        if (!alive) return
        if (countError) setError(`Could not load unread notification count: ${countError.message}`)
        else { setN(c ?? 0); setError('') }
      } catch (countError) {
        if (alive) setError(`Could not load unread notification count: ${countError instanceof Error ? countError.message : String(countError)}`)
      }
    }
    count()
    const ch = supabase.channel('notes-' + p.id).on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${p.id}` }, e => {
      count(); if (e.eventType === 'INSERT' && !p.silent_mode && (e.new.important || !p.mute_optional)) beep() }).subscribe(status => {
        if (alive && status === 'CHANNEL_ERROR') setError('Live notification updates are unavailable. The unread count will refresh periodically.')
      })
    const timer = setInterval(count, 30000)
    return () => { alive = false; clearInterval(timer); supabase.removeChannel(ch) }
  }, [p.id, p.silent_mode, p.mute_optional])
  return { count: n, error }
}
export default function AppShell() {
  const { profile, signOut } = useAuth(), loc = useLocation(), [open, setOpen] = useState(false), [slim, setSlim] = useState(false), [loggingOut, setLoggingOut] = useState(false), [logoutError, setLogoutError] = useState(''), [avatarUrl, setAvatarUrl] = useState(''), [avatarError, setAvatarError] = useState(''), unread = useUnread(profile)
  useEffect(() => {
    let active = true
    async function loadAvatar() {
      if (!profile.avatar_url) {
        setAvatarUrl('')
        setAvatarError('')
        return
      }
      try {
        const { data, error } = await supabase.storage.from('avatars').createSignedUrl(profile.avatar_url, 3600)
        if (!active) return
        if (error) {
          setAvatarUrl('')
          setAvatarError(`Could not load your profile photo: ${error.message}`)
        } else if (data?.signedUrl) {
          setAvatarUrl(data.signedUrl)
          setAvatarError('')
        } else {
          setAvatarUrl('')
          setAvatarError('Could not load your profile photo.')
        }
      } catch (error) {
        if (!active) return
        setAvatarUrl('')
        setAvatarError(`Could not load your profile photo: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    void loadAvatar()
    const refresh = window.setInterval(loadAvatar, 50 * 60 * 1000)
    return () => {
      active = false
      window.clearInterval(refresh)
    }
  }, [profile.avatar_url])
  const accountLinks = profile.role === 'student' ? ACCOUNT : ACCOUNT.filter(([to]) => to !== '/help')
  const on = to => to === '/admin' ? loc.pathname === '/admin' : loc.pathname.startsWith(to)
  const renderAvatar = className => avatarUrl
    ? <img src={avatarUrl} alt="" className={className} onError={() => { setAvatarUrl(''); setAvatarError('Could not display your profile photo.') }} />
    : <DefaultAvatar className={className} title={avatarError || undefined} />
  async function logout() {
    setLoggingOut(true); setLogoutError('')
    try {
      const { error } = await signOut()
      if (error) throw new Error(error.message)
    } catch (error) {
      setLogoutError(`Could not log out: ${error instanceof Error ? error.message : String(error)}`)
    } finally { setLoggingOut(false) }
  }
  const Item = ([to, label, Icon]) => (<Link key={to} to={to} onClick={() => setOpen(false)} title={label} className={`nav-link ${on(to) ? 'nav-link--active' : ''}`}><Icon size={20} className="style-AppShell-1" />{!slim && label}</Link>)
  return (<div className="style-AppShell-2">
    {open && <div className="style-AppShell-3" onClick={() => setOpen(false)} />}
    <aside className={`app-sidebar ${open ? 'app-sidebar--open' : ''} ${slim ? 'app-sidebar--slim' : ''}`}>
      <div className="style-AppShell-4"><Brand title="PCU Dasmariñas" subtitle="Lost &amp; Found" showText={!slim} /></div>
      <div className="style-AppShell-7" title={slim ? profile.full_name : undefined}>{renderAvatar('style-AppShell-8')}
        {!slim && <div className="style-AppShell-9"><p className="style-AppShell-10">{profile.full_name}</p><p className="style-AppShell-11">{profile.role}</p></div>}</div>
      <nav className="style-AppShell-12">{MENUS[profile.role].map(Item)}
        {!slim && <p className="style-AppShell-13">Account</p>}{slim && <hr className="style-AppShell-14" />}{accountLinks.map(Item)}</nav>
      {logoutError && <p role="alert">{logoutError}</p>}
      <div className="style-AppShell-15">
        <button onClick={() => setSlim(!slim)} className="style-AppShell-16">{slim ? <ChevronsRight size={20} /> : <><ChevronsLeft size={20} />Collapse sidebar</>}</button>
        <button onClick={logout} disabled={loggingOut} className="style-AppShell-17"><LogOut size={20} />{!slim && (loggingOut ? 'Logging out…' : 'Log out')}</button></div></aside>
    <div className="style-AppShell-18">
      <header className="style-AppShell-19"><button className="style-AppShell-20" aria-label="Open menu" onClick={() => setOpen(true)}><Menu /></button>
        <p className="style-AppShell-21">{WORK[profile.role]}</p>
        <Link to="/notifications" aria-label={unread.error ? `Notifications. ${unread.error}` : 'Notifications'} title={unread.error || 'Notifications'} className="style-AppShell-22"><Bell size={20} />{unread.count > 0 && <span className="style-AppShell-23">{unread.count}</span>}</Link>
        <Link to="/profile" className="style-AppShell-24">{renderAvatar('style-AppShell-25')}<span className="style-AppShell-26">{profile.full_name?.split(' ')[0]}</span></Link></header>
      <main className="style-AppShell-27"><Outlet /></main></div></div>)
}
