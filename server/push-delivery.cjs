const PUSH_EVENT_KINDS = new Set(["message", "like", "comment"])
const PUSH_ENDPOINT_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "notify.windows.com",
]

function getPushConfiguration(environment = process.env) {
  const supabaseUrl = environment.SUPABASE_URL || environment.VITE_SUPABASE_URL || ""
  const serviceRoleKey = environment.SUPABASE_SERVICE_ROLE_KEY || ""
  const publicKey = environment.PUSH_VAPID_PUBLIC_KEY || ""
  const privateKey = environment.PUSH_VAPID_PRIVATE_KEY || ""
  const subject = environment.PUSH_VAPID_SUBJECT || ""
  let validSupabaseUrl = false
  try {
    const url = new URL(supabaseUrl)
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    validSupabaseUrl = (url.protocol === "https:" || localHttp)
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
  } catch {
    validSupabaseUrl = false
  }
  const enabled = Boolean(validSupabaseUrl && serviceRoleKey && publicKey && privateKey && subject)
  return {
    enabled,
    publicKey: enabled ? publicKey : null,
    supabaseUrl: validSupabaseUrl ? supabaseUrl.replace(/\/$/, "") : null,
    serviceRoleKey: enabled ? serviceRoleKey : null,
    privateKey: enabled ? privateKey : null,
    subject: enabled ? subject : null,
  }
}

function isAllowedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    return url.protocol === "https:"
      && PUSH_ENDPOINT_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
  } catch {
    return false
  }
}

function createPushDelivery({
  environment = process.env,
  webPush,
  fetchImpl = fetch,
  logger = console,
  intervalMs = 10000,
} = {}) {
  const config = getPushConfiguration(environment)
  let configured = config.enabled && Boolean(webPush)
  let timer = null
  let processing = false

  if (configured) {
    try {
      webPush.setVapidDetails(config.subject, config.publicKey, config.privateKey)
    } catch (error) {
      configured = false
      logger.error("Phone push delivery could not initialize VAPID:", error instanceof Error ? error.message : "Invalid VAPID configuration.")
    }
  }

  async function request(path, options = {}) {
    const response = await fetchImpl(new URL(`rest/v1/${path}`, `${config.supabaseUrl}/`), {
      ...options,
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) {
      const details = (await response.text()).slice(0, 300)
      throw new Error(`Supabase push queue request failed (${response.status}): ${details || response.statusText}`)
    }
    if (response.status === 204) return null
    const body = await response.text()
    return body ? JSON.parse(body) : null
  }

  async function deleteSubscription(userId, endpoint) {
    const url = new URL("rest/v1/push_subscriptions", `${config.supabaseUrl}/`)
    url.searchParams.set("user_id", `eq.${userId}`)
    url.searchParams.set("endpoint", `eq.${endpoint}`)
    await request(`${url.pathname.slice("/rest/v1/".length)}${url.search}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    })
  }

  async function markProcessed(eventId) {
    const url = new URL("rest/v1/push_events", `${config.supabaseUrl}/`)
    url.searchParams.set("id", `eq.${eventId}`)
    await request(`${url.pathname.slice("/rest/v1/".length)}${url.search}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ processed_at: new Date().toISOString() }),
    })
  }

  async function sendEvent(event) {
    if (!PUSH_EVENT_KINDS.has(event.kind)) {
      logger.error("Skipping unsupported phone push event.")
      await markProcessed(event.event_id)
      return
    }

    const query = new URLSearchParams({
      select: "endpoint,subscription",
      user_id: `eq.${event.recipient_id}`,
    })
    const subscriptions = await request(`push_subscriptions?${query}`)
    if (!Array.isArray(subscriptions)) throw new Error("Supabase returned an invalid push subscription list.")

    const payload = JSON.stringify({ id: event.event_id, kind: event.kind })
    let retryableFailure = false
    for (const row of subscriptions) {
      if (!row || typeof row.endpoint !== "string" || !isAllowedPushEndpoint(row.endpoint)) {
        logger.error("Removing a push subscription with an unsupported endpoint.")
        if (row && typeof row.endpoint === "string") await deleteSubscription(event.recipient_id, row.endpoint)
        continue
      }
      try {
        await webPush.sendNotification(row.subscription, payload, { TTL: 300, urgency: "normal" })
      } catch (error) {
        const statusCode = error && typeof error === "object" ? error.statusCode : null
        if (statusCode === 404 || statusCode === 410) {
          await deleteSubscription(event.recipient_id, row.endpoint)
        } else {
          retryableFailure = true
          logger.error("Phone push delivery failed:", error instanceof Error ? error.message : "Unknown push delivery error.")
        }
      }
    }

    if (!retryableFailure || event.attempts >= 5) await markProcessed(event.event_id)
  }

  async function processPendingEvents() {
    if (!configured || processing) return
    processing = true
    try {
      const events = await request("rpc/claim_push_events", {
        method: "POST",
        body: JSON.stringify({ batch_size: 50 }),
      })
      if (!Array.isArray(events)) throw new Error("Supabase returned an invalid phone push queue.")
      for (const event of events) {
        try {
          await sendEvent(event)
        } catch (error) {
          logger.error("Phone push event could not be delivered:", error instanceof Error ? error.message : "Unknown queue error.")
        }
      }
    } catch (error) {
      logger.error("Phone push queue could not be checked:", error instanceof Error ? error.message : "Unknown queue error.")
    } finally {
      processing = false
    }
  }

  function start() {
    if (!configured) return false
    if (!timer) {
      timer = setInterval(() => { void processPendingEvents() }, intervalMs)
      timer.unref?.()
      void processPendingEvents()
    }
    return true
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
  }

  return {
    get enabled() { return configured },
    publicKey: configured ? config.publicKey : null,
    processPendingEvents,
    start,
    stop,
  }
}

module.exports = { createPushDelivery, getPushConfiguration, isAllowedPushEndpoint }
