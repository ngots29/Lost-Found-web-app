import { supabase } from '../api/supabaseClient'

export async function signed(paths) {
  if (!paths.length) return {}
  const { data, error } = await supabase.storage.from('item-photos').createSignedUrls(paths, 3600)
  if (error) throw new Error(error.message)
  const failed = (data ?? []).find(photo => photo.error)
  if (failed) throw new Error(failed.error)
  return Object.fromEntries((data ?? []).filter(photo => photo.signedUrl).map(photo => [photo.path, photo.signedUrl]))
}
export async function uploadItemPhoto(itemId, userId, file) {
  const name = file.name.replace(/[^\w.-]/g, '_')
  const path = `${userId}/${itemId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${name}`
  try {
    const { error: uploadError } = await supabase.storage.from('item-photos').upload(path, file)
    if (uploadError) return { error: `${file.name}: ${uploadError.message}` }
    const { error: recordError } = await supabase.from('item_photos').insert({ item_id: itemId, path })
    if (recordError) {
      const { error: cleanupError } = await supabase.storage.from('item-photos').remove([path])
      return { error: `${file.name}: ${recordError.message}${cleanupError ? ` (cleanup failed: ${cleanupError.message})` : ''}` }
    }
    return { path }
  } catch (error) {
    return { error: `${file.name}: ${error instanceof Error ? error.message : String(error)}` }
  }
}
export const pill = s => ({ pending: 'status-badge--pending', approved: 'status-badge--approved', rejected: 'status-badge--rejected', returned: 'status-badge--returned', collected: 'status-badge--returned', withdrawn: 'status-badge--withdrawn' }[s] || 'status-badge--default')
