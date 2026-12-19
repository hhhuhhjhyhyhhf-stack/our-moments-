const test = require("node:test")
const assert = require("node:assert/strict")
const { createLiveKitCallTokenService } = require("../server/livekit-call-token.cjs")

const userId = "59a789bc-b2f4-4c44-82be-8711f3ebced3"
const callId = "4f07cab8-a221-4079-9b46-caf2e65af700"
const environment = {
  SUPABASE_URL: "https://private-space.supabase.co",
  SUPABASE_ANON_KEY: "public-anon-key",
  LIVEKIT_URL: "wss://private-space.livekit.cloud",
  LIVEKIT_API_KEY: "server-api-key",
  LIVEKIT_API_SECRET: "server-api-secret",
}

function response(data, ok = true) {
  return { ok, json: async () => data }
}

test("LiveKit token service stays unavailable until server-only credentials are configured", async () => {
  let fetchCalls = 0
  const service = createLiveKitCallTokenService({
    environment: {},
    AccessToken: class {},
    fetchImpl: async () => { fetchCalls += 1 },
  })
  const result = await service.issueToken({ authorization: "Bearer token", callId })
  assert.equal(service.enabled, false)
  assert.equal(result.status, 503)
  assert.equal(fetchCalls, 0)
})

test("LiveKit token service rejects unauthenticated and non-member requests", async () => {
  let fetchCalls = 0
  const service = createLiveKitCallTokenService({
    environment,
    AccessToken: class {},
    fetchImpl: async () => { fetchCalls += 1 },
  })
  assert.equal((await service.issueToken({ authorization: "invalid", callId })).status, 401)
  assert.equal(fetchCalls, 0)

  const responses = [
    response({ id: userId }),
    response([{ room_name: "om-private-room", media_type: "video", status: "ringing" }]),
    response([{ participant_status: "ringing" }]),
  ]
  const unauthorizedService = createLiveKitCallTokenService({
    environment,
    AccessToken: class {},
    fetchImpl: async () => responses.shift(),
  })
  const result = await unauthorizedService.issueToken({ authorization: "Bearer valid-session", callId })
  assert.equal(result.status, 404)
})

test("LiveKit tokens are issued only for accepted call participants and a scoped room", async () => {
  const responses = [
    response({ id: userId }),
    response([{ room_name: "om-private-room", media_type: "video", status: "active" }]),
    response([{ participant_status: "accepted" }]),
    response(true),
  ]
  let constructedToken
  class TestAccessToken {
    constructor(apiKey, apiSecret, options) {
      constructedToken = { apiKey, apiSecret, options, grant: null }
    }
    addGrant(grant) {
      constructedToken.grant = grant
    }
    async toJwt() {
      return "signed-room-token"
    }
  }
  const service = createLiveKitCallTokenService({
    environment,
    AccessToken: TestAccessToken,
    fetchImpl: async () => responses.shift(),
  })
  const result = await service.issueToken({ authorization: "Bearer valid-session", callId })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, {
    serverUrl: environment.LIVEKIT_URL,
    token: "signed-room-token",
    mediaType: "video",
  })
  assert.equal(constructedToken.options.identity, userId)
  assert.equal(constructedToken.grant.room, "om-private-room")
  assert.equal(constructedToken.grant.roomJoin, true)
  assert.equal(constructedToken.grant.canPublish, true)
  assert.equal(constructedToken.grant.canSubscribe, true)
})
