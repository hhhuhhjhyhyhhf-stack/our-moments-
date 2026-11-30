import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

const isServiceRoleKey = (key: string) => {
  if (key.startsWith('sb_secret_')) return true
  const payload = key.split('.')[1]
  if (!payload) return false
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: string }
    return claims.role === 'service_role'
  } catch {
    return false
  }
}

let validSupabaseUrl: string | null = null
let validSupabaseKey: string | null = null

if (Boolean(supabaseUrl) !== Boolean(supabaseAnonKey)) {
  console.error('Both VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are required to connect Supabase.')
} else if (supabaseUrl && supabaseAnonKey) {
  try {
    const parsedUrl = new URL(supabaseUrl)
    const isLocalDevelopment = import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname)
    if (parsedUrl.protocol !== 'https:' && !(isLocalDevelopment && parsedUrl.protocol === 'http:')) {
      throw new Error('The Supabase URL must use HTTPS outside local development.')
    }
    if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
      throw new Error('The Supabase URL must not contain credentials, query parameters, or a fragment.')
    }
    if (isServiceRoleKey(supabaseAnonKey)) {
      throw new Error('A service-role or secret key cannot be used in frontend configuration. Use the public anon/publishable key.')
    }
    validSupabaseUrl = parsedUrl.toString().replace(/\/$/, '')
    validSupabaseKey = supabaseAnonKey
  } catch (error) {
    console.error('Invalid Supabase frontend configuration:', error instanceof Error ? error.message : 'Check the URL and public key.')
  }
}

export const supabase = validSupabaseUrl && validSupabaseKey
  ? createClient(validSupabaseUrl, validSupabaseKey, { auth: { persistSession: true, autoRefreshToken: true } })
  : null
