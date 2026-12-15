import { Buffer } from 'node:buffer'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

const isServiceRoleKey = (key: string) => {
  if (key.startsWith('sb_secret_')) return true
  const payload = key.split('.')[1]
  if (!payload) return false
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).role === 'service_role'
  } catch {
    return false
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const supabaseUrl = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL
  const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
  const exposedVariables = new Set([...Object.keys(env), ...Object.keys(process.env).filter((name) => name.startsWith('VITE_'))])
  const sensitiveVariable = [...exposedVariables].find((name) =>
    name !== 'VITE_SUPABASE_ANON_KEY'
      && /(?:SERVICE|SECRET|PRIVATE|ADMIN|TOKEN|PASSWORD).*(?:KEY|TOKEN|PASSWORD)|(?:KEY|TOKEN|PASSWORD).*(?:SERVICE|SECRET|PRIVATE|ADMIN)/i.test(name))

  if (sensitiveVariable) {
    throw new Error(`Do not expose sensitive configuration as a VITE_ variable (${sensitiveVariable}). Frontend variables are public.`)
  }
  if (Boolean(supabaseUrl) !== Boolean(supabaseKey)) {
    throw new Error('Set both VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, or leave both unset for private preview.')
  }
  if (supabaseKey && isServiceRoleKey(supabaseKey)) {
    throw new Error('A service-role or secret key cannot be used in frontend configuration. Use the public anon/publishable key.')
  }
  if (supabaseUrl) {
    let parsedUrl: URL
    try {
      parsedUrl = new URL(supabaseUrl)
    } catch {
      throw new Error('VITE_SUPABASE_URL must be a valid URL.')
    }
    const isLocalDevelopment = mode !== 'production' && ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname)
    if (parsedUrl.protocol !== 'https:' && !(isLocalDevelopment && parsedUrl.protocol === 'http:')) {
      throw new Error('VITE_SUPABASE_URL must use HTTPS outside local development.')
    }
    if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
      throw new Error('VITE_SUPABASE_URL must not contain credentials, query parameters, or a fragment.')
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: true,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:3000',
        },
        '/game': {
          target: 'http://127.0.0.1:3000',
          ws: true,
        },
        '/dominion': {
          target: 'http://127.0.0.1:3000',
          ws: true,
        },
        '/actor': {
          target: 'http://127.0.0.1:3000',
          ws: true,
        },
        '/image-game': {
          target: 'http://127.0.0.1:3000',
          ws: true,
        },
      },
    },
    build: { sourcemap: false },
  }
})
