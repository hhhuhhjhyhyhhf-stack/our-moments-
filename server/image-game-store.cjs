const { URL, URLSearchParams } = require("node:url")
const { randomUUID } = require("node:crypto")

function createImageGameStore({ env = process.env, fetchImpl = fetch } = {}) {
  function getConfig(requireServiceRole = false) {
    const rawUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
    if (!rawUrl || !anonKey || (requireServiceRole && !serviceRoleKey)) {
      throw new Error("Image game requires Supabase URL, anon key, and a server-only service role key.")
    }
    let url
    try {
      url = new URL(rawUrl)
    } catch {
      throw new Error("The image-game Supabase URL is invalid.")
    }
    const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if ((url.protocol !== "https:" && !(isLocal && url.protocol === "http:"))
      || url.username || url.password || url.search || url.hash) {
      throw new Error("The image-game Supabase URL must use HTTPS and contain no credentials or query string.")
    }
    return {
      url: url.toString().replace(/\/$/, ""),
      anonKey,
      serviceRoleKey,
    }
  }

  async function request(path, { method = "GET", body, prefer, accessToken } = {}) {
    const config = getConfig(!accessToken)
    const key = accessToken ? config.anonKey : config.serviceRoleKey
    const headers = {
      apikey: key,
      Authorization: `Bearer ${accessToken || key}`,
      Accept: "application/json",
    }
    if (body !== undefined) headers["Content-Type"] = "application/json"
    if (prefer) headers.Prefer = prefer
    const response = await fetchImpl(new URL(path, `${config.url}/`), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(`Image-game storage request failed (${response.status}): ${detail.slice(0, 300)}`)
    }
    if (response.status === 204) return null
    const text = await response.text()
    return text ? JSON.parse(text) : null
  }

  function queryPath(table, params) {
    const query = new URLSearchParams(params)
    return `rest/v1/${table}?${query}`
  }

  async function authenticateMember(accessToken) {
    if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 4096) {
      throw new Error("Sign in to the website before creating a game room.")
    }
    const user = await request("auth/v1/user", { accessToken })
    if (!user || typeof user.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id)) {
      throw new Error("The website account could not be verified.")
    }
    return user
  }

  async function isSpaceAdmin(userId) {
    const rows = await request(queryPath("space_admins", {
      select: "user_id",
      user_id: `eq.${userId}`,
      limit: "1",
    }))
    return Array.isArray(rows) && rows.length > 0
  }

  async function requireImageManager(accessToken) {
    const user = await authenticateMember(accessToken)
    if (await isSpaceAdmin(user.id)) return { ...user, isSpaceAdmin: true }
    const rows = await request(queryPath("image_game_permissions", {
      select: "user_id",
      user_id: `eq.${user.id}`,
      limit: "1",
    }))
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error("Only website administrators and authorized image managers can do that.")
    }
    return { ...user, isSpaceAdmin: false }
  }

  async function requireSpaceAdmin(accessToken) {
    const user = await authenticateMember(accessToken)
    if (!await isSpaceAdmin(user.id)) throw new Error("Only website administrators can grant image-management access.")
    return user
  }

  async function listCategories() {
    return request("rest/v1/rpc/image_game_list_categories", { method: "POST", body: {} })
  }

  async function pickImage(categoryIds, usedIds) {
    const rows = await request("rest/v1/rpc/image_game_pick_image", {
      method: "POST",
      body: { p_categories: categoryIds, p_used_ids: usedIds },
    })
    if (!Array.isArray(rows) || rows.length === 0) return null
    const image = rows[0]
    let imageUrl = image.image_url
    if (!imageUrl && image.storage_path) imageUrl = await createSignedImageUrl(image.storage_path)
    if (typeof imageUrl !== "string" || !imageUrl.startsWith("https://")) return null
    return {
      id: image.id,
      categoryId: image.category_id,
      mainAnswerAr: image.main_answer_ar,
      alternativeAnswers: Array.isArray(image.alternative_answers) ? image.alternative_answers : [],
      descriptionAr: image.description_ar,
      scientificName: image.scientific_name,
      locationDetails: image.location_details,
      imageUrl,
      storagePath: image.storage_path,
      sourceName: image.source_name,
      sourceUrl: image.source_url,
      creator: image.creator,
      license: image.license,
      licenseUrl: image.license_url,
      attribution: image.attribution,
    }
  }

  async function createSignedImageUrl(storagePath) {
    const encodedPath = storagePath.split("/").map(encodeURIComponent).join("/")
    const result = await request(`storage/v1/object/sign/image-game-library/${encodedPath}`, {
      method: "POST",
      body: { expiresIn: 3600 },
    })
    const signedPath = result?.signedURL || result?.signedUrl
    if (typeof signedPath !== "string") throw new Error("The image storage service did not return a signed URL.")
    const config = getConfig(true)
    return new URL(signedPath, `${config.url}/`).href
  }

  async function saveSnapshot({ room, players, match, history }) {
    return request("rest/v1/rpc/image_game_save_snapshot", {
      method: "POST",
      body: {
        p_room: room,
        p_players: players,
        p_match: match,
        p_history: history,
      },
    })
  }

  async function listOpenRooms() {
    return request(queryPath("image_game_rooms", {
      select: "code,host_user_id,status,team_a_name,team_b_name,selected_category_ids,state",
      status: "in.(waiting,playing,paused,finished)",
    }))
  }

  async function listRoomPlayers(code) {
    return request(queryPath("image_game_players", {
      select: "id,display_name,team,reconnect_token_hash,connected,last_seen_at",
      room_code: `eq.${code}`,
      order: "created_at.asc",
    }))
  }

  async function closeRoom(code) {
    const query = new URLSearchParams({ code: `eq.${code}` })
    await request(`rest/v1/image_game_rooms?${query}`, {
      method: "PATCH",
      body: { status: "closed", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      prefer: "return=minimal",
    })
  }

  async function listHostHistory(userId) {
    return request(queryPath("image_game_rooms", {
      select: "code,status,state,created_at,closed_at",
      host_user_id: `eq.${userId}`,
      order: "closed_at.desc.nullslast,created_at.desc",
      limit: "20",
    }))
  }

  async function uploadImage(accessToken, buffer, contentType) {
    const user = await requireImageManager(accessToken)
    const extensions = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/avif": "avif",
    }
    const extension = extensions[contentType]
    if (!extension || !Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > 20 * 1024 * 1024) {
      throw new Error("رفع الصور يدعم JPEG وPNG وWebP وAVIF حتى 20 ميغابايت.")
    }
    const storagePath = `${randomUUID()}.${extension}`
    const config = getConfig(true)
    const response = await fetchImpl(new URL(
      `storage/v1/object/image-game-library/${storagePath}`,
      `${config.url}/`,
    ), {
      method: "POST",
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        "Content-Type": contentType,
        "x-upsert": "false",
      },
      body: buffer,
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(`تعذّر حفظ الصورة في التخزين الخاص (${response.status}): ${detail.slice(0, 180)}`)
    }
    await audit(user.id, "image_file_uploaded", "storage", storagePath, { contentType, bytes: buffer.length })
    return { storagePath, contentType, bytes: buffer.length }
  }

  async function importImages(accessToken, fileName, records, rowOffset = 0) {
    const user = await requireImageManager(accessToken)
    if (typeof fileName !== "string" || !fileName.trim() || fileName.length > 255
      || !Array.isArray(records) || records.length < 1 || records.length > 25
      || !Number.isInteger(rowOffset) || rowOffset < 0 || rowOffset > 500) {
      throw new Error("دفعة CSV غير صالحة. أرسل من سجل واحد إلى 25 سجلًا في كل دفعة.")
    }
    const jobs = await request("rest/v1/image_game_import_jobs", {
      method: "POST",
      body: {
        requested_by: user.id,
        file_name: fileName.split(/[\\/]/).pop().slice(0, 255),
        status: "validating",
        total_records: records.length,
      },
      prefer: "return=representation",
    })
    const job = jobs?.[0]
    if (!job?.id) throw new Error("تعذّر إنشاء سجل عملية الاستيراد.")
    let imported = 0
    const report = []
    for (let index = 0; index < records.length; index += 1) {
      const item = records[index]
      if (!item || item.error || !item.image) {
        report.push({ row: rowOffset + index + 1, status: "error", message: item?.error || "بيانات الصورة غير صالحة." })
        continue
      }
      const image = item.image
      const row = {
        category_id: image.categoryId,
        main_answer_ar: image.mainAnswerAr,
        alternative_answers: image.alternativeAnswers,
        description_ar: image.descriptionAr || "",
        scientific_name: image.scientificName || null,
        location_details: image.locationDetails || null,
        image_url: image.imageUrl || null,
        storage_path: image.storagePath || null,
        source_name: image.sourceName,
        source_url: image.sourceUrl,
        creator: image.creator || null,
        creator_url: image.creatorUrl || null,
        license: image.license,
        license_url: image.licenseUrl || null,
        attribution: image.attribution || null,
        created_by: user.id,
        import_job_id: job.id,
        approval_status: "pending",
      }
      try {
        await request("rest/v1/image_game_images", {
          method: "POST",
          body: row,
          prefer: "return=minimal",
        })
        imported += 1
        report.push({ row: rowOffset + index + 1, status: "imported" })
      } catch (error) {
        report.push({ row: rowOffset + index + 1, status: "error", message: error.message.slice(0, 180) })
      }
    }
    const errors = records.length - imported
    const status = errors ? (imported ? "completed_with_errors" : "failed") : "completed"
    await request(`rest/v1/image_game_import_jobs?id=eq.${encodeURIComponent(job.id)}`, {
      method: "PATCH",
      body: { status, imported_records: imported, error_records: errors, report, completed_at: new Date().toISOString() },
      prefer: "return=minimal",
    })
    await audit(user.id, "images_imported", "import_job", job.id, { imported, errors })
    return { jobId: job.id, imported, errors, report }
  }

  async function listImages(accessToken, { categoryId = "", status = "", search = "", offset = 0, limit = 50 } = {}) {
    await requireImageManager(accessToken)
    const params = {
      select: "id,category_id,main_answer_ar,alternative_answers,description_ar,scientific_name,location_details,image_url,storage_path,source_name,source_url,creator,creator_url,license,license_url,attribution,approval_status,created_at",
      order: "created_at.desc",
      offset: String(Math.max(0, Math.floor(offset))),
      limit: String(Math.min(100, Math.max(1, Math.floor(limit)))),
    }
    if (categoryId) params.category_id = `eq.${categoryId}`
    if (status) params.approval_status = `eq.${status}`
    if (search) params.main_answer_ar = `ilike.*${search.replace(/[%*,()]/g, "")}*`
    return request(queryPath("image_game_images", params))
  }

  async function saveImage(accessToken, image, imageId = null) {
    const user = await requireImageManager(accessToken)
    const row = {
      category_id: image.categoryId,
      main_answer_ar: image.mainAnswerAr,
      alternative_answers: image.alternativeAnswers,
      description_ar: image.descriptionAr || "",
      scientific_name: image.scientificName || null,
      location_details: image.locationDetails || null,
      image_url: image.imageUrl || null,
      storage_path: image.storagePath || null,
      source_name: image.sourceName,
      source_url: image.sourceUrl,
      creator: image.creator || null,
      creator_url: image.creatorUrl || null,
      license: image.license,
      license_url: image.licenseUrl || null,
      attribution: image.attribution || null,
      created_by: user.id,
      approval_status: "pending",
    }
    const path = imageId
      ? queryPath("image_game_images", { id: `eq.${imageId}` })
      : "rest/v1/image_game_images"
    const updatedRow = { ...row }
    delete updatedRow.created_by
    const rows = await request(path, {
      method: imageId ? "PATCH" : "POST",
      body: imageId ? { ...updatedRow, approval_status: image.approvalStatus || "pending" } : row,
      prefer: "return=representation",
    })
    await audit(user.id, imageId ? "image_updated" : "image_created", "image", imageId || rows?.[0]?.id, {})
    return rows?.[0] || null
  }

  async function approveImage(accessToken, imageId, approvalStatus) {
    const user = await requireImageManager(accessToken)
    if (!["approved", "rejected", "pending"].includes(approvalStatus)) {
      throw new Error("Choose a valid image review status.")
    }
    const query = new URLSearchParams({ id: `eq.${imageId}` })
    const rows = await request(`rest/v1/image_game_images?${query}`, {
      method: "PATCH",
      body: { approval_status: approvalStatus, updated_at: new Date().toISOString() },
      prefer: "return=representation",
    })
    await audit(user.id, `image_${approvalStatus}`, "image", imageId, {})
    return rows?.[0] || null
  }

  async function removeImage(accessToken, imageId) {
    const user = await requireImageManager(accessToken)
    const query = new URLSearchParams({ id: `eq.${imageId}` })
    await request(`rest/v1/image_game_images?${query}`, { method: "DELETE", prefer: "return=minimal" })
    await audit(user.id, "image_deleted", "image", imageId, {})
  }

  async function grantManager(accessToken, userId) {
    const admin = await requireSpaceAdmin(accessToken)
    const rows = await request("rest/v1/image_game_permissions", {
      method: "POST",
      body: { user_id: userId, granted_by: admin.id },
      prefer: "resolution=merge-duplicates,return=representation",
    })
    await audit(admin.id, "image_manager_granted", "permission", userId, {})
    return rows?.[0] || null
  }

  async function revokeManager(accessToken, userId) {
    const admin = await requireSpaceAdmin(accessToken)
    const query = new URLSearchParams({ user_id: `eq.${userId}` })
    await request(`rest/v1/image_game_permissions?${query}`, { method: "DELETE", prefer: "return=minimal" })
    await audit(admin.id, "image_manager_revoked", "permission", userId, {})
  }

  async function audit(actorId, action, entityType, entityId, details) {
    await request("rest/v1/image_game_audit_logs", {
      method: "POST",
      body: { actor_id: actorId, action, entity_type: entityType, entity_id: entityId, details },
      prefer: "return=minimal",
    })
  }

  return {
    authenticateMember,
    approveImage,
    closeRoom,
    createSignedImageUrl,
    grantManager,
    isConfigured: () => Boolean(
      (env.SUPABASE_URL || env.VITE_SUPABASE_URL)
      && (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY)
      && env.SUPABASE_SERVICE_ROLE_KEY,
    ),
    isSpaceAdmin,
    importImages,
    listCategories,
    listImages,
    listHostHistory,
    listOpenRooms,
    listRoomPlayers,
    pickImage,
    removeImage,
    requireImageManager,
    requireSpaceAdmin,
    revokeManager,
    saveImage,
    saveSnapshot,
    uploadImage,
  }
}

module.exports = { createImageGameStore }
