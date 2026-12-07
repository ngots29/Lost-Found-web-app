import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  })
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function listFiles(client: ReturnType<typeof createClient>, bucket: string, folder: string, files: string[] = []) {
  let offset = 0
  while (true) {
    const { data, error } = await client.storage.from(bucket).list(folder, {
      limit: 1000,
      offset,
      sortBy: { column: 'name', order: 'asc' }
    })
    if (error) {
      const statusCode = (error as { statusCode?: string }).statusCode
      if (statusCode === '404' || /not found/i.test(error.message)) return files
      throw new Error(`Could not list ${bucket} files: ${error.message}`)
    }

    for (const entry of data ?? []) {
      const path = `${folder}/${entry.name}`
      if (entry.id) files.push(path)
      else await listFiles(client, bucket, path, files)
    }

    if ((data ?? []).length < 1000) return files
    offset += 1000
  }
}

async function removeFiles(client: ReturnType<typeof createClient>, bucket: string, files: string[]) {
  for (let offset = 0; offset < files.length; offset += 1000) {
    const { error } = await client.storage.from(bucket).remove(files.slice(offset, offset + 1000))
    if (error) throw new Error(`Could not remove ${bucket} files: ${error.message}`)
  }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'The delete function is missing required Supabase configuration' }, 500)
  }

  const authorization = request.headers.get('Authorization')
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) return jsonResponse({ error: 'Authentication is required' }, 401)

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  })
  const { data: userData, error: authError } = await authClient.auth.getUser(token)
  if (authError || !userData.user) return jsonResponse({ error: 'Your session is invalid or expired' }, 401)

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  })
  const { data: adminProfile, error: adminError } = await serviceClient
    .from('profiles')
    .select('role, active')
    .eq('id', userData.user.id)
    .maybeSingle()
  if (adminError) return jsonResponse({ error: `Could not verify administrator access: ${adminError.message}` }, 500)
  if (adminProfile?.role !== 'admin' || adminProfile.active !== true) {
    return jsonResponse({ error: 'Only active administrators can delete student accounts' }, 403)
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ error: 'A valid JSON request body is required' }, 400)
  }

  if (!isRecord(body)) return jsonResponse({ error: 'A JSON object is required' }, 400)
  const studentId = typeof body.studentId === 'string' ? body.studentId : ''
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId)) {
    return jsonResponse({ error: 'A valid student account ID is required' }, 400)
  }

  const { data: student, error: studentError } = await serviceClient
    .from('profiles')
    .select('id, role, status')
    .eq('id', studentId)
    .maybeSingle()
  if (studentError) return jsonResponse({ error: `Could not load student account: ${studentError.message}` }, 500)
  if (!student || student.role !== 'student') return jsonResponse({ error: 'Student account not found' }, 404)
  if (student.status !== 'rejected') return jsonResponse({ error: 'Only rejected student accounts can be deleted' }, 409)

  const { data: paths, error: pathsError } = await serviceClient.rpc('prepare_rejected_student_deletion', {
    p_student_id: studentId
  })
  if (pathsError) return jsonResponse({ error: `Could not prepare account deletion: ${pathsError.message}` }, 500)

  try {
    const filesByBucket: Record<string, Set<string>> = {
      avatars: new Set(paths.avatar_paths ?? []),
      'item-photos': new Set(paths.item_photo_paths ?? []),
      'claim-proofs': new Set(paths.claim_proof_paths ?? [])
    }

    for (const bucket of Object.keys(filesByBucket)) {
      for (const path of await listFiles(serviceClient, bucket, studentId)) {
        filesByBucket[bucket].add(path)
      }

      const files = [...filesByBucket[bucket]]
      if (!files.length) continue
      await removeFiles(serviceClient, bucket, files)
    }
  } catch (error) {
    return jsonResponse({ error: errorMessage(error) }, 502)
  }

  const { error: recordsError } = await serviceClient.rpc('delete_rejected_student_records', {
    p_student_id: studentId
  })
  if (recordsError) {
    const status = /only rejected|remove all files/i.test(recordsError.message) ? 409 : 500
    return jsonResponse({ error: `Could not remove student records: ${recordsError.message}` }, status)
  }

  const { error: authDeleteError } = await serviceClient.auth.admin.deleteUser(studentId)
  if (authDeleteError) {
    return jsonResponse({
      error: `Student records were removed, but the login account could not be deleted. Retry the deletion: ${authDeleteError.message}`
    }, 502)
  }

  return jsonResponse({ success: true })
})
