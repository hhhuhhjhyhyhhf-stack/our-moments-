function getConfiguration(environment = process.env) {
  const supabaseUrl = environment.SUPABASE_URL || environment.VITE_SUPABASE_URL || ""
  const supabaseAnonKey = environment.SUPABASE_ANON_KEY || environment.VITE_SUPABASE_ANON_KEY || ""
  const liveKitUrl = environment.LIVEKIT_URL || ""
  const liveKitApiKey = environment.LIVEKIT_API_KEY || ""
  const liveKitApiSecret = environment.LIVEKIT_API_SECRET || ""
  let validSupabaseUrl = false
  let validLiveKitUrl = false
  try {
    const url = new URL(supabaseUrl)
    validSupabaseUrl = url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
  } catch {
    validSupabaseUrl = false
  }
  try {
    const url = new URL(liveKitUrl)
    validLiveKitUrl = url.protocol === "wss:" && !url.username && !url.password && !url.search && !url.hash
  } catch {
    validLiveKitUrl = false
  }
  const enabled = Boolean(validSupabaseUrl && supabaseAnonKey && validLiveKitUrl && liveKitApiKey && liveKitApiSecret)
  return {
    enabled,
    supabaseUrl: validSupabaseUrl ? supabaseUrl.replace(/\/$/, "") : null,
    supabaseAnonKey: enabled ? supabaseAnonKey : null,
    liveKitUrl: enabled ? liveKitUrl : null,
    liveKitApiKey: enabled ? liveKitApiKey : null,
    liveKitApiSecret: enabled ? liveKitApiSecret : null,
  }
}

function isUuid(value) {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function createLiveKitCallTokenService({
  environment = process.env,
  fetchImpl = fetch,
  AccessToken,
  logger = console,
} = {}) {
  const config = getConfiguration(environment)

  async function issueToken({ authorization, callId }) {
    if (!config.enabled || !AccessToken) {
      return { status: 503, body: { message: "Calls are unavailable right now." } }
    }
    const accessToken = typeof authorization === "string"
      ? authorization.match(/^Bearer\s+([^\s]+)$/i)?.[1]
      : null
    if (!accessToken || accessToken.length > 4096 || !isUuid(callId)) {
      return { status: 401, body: { message: "Sign in to join this call." } }
    }

    try {
      const authResponse = await fetchImpl(`${config.supabaseUrl}/auth/v1/user`, {
        headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10000),
      })
      if (!authResponse.ok) return { status: 401, body: { message: "Sign in to join this call." } }
      const user = await authResponse.json()
      if (!user || !isUuid(user.id)) return { status: 401, body: { message: "Sign in to join this call." } }

      const callQuery = new URLSearchParams({
        select: "room_name,media_type,status",
        id: `eq.${callId}`,
      })
      const callResponse = await fetchImpl(`${config.supabaseUrl}/rest/v1/chat_calls?${callQuery}`, {
        headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      })
      if (!callResponse.ok) throw new Error(`Call lookup failed (${callResponse.status}).`)
      const calls = await callResponse.json()
      const call = Array.isArray(calls) ? calls[0] : null
      if (!call || typeof call.room_name !== "string" || !["audio", "video"].includes(call.media_type) || call.status === "ended") {
        return { status: 404, body: { message: "This call is no longer available." } }
      }

      const participantQuery = new URLSearchParams({
        select: "participant_status",
        call_id: `eq.${callId}`,
        user_id: `eq.${user.id}`,
      })
      const participantResponse = await fetchImpl(`${config.supabaseUrl}/rest/v1/chat_call_participants?${participantQuery}`, {
        headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      })
      if (!participantResponse.ok) throw new Error(`Call participant lookup failed (${participantResponse.status}).`)
      const participants = await participantResponse.json()
      if (!Array.isArray(participants) || participants[0]?.participant_status !== "accepted") {
        return { status: 404, body: { message: "This call is no longer available." } }
      }

      const membershipResponse = await fetchImpl(`${config.supabaseUrl}/rest/v1/rpc/can_join_chat_call`, {
        method: "POST",
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ target_call: callId }),
        signal: AbortSignal.timeout(10000),
      })
      if (!membershipResponse.ok) throw new Error(`Call membership check failed (${membershipResponse.status}).`)
      if (await membershipResponse.json() !== true) {
        return { status: 404, body: { message: "This call is no longer available." } }
      }

      const token = new AccessToken(config.liveKitApiKey, config.liveKitApiSecret, {
        identity: user.id,
        ttl: "1h",
      })
      token.addGrant({ roomJoin: true, room: call.room_name, canPublish: true, canSubscribe: true })
      return {
        status: 200,
        body: { serverUrl: config.liveKitUrl, token: await token.toJwt(), mediaType: call.media_type },
      }
    } catch (error) {
      logger.error("Could not issue a LiveKit call token:", error instanceof Error ? error.message : "Unknown call-token error.")
      return { status: 503, body: { message: "Could not connect to the call service. Please try again." } }
    }
  }

  return { enabled: config.enabled, issueToken }
}

module.exports = { createLiveKitCallTokenService, getConfiguration, isUuid }
