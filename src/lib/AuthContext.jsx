import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { supabase } from '../api/supabaseClient'
const Ctx = createContext(null)
export const useAuth = () => useContext(Ctx)
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null), [profile, setProfile] = useState(null), [loading, setLoading] = useState(true), [profileError, setProfileError] = useState('')
  const requestId = useRef(0), sessionRef = useRef(null)
  const load = useCallback(async s => {
    const currentRequest = ++requestId.current
    sessionRef.current = s
    setSession(s)
    setProfileError('')
    if (!s) { setProfile(null); setLoading(false); return }
    setLoading(true)
    try {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle()
      if (currentRequest !== requestId.current) return
      if (error) {
        setProfile(null)
        setProfileError(error.message)
      } else setProfile(data)
    } catch {
      if (currentRequest === requestId.current) {
        setProfile(null)
        setProfileError('Unable to load your account profile.')
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    let active = true, authEventVersion = 0
    const initialVersion = authEventVersion
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      authEventVersion += 1
      if (event === 'TOKEN_REFRESHED' && s?.user.id === sessionRef.current?.user.id) {
        sessionRef.current = s
        setSession(s)
        return
      }
      setTimeout(() => { if (active) void load(s) }, 0)
    })
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active || authEventVersion !== initialVersion) return
      if (error) {
        setProfileError('Unable to restore your session. Please try again.')
        setLoading(false)
        return
      }
      return load(data.session)
    }).catch(() => {
      if (active && authEventVersion === initialVersion) {
        setProfileError('Unable to restore your session. Please try again.')
        setLoading(false)
      }
    })
    return () => {
      active = false
      requestId.current += 1
      sub.subscription.unsubscribe()
    }
  }, [load])
  useEffect(() => {
    if (!session?.user?.id) return undefined
    const userId = session.user.id
    const channel = supabase.channel(`profile:${userId}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'profiles',
        filter: `id=eq.${userId}`
      }, ({ new: nextProfile }) => {
        if (nextProfile) setProfile(previous => ({ ...previous, ...nextProfile }))
      })
      .subscribe()

    const poll = window.setInterval(async () => {
      if (!sessionRef.current) return
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle()
      if (!error && data) setProfile(previous => ({ ...previous, ...data }))
    }, 3000)

    return () => {
      window.clearInterval(poll)
      supabase.removeChannel(channel)
    }
  }, [session?.user?.id])
  async function reload() {
    setLoading(true)
    try {
      const { data, error } = await supabase.auth.getSession()
      if (error) {
        setProfileError('Unable to verify your session. Please try again.')
        setLoading(false)
        return
      }
      await load(data.session)
    } catch {
      setProfileError('Unable to verify your session. Please try again.')
      setLoading(false)
    }
  }
  const updateProfile = useCallback(updates => {
    setProfile(current => current ? { ...current, ...updates } : current)
  }, [])
  return <Ctx.Provider value={{ session, profile, loading, profileError, reload, updateProfile, signOut: () => supabase.auth.signOut() }}>{children}</Ctx.Provider>
}
