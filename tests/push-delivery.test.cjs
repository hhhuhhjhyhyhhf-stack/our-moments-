const assert = require("node:assert/strict")
const { test } = require("node:test")
const { createPushDelivery, getPushConfiguration, isAllowedPushEndpoint } = require("../server/push-delivery.cjs")

const config = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "server-only-test-key",
  PUSH_VAPID_PUBLIC_KEY: "public-test-key",
  PUSH_VAPID_PRIVATE_KEY: "private-test-key",
  PUSH_VAPID_SUBJECT: "mailto:admin@example.com",
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

test("phone push is disabled until all server-side keys are configured", () => {
  assert.equal(getPushConfiguration({}).enabled, false)
  assert.equal(getPushConfiguration({ ...config, SUPABASE_URL: "ftp://localhost/project" }).enabled, false)
  assert.equal(getPushConfiguration({ ...config, SUPABASE_URL: "https://project.supabase.co/?unexpected=1" }).enabled, false)
  assert.deepEqual(getPushConfiguration(config), {
    enabled: true,
    publicKey: config.PUSH_VAPID_PUBLIC_KEY,
    supabaseUrl: config.SUPABASE_URL,
    serviceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY,
    privateKey: config.PUSH_VAPID_PRIVATE_KEY,
    subject: config.PUSH_VAPID_SUBJECT,
  })
})

test("push delivery accepts only known HTTPS push service endpoints", () => {
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/subscription"), true)
  assert.equal(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/subscription"), true)
  assert.equal(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/subscription"), false)
  assert.equal(isAllowedPushEndpoint("https://127.0.0.1/admin"), false)
  assert.equal(isAllowedPushEndpoint("not a url"), false)
})

test("the server sends privacy-safe push payloads and marks delivered events", async () => {
  const requests = []
  const sent = []
  const logger = { error() {} }
  const webPush = {
    setVapidDetails() {},
    async sendNotification(subscription, payload) { sent.push({ subscription, payload }) },
  }
  const fetchImpl = async (input, options) => {
    const url = new URL(input)
    requests.push({ url, options })
    if (url.pathname.endsWith("/rpc/claim_push_events")) {
      return jsonResponse([{ event_id: "event-id", recipient_id: "recipient-id", kind: "message", attempts: 1 }])
    }
    if (url.pathname.endsWith("/push_subscriptions")) {
      return jsonResponse([{
        endpoint: "https://fcm.googleapis.com/fcm/send/subscription",
        subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/subscription", keys: { p256dh: "key", auth: "auth" } },
      }])
    }
    if (url.pathname.endsWith("/push_events")) return new Response(null, { status: 204 })
    return new Response("Not found", { status: 404 })
  }
  const delivery = createPushDelivery({ environment: config, webPush, fetchImpl, logger })

  await delivery.processPendingEvents()

  assert.equal(sent.length, 1)
  assert.deepEqual(JSON.parse(sent[0].payload), { id: "event-id", kind: "message" })
  assert.equal("message" in JSON.parse(sent[0].payload), false)
  assert.equal(requests.some(({ url, options }) => url.pathname.endsWith("/push_events") && options.method === "PATCH"), true)
})

test("push delivery removes unsupported subscription endpoints without sending to them", async () => {
  const requests = []
  const sent = []
  const webPush = { setVapidDetails() {}, async sendNotification(...args) { sent.push(args) } }
  const fetchImpl = async (input, options) => {
    const url = new URL(input)
    requests.push({ url, options })
    if (url.pathname.endsWith("/rpc/claim_push_events")) {
      return jsonResponse([{ event_id: "event-id", recipient_id: "recipient-id", kind: "like", attempts: 1 }])
    }
    if (url.pathname.endsWith("/push_subscriptions")) return jsonResponse([{ endpoint: "https://127.0.0.1/private", subscription: {} }])
    return new Response(null, { status: 204 })
  }
  const delivery = createPushDelivery({ environment: config, webPush, fetchImpl, logger: { error() {} } })

  await delivery.processPendingEvents()

  assert.equal(sent.length, 0)
  assert.equal(requests.some(({ url, options }) => url.pathname.endsWith("/push_subscriptions") && options.method === "DELETE"), true)
})
