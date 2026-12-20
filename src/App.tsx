import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import {
  ArrowDown, ArrowLeft, ArrowRight, Bell, BellRing, Bookmark, CalendarDays, Camera, Check,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Compass, FileText, FolderPlus,
  Eye, EyeOff, Gamepad2, Heart, Image, Images, LogOut, MapPin, Menu, MessageCircle, Mic, Pencil, Plus, Search, Shuffle,
  Phone, Reply, Send, Settings, Shield, Sparkles, Square, Sun, Moon, Trash2, Upload, UserRound, Users, Video,
  Volume2, VolumeX, X, ZoomIn,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import type { FaceBox } from './lib/faceDetection'
import { isHeicFile, toBrowserCompatibleImage } from './lib/imageFormat'
import { supabase } from './lib/supabase'
import { getMedia, saveMedia } from './lib/localMedia'
import { VoiceMessagePlayer } from './VoiceMessagePlayer'
import { GiphyPicker } from './GiphyPicker'
import './App.css'

const LiveKitCall = lazy(() => import('./LiveKitCall').then((module) => ({ default: module.LiveKitCall })))

type View = 'Home' | 'Explore' | 'My Gallery' | 'Albums' | 'Memories' | 'Games' | 'Friends' | 'Messages' | 'Profile' | 'Settings'
type Post = {
  id: string
  title: string
  date: string
  author: string
  avatar: string
  authorAvatarUrl?: string
  album: string
  location?: string
  createdAt?: string
  memoryDate?: string
  image?: string
  people?: string[]
  likes: number
  liked: boolean
  saved: boolean
  comments: number
}
type MemoryCollection = { id: string; title: string; postIds: string[] }
type OnlineMember = { id: string; name: string }
type NotificationItem = {
  id: string
  kind: 'friend_request' | 'like' | 'comment'
  actorName: string
  postId: string | null
  postCaption: string | null
  commentExcerpt: string | null
  createdAt: string
  readAt: string | null
}

const views: { name: View; icon: typeof Image }[] = [
  { name: 'Home', icon: Images }, { name: 'Explore', icon: Compass },
  { name: 'My Gallery', icon: Image }, { name: 'Albums', icon: Bookmark },
  { name: 'Memories', icon: CalendarDays }, { name: 'Friends', icon: Users },
  { name: 'Messages', icon: MessageCircle },
]
const gameLibrary: { id: string; name: string; category: string; description: string; icon: typeof Gamepad2 }[] = [
  { id: 'actor', name: 'الممثل', category: 'لعبة جماعية · أدوار سرية', description: 'نفّذوا مهمات سرية، اكتشفوا الممثل بينكم، وصوّتوا من هواتفكم قبل أن ينجو.', icon: Gamepad2 },
  { id: 'dominion', name: 'تحدي الصور', category: 'لعبة فرق · صور وتصنيفات', description: 'قسّم اللاعبين إلى فريقين، راقب العدّاد، وشاهد الصور ثم حسم المضيف الإجابة الصحيحة والتخطي والعقوبات.', icon: Compass },
  { id: 'laabati', name: 'لعبتي', category: 'MULTIPLAYER TEAM QUIZ', description: 'Challenge your friends to guess the most popular answers. Create a room and let every player join from their phone.', icon: Gamepad2 },
  { id: 'image-game', name: 'لمحة — تحدّي الصور', category: 'لعبة فرق مباشرة', description: 'خمّنوا الصور مع فريقين؛ المضيف يحكم، واللاعبون يشاهدون من هواتفهم.', icon: Images },
]
const settingItems: { title: string; detail: string; icon: typeof Shield }[] = [
  { title: 'Your privacy', detail: 'Only invited people can see your shared space.', icon: Shield },
  { title: 'Appearance', detail: 'A little light or a little darker.', icon: Sun },
  { title: 'Help & feedback', detail: 'Need a hand? We’re here.', icon: CircleHelp },
]
const isLocalMediaPending = (image?: string) => image === 'indexeddb:' || image === 'video:indexeddb:'
const normalizePeople = (value: unknown) => Array.isArray(value)
  ? value.filter((name): name is string => typeof name === 'string').map((name) => name.trim().slice(0, 60)).filter(Boolean).slice(0, 20)
  : []
const loadProfileNames = async (ids: string[]) => {
  const names = new Map<string, string>()
  if (!supabase) return { names, error: new Error('Profile names are unavailable right now.') }
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) return { names, error: null }
  const { data, error } = await supabase.from('profiles').select('id,display_name').in('id', uniqueIds)
  if (error) {
    console.error('Could not load profile names:', error)
    return { names, error: new Error("Couldn't load profile names. Please try again.") }
  }
  data.forEach((profile) => {
    const name = profile.display_name.trim()
    if (name) names.set(profile.id, name)
  })
  return { names, error: null }
}
const loadProfileAvatars = async (ids: string[], onError: (message: string) => void) => {
  const avatars = new Map<string, string>()
  const client = supabase
  if (!client) { onError('Profile photos are unavailable right now.'); return avatars }
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) return avatars
  const { data, error } = await client.from('profiles').select('id,avatar_path').in('id', uniqueIds)
  if (error || !data) {
    console.error('Could not load profile photos:', error ?? 'The server returned incomplete data.')
    onError("Couldn't load profile photos. Please try again.")
    return avatars
  }
  const signedAvatars = await Promise.all(data.map(async (profile) => {
    if (!profile.avatar_path) return null
    const { data: signed, error: photoError } = await client.storage.from('moments').createSignedUrl(profile.avatar_path, 86400)
    if (photoError) {
      onError(`Couldn't load ${profile.id}'s profile photo: ${photoError.message}`)
      return null
    }
    return { id: profile.id, url: signed.signedUrl }
  }))
  signedAvatars.forEach((avatar) => { if (avatar) avatars.set(avatar.id, avatar.url) })
  return avatars
}
function ProfileAvatar({ url, fallback, className }: { url?: string | null; fallback: string; className?: string }) {
  return <span className={`avatar${className ? ` ${className}` : ''}`}>{url ? <img src={url} alt="" /> : fallback}</span>
}
const localDateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const readLocalNotes = (): Record<string, string> => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('our-moments-memory-notes') ?? '{}')
    return stored !== null && typeof stored === 'object' && !Array.isArray(stored)
      ? Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {}
  } catch {
    return {}
  }
}
const readLocalCollections = (): MemoryCollection[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('our-moments-memory-collections') ?? '[]')
    if (!Array.isArray(stored)) return []
    return stored.flatMap((item): MemoryCollection[] =>
      item && typeof item.id === 'string' && typeof item.title === 'string' && Array.isArray(item.postIds)
        ? [{ id: item.id, title: item.title.slice(0, 60), postIds: item.postIds.filter((id: unknown): id is string => typeof id === 'string') }]
        : [],
    )
  } catch {
    return []
  }
}
const formatMemoryDate = (value?: string) => value
  ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
  : 'Date not recorded'
const formatPublishedAt = (value?: string) => {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
const formatNotificationTime = (value: string) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return { label: value, fullDate: value }
  const locale = navigator.language
  const fullDate = date.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' })
  const seconds = (date.getTime() - Date.now()) / 1000
  const absoluteSeconds = Math.abs(seconds)
  if (absoluteSeconds > 7 * 24 * 60 * 60) {
    const sameYear = date.getFullYear() === new Date().getFullYear()
    return { label: date.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(!sameYear ? { year: 'numeric' } : {}) }), fullDate }
  }
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (absoluteSeconds < 60) return { label: locale.toLowerCase().startsWith('en') ? 'just now' : relative.format(0, 'second'), fullDate }
  if (absoluteSeconds < 60 * 60) return { label: relative.format(Math.round(seconds / 60), 'minute'), fullDate }
  if (absoluteSeconds < 24 * 60 * 60) return { label: relative.format(Math.round(seconds / 3600), 'hour'), fullDate }
  return { label: relative.format(Math.round(seconds / 86400), 'day'), fullDate }
}
const uploadFileWithProgress = (signedUrl: string, file: File, onProgress: (progress: number) => void, onRequest: (request: XMLHttpRequest | null) => void) => new Promise<void>((resolve, reject) => {
  const request = new XMLHttpRequest()
  request.open('PUT', signedUrl)
  request.setRequestHeader('cache-control', 'max-age=3600')
  request.setRequestHeader('content-type', file.type)
  request.setRequestHeader('x-upsert', 'false')
  request.upload.onprogress = (event) => {
    if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
  }
  request.onload = () => {
    onRequest(null)
    if (request.status >= 200 && request.status < 300) resolve()
    else reject(new Error(`Storage upload failed with status ${request.status}.`))
  }
  request.onerror = () => { onRequest(null); reject(new Error('Storage upload request failed.')) }
  request.onabort = () => { onRequest(null); reject(new DOMException('Upload canceled.', 'AbortError')) }
  onRequest(request)
  request.send(file)
})
const decodeVapidPublicKey = (value: string) => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0))
}
const legacySamplePostIds = new Set(['m1', 'm2', 'm3', 'm4'])

const readStored = (): Post[] => {
  try {
    const stored = localStorage.getItem('our-moments-posts')
    return stored
      ? (JSON.parse(stored) as Post[])
        .filter((post) => !legacySamplePostIds.has(post.id))
        .map((post) => ({ ...post, people: normalizePeople(post.people) }))
      : []
  } catch {
    return []
  }
}

function App() {
  const [activeView, setActiveView] = useState<View>('Home')
  const [posts, setPosts] = useState<Post[]>(readStored)
  const [postsLoading, setPostsLoading] = useState(Boolean(supabase))
  const [memoryNotes, setMemoryNotes] = useState<Record<string, string>>(readLocalNotes)
  const [memoryCollections, setMemoryCollections] = useState<MemoryCollection[]>(readLocalCollections)
  const [query, setQuery] = useState('')
  const [selectedAlbum, setSelectedAlbum] = useState('All moments')
  const [selectedMemoryYear, setSelectedMemoryYear] = useState('all')
  const [selectedMemoryMonth, setSelectedMemoryMonth] = useState('all')
  const [selectedMemoryCollection, setSelectedMemoryCollection] = useState('all')
  const [savedMemoriesOnly, setSavedMemoriesOnly] = useState(false)
  const [isDark, setIsDark] = useState(() => {
    const savedTheme = localStorage.getItem('our-moments-theme')
    return savedTheme ? savedTheme === 'dark' : true
  })
  const [menuOpen, setMenuOpen] = useState(false)
  const [gameOpen, setGameOpen] = useState(false)
  const [selectedGameId, setSelectedGameId] = useState('laabati')
  const [dominionInviteCode, setDominionInviteCode] = useState('')
  const [actorInviteCode, setActorInviteCode] = useState('')
  const openGame = (id: string) => {
    setSelectedGameId(id)
    setGameOpen(true)
  }
  const [uploadOpen, setUploadOpen] = useState(false)
  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null)
  const [preparedUploadFile, setPreparedUploadFile] = useState<File | null>(null)
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null)
  const [preparingUpload, setPreparingUpload] = useState(false)
  const [uploadMemoryDate, setUploadMemoryDate] = useState(() => localDateValue(new Date()))
  const [faceTags, setFaceTags] = useState<string[]>([])
  const [authOpen, setAuthOpen] = useState(false)
  const [viewer, setViewer] = useState<Post | null>(null)
  const [viewerPosts, setViewerPosts] = useState<Post[]>([])
  const [notice, setNotice] = useState('')
  const [sessionEmail, setSessionEmail] = useState<string | null>(null)
  const [profileAvatar, setProfileAvatar] = useState<{ email: string; url: string | null; path: string | null } | null>(null)
  const [hasSession, setHasSession] = useState(false)
  const [onlineMembers, setOnlineMembers] = useState<OnlineMember[]>([])
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notificationsLoading, setNotificationsLoading] = useState(false)
  const [markingAllNotifications, setMarkingAllNotifications] = useState(false)
  const [soundAlertsEnabled, setSoundAlertsEnabled] = useState(() => localStorage.getItem('our-moments-sound-alerts') === 'true')
  const [phoneAlertsEnabled, setPhoneAlertsEnabled] = useState(false)
  const [phoneAlertsBusy, setPhoneAlertsBusy] = useState(false)
  const [phonePushConfig, setPhonePushConfig] = useState<{ enabled: boolean; publicKey: string | null } | null>(null)
  const [chatCallsDatabaseReady, setChatCallsDatabaseReady] = useState<boolean | null>(null)
  const [authLoading, setAuthLoading] = useState(Boolean(supabase))
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [commentsFor, setCommentsFor] = useState<Post | null>(null)
  const [noteFor, setNoteFor] = useState<Post | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [noteSaving, setNoteSaving] = useState(false)
  const [collectionFor, setCollectionFor] = useState<Post | null>(null)
  const [collectionManagerOpen, setCollectionManagerOpen] = useState(false)
  const [newCollectionTitle, setNewCollectionTitle] = useState('')
  const [collectionSaving, setCollectionSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const gameIframeRef = useRef<HTMLIFrameElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadPreviewUrlRef = useRef<string | null>(null)
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null)
  const notificationAudioRef = useRef<AudioContext | null>(null)
  const soundAlertsRef = useRef(soundAlertsEnabled)
  const uploadPreparationId = useRef(0)
  const mediaToRestore = useRef(posts.filter((post) => post.image?.startsWith('indexeddb:') || post.image?.startsWith('video:indexeddb:')))
  const [todayDate] = useState(() => new Date())
  const todayLabel = todayDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()

  const cloudReady = Boolean(supabase)
  const phonePushSupported = 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator
  const unreadNotificationCount = notifications.filter((item) => !item.readAt).length
  const profileAvatarUrl = profileAvatar?.email === sessionEmail ? profileAvatar.url : null
  const profileAvatarPath = profileAvatar?.email === sessionEmail ? profileAvatar.path : null
  const playNotificationChime = useCallback(() => {
    try {
      const context = notificationAudioRef.current ?? new AudioContext()
      notificationAudioRef.current = context
      if (context.state === 'suspended') {
        void context.resume().catch((error: unknown) => console.error('Could not resume the notification sound.', error))
      }
      const start = context.currentTime
      ;[740, 988].forEach((frequency, index) => {
        const oscillator = context.createOscillator()
        const volume = context.createGain()
        const noteStart = start + index * 0.13
        oscillator.type = 'sine'
        oscillator.frequency.setValueAtTime(frequency, noteStart)
        volume.gain.setValueAtTime(0.0001, noteStart)
        volume.gain.exponentialRampToValueAtTime(0.07, noteStart + 0.025)
        volume.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.12)
        oscillator.connect(volume)
        volume.connect(context.destination)
        oscillator.start(noteStart)
        oscillator.stop(noteStart + 0.13)
      })
    } catch (error) {
      console.error('Could not play the notification sound.', error)
    }
  }, [])
  const unlockNotificationAudio = useCallback(() => {
    if (!soundAlertsRef.current) return
    try {
      const context = notificationAudioRef.current ?? new AudioContext()
      notificationAudioRef.current = context
      if (context.state === 'suspended') {
        void context.resume().catch((error: unknown) => console.error('Could not resume the notification sound.', error))
      }
    } catch (error) {
      console.error('Could not initialize the notification sound.', error)
    }
  }, [])
  const toggleSoundAlerts = () => {
    const enabled = !soundAlertsEnabled
    soundAlertsRef.current = enabled
    localStorage.setItem('our-moments-sound-alerts', String(enabled))
    setSoundAlertsEnabled(enabled)
    if (enabled) playNotificationChime()
  }
  useEffect(() => {
    const unlock = () => {
      unlockNotificationAudio()
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [unlockNotificationAudio])
  useEffect(() => {
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light'
    localStorage.setItem('our-moments-theme', isDark ? 'dark' : 'light')
  }, [isDark])

  useEffect(() => {
    let active = true
    void fetch('/api/push/config', { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error(`Push configuration request failed (${response.status}).`)
      const config: unknown = await response.json()
      if (!config || typeof config !== 'object' || !('enabled' in config) || typeof config.enabled !== 'boolean'
        || !('publicKey' in config) || (config.publicKey !== null && typeof config.publicKey !== 'string')) {
        throw new Error('The server returned an invalid push configuration.')
      }
      if (active) setPhonePushConfig({ enabled: config.enabled, publicKey: config.publicKey })
    }).catch((error: unknown) => {
      console.error('Phone notifications are unavailable:', error)
      if (active) setPhonePushConfig({ enabled: false, publicKey: null })
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    if (!supabase || !sessionEmail) return () => { active = false }
    const email = sessionEmail
    void (async () => {
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) throw new Error(userError?.message ?? 'Please sign in again.')
      const { data: profile, error: profileError } = await supabase.from('profiles').select('avatar_path').eq('id', user.user.id).single()
      if (profileError) throw profileError
      if (!profile.avatar_path) {
        if (active) setProfileAvatar({ email, path: null, url: null })
        return
      }
      const { data: signed, error: photoError } = await supabase.storage.from('moments').createSignedUrl(profile.avatar_path, 86400)
      if (photoError) throw photoError
      if (active) setProfileAvatar({ email, path: profile.avatar_path, url: signed.signedUrl })
    })().catch((error: unknown) => {
      if (active) setNotice(`Couldn't load your profile photo: ${error instanceof Error ? error.message : 'Please try again.'}`)
    })
    return () => { active = false }
  }, [sessionEmail])

  useEffect(() => {
    if (!supabase) return
    let active = true
    let receivedAuthEvent = false
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      receivedAuthEvent = true
      setHasSession(Boolean(session?.user))
      setSessionEmail(session?.user.email ?? null)
      if (!session?.user) {
        setOnlineMembers([])
        setNotifications([])
        setNotificationsOpen(false)
        setNotificationsLoading(false)
      }
      setAuthLoading(false)
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true)
        setAuthOpen(true)
      }
    })
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || receivedAuthEvent) return
      if (error) {
        setNotice(`Couldn't check your session: ${error.message}`)
        setHasSession(false)
        setSessionEmail(null)
        return
      }
      setHasSession(Boolean(data.session?.user))
      setSessionEmail(data.session?.user.email ?? null)
    }).catch((error: unknown) => {
      if (!active || receivedAuthEvent) return
      setNotice(`Couldn't check your session: ${error instanceof Error ? error.message : 'Please try again.'}`)
      setHasSession(false)
      setSessionEmail(null)
    }).finally(() => {
      if (active) setAuthLoading(false)
    })
    return () => { active = false; subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    if (!hasSession || !supabase || !phonePushSupported || !phonePushConfig?.enabled) return
    let active = true
    void (async () => {
      if (Notification.permission !== 'granted') {
        setPhoneAlertsEnabled(false)
        return
      }
      const registration = await navigator.serviceWorker.getRegistration()
      const subscription = await registration?.pushManager.getSubscription()
      if (!subscription) {
        setPhoneAlertsEnabled(false)
        return
      }
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) throw new Error(userError?.message ?? 'Please sign in again.')
      const { data, error } = await supabase.from('push_subscriptions')
        .select('endpoint')
        .eq('user_id', userData.user.id)
        .eq('endpoint', subscription.endpoint)
        .maybeSingle()
      if (error) throw error
      if (active) setPhoneAlertsEnabled(Boolean(data))
    })().catch((error: unknown) => {
      if (active) setNotice(`Couldn't check phone alerts: ${error instanceof Error ? error.message : 'Please try again.'}`)
    })
    return () => { active = false }
  }, [hasSession, phonePushConfig?.enabled, phonePushSupported])

  useEffect(() => {
    const handleGameAuthRequest = async (event: MessageEvent<unknown>) => {
      const frameWindow = gameIframeRef.current?.contentWindow
      if (event.origin !== window.location.origin || !frameWindow || event.source !== frameWindow) return
      if (!event.data || typeof event.data !== 'object') return
      const request = event.data as { type?: unknown; requestId?: unknown }
      const game = request.type === 'dominion:auth-request' ? 'dominion' : request.type === 'actor:auth-request' ? 'actor' : request.type === 'image-game:auth-request' ? 'image-game' : null
      if (!game || typeof request.requestId !== 'string') return
      const responseType = `${game}:auth-response`

      if (!supabase) {
        frameWindow.postMessage({ type: responseType, requestId: request.requestId, error: 'Sign in to Our Moments to play online.' }, event.origin)
        return
      }
      try {
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        const accessToken = data.session?.access_token
        if (!accessToken) {
          frameWindow.postMessage({ type: responseType, requestId: request.requestId, error: 'Sign in to Our Moments to play online.' }, event.origin)
          return
        }
        frameWindow.postMessage({ type: responseType, requestId: request.requestId, accessToken }, event.origin)
      } catch {
        frameWindow.postMessage({ type: responseType, requestId: request.requestId, error: 'Your Our Moments session could not be checked. Please sign in again.' }, event.origin)
      }
    }
    window.addEventListener('message', handleGameAuthRequest)
    return () => window.removeEventListener('message', handleGameAuthRequest)
  }, [])

  useEffect(() => {
    if (!hasSession) return
    const params = new URLSearchParams(window.location.search)
    const inviteCode = params.get('dominionRoom')
    if (!inviteCode) return
    params.delete('dominionRoom')
    const remainingQuery = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${remainingQuery ? `?${remainingQuery}` : ''}${window.location.hash}`)
    if (!/^[A-HJKLMNPQRSTUVWXYZ23456789]{5}$/i.test(inviteCode)) {
      // oxlint-disable-next-line react/set-state-in-effect
      setNotice('رابط دعوة دومينيون غير صالح.')
      return
    }
    setDominionInviteCode(inviteCode.toUpperCase())
    setSelectedGameId('dominion')
    setGameOpen(true)
  }, [hasSession])

  useEffect(() => {
    if (!hasSession) return
    const params = new URLSearchParams(window.location.search)
    const inviteCode = params.get('actorRoom')
    if (!inviteCode) return
    params.delete('actorRoom')
    const remainingQuery = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${remainingQuery ? `?${remainingQuery}` : ''}${window.location.hash}`)
    if (!/^[a-z0-9]{5}$/i.test(inviteCode)) {
      // oxlint-disable-next-line react/set-state-in-effect
      setNotice('رمز دعوة «الممثل» غير صالح.')
      return
    }
    setActorInviteCode(inviteCode.toUpperCase())
    setSelectedGameId('actor')
    setGameOpen(true)
  }, [hasSession])

  useEffect(() => {
    if (!supabase || !hasSession) return
    const client = supabase

    let active = true
    let removeChannel: (() => void) | undefined
    let lastMemberSignature = ''
    let memberRequest = 0

    let presenceRetryTimer: number | undefined
    const startPresence = async (retryAttempt = 0) => {
      const { data: userData, error: userError } = await client.auth.getUser()
      if (!active) return
      if (userError || !userData.user) {
        console.error('Could not start online status:', userError)
        setNotice("Couldn't start online status. Please try again.")
        return
      }

      const channel = client.channel('online-members', {
        config: { private: true, presence: { key: userData.user.id } },
      })
      removeChannel = () => { void client.removeChannel(channel) }

      const refreshOnlineMembers = async () => {
        if (!active) return
        const memberIds = Object.keys(channel.presenceState())
          .filter((id) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))
          .sort()
        const signature = memberIds.join(',')
        if (signature === lastMemberSignature) return
        lastMemberSignature = signature
        const request = ++memberRequest
        if (memberIds.length === 0) {
          setOnlineMembers([])
          return
        }

        const { data, error } = await client.from('profiles').select('id,display_name').in('id', memberIds)
        if (!active || request !== memberRequest) return
        if (error) {
          console.error('Could not load online members:', error)
          onPresenceError("Couldn't load online members. Please try again.")
          return
        }
        setOnlineMembers((data ?? []).map((member) => ({
          id: member.id,
          name: member.display_name?.trim() || 'A friend',
        })).sort((a, b) => a.name.localeCompare(b.name)))
      }

      channel.on('presence', { event: 'sync' }, () => { void refreshOnlineMembers() })
      channel.subscribe((status, error) => {
        if (!active) return
        if (status === 'SUBSCRIBED') {
          void channel.track({ userId: userData.user.id }).then((trackResult) => {
            if (active && trackResult !== 'ok') {
              console.error('Could not share online status:', trackResult)
              onPresenceError("Couldn't share your online status. Please try again.")
            }
          })
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Online presence channel failed:', status, error)
          if (retryAttempt === 0) {
            presenceRetryTimer = window.setTimeout(() => {
              if (!active) return
              void client.removeChannel(channel)
              void startPresence(1).catch((retryError: unknown) => {
                if (!active) return
                console.error('Online presence retry failed:', retryError)
                onPresenceError("Couldn't start online status. Please try again.")
              })
            }, 5000)
          }
        }
      })
    }

    const onPresenceError = (message: string) => {
      if (active) setNotice(message)
    }

    void startPresence().catch((error: unknown) => {
      if (active) {
        console.error('Could not start online status:', error)
        onPresenceError("Couldn't start online status. Please try again.")
      }
    })

    return () => {
      active = false
      if (presenceRetryTimer !== undefined) window.clearTimeout(presenceRetryTimer)
      removeChannel?.()
    }
  }, [hasSession])

  useEffect(() => {
    if (!supabase || !hasSession) return

    const client = supabase
    let active = true
    let notificationChannel: ReturnType<typeof client.channel> | undefined
    let activityChannel: ReturnType<typeof client.channel> | undefined
    let notificationRetryTimer: number | undefined
    let activityRetryTimer: number | undefined

    const loadNotifications = async (recipientId: string) => {
      const { data, error } = await client.from('notifications')
        .select('id,actor_id,kind,post_id,comment_excerpt,created_at,read_at')
        .eq('recipient_id', recipientId)
        .order('created_at', { ascending: false })
        .limit(50)
      if (!active) return
      if (error) {
        console.error('Could not load notifications:', error)
        setNotice("Couldn't load your notifications. Please try again.")
        return
      }

      const actorIds = [...new Set(data.map((item) => item.actor_id))]
      const postIds = [...new Set(data.flatMap((item) => item.post_id ? [item.post_id] : []))]
      const [profilesResult, postsResult] = await Promise.all([
        actorIds.length ? client.from('profiles').select('id,display_name').in('id', actorIds) : Promise.resolve({ data: [], error: null }),
        postIds.length ? client.from('posts').select('id,caption').in('id', postIds) : Promise.resolve({ data: [], error: null }),
      ])
      if (!active) return
      if (profilesResult.error) {
        console.error('Could not load notification names:', profilesResult.error)
        setNotice("Couldn't load notification details. Please try again.")
        return
      }
      if (postsResult.error) {
        console.error('Could not load notification photos:', postsResult.error)
        setNotice("Couldn't load notification details. Please try again.")
        return
      }
      const actorNames = new Map(profilesResult.data.map((profile) => [profile.id, profile.display_name.trim() || 'A friend']))
      const captions = new Map(postsResult.data.map((post) => [post.id, post.caption.trim() || 'a photo']))
      setNotifications(data.map((item) => ({
        id: item.id,
        kind: item.kind,
        actorName: actorNames.get(item.actor_id) ?? 'A friend',
        postId: item.post_id,
        postCaption: item.post_id ? captions.get(item.post_id) ?? 'a photo' : null,
        commentExcerpt: item.comment_excerpt,
        createdAt: item.created_at,
        readAt: item.read_at,
      })))
    }

    const startNotifications = async () => {
      setNotificationsLoading(true)
      const { data: userData, error: userError } = await client.auth.getUser()
      if (!active) return
      if (userError || !userData.user) {
        console.error('Could not open notifications:', userError)
        setNotice("Couldn't open your notifications. Please try again.")
        setNotificationsLoading(false)
        return
      }
      const recipientId = userData.user.id
      const subscribeNotificationChannel = (retryAttempt = 0) => {
        const channel = client.channel(`notifications-${recipientId}`)
          .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${recipientId}`,
          }, () => { void loadNotifications(recipientId) })
        notificationChannel = channel
        channel.subscribe((status) => {
          if (!active || (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT')) return
          console.warn('Notifications channel failed:', status)
          if (retryAttempt === 0) {
            notificationRetryTimer = window.setTimeout(() => {
              if (!active) return
              void client.removeChannel(channel)
              subscribeNotificationChannel(1)
            }, 5000)
          }
        })
      }
      const subscribeActivityChannel = (retryAttempt = 0) => {
        const channel = client.channel(`push-events-${recipientId}`)
          .on('postgres_changes', {
          event: 'INSERT',
          schema: 'public',
          table: 'push_events',
          filter: `recipient_id=eq.${recipientId}`,
          }, (payload) => {
            const event = payload.new as { recipient_id?: unknown; kind?: unknown }
            if (active && event.recipient_id === recipientId && soundAlertsRef.current && document.visibilityState === 'visible') {
              playNotificationChime()
            }
          })
        activityChannel = channel
        channel.subscribe((status) => {
          if (!active || (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT')) return
          console.warn('Phone alert channel failed:', status)
          if (retryAttempt === 0) {
            activityRetryTimer = window.setTimeout(() => {
              if (!active) return
              void client.removeChannel(channel)
              subscribeActivityChannel(1)
            }, 5000)
          }
        })
      }
      subscribeNotificationChannel()
      subscribeActivityChannel()
      await loadNotifications(recipientId)
      if (active) setNotificationsLoading(false)
    }

    void startNotifications().catch((error: unknown) => {
      if (!active) return
      setNotificationsLoading(false)
      console.error('Could not open notifications:', error)
      setNotice("Couldn't open your notifications. Please try again.")
    })
    return () => {
      active = false
      if (notificationRetryTimer !== undefined) window.clearTimeout(notificationRetryTimer)
      if (activityRetryTimer !== undefined) window.clearTimeout(activityRetryTimer)
      if (notificationChannel) void client.removeChannel(notificationChannel)
      if (activityChannel) void client.removeChannel(activityChannel)
    }
  }, [hasSession, playNotificationChime])

  const loadCloudPosts = useCallback(async () => {
    if (!supabase || !sessionEmail) return
    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError || !userData.user) {
      setNotice(`Couldn't confirm your account: ${userError?.message ?? 'Please sign in again.'}`)
      return
    }
    const { data, error } = await supabase.from('posts').select('id, caption, created_at, taken_at, album, location, media_type, face_tags, user_id, likes(count), comments(count)').order('created_at', { ascending: false }).limit(250)
    if (error) {
      setNotice(`Couldn't load your shared moments: ${error.message}`)
      return
    }
    if (!data) return
    const { names: authorNames, error: namesError } = await loadProfileNames(data.map((row) => row.user_id))
    if (namesError) {
      setNotice(`Couldn't load member names: ${namesError.message}`)
      return
    }
    const authorAvatars = await loadProfileAvatars(data.map((row) => row.user_id), setNotice)
    const [likedResult, savedResult] = await Promise.all([
      supabase.from('likes').select('post_id').eq('user_id', userData.user.id),
      supabase.from('saved_posts').select('post_id').eq('user_id', userData.user.id),
    ])
    if (likedResult.error) { setNotice(`Couldn't load your reactions: ${likedResult.error.message}`); return }
    if (savedResult.error) { setNotice(`Couldn't load saved moments: ${savedResult.error.message}`); return }
    const likedIds = new Set(likedResult.data.map((item) => item.post_id))
    const savedIds = new Set(savedResult.data.map((item) => item.post_id))
    const [notesResult, collectionsResult] = await Promise.all([
      supabase.from('memory_notes').select('post_id,body').eq('user_id', userData.user.id),
      supabase.from('memory_collections').select('id,title').eq('owner_id', userData.user.id).order('created_at', { ascending: false }),
    ])
    let collectionItems: { collection_id: string; post_id: string }[] = []
    if (notesResult.error) {
      console.error('Could not load private memory notes:', notesResult.error)
      setNotice('Private notes are temporarily unavailable. Please try again.')
    }
    else setMemoryNotes(Object.fromEntries(notesResult.data.map((note) => [note.post_id, note.body])))
    if (collectionsResult.error) {
      console.error('Could not load private collections:', collectionsResult.error)
      setNotice('Private collections are temporarily unavailable. Please try again.')
      setMemoryCollections([])
    } else if (collectionsResult.data.length > 0) {
      const { data: itemData, error: itemError } = await supabase.from('memory_collection_items').select('collection_id,post_id').in('collection_id', collectionsResult.data.map((item) => item.id))
      if (itemError) setNotice(`Couldn't load private collection items: ${itemError.message}`)
      else collectionItems = itemData ?? []
      setMemoryCollections(collectionsResult.data.map((collection) => ({
        ...collection,
        postIds: collectionItems.filter((item) => item.collection_id === collection.id).map((item) => item.post_id),
      })))
    } else setMemoryCollections([])
    const mapped: Post[] = await Promise.all(data.map(async (row) => {
      const { data: photo, error: photoError } = await supabase!.storage.from('moments').createSignedUrl(`${row.user_id}/${row.id}`, 3600)
      if (photoError) setNotice(`Couldn't open a shared photo: ${photoError.message}`)
      const authorName = authorNames.get(row.user_id) || (row.user_id === userData.user.id ? 'You' : 'A friend')
      return {
        id: row.id, title: row.caption || 'A moment worth keeping',
        date: new Date(row.taken_at || row.created_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }),
        createdAt: row.created_at, memoryDate: row.taken_at || row.created_at,
        author: authorName, avatar: authorName.slice(0, 1).toUpperCase(), authorAvatarUrl: authorAvatars.get(row.user_id), album: row.album || 'All moments',
        location: row.location || undefined, image: row.media_type === 'video' && photo?.signedUrl ? `video:${photo.signedUrl}` : photo?.signedUrl,
        people: normalizePeople(row.face_tags),
        likes: row.likes?.[0]?.count ?? 0, liked: likedIds.has(row.id), saved: savedIds.has(row.id), comments: row.comments?.[0]?.count ?? 0,
      }
    }))
    setPosts(mapped)
  }, [sessionEmail, setNotice])

  // Hydrate the private feed after the auth session is available.
  useEffect(() => {
    if (!sessionEmail) return
    // oxlint-disable-next-line react/set-state-in-effect
    setPostsLoading(true)
    void loadCloudPosts().finally(() => setPostsLoading(false))
  }, [loadCloudPosts, sessionEmail])

  useEffect(() => {
    let mounted = true
    Promise.all(mediaToRestore.current.map(async (post) => {
      const blob = await getMedia(post.id)
      return blob ? { id: post.id, url: `${post.image?.startsWith('video:') ? 'video:' : ''}${URL.createObjectURL(blob)}` } : null
    })).then((resolved) => {
      if (!mounted) {
        resolved.forEach((item) => item && URL.revokeObjectURL(item.url.replace(/^video:/, '')))
        return
      }
      if (resolved.some((item) => item === null)) setNotice('Some local media could not be restored. The original files may have been removed from this device.')
      const imageMap = new Map(resolved.filter((item): item is { id: string; url: string } => item !== null).map((item) => [item.id, item.url]))
      setPosts((current) => current.map((post) => imageMap.has(post.id) ? { ...post, image: imageMap.get(post.id) } : post))
    }).catch((error: unknown) => {
      if (mounted) setNotice(`Couldn't restore local uploads: ${error instanceof Error ? error.message : 'Local storage is unavailable.'}`)
    })
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (cloudReady) return
    localStorage.setItem('our-moments-posts', JSON.stringify(posts.filter((post) => post.image?.startsWith('blob:') || post.image?.startsWith('video:blob:') || post.image?.startsWith('indexeddb:') || post.image?.startsWith('video:indexeddb:')).map((post) => ({ ...post, image: post.image?.startsWith('video:') ? 'video:indexeddb:' : 'indexeddb:' }))))
  }, [posts, cloudReady])

  useEffect(() => {
    if (cloudReady) return
    localStorage.setItem('our-moments-memory-notes', JSON.stringify(memoryNotes))
    localStorage.setItem('our-moments-memory-collections', JSON.stringify(memoryCollections))
  }, [cloudReady, memoryCollections, memoryNotes])

  useEffect(() => {
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleSearchShortcut)
    return () => window.removeEventListener('keydown', handleSearchShortcut)
  }, [])

  const visiblePosts = useMemo(() => posts.filter((post) => {
    const memoryDate = post.memoryDate ?? post.createdAt
    const parsedDate = memoryDate ? new Date(memoryDate) : null
    const matchesText = `${post.title} ${post.album} ${post.author} ${post.location ?? ''} ${memoryNotes[post.id] ?? ''} ${memoryDate ?? ''}`.toLowerCase().includes(query.toLowerCase())
    const matchesAlbum = selectedAlbum === 'All moments' || post.album === selectedAlbum
    const matchesView = activeView !== 'My Gallery' || post.author === 'You'
    const matchesExplore = activeView !== 'Explore' || post.author !== 'You'
    const matchesYear = activeView !== 'Memories' || selectedMemoryYear === 'all' || (parsedDate?.getFullYear().toString() === selectedMemoryYear)
    const matchesMonth = activeView !== 'Memories' || selectedMemoryMonth === 'all' || (parsedDate && (parsedDate.getMonth() + 1).toString() === selectedMemoryMonth)
    const matchesCollection = activeView !== 'Memories' || selectedMemoryCollection === 'all' || Boolean(memoryCollections.find((collection) => collection.id === selectedMemoryCollection)?.postIds.includes(post.id))
    const matchesSaved = activeView !== 'Memories' || !savedMemoriesOnly || post.saved
    return matchesText && matchesAlbum && matchesView && matchesExplore && matchesYear && matchesMonth && matchesCollection && matchesSaved
  }), [activeView, memoryCollections, memoryNotes, posts, query, savedMemoriesOnly, selectedAlbum, selectedMemoryCollection, selectedMemoryMonth, selectedMemoryYear])

  const storyFriends = useMemo(() => {
    const friendsByName = new Map<string, Post>()
    for (const post of posts) {
      if (post.author !== 'You' && !friendsByName.has(post.author)) friendsByName.set(post.author, post)
    }
    return [...friendsByName.values()].slice(0, 5)
  }, [posts])

  const recentUserMoments = useMemo(() => posts.filter((post) => post.author === 'You')
    .sort((a, b) => new Date(b.createdAt ?? b.memoryDate ?? 0).getTime() - new Date(a.createdAt ?? a.memoryDate ?? 0).getTime())
    .slice(0, 3), [posts])

  const albumNames = useMemo(() => [...new Set(posts.map((post) => post.album).filter(Boolean))].sort(), [posts])

  const memoryYears = useMemo(() => [...new Set(posts.flatMap((post) => {
    const value = post.memoryDate ?? post.createdAt
    if (!value) return []
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? [] : [date.getFullYear()]
  }))].sort((a, b) => b - a), [posts])

  const onThisDayPosts = useMemo(() => {
    return posts.filter((post) => {
      const value = post.memoryDate ?? post.createdAt
      if (!value) return false
      const date = new Date(value)
      return !Number.isNaN(date.getTime()) && date.getFullYear() < todayDate.getFullYear()
        && date.getMonth() === todayDate.getMonth() && date.getDate() === todayDate.getDate()
    }).sort((a, b) => new Date(b.memoryDate ?? b.createdAt ?? 0).getTime() - new Date(a.memoryDate ?? a.createdAt ?? 0).getTime())
  }, [posts, todayDate])

  const recentMemory = useMemo(() => {
    const year = todayDate.getFullYear()
    return posts.filter((post) => {
      const value = post.createdAt
      return Boolean(value && !Number.isNaN(new Date(value).getTime()) && new Date(value).getFullYear() === year && post.image && !isLocalMediaPending(post.image))
    }).sort((a, b) => new Date(b.createdAt ?? b.memoryDate ?? 0).getTime() - new Date(a.createdAt ?? a.memoryDate ?? 0).getTime())[0]
  }, [posts, todayDate])

  const openViewer = (post: Post, sequence = visiblePosts) => {
    setViewerPosts(sequence.length > 0 ? sequence : [post])
    setViewer(post)
  }

  const surpriseMe = () => {
    const photoMemories = posts.filter((post) => Boolean(post.image && !isLocalMediaPending(post.image)))
    if (photoMemories.length === 0) {
      setNotice('Add a photo or video to your gallery first, and Surprise Me will pick one.')
      return
    }
    const selected = photoMemories[Math.floor(Math.random() * photoMemories.length)]
    if (selected) openViewer(selected, photoMemories)
  }

  const toggleLike = async (post: Post) => {
    if (supabase && sessionEmail) {
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) { setNotice(`Please sign in again to react: ${userError?.message ?? 'Your session has ended.'}`); setAuthOpen(true); return }
      const next = !post.liked
      const result = next
        ? await supabase.from('likes').insert({ post_id: post.id, user_id: user.user.id })
        : await supabase.from('likes').delete().eq('post_id', post.id).eq('user_id', user.user.id)
      if (result.error) { setNotice(`Couldn't update your reaction: ${result.error.message}`); return }
    }
    setPosts((current) => current.map((item) => item.id === post.id ? { ...item, liked: !item.liked, likes: item.likes + (item.liked ? -1 : 1) } : item))
  }

  const savePost = async (post: Post) => {
    if (supabase) {
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) { setNotice(`Please sign in again to save moments: ${userError?.message ?? 'Your session has ended.'}`); setAuthOpen(true); return }
      const result = post.saved
        ? await supabase.from('saved_posts').delete().eq('post_id', post.id).eq('user_id', user.user.id)
        : await supabase.from('saved_posts').insert({ post_id: post.id, user_id: user.user.id })
      if (result.error) { setNotice(`Couldn't update saved moments: ${result.error.message}`); return }
    }
    setPosts((current) => current.map((item) => item.id === post.id ? { ...item, saved: !item.saved } : item))
  }

  const openMemoryNote = (post: Post) => {
    setNoteFor(post)
    setNoteDraft(memoryNotes[post.id] ?? '')
  }

  const saveMemoryNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!noteFor) return
    const body = noteDraft.trim()
    if (!body) { setNotice('Write a note before saving it.'); return }
    if (body.length > 1000) { setNotice('Keep your private note under 1,000 characters.'); return }
    setNoteSaving(true)
    try {
      if (supabase) {
        if (!sessionEmail) { setAuthOpen(true); return }
        const { data: user, error: userError } = await supabase.auth.getUser()
        if (userError || !user.user) { setNotice(`Please sign in again to save your private note: ${userError?.message ?? 'Your session has ended.'}`); setAuthOpen(true); return }
        const { error } = await supabase.from('memory_notes').upsert(
          { user_id: user.user.id, post_id: noteFor.id, body, updated_at: new Date().toISOString() },
          { onConflict: 'user_id,post_id' },
        )
        if (error) {
          console.error('Could not save private memory note:', error)
          setNotice("Couldn't save your private note. Please try again.")
          return
        }
      }
      setMemoryNotes((current) => ({ ...current, [noteFor.id]: body }))
      setNoteFor(null)
      setNotice('Your private memory note is saved.')
    } catch (error) {
      setNotice(`Couldn't save your private note: ${error instanceof Error ? error.message : 'Please try again.'}`)
    } finally {
      setNoteSaving(false)
    }
  }

  const deleteMemoryNote = async () => {
    if (!noteFor || !memoryNotes[noteFor.id]) { setNoteFor(null); return }
    if (supabase) {
      if (!sessionEmail) { setAuthOpen(true); return }
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) { setNotice(`Please sign in again to remove your private note: ${userError?.message ?? 'Your session has ended.'}`); setAuthOpen(true); return }
      const { error } = await supabase.from('memory_notes').delete().eq('user_id', user.user.id).eq('post_id', noteFor.id)
      if (error) { setNotice(`Couldn't remove your private note: ${error.message}`); return }
    }
    setMemoryNotes((current) => {
      const next = { ...current }
      delete next[noteFor.id]
      return next
    })
    setNoteFor(null)
    setNotice('Your private note was removed.')
  }

  const createMemoryCollection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (collectionSaving) return
    const title = newCollectionTitle.trim()
    if (!title || title.length > 60) { setNotice('Name your collection using 1 to 60 characters.'); return }
    setCollectionSaving(true)
    try {
      if (supabase) {
        if (!sessionEmail) { setAuthOpen(true); return }
        const { data: user, error: userError } = await supabase.auth.getUser()
        if (userError || !user.user) throw new Error(userError?.message ?? 'Please sign in again.')
        const { data, error } = await supabase.from('memory_collections').insert({ owner_id: user.user.id, title }).select('id,title').single()
        if (error) throw error
        setMemoryCollections((current) => [{ ...data, postIds: [] }, ...current])
      } else {
        setMemoryCollections((current) => [{ id: crypto.randomUUID(), title, postIds: [] }, ...current])
      }
      setNewCollectionTitle('')
      setNotice('Your private collection is ready.')
    } catch (error) {
      console.error('Could not create private collection:', error)
      setNotice("Couldn't create your collection. Please try again.")
    } finally {
      setCollectionSaving(false)
    }
  }

  const toggleCollectionItem = async (post: Post, collection: MemoryCollection) => {
    const isInCollection = collection.postIds.includes(post.id)
    if (supabase) {
      if (!sessionEmail) { setAuthOpen(true); return }
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) { setNotice(`Please sign in again to update your collection: ${userError?.message ?? 'Your session has ended.'}`); setAuthOpen(true); return }
      const result = isInCollection
        ? await supabase.from('memory_collection_items').delete().eq('collection_id', collection.id).eq('post_id', post.id)
        : await supabase.from('memory_collection_items').insert({ collection_id: collection.id, post_id: post.id })
      if (result.error) { setNotice(`Couldn't update your private collection: ${result.error.message}`); return }
    }
    setMemoryCollections((current) => current.map((item) => item.id === collection.id
      ? { ...item, postIds: isInCollection ? item.postIds.filter((id) => id !== post.id) : [...item.postIds, post.id] }
      : item))
    setNotice(isInCollection ? 'Memory removed from your collection.' : 'Memory added to your private collection.')
  }

  const handleUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (uploading) return
    const form = event.currentTarget
    const data = new FormData(form)
    const sourceFile = data.get('photo')
    if (!(sourceFile instanceof File) || sourceFile.size === 0) { setNotice('Choose a photo or video before sharing.'); return }
    if (preparingUpload || !preparedUploadFile) { setNotice('Wait for your photo to finish preparing, then try again.'); return }
    const file = preparedUploadFile
    if (sourceFile.size > 50 * 1024 * 1024 || file.size > 50 * 1024 * 1024) { setNotice('Choose a file smaller than 50 MB.'); return }
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime'].includes(file.type)) {
      setNotice('Choose a HEIC, JPEG, PNG, WebP, GIF, MP4, or QuickTime video.')
      return
    }
    const takenAtValue = String(data.get('taken_at') || '')
    const memoryDate = takenAtValue ? new Date(`${takenAtValue}T12:00:00`).toISOString() : new Date().toISOString()
    const id = crypto.randomUUID()
    setUploading(true)
    setUploadProgress(null)
    uploadXhrRef.current = null
    let uploadedPath: string | null = null
    try {
      let imageUrl: string
      if (supabase && sessionEmail) {
        const { data: userData, error: userError } = await supabase.auth.getUser()
        if (userError || !userData.user) throw new Error(userError?.message ?? 'Please sign in again to upload.')
        uploadedPath = `${userData.user.id}/${id}`
        const { data: signedUpload, error: signedUploadError } = await supabase.storage.from('moments').createSignedUploadUrl(uploadedPath)
        if (signedUploadError || !signedUpload) throw signedUploadError ?? new Error('Could not prepare a secure upload.')
        setUploadProgress(0)
        await uploadFileWithProgress(signedUpload.signedUrl, file, setUploadProgress, (request) => { uploadXhrRef.current = request })
        setUploadProgress(null)
        const { data: signed, error: signedUrlError } = await supabase.storage.from('moments').createSignedUrl(uploadedPath, 3600)
        if (signedUrlError || !signed?.signedUrl) throw signedUrlError ?? new Error('Could not prepare a photo preview.')
        imageUrl = file.type.startsWith('video/') ? `video:${signed.signedUrl}` : signed.signedUrl
        const { error: insertError } = await supabase.from('posts').insert({
          id, user_id: userData.user.id, caption: String(data.get('caption') || ''),
          album: String(data.get('album') || 'All moments'), location: String(data.get('location') || ''),
          media_type: file.type.startsWith('video/') ? 'video' : 'image',
          taken_at: memoryDate,
          face_tags: faceTags,
        })
        if (insertError) throw insertError
        uploadedPath = null
      } else {
        if (cloudReady) {
          setAuthOpen(true)
          throw new Error('Sign in before uploading to your private cloud.')
        }
        await saveMedia(id, file)
        imageUrl = `${file.type.startsWith('video/') ? 'video:' : ''}${URL.createObjectURL(file)}`
      }
      const newPost: Post = {
        id, title: String(data.get('caption') || 'A moment worth keeping'),
        date: new Date(memoryDate).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }), author: 'You', avatar: 'Y',
        createdAt: new Date().toISOString(),
        memoryDate,
        album: String(data.get('album') || 'Little escapes'),
        location: String(data.get('location') || '') || undefined,
        people: faceTags,
        image: imageUrl, likes: 0, liked: false, saved: false, comments: 0,
      }
      setPosts((current) => [newPost, ...current])
      setSelectedAlbum('All moments')
      setActiveView('My Gallery')
      closeUpload()
      form.reset()
      setNotice('Your moment is in the gallery.')
    } catch (error) {
      if (uploadedPath && supabase) {
        try {
          const { error: cleanupError } = await supabase.storage.from('moments').remove([uploadedPath])
          if (cleanupError) console.error('Could not remove incomplete moment upload:', cleanupError)
        } catch (cleanupError) {
          console.error('Could not remove incomplete moment upload:', cleanupError)
        }
      }
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.error('Moment upload failed:', error)
      setNotice("Couldn't share your moment. Please try again.")
    } finally {
      uploadXhrRef.current = null
      setUploadProgress(null)
      setUploading(false)
    }
  }
  const cancelUpload = () => uploadXhrRef.current?.abort()

  const enablePhoneAlerts = async () => {
    if (!supabase || !hasSession) {
      setNotice('Sign in before enabling phone alerts.')
      return
    }
    if (!phonePushSupported) {
      setNotice('This browser does not support phone notifications. On iPhone, install the app to your Home Screen first.')
      return
    }
    if (!phonePushConfig?.enabled || !phonePushConfig.publicKey) {
      setNotice('Phone alerts are not configured on the server yet.')
      return
    }

    setPhoneAlertsBusy(true)
    try {
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()
      if (permission !== 'granted') {
        setNotice('Allow notifications in your browser settings to receive phone alerts.')
        return
      }

      const registration = await navigator.serviceWorker.register('/sw.js')
      let subscription = await registration.pushManager.getSubscription()
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidPublicKey(phonePushConfig.publicKey),
        })
      }
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) throw new Error(userError?.message ?? 'Please sign in again.')
      const { error } = await supabase.from('push_subscriptions').upsert({
        endpoint: subscription.endpoint,
        user_id: userData.user.id,
        subscription: subscription.toJSON(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'endpoint' })
      if (error) throw error
      setPhoneAlertsEnabled(true)
      setNotice('Phone alerts are enabled on this device.')
    } catch (error) {
      setNotice(`Couldn't enable phone alerts: ${error instanceof Error ? error.message : 'Please try again.'}`)
    } finally {
      setPhoneAlertsBusy(false)
    }
  }

  const disablePhoneAlerts = async (showNotice = true) => {
    if (!supabase || !phonePushSupported) return true
    setPhoneAlertsBusy(true)
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      const subscription = await registration?.pushManager.getSubscription()
      if (!subscription) {
        setPhoneAlertsEnabled(false)
        return true
      }
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) throw new Error(userError?.message ?? 'Please sign in again.')
      const { error } = await supabase.from('push_subscriptions')
        .delete()
        .eq('user_id', userData.user.id)
        .eq('endpoint', subscription.endpoint)
      if (error) throw error
      await subscription.unsubscribe()
      setPhoneAlertsEnabled(false)
      if (showNotice) setNotice('Phone alerts are disabled on this device.')
      return true
    } catch (error) {
      if (showNotice) setNotice(`Couldn't disable phone alerts: ${error instanceof Error ? error.message : 'Please try again.'}`)
      return false
    } finally {
      setPhoneAlertsBusy(false)
    }
  }

  const signOut = async () => {
    if (!supabase) return
    if (phoneAlertsEnabled && !await disablePhoneAlerts(false)) {
      setNotice('Could not remove phone alerts before signing out. Please try again.')
      return
    }
    const { error } = await supabase.auth.signOut()
    if (error) setNotice(`Couldn't sign out: ${error.message}`)
    else setNotice('You are signed out.')
  }

  const selectView = (view: View) => { setActiveView(view); setSelectedAlbum('All moments'); setMenuOpen(false) }
  const markAllNotificationsAsRead = async () => {
    if (!supabase || markingAllNotifications || unreadNotificationCount === 0) return
    setMarkingAllNotifications(true)
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) throw userError ?? new Error('No signed-in user.')
      const readAt = new Date().toISOString()
      const { error } = await supabase.from('notifications').update({ read_at: readAt })
        .eq('recipient_id', userData.user.id).is('read_at', null)
      if (error) throw error
      setNotifications((current) => current.map((item) => item.readAt ? item : { ...item, readAt }))
    } catch (error) {
      console.error('Could not mark all notifications as read:', error)
      setNotice("Couldn't mark all notifications as read. Please try again.")
    } finally {
      setMarkingAllNotifications(false)
    }
  }
  const openNotification = async (item: NotificationItem) => {
    if (!supabase) return
    if (!item.readAt) {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        console.error('Could not confirm notification recipient:', userError)
        setNotice("Couldn't open this notification. Please try again.")
        return
      }
      const readAt = new Date().toISOString()
      const { error } = await supabase.from('notifications').update({ read_at: readAt })
        .eq('id', item.id).eq('recipient_id', userData.user.id)
      if (error) {
        console.error('Could not mark notification as read:', error)
        setNotice("Couldn't open this notification. Please try again.")
        return
      }
      setNotifications((current) => current.map((notification) => notification.id === item.id ? { ...notification, readAt } : notification))
    }

    setNotificationsOpen(false)
    if (item.kind === 'friend_request') {
      selectView('Friends')
      return
    }
    const post = posts.find((candidate) => candidate.id === item.postId)
    if (!post) {
      selectView('My Gallery')
      setNotice('That photo is no longer available.')
      return
    }
    selectView('My Gallery')
    if (item.kind === 'comment') setCommentsFor(post)
    else openViewer(post, [post])
  }
  const updateUploadFile = (file: File | null) => {
    const requestId = ++uploadPreparationId.current
    if (uploadPreviewUrlRef.current) URL.revokeObjectURL(uploadPreviewUrlRef.current)
    const previewUrl = file ? URL.createObjectURL(file) : null
    uploadPreviewUrlRef.current = previewUrl
    setUploadPreviewUrl(previewUrl)
    setSelectedUploadFile(file)
    setPreparedUploadFile(null)
    setPreparingUpload(Boolean(file))
    setFaceTags([])
    setUploadMemoryDate(file ? localDateValue(new Date(file.lastModified)) : localDateValue(new Date()))
    if (!file) return
    void toBrowserCompatibleImage(file).then((prepared) => {
      if (requestId !== uploadPreparationId.current) return
      setPreparedUploadFile(prepared)
      if (uploadPreviewUrlRef.current) URL.revokeObjectURL(uploadPreviewUrlRef.current)
      const preparedPreviewUrl = URL.createObjectURL(prepared)
      uploadPreviewUrlRef.current = preparedPreviewUrl
      setUploadPreviewUrl(preparedPreviewUrl)
      setPreparingUpload(false)
    }).catch((error: unknown) => {
      if (requestId !== uploadPreparationId.current) return
      setPreparingUpload(false)
      console.error('Could not prepare selected photo:', error)
      setNotice("Couldn't prepare this photo. Try a JPEG, PNG, or another supported format.")
    })
  }
  const openUpload = () => { updateUploadFile(null); setUploadOpen(true) }
  const closeUpload = () => { setUploadOpen(false); updateUploadFile(null) }
  useEffect(() => () => {
    if (uploadPreviewUrlRef.current) URL.revokeObjectURL(uploadPreviewUrlRef.current)
  }, [])
  const inviteFriend = async () => {
    if (!supabase) {
      console.error('Secure invitations are unavailable because cloud services are not configured.')
      setNotice('Invitations are unavailable right now. Please try again later.')
      return
    }
    if (!sessionEmail) { setAuthOpen(true); return }
    const { data: code, error } = await supabase.rpc('create_invitation')
    if (error) { setNotice(`Couldn't create an invitation: ${error.message}`); return }
    if (typeof code !== 'string' || !code) { setNotice('The server returned an invalid invitation code.'); return }
    try {
      await navigator.clipboard.writeText(code)
      setNotice(`Invitation code copied: ${code}`)
    } catch {
      setNotice(`Share this one-time invitation code: ${code}`)
    }
  }
  const closeAuthGate = () => { setAuthOpen(false); setPasswordRecovery(false) }

  if (authLoading) return <MotionConfig reducedMotion="user"><AuthAccessScreen loading /></MotionConfig>
  if (!cloudReady) return <MotionConfig reducedMotion="user"><AuthAccessScreen loading={false} /></MotionConfig>
  if (!hasSession || passwordRecovery) return <>
    <MotionConfig reducedMotion="user">
      <AuthModal key={passwordRecovery ? 'password-update' : 'sign-in'} initialMode={passwordRecovery ? 'update' : 'signin'} onClose={closeAuthGate} onNotice={setNotice} required />
      <AnimatePresence>{notice && <motion.div className="toast auth-gate-toast" role="status" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}><Check size={16} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15} /></button></motion.div>}</AnimatePresence>
    </MotionConfig>
  </>

  return (
    <MotionConfig reducedMotion="user">
    <div className="app-shell">
      <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
        <button className="brand" onClick={() => selectView('Home')} aria-label="Our Moments home">
          <span className="brand-mark"><span /><span /><span /></span>
          <span className="brand-copy"><b>our moments</b><small>together, remembered</small></span>
        </button>
        <div className="side-label">YOUR SPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {views.map(({ name, icon: Icon }) => (
            <button key={name} className={`nav-item ${activeView === name ? 'active' : ''}`} onClick={() => selectView(name)}>
              <Icon size={18} strokeWidth={1.8} /><span>{name}</span>{name === 'Messages' && <i className="nav-dot" />}
            </button>
          ))}
        </nav>
        <div className="side-label games-side-label">PLAY TOGETHER</div>
        <nav className="side-nav games-nav" aria-label="Games">
          <button className={`nav-item ${activeView === 'Games' ? 'active' : ''}`} onClick={() => selectView('Games')}>
            <Gamepad2 size={18} strokeWidth={1.8} /><span>Games</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="invite-card">
            <span className="invite-spark"><Sparkles size={16} /></span>
            <strong>Make more memories</strong>
            <p>Your favorite people make this place.</p>
            <button onClick={() => void inviteFriend()}>Invite a friend <ArrowRight size={14} /></button>
          </div>
          <button className="nav-item" onClick={() => selectView('Profile')}><UserRound size={18} /><span>My profile</span></button>
          <button className="nav-item" onClick={() => selectView('Settings')}><Settings size={18} /><span>Settings</span></button>
          <div className="sidebar-user">
            <div className="avatar avatar-user">{profileAvatarUrl ? <img src={profileAvatarUrl} alt="" /> : sessionEmail?.slice(0, 1).toUpperCase() || 'Y'}</div>
            <div className="user-copy"><b>{sessionEmail ? sessionEmail.split('@')[0] : 'Your little corner'}</b><small>{cloudReady ? (sessionEmail ? 'Private member' : 'Sign in to sync') : 'Private preview'}</small></div>
            {cloudReady && sessionEmail
              ? <button className="sidebar-signout" type="button" onClick={() => void signOut()} aria-label="Sign out"><LogOut size={15} /><span>Sign out</span></button>
              : <button className="icon-btn tiny" type="button" onClick={() => setAuthOpen(true)} aria-label="Sign in"><ChevronDown size={16} /></button>}
          </div>
        </div>
      </aside>

      <ChatCallCenter onNotice={setNotice} onAvailabilityChange={setChatCallsDatabaseReady} />
      <main className="main-content">
        <header className="topbar">
          <button className="icon-btn mobile-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu"><Menu size={20} /></button>
          <div className="breadcrumb"><span>YOUR SPACE</span><ChevronRight size={13} /><b>{activeView.toUpperCase()}</b></div>
          <div className="top-actions">
            <label className="search-field"><Search size={16} /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a memory..." aria-label="Search memories" /><kbd>Ctrl K</kbd></label>
            <button className="icon-btn theme-toggle" onClick={() => setIsDark(!isDark)} aria-label={`Switch to ${isDark ? 'light' : 'dark'} mode`}>{isDark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <div className="notification-menu">
              <button className="icon-btn notification-btn" aria-label={`Notifications${unreadNotificationCount ? `, ${unreadNotificationCount} unread` : ''}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}>
                <Bell size={18} />
                {unreadNotificationCount > 0 && <span className="notification-count">{unreadNotificationCount}</span>}
              </button>
              {notificationsOpen && <section className="notification-panel" aria-label="Notifications">
                <header><div><b>Notifications</b><small>Your latest activity</small></div><button className="icon-btn tiny" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications"><X size={15} /></button></header>
                {unreadNotificationCount > 0 && <div className="notification-mark-read-row"><button type="button" className="text-link notification-mark-read" onClick={() => void markAllNotificationsAsRead()} disabled={markingAllNotifications}>{markingAllNotifications ? 'Marking…' : 'Mark all as read'}</button></div>}
                <div className="notification-preferences">
                  <button type="button" className={soundAlertsEnabled ? 'enabled' : ''} onClick={toggleSoundAlerts} aria-pressed={soundAlertsEnabled}>
                    {soundAlertsEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    {soundAlertsEnabled ? 'Sound on' : 'Sound off'}
                  </button>
                  <button type="button" className={phoneAlertsEnabled ? 'enabled' : ''} onClick={() => void (phoneAlertsEnabled ? disablePhoneAlerts() : enablePhoneAlerts())} disabled={phoneAlertsBusy || (!phoneAlertsEnabled && (!phonePushSupported || !phonePushConfig?.enabled))} aria-pressed={phoneAlertsEnabled}>
                    <BellRing size={14} />
                    {phoneAlertsBusy ? 'Updating…' : phoneAlertsEnabled ? 'Phone alerts on' : 'Enable phone alerts'}
                  </button>
                </div>
                {phonePushConfig && !phonePushConfig.enabled && <p className="notification-help">Phone alerts aren't available right now.</p>}
                {phonePushSupported && Notification.permission === 'denied' && <p className="notification-help">Notifications are blocked by your browser. Allow them in browser settings to enable phone alerts.</p>}
                {!phonePushSupported && <p className="notification-help">Background alerts require a supported browser. On iPhone, install Our Moments to your Home Screen.</p>}
                <div className="notification-list">
                  {notificationsLoading ? <div className="notification-skeletons" role="status" aria-label="Loading notifications">{Array.from({ length: 4 }, (_, index) => <div className="skeleton-notification" key={index} aria-hidden="true"><span className="skeleton-pulse skeleton-avatar" /><span className="skeleton-notification-copy"><i className="skeleton-pulse skeleton-line" /><i className="skeleton-pulse skeleton-line short" /><i className="skeleton-pulse skeleton-line tiny" /></span></div>)}</div> : notifications.length === 0 ? <p className="notification-empty">You're all caught up</p> : notifications.map((item) => <button key={item.id} className={`notification-item ${item.readAt ? '' : 'unread'}`} onClick={() => void openNotification(item)}>
                    <span className="notification-avatar">{item.actorName.slice(0, 1).toUpperCase()}</span>
                    <span className="notification-copy">
                      <b>{item.actorName}{item.kind === 'friend_request' ? ' sent you a friend request' : item.kind === 'like' ? ' liked your photo' : ' commented on your photo'}</b>
                      {item.kind !== 'friend_request' && <small>{item.postCaption}</small>}
                      {item.kind === 'comment' && item.commentExcerpt && <small className="notification-excerpt">“{item.commentExcerpt}”</small>}
                      <time dateTime={item.createdAt} title={formatNotificationTime(item.createdAt).fullDate}>{formatNotificationTime(item.createdAt).label}</time>
                    </span>
                    {!item.readAt && <i aria-label="Unread" />}
                  </button>)}
                </div>
              </section>}
            </div>
            <button className="top-avatar" onClick={() => selectView('Profile')} aria-label="Open profile">{profileAvatarUrl ? <img src={profileAvatarUrl} alt="" /> : sessionEmail?.slice(0, 1).toUpperCase() || 'Y'}</button>
          </div>
        </header>

        <div className="page-wrap">
          {cloudReady && <div className={`connection-banner ${sessionEmail ? 'connected' : ''}`}>
            <Shield size={15} />
            {sessionEmail ? <>Private cloud connected</> : <>Cloud is set up · <button onClick={() => setAuthOpen(true)}>Sign in</button> to access your private memories.</>}
          </div>}
          {!cloudReady && <div className="preview-banner"><Sparkles size={14} /> Private preview · your uploads stay on this device <button onClick={() => setAuthOpen(true)}>Connect your private space</button></div>}
          {hasSession && onlineMembers.length > 0 && <div className="online-members-strip" role="status" aria-label="Members online">
            <span className="online-members-label"><span className="online-dot" aria-hidden="true" /> Here now</span>
            {onlineMembers.map((member) => <span className="online-member" key={member.id}><span className="online-dot" aria-hidden="true" />{member.name}</span>)}
          </div>}

          {activeView === 'Home' && <section className="welcome-row">
            <div><p className="eyebrow"><span className="eyebrow-dot" />{todayLabel}</p><h1>A little more <em>together.</em></h1><p className="welcome-sub">Good memories look even better when they’re shared.</p></div>
            <div className="welcome-actions"><motion.button className="secondary-btn surprise-btn" whileTap={{ scale: .97 }} onClick={surpriseMe}><Shuffle size={15} /> Surprise me</motion.button><motion.button className="primary-btn create-btn" whileTap={{ scale: .97 }} onClick={openUpload}><Plus size={17} /> Add a moment</motion.button></div>
          </section>}

          {activeView === 'Home' && <section className="hero-card">
            <div className="hero-text">
              <div className="hero-kicker"><Sparkles size={13} /> A SPACE FOR YOUR PEOPLE</div>
              <h2>All the little things<br />you’ll want to <i>remember.</i></h2>
              <p>One private place for the people and moments that feel like home.</p>
              <button className="hero-link" onClick={() => selectView('Memories')}>Take a look around <ArrowRight size={15} /></button>
            </div>
            <div className="hero-art">
              <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
              {postsLoading
                ? <div className="hero-latest-moments hero-latest-skeletons" role="status" aria-label="Loading your latest moments">{Array.from({ length: 3 }, (_, index) => <span className="skeleton-pulse hero-latest-skeleton" key={index} aria-hidden="true" />)}</div>
                : recentUserMoments.length > 0
                ? <div className="hero-latest-moments">{recentUserMoments.map((post) => <button key={post.id} className="hero-latest-item" onClick={() => openViewer(post, recentUserMoments)}>
                  <span className="hero-latest-image">{post.image && !isLocalMediaPending(post.image) ? (post.image.startsWith('video:') ? <video src={post.image.slice(6)} muted /> : <img src={post.image} alt={post.title} />) : <MediaPlaceholder />}</span>
                  <span className="hero-latest-copy"><b dir="auto">{post.title}</b><small>{formatMemoryDate(post.memoryDate ?? post.createdAt)}</small></span>
                </button>)}</div>
                : <div className="hero-empty-card">
                  <span className="hero-empty-icon"><Images size={22} /></span>
                  <div><b>Your moments belong here</b><span>Photos you share will appear in your gallery.</span></div>
                  <button className="hero-empty-add" onClick={openUpload} aria-label="Add your first moment"><Plus size={17} /></button>
                </div>}
            </div>
            <span className="hero-asterisk">✳</span>
          </section>}

          {activeView === 'Home' && <section className="memory-strip">
            <div className="section-heading compact-heading"><div><p className="eyebrow">YOUR PEOPLE, LATELY</p><h2>A few good things</h2></div><button className="text-link" onClick={() => selectView('Memories')}>See all moments <ArrowRight size={14} /></button></div>
            <div className="story-row">
              <button className="story-add" onClick={openUpload}><span className="story-add-icon"><Plus size={20} /></span><span>Your moment</span></button>
              {storyFriends.map((post) => <button key={post.author} className="story-person" onClick={() => openViewer(post, posts.filter((item) => item.author === post.author))}>
                <span className="story-ring"><ProfileAvatar url={post.authorAvatarUrl} fallback={post.avatar} className="avatar-user" /></span><span>{post.author}</span>
              </button>)}
              {storyFriends.length === 0 && <span className="story-empty">Your friends’ moments will appear here.</span>}
              <button className="story-next" onClick={() => selectView('Friends')} aria-label="See all friends"><ArrowRight size={17} /></button>
            </div>
          </section>}

          {activeView === 'Home' && <div className="feed-header">
            <div className="section-heading"><div><p className="eyebrow">A GROWING LITTLE ARCHIVE</p><h2>Recently shared <span className="heading-count">· {posts.length} moments</span></h2></div><label className="filter-btn"><span className="filter-dot" /><select aria-label="Filter by album" value={selectedAlbum} onChange={(event) => setSelectedAlbum(event.target.value)}>{['All moments', ...new Set(posts.map((post) => post.album))].map((album) => <option key={album}>{album}</option>)}</select><ChevronDown size={15} /></label></div>
            <div className="feed-tabs"><button className="feed-tab active" onClick={() => setActiveView('Home')}>For you</button><button className="feed-tab" onClick={() => setActiveView('Explore')}>From your friends</button><span className="feed-rule" /></div>
          </div>}

          {activeView !== 'Home' && <div className="subpage-head">
            <button className="back-link" onClick={() => selectView('Home')}><ArrowLeft size={15} /> Your space</button>
            <div><p className="eyebrow">{activeView === 'Memories' ? 'THE GOOD OLD DAYS' : activeView === 'Games' ? 'PLAY TOGETHER' : 'MADE OF LITTLE MOMENTS'}</p><h1>{pageTitle(activeView)}<em>.</em></h1><p>{pageDescription(activeView)}</p></div>
            {activeView === 'Memories' && <div className="memory-head-actions"><button className="secondary-btn surprise-btn" onClick={surpriseMe}><Shuffle size={15} /> Surprise me</button><button className="primary-btn" onClick={openUpload}><Plus size={17} /> Add a moment</button></div>}
            {['My Gallery', 'Albums'].includes(activeView) && <button className="primary-btn" onClick={openUpload}><Plus size={17} /> Add a moment</button>}
          </div>}

          {activeView === 'Games' && <section className="games-hub">
            <div className="games-library-heading"><div><p className="eyebrow">YOUR GAME LIBRARY</p><h2>Pick a game to play.</h2></div><span>{gameLibrary.length} {gameLibrary.length === 1 ? 'GAME' : 'GAMES'}</span></div>
            <div className="games-library">
              {gameLibrary.map(({ id, name, category, description, icon: Icon }) => <button key={id} className="game-library-card" onClick={() => openGame(id)}>
                <span className="game-card-art"><span className="game-card-icon"><Icon size={34} strokeWidth={1.7} /></span><span className="game-card-spark game-card-spark-one">✦</span><span className="game-card-spark game-card-spark-two">✧</span><span className={`game-card-play-label${id === 'actor' ? ' game-card-new-label' : ''}`}>{id === 'actor' ? 'NEW GAME' : 'READY TO PLAY'}</span></span>
                <span className="game-card-details"><span className="game-card-category">{category}</span><b>{name}</b><span className="game-card-description">{description}</span><span className="game-card-action">{id === 'actor' ? 'العبوا مع الأصدقاء' : 'Play with friends'} <ArrowRight size={15} /></span></span>
              </button>)}
            </div>
          </section>}

          {activeView === 'Albums' && (albumNames.length > 0
            ? <div className="album-grid">
              {albumNames.map((album) => {
                const cover = posts.find((post) => post.album === album && post.image && !post.image.startsWith('video:') && !isLocalMediaPending(post.image))
                return <button key={album} className="album-card" onClick={() => { setSelectedAlbum(album); setActiveView('My Gallery') }}>
                  <span className="album-art">{cover?.image ? <img src={cover.image} alt={cover.title} /> : <Images size={24} />}</span>
                  <b>{album}</b><small>{posts.filter((post) => post.album === album).length} memories <ArrowRight size={13} /></small>
                </button>
              })}
            </div>
            : <div className="empty-gallery"><span><Images size={24} /></span><h3>No albums yet</h3><p>Albums will appear here when you share your first moment.</p><button className="primary-btn" onClick={openUpload}><Plus size={16} /> Add your first moment</button></div>)}

          {activeView === 'Memories' && <section className="memory-archive">
            <div className="on-this-day">
              <div className="memory-icon"><CalendarDays size={20} /></div>
              <div><span>ON THIS DAY · {todayDate.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }).toUpperCase()}</span><b>{onThisDayPosts.length ? `${onThisDayPosts.length} ${onThisDayPosts.length === 1 ? 'memory' : 'memories'} from another year` : 'Some days deserve a little revisit.'}</b><p>{onThisDayPosts.length ? 'A little time capsule from your shared moments.' : 'Earlier moments from this date will appear here as your archive grows.'}</p></div>
              <span className="memory-year">{todayDate.getFullYear()} <ArrowDown size={14} /></span>
            </div>
            {onThisDayPosts.length > 0 && <div className="day-memory-grid">{onThisDayPosts.map((post) => <button className="day-memory-card" key={post.id} onClick={() => openViewer(post, onThisDayPosts)}>
              <span className="day-memory-image">{post.image && !isLocalMediaPending(post.image) ? (post.image.startsWith('video:') ? <video src={post.image.slice(6)} muted aria-label={post.title} /> : <img src={post.image} alt={post.title} />) : <MediaPlaceholder />}</span>
              <span className="day-memory-copy"><b dir="auto">{post.title}</b><small>{formatMemoryDate(post.memoryDate ?? post.createdAt)} · {post.author}</small></span><ArrowRight size={15} />
            </button>)}</div>}
            {onThisDayPosts.length > 0 && recentMemory && <div className="memory-compare">
              <div><p className="eyebrow">THEN & NOW</p><h2>Look how far a little time can take you.</h2></div>
              <button onClick={() => openViewer(onThisDayPosts[0]!, onThisDayPosts)}><span className="compare-image">{onThisDayPosts[0]!.image && !isLocalMediaPending(onThisDayPosts[0]!.image) ? (onThisDayPosts[0]!.image.startsWith('video:') ? <video src={onThisDayPosts[0]!.image.slice(6)} muted aria-label={onThisDayPosts[0]!.title} /> : <img src={onThisDayPosts[0]!.image} alt={onThisDayPosts[0]!.title} />) : <MediaPlaceholder />}</span><b>Then · {formatMemoryDate(onThisDayPosts[0]!.memoryDate ?? onThisDayPosts[0]!.createdAt)}</b></button>
              <span className="compare-divider">✳</span>
              <button onClick={() => openViewer(recentMemory)}><span className="compare-image">{recentMemory.image?.startsWith('video:') ? <video src={recentMemory.image.slice(6)} muted aria-label={recentMemory.title} /> : <img src={recentMemory.image} alt={recentMemory.title} />}</span><b>Now · {formatMemoryDate(recentMemory.memoryDate ?? recentMemory.createdAt)}</b></button>
            </div>}
            <div className="memory-archive-heading"><div><p className="eyebrow">YOUR PRIVATE MEMORY BOX</p><h2>Little things, kept close.</h2></div><button className="secondary-btn" onClick={() => { setCollectionFor(null); setNewCollectionTitle(''); setCollectionManagerOpen(true) }}><FolderPlus size={15} /> New collection</button></div>
            <div className="memory-toolbar">
              <label className="memory-select"><span>Year</span><select value={selectedMemoryYear} onChange={(event) => setSelectedMemoryYear(event.currentTarget.value)}><option value="all">All years</option>{memoryYears.map((year) => <option value={year} key={year}>{year}</option>)}</select></label>
              <label className="memory-select"><span>Month</span><select value={selectedMemoryMonth} onChange={(event) => setSelectedMemoryMonth(event.currentTarget.value)}><option value="all">All months</option>{Array.from({ length: 12 }, (_, index) => <option value={index + 1} key={index}>{new Date(2024, index, 1).toLocaleDateString(undefined, { month: 'long' })}</option>)}</select></label>
              <label className="memory-select"><span>Collection</span><select value={selectedMemoryCollection} onChange={(event) => setSelectedMemoryCollection(event.currentTarget.value)}><option value="all">All memories</option>{memoryCollections.map((collection) => <option value={collection.id} key={collection.id}>{collection.title}</option>)}</select></label>
              <button className={`saved-filter ${savedMemoriesOnly ? 'active' : ''}`} onClick={() => setSavedMemoriesOnly((saved) => !saved)}><Bookmark size={14} fill={savedMemoriesOnly ? 'currentColor' : 'none'} /> Favorites</button>
            </div>
            {memoryCollections.length > 0 && <div className="memory-collection-chips">{memoryCollections.map((collection) => <button className={selectedMemoryCollection === collection.id ? 'active' : ''} key={collection.id} onClick={() => setSelectedMemoryCollection((current) => current === collection.id ? 'all' : collection.id)}>{collection.title}<span>{collection.postIds.length}</span></button>)}</div>}
          </section>}

          {['Friends', 'Messages', 'Profile', 'Settings'].includes(activeView) && <UtilityPanel view={activeView} email={sessionEmail} onlineMembers={onlineMembers} avatarUrl={profileAvatarUrl} avatarPath={profileAvatarPath} chatCallsDatabaseReady={chatCallsDatabaseReady} onAvatarChange={(url, path) => { if (sessionEmail) setProfileAvatar({ email: sessionEmail, url, path }) }} onSignIn={() => setAuthOpen(true)} onNotice={setNotice} onInvite={() => void inviteFriend()} onFriends={() => selectView('Friends')} />}

          {activeView !== 'Friends' && activeView !== 'Messages' && activeView !== 'Profile' && activeView !== 'Settings' && activeView !== 'Games' && <>
            {postsLoading
              ? <div className={`gallery-grid gallery-loading ${activeView === 'Home' ? '' : 'gallery-page'}`} role="status" aria-label="Loading moments">
                {Array.from({ length: 6 }, (_, index) => <div className="skeleton-memory-card" key={index} aria-hidden="true">
                  <div className="skeleton-pulse skeleton-memory-image" />
                  <div className="skeleton-memory-copy"><span className="skeleton-pulse skeleton-line" /><span className="skeleton-pulse skeleton-line short" /><span className="skeleton-pulse skeleton-line" /></div>
                </div>)}
              </div>
              : <div className={`gallery-grid ${activeView === 'Home' ? '' : 'gallery-page'}`}>
              <AnimatePresence mode="popLayout">
                {visiblePosts.map((post, index) => <motion.article key={post.id} layout initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: .96 }} transition={{ duration: .32, delay: Math.min(index * .035, .18) }} className="memory-card">
                  <button className={`memory-image ${post.image && !isLocalMediaPending(post.image) ? 'has-image' : 'media-empty'}`} onClick={() => openViewer(post)} aria-label={`Open ${post.title}`}>
                    {post.image && !isLocalMediaPending(post.image) ? (post.image.startsWith('video:') ? <video src={post.image.slice(6)} aria-label={post.title} /> : <img src={post.image} alt={post.title} />) : <MediaPlaceholder />}
                    <span className="image-date">{post.date}</span><span className="image-open"><ZoomIn size={15} /></span>
                  </button>
                  <div className="card-content"><div className="card-title-row"><div><h3 dir="auto">{post.title}</h3>{post.location && <p className="card-location" dir="auto"><MapPin size={12} />{post.location}</p>}</div><button className={`icon-btn save-btn ${post.saved ? 'saved' : ''}`} onClick={() => savePost(post)} aria-label={post.saved ? 'Remove saved moment' : 'Save moment'}><Bookmark size={17} fill={post.saved ? 'currentColor' : 'none'} /></button></div>
                    {!!post.people?.length && <div className="face-tag-list"><UserRound size={12} /><span>{post.people.join(', ')}</span></div>}
                    {activeView === 'Memories' && <div className="memory-card-actions"><button onClick={() => openMemoryNote(post)}><FileText size={13} />{memoryNotes[post.id] ? 'Edit private note' : 'Private note'}</button><button onClick={() => { setCollectionFor(post); setCollectionManagerOpen(true) }}><FolderPlus size={13} />Collections</button></div>}
                    {activeView === 'Memories' && memoryNotes[post.id] && <p className="memory-note-preview">{memoryNotes[post.id]}</p>}
                    <div className="card-footer"><div className="card-author"><ProfileAvatar url={post.authorAvatarUrl ?? (post.author === 'You' ? profileAvatarUrl : null)} fallback={post.avatar} className={`avatar-${post.avatar.toLowerCase()}`} /><span>{post.author}</span></div><div className="card-reactions"><button className={post.liked ? 'liked' : ''} onClick={() => void toggleLike(post)} aria-label={post.liked ? 'Unlike' : 'Like'}><Heart size={15} fill={post.liked ? 'currentColor' : 'none'} />{post.likes}</button><button onClick={() => setCommentsFor(post)} aria-label="Open comments"><MessageCircle size={14} />{post.comments}</button></div></div>
                  </div>
                </motion.article>)}
              </AnimatePresence>
              </div>}
            {!postsLoading && visiblePosts.length === 0 && <div className="empty-gallery"><span><Image size={24} /></span><h3>No moments here yet</h3><p>{query ? 'Try a different search, or add a new memory.' : 'The best memories start with a little share.'}</p><button className="primary-btn" onClick={openUpload}><Plus size={16} /> Add your first moment</button></div>}
            {activeView === 'Home' && <section className="game-promo">
              <span className="game-promo-icon"><Gamepad2 size={21} /></span>
              <div className="game-promo-copy"><p className="eyebrow">A LITTLE FRIENDLY COMPETITION</p><h2>Game night, together.</h2><p>Bring your friends into a lively team quiz, with a room for everyone to join.</p></div>
              <button className="primary-btn game-promo-button" onClick={() => openGame('laabati')}>Play with friends <ArrowRight size={15} /></button>
            </section>}
            <footer className="page-footer"><span>Made for the people who make life feel like life.</span><span>OUR MOMENTS <b>✳</b></span></footer>
          </>}
        </div>
      </main>

      <AnimatePresence>
        {uploadOpen && <Modal onClose={() => { if (!uploading) closeUpload() }} dismissible={!uploading} showCloseButton={!uploading} title="Keep this moment"><form className="upload-form" onSubmit={(event) => void handleUpload(event)}>
          <label className="dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
            if (uploading) return
            event.preventDefault()
            const input = event.currentTarget.querySelector<HTMLInputElement>('input[name="photo"]')
            const file = event.dataTransfer.files[0]
            if (input && file) {
              const transfer = new DataTransfer()
              transfer.items.add(file)
              input.files = transfer.files
              updateUploadFile(file)
            }
          }}><Upload size={23} /><b>{selectedUploadFile?.name ?? 'Choose a photo or video'}</b>{preparingUpload ? <span className="upload-preparing"><i />Preparing your photo…</span> : <span>{window.matchMedia('(pointer: coarse)').matches ? 'Tap to choose a photo or video' : 'Click or drop a photo or video'}</span>}<small className="dropzone-formats">HEIC, JPEG, PNG, WebP, GIF, MP4 · Up to 50 MB</small><input ref={uploadInputRef} name="photo" type="file" disabled={uploading} accept=".heic,.heif,image/heic,image/heif,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime" onChange={(event) => updateUploadFile(event.currentTarget.files?.[0] ?? null)} required /></label>
          {selectedUploadFile && uploadPreviewUrl && <div className="upload-preview">
            <div className="upload-preview-media">{selectedUploadFile.type.startsWith('video/') ? <video src={uploadPreviewUrl} controls playsInline aria-label="Selected video preview" /> : <img src={uploadPreviewUrl} alt="Preview of selected photo" />}</div>
            <div className="upload-preview-actions"><span>{selectedUploadFile.name}</span><button type="button" className="secondary-btn" disabled={uploading} onClick={() => { if (uploadInputRef.current) uploadInputRef.current.value = ''; updateUploadFile(null) }}>Remove</button></div>
          </div>}
          <FaceTaggingControls key={preparedUploadFile ? `${preparedUploadFile.name}:${preparedUploadFile.size}:${preparedUploadFile.lastModified}` : 'none'} file={preparedUploadFile?.type.startsWith('image/') ? preparedUploadFile : null} onPeopleChange={setFaceTags} />
          <label className="form-label">A little caption<input dir="auto" name="caption" placeholder="What should we remember?" maxLength={140} /></label>
          <label className="form-label">Memory date<input name="taken_at" type="date" value={uploadMemoryDate} onChange={(event) => setUploadMemoryDate(event.currentTarget.value)} /></label>
          <div className="form-pair"><label className="form-label">Album<select name="album"><option>Little escapes</option><option>Around the table</option><option>Good nights</option></select></label><label className="form-label">Where?<input dir="auto" name="location" placeholder="Add a place" maxLength={80} /></label></div>
          <p className="privacy-note"><Shield size={14} /> Shared only with your private space.</p>
          {uploading && uploadProgress !== null && <div className="upload-progress" role="status"><div><span>Uploading your moment…</span><b>{uploadProgress}%</b></div><progress max="100" value={uploadProgress} aria-label="Upload progress" /><button type="button" className="secondary-btn" onClick={cancelUpload}>Cancel</button></div>}
          <button className="primary-btn modal-submit" disabled={uploading || preparingUpload || !preparedUploadFile}>{uploading ? 'Saving your moment…' : preparingUpload ? 'Preparing your photo…' : <><Plus size={16} /> Share this moment</>}</button>
          {!selectedUploadFile && <p className="upload-submit-help">Choose a photo or video first.</p>}
        </form></Modal>}
        {gameOpen && <Modal onClose={() => { setGameOpen(false); setDominionInviteCode(''); setActorInviteCode('') }} title={selectedGameId === 'dominion' ? 'تحدي الصور — لعبة الفرق' : selectedGameId === 'actor' ? 'الممثل — لعبة الأدوار السرية' : selectedGameId === 'image-game' ? 'لمحة — تحدّي الصور' : 'لعبتي — تحدي الإجابات'} wide fullScreen><iframe ref={selectedGameId === 'dominion' || selectedGameId === 'actor' || selectedGameId === 'image-game' ? gameIframeRef : undefined} className="game-iframe" src={selectedGameId === 'dominion' ? `/dominion/${dominionInviteCode ? `?room=${encodeURIComponent(dominionInviteCode)}` : ''}` : selectedGameId === 'actor' ? `/actor/${actorInviteCode ? `?room=${encodeURIComponent(actorInviteCode)}` : ''}` : selectedGameId === 'image-game' ? '/image-game/' : '/game/'} title={selectedGameId === 'image-game' ? 'لمحة، تحدّي الصور' : selectedGameId === 'dominion' ? 'تحدي الصور — لعبة الفرق' : selectedGameId === 'actor' ? 'الممثل، لعبة الأدوار السرية' : 'لعبتي، لعبة استطلاع جماعية'} allow="clipboard-write" /></Modal>}
        {authOpen && <AuthModal initialMode={passwordRecovery ? 'update' : 'signin'} onClose={() => { setAuthOpen(false); setPasswordRecovery(false) }} onNotice={setNotice} />}
        {viewer && <PhotoViewer post={viewer} posts={viewerPosts} onClose={() => setViewer(null)} onNext={(post) => setViewer(post)} onLike={() => void toggleLike(viewer)} onComment={() => setCommentsFor(viewer)} />}
        {commentsFor && <CommentsModal post={commentsFor} onClose={() => setCommentsFor(null)} onNotice={setNotice} />}
        {noteFor && <MemoryNoteModal post={noteFor} value={noteDraft} saving={noteSaving} onChange={setNoteDraft} onSave={(event) => void saveMemoryNote(event)} onDelete={() => void deleteMemoryNote()} onClose={() => setNoteFor(null)} />}
        {collectionManagerOpen && <Modal title={collectionFor ? 'Keep this memory together' : 'A private collection'} onClose={() => { setCollectionManagerOpen(false); setCollectionFor(null) }}>
          {collectionFor && <div className="collection-picker">
            <p>This collection is private to you. Choose which ones should include <b>{collectionFor.title}</b>.</p>
            {memoryCollections.length === 0 ? <div className="collection-empty">Create your first collection below, then add memories to it.</div> : memoryCollections.map((collection) => {
              const included = collection.postIds.includes(collectionFor.id)
              return <button className={`collection-choice ${included ? 'selected' : ''}`} key={collection.id} onClick={() => void toggleCollectionItem(collectionFor, collection)}><span><b>{collection.title}</b><small>{collection.postIds.length} {collection.postIds.length === 1 ? 'memory' : 'memories'}</small></span><Check size={16} /></button>
            })}
          </div>}
          <form className="collection-create-form" onSubmit={(event) => void createMemoryCollection(event)}><label className="form-label">New collection<input value={newCollectionTitle} onChange={(event) => setNewCollectionTitle(event.currentTarget.value)} maxLength={60} placeholder="A little trip, a birthday…" required /></label><button className="primary-btn" disabled={collectionSaving}>{collectionSaving ? 'Creating…' : <><FolderPlus size={15} /> Create collection</>}</button></form>
        </Modal>}
      </AnimatePresence>
      <AnimatePresence>{notice && <motion.div className="toast" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}><Check size={16} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15} /></button></motion.div>}</AnimatePresence>
    </div>
    </MotionConfig>
  )
}

function pageTitle(view: View) {
  const titles: Partial<Record<View, string>> = { Explore: 'Discover little things', 'My Gallery': 'Your moments', Albums: 'Life, in chapters', Memories: 'Your memory box', Games: 'Game night, together', Friends: 'Your favorite people', Messages: 'A little conversation', Profile: 'A little about you', Settings: 'Make it feel like yours' }
  return titles[view] ?? view
}
function pageDescription(view: View) {
  const descriptions: Partial<Record<View, string>> = { Explore: 'The moments worth keeping, from your people.', 'My Gallery': 'Your growing collection of everyday magic.', Albums: 'Gather the moments that belong together.', Memories: 'Find old moments by date, keep private notes, and make collections just for you.', Games: 'A little friendly competition, made for playing together.', Friends: 'The people who make the moments matter.', Messages: 'Private notes, photos, and little hellos.', Profile: 'This is your corner of the shared space.', Settings: 'Your private space, just the way you like it.' }
  return descriptions[view] ?? ''
}

function MediaPlaceholder() {
  return <span className="media-placeholder" aria-hidden="true"><Image size={24} /></span>
}

function hasCaptionText(value: string) {
  const text = value
    .replace(/[#*0-9]\uFE0F?\u20E3/gu, '')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]/gu, '')
  return /[\p{L}\p{N}]/u.test(text)
}

function Modal({ title, children, onClose, aboveViewer = false, wide = false, fullScreen = false, dismissible = true, showCloseButton = true }: { title: string; children: ReactNode; onClose: () => void; aboveViewer?: boolean; wide?: boolean; fullScreen?: boolean; dismissible?: boolean; showCloseButton?: boolean }) {
  return <motion.div className={`modal-backdrop ${aboveViewer ? 'modal-above-viewer' : ''} ${fullScreen ? 'modal-backdrop-fullscreen' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(event) => { if (dismissible && event.target === event.currentTarget) onClose() }}>
    <motion.section className={`modal-card ${wide ? 'modal-card-wide' : ''} ${fullScreen ? 'modal-card-fullscreen' : ''}`} initial={{ opacity: 0, y: 22, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: .98 }} transition={{ duration: .22 }} role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-heading"><div><p className="eyebrow">{fullScreen ? 'GAME NIGHT' : 'A MOMENT TO KEEP'}</p><h2>{title}</h2></div>{showCloseButton && <button type="button" className={`icon-btn ${fullScreen ? 'modal-game-exit' : ''}`} onClick={onClose} aria-label={fullScreen ? 'Exit game' : 'Close'}><X size={18} /></button>}</div>{children}
    </motion.section>
  </motion.div>
}

function ConfirmDialog({ title, message, confirmLabel, cancelLabel = 'Cancel', danger = false, busy = false, aboveViewer = false, onConfirm, onCancel }: {
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  busy?: boolean
  aboveViewer?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}) {
  return <Modal title={title} aboveViewer={aboveViewer} dismissible={!busy} showCloseButton={false} onClose={onCancel}>
    <p className="confirm-dialog-message">{message}</p>
    <div className="confirm-dialog-actions">
      <button type="button" className="secondary-btn" autoFocus disabled={busy} onClick={onCancel}>{cancelLabel}</button>
      <button type="button" className={`primary-btn${danger ? ' danger-btn' : ''}`} disabled={busy} onClick={() => void onConfirm()}>{busy ? 'Please wait…' : confirmLabel}</button>
    </div>
  </Modal>
}

function AuthModal({ initialMode, onClose, onNotice, required = false }: { initialMode: 'signin' | 'update'; onClose: () => void; onNotice: (message: string) => void; required?: boolean }) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset' | 'update'>(initialMode)
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    if (!supabase) {
      console.error('Secure sign-in is unavailable because cloud authentication is not configured.')
      onNotice('Secure sign-in is unavailable right now. Please try again later.')
      return
    }
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') || '')
    const password = String(form.get('password') || '')
    setBusy(true)
    try {
      const result = mode === 'update'
        ? await supabase.auth.updateUser({ password })
        : mode === 'signin'
          ? await supabase.auth.signInWithPassword({ email, password })
          : mode === 'signup'
            ? await supabase.auth.signUp({ email, password, options: { data: { invite_code: String(form.get('invite') || '') } } })
            : await supabase.auth.resetPasswordForEmail(email)
      if (result.error) {
        console.error('Authentication request failed:', result.error)
        onNotice(mode === 'reset'
          ? 'Could not send a reset email. If this account exists, check the address and try again later.'
          : mode === 'signin'
            ? "Couldn't sign in. Check your details and try again."
            : mode === 'signup'
              ? "Couldn't create your account. Please try again."
              : "Couldn't update your password. Please try again.")
        return
      }
      if (mode === 'update') { onNotice('Your password has been updated.'); onClose() }
      else if (mode === 'signup') onNotice('Check your inbox to confirm your email and join your private space.')
      else if (mode === 'reset') onNotice('If that email belongs to an account, a reset link is on its way.')
      else { onNotice('Welcome back to your little corner.'); onClose() }
    } catch (error) {
      console.error('Authentication request failed:', error)
      onNotice(mode === 'reset'
        ? 'Could not send a reset email. If this account exists, check the address and try again later.'
        : "Couldn't complete sign-in. Please try again.")
    } finally {
      setBusy(false)
    }
  }
  return <Modal title={mode === 'signin' ? 'Welcome back' : mode === 'signup' ? 'Come on in' : mode === 'update' ? 'Choose a new password' : 'Reset your password'} onClose={onClose} dismissible={!required} showCloseButton={!required}>
    <form className="auth-form" onSubmit={(event) => void handleAuth(event)}>
      {required && <p className="auth-intro">Sign in to enter this private space. Only invited members can join.</p>}
      {mode === 'signup' && <p className="auth-intro">This space is for invited friends only. Ask your host for an invitation code.</p>}
      {mode !== 'update' && <label className="form-label">Email address<input name="email" type="email" autoComplete="email" maxLength={254} required placeholder="you@example.com" /></label>}
      {mode !== 'reset' && <label className="form-label">{mode === 'update' ? 'New password' : 'Password'}<span className="password-input-wrap"><input name="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'signup' || mode === 'update' ? 'new-password' : 'current-password'} minLength={8} maxLength={128} required placeholder={mode === 'signin' ? 'Your password' : 'At least 8 characters'} /><button type="button" className="password-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>}
      {mode === 'signup' && <label className="form-label">Invitation code<input name="invite" maxLength={128} required placeholder="Your private invite code" /></label>}
      <button className="primary-btn modal-submit" disabled={busy}>{busy ? 'One moment…' : mode === 'signin' ? 'Sign in privately' : mode === 'signup' ? 'Create your account' : mode === 'update' ? 'Update password' : 'Send reset link'}</button>
    </form>
    {mode !== 'update' && <div className="auth-switch">{mode === 'signin' ? <><button onClick={() => setMode('signup')}>Have an invitation? Join your friends</button><button onClick={() => setMode('reset')}>Forgot password?</button></> : <button onClick={() => setMode('signin')}>Already a member? Sign in</button>}</div>}
  </Modal>
}

function AuthAccessScreen({ loading }: { loading: boolean }) {
  return <main className="auth-access-screen">
    <section className="auth-access-card" role={loading ? 'status' : 'alert'} aria-live="polite">
      <div className="auth-access-brand">
        <span className="brand-mark"><span /><span /><span /></span>
        <span className="brand-copy"><b>our moments</b><small>together, remembered</small></span>
      </div>
      <p className="eyebrow">PRIVATE BY INVITATION</p>
      <h1>{loading ? 'Checking your private space' : 'Secure sign-in is unavailable'}</h1>
      {loading
        ? <p className="auth-access-message">Please wait while we confirm your membership.</p>
        : <div className="auth-access-config"><p>Secure sign-in is unavailable right now. Please try again later.</p></div>}
      {loading && <span className="auth-access-spinner" aria-hidden="true" />}
    </section>
  </main>
}

function PhotoViewer({ post, posts, onClose, onNext, onLike, onComment }: { post: Post; posts: Post[]; onClose: () => void; onNext: (post: Post) => void; onLike: () => void; onComment: () => void }) {
  const [zoomed, setZoomed] = useState(false)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const index = posts.findIndex((item) => item.id === post.id)
  const publishedAt = formatPublishedAt(post.createdAt)
  const move = useCallback((offset: number) => { const next = posts[(index + offset + posts.length) % posts.length]; if (next) onNext(next) }, [index, onNext, posts])
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); if (event.key === 'ArrowRight') move(1); if (event.key === 'ArrowLeft') move(-1) }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [move, onClose])
  return <motion.div className="viewer-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
    <button className="viewer-close" onClick={onClose} aria-label="Close photo"><X size={20} /></button>
    <button className="viewer-prev" onClick={(event) => { event.stopPropagation(); move(-1) }} aria-label="Previous photo"><ChevronLeft size={25} /></button>
    <div className={`viewer-image ${zoomed ? 'zoomed' : ''}`} onClick={(event) => event.stopPropagation()} onTouchStart={(event) => {
      const touch = event.touches[0]
      touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null
    }} onTouchEnd={(event) => {
      const start = touchStart.current
      const touch = event.changedTouches[0]
      const deltaX = start && touch ? touch.clientX - start.x : 0
      const deltaY = start && touch ? touch.clientY - start.y : 0
      if (!zoomed && Math.abs(deltaX) > 55 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) move(deltaX < 0 ? 1 : -1)
      touchStart.current = null
    }} onTouchCancel={() => { touchStart.current = null }}>{post.image && !isLocalMediaPending(post.image) ? (post.image.startsWith('video:') ? <video src={post.image.slice(6)} controls playsInline aria-label={post.title} /> : <img src={post.image} alt={post.title} />) : <MediaPlaceholder />}</div>
    <button className="viewer-next" onClick={(event) => { event.stopPropagation(); move(1) }} aria-label="Next photo"><ChevronRight size={25} /></button>
    <div className="viewer-caption"><div><span dir="auto">{publishedAt ? `Posted ${publishedAt}` : post.date}{post.location ? ` · ${post.location}` : ''}</span>{hasCaptionText(post.title) && <h3 dir="auto">{post.title}</h3>}<small>Shared by {post.author}</small>{!!post.people?.length && <small className="viewer-people" dir="auto"><UserRound size={12} /> {post.people.join(', ')}</small>}</div><button className={`viewer-like ${post.liked ? 'liked' : ''}`} onClick={(event) => { event.stopPropagation(); onLike() }} aria-label={post.liked ? 'Unlike this memory' : 'Like this memory'}><Heart size={18} fill={post.liked ? 'currentColor' : 'none'} /> {post.likes}</button><button className="viewer-comment" onClick={(event) => { event.stopPropagation(); onComment() }} aria-label="Comment on this memory"><MessageCircle size={17} />{post.comments}</button><button className="viewer-zoom" onClick={(event) => { event.stopPropagation(); setZoomed(!zoomed) }} aria-label="Zoom photo"><ZoomIn size={18} /></button></div>
  </motion.div>
}

function FaceTaggingControls({ file, onPeopleChange }: { file: File | null; onPeopleChange: (people: string[]) => void }) {
  const [consent, setConsent] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [didScan, setDidScan] = useState(false)
  const [boxes, setBoxes] = useState<FaceBox[]>([])
  const [names, setNames] = useState<string[]>([])
  const [previewUrl, setPreviewUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    // oxlint-disable-next-line react/set-state-in-effect
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  if (!file) return null

  const scan = async () => {
    if (!consent) return
    setScanning(true)
    setError('')
    try {
      const { detectFaces } = await import('./lib/faceDetection')
      const detections = await detectFaces(file)
      setBoxes(detections)
      setNames(detections.map(() => ''))
      setDidScan(true)
      onPeopleChange([])
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : 'Face detection could not be started.')
    } finally {
      setScanning(false)
    }
  }

  const updateName = (index: number, name: string) => {
    const nextNames = names.map((value, itemIndex) => itemIndex === index ? name.slice(0, 60) : value)
    setNames(nextNames)
    onPeopleChange(normalizePeople(nextNames))
  }

  return <section className="face-tag-panel" aria-label="Optional face tagging">
    <label className="face-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.currentTarget.checked)} /><span>I have permission from everyone pictured to tag them.</span></label>
    <div className="face-tag-actions"><p>Face boxes are detected on this device. No face templates are created or saved.</p><button type="button" className="secondary-btn" disabled={!consent || scanning} onClick={() => void scan()}>{scanning ? 'Scanning on this device…' : didScan ? 'Scan again' : 'Detect faces'}</button></div>
    {previewUrl && boxes.length > 0 && <div className="face-preview"><div className="face-preview-frame">
      <img src={previewUrl} alt="Face detection preview" />
      {boxes.map((box, index) => <span key={index} className="face-box" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}><i>{index + 1}</i></span>)}
    </div></div>}
    {boxes.length > 0 && <div className="face-name-list">{boxes.map((_, index) => <label className="form-label" key={index}>Person {index + 1}<input value={names[index] ?? ''} maxLength={60} onChange={(event) => updateName(index, event.currentTarget.value)} placeholder="Add a name" /></label>)}</div>}
    {boxes.length === 0 && !scanning && consent && previewUrl && <p className="face-empty">{didScan ? 'No faces were detected. You can still share this moment without names.' : 'Choose “Detect faces” to look for people in this photo.'}</p>}
    {error && <p className="face-error" role="alert">{error}</p>}
  </section>
}

function CommentsModal({ post, onClose, onNotice }: { post: Post; onClose: () => void; onNotice: (message: string) => void }) {
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [comments, setComments] = useState<{ id: string; author: string; body: string; date: string; avatarUrl?: string }[]>([])
  const loadComments = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.from('comments').select('id,body,created_at,user_id').eq('post_id', post.id).order('created_at', { ascending: true })
    if (error) { onNotice(`Couldn't load comments: ${error.message}`); return }
    const { names, error: namesError } = await loadProfileNames(data.map((item) => item.user_id))
    if (namesError) { onNotice(`Couldn't load comment author names: ${namesError.message}`); return }
    const avatars = await loadProfileAvatars(data.map((item) => item.user_id), onNotice)
    setComments(data.map((item) => ({
      id: item.id,
      author: names.get(item.user_id) || 'A friend',
      avatarUrl: avatars.get(item.user_id),
      body: item.body,
      date: new Date(item.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    })))
  }, [onNotice, post.id])

  // Load comments from the authenticated backend when this photo opens.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void loadComments() }, [loadComments])
  const sendComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (sending || !comment.trim()) return
    setSending(true)
    try {
      if (supabase) {
        const { data: user, error: userError } = await supabase.auth.getUser()
        if (userError || !user.user) { onNotice(`Sign in to leave a comment: ${userError?.message ?? 'Your session has ended.'}`); return }
        const { error } = await supabase.from('comments').insert({ post_id: post.id, user_id: user.user.id, body: comment.trim() })
        if (error) {
          console.error('Could not send comment:', error)
          onNotice("Couldn't send your comment. Please try again.")
          return
        }
        await loadComments()
        onNotice('Your comment is on its way.')
      } else onNotice('Comments are ready once you connect your private space.')
      setComment('')
      onClose()
    } catch (error) {
      console.error('Could not send comment:', error)
      onNotice("Couldn't send your comment. Please try again.")
    } finally {
      setSending(false)
    }
  }
  return <Modal title="Leave a little note" onClose={onClose} aboveViewer>
    <div className="comment-memory"><div className="comment-thumb">{post.image && !isLocalMediaPending(post.image) ? (post.image.startsWith('video:') ? <video src={post.image.slice(6)} muted aria-label={post.title} /> : <img src={post.image} alt={post.title} />) : <MediaPlaceholder />}</div><div><b dir="auto">{post.title}</b><span>Shared by {post.author}</span></div></div>
    <div className="comment-list">{comments.length === 0 ? <div className="comment-placeholder"><MessageCircle size={17} /><span>Be the first to say something lovely.</span></div> : comments.map((item) => <article className="comment-item" key={item.id}><ProfileAvatar url={item.avatarUrl} fallback={item.author.slice(0, 1).toUpperCase()} /><div><b>{item.author} <small>{item.date}</small></b><p dir="auto">{item.body}</p></div></article>)}</div>
    <form className="comment-form" onSubmit={(event) => void sendComment(event)}><input dir="auto" value={comment} onChange={(event) => setComment(event.target.value)} maxLength={500} placeholder="Write a little something…" aria-label="Your comment" /><button className="primary-btn" disabled={sending || !comment.trim()} aria-label="Send comment"><Send size={16} /></button></form>
  </Modal>
}

function MemoryNoteModal({ post, value, saving, onChange, onSave, onDelete, onClose }: {
  post: Post
  value: string
  saving: boolean
  onChange: (value: string) => void
  onSave: (event: FormEvent<HTMLFormElement>) => void
  onDelete: () => void
  onClose: () => void
}) {
  return <Modal title="A note for later" onClose={onClose}>
    <div className="note-memory-heading"><b dir="auto">{post.title}</b><span>{formatMemoryDate(post.memoryDate ?? post.createdAt)} · only you can see this</span></div>
    <form className="memory-note-form" onSubmit={onSave}>
      <label className="form-label">Your private note<textarea value={value} onChange={(event) => onChange(event.currentTarget.value)} maxLength={1000} rows={5} placeholder="What would you like your future self to remember?" required /></label>
      <div className="memory-note-footer"><span>{value.length}/1,000</span><div>{value && <button className="text-link" type="button" onClick={onDelete}>Remove note</button>}<button className="primary-btn" disabled={saving}>{saving ? 'Saving…' : 'Save private note'}</button></div></div>
    </form>
  </Modal>
}

type FriendProfile = { id: string; name: string; avatarUrl?: string }
type PendingRequest = { id: string; senderId: string; name: string }

function FriendsPanel({ email, onlineMembers, onSignIn, onNotice, onInvite }: { email: string | null; onlineMembers: OnlineMember[]; onSignIn: () => void; onNotice: (message: string) => void; onInvite: () => void }) {
  const [currentUserId, setCurrentUserId] = useState('')
  const [members, setMembers] = useState<FriendProfile[]>([])
  const [friends, setFriends] = useState<FriendProfile[]>([])
  const [requests, setRequests] = useState<PendingRequest[]>([])
  const [outgoing, setOutgoing] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [friendToRemove, setFriendToRemove] = useState<FriendProfile | null>(null)
  const [removingFriend, setRemovingFriend] = useState(false)
  const onlineMemberIds = new Set(onlineMembers.map((member) => member.id))

  const loadFriends = useCallback(async () => {
    const client = supabase
    if (!client || !email) return
    const { data: user, error: userError } = await client.auth.getUser()
    if (userError || !user.user) { onNotice(`Couldn't load your friends: ${userError?.message ?? 'Please sign in again.'}`); setLoading(false); return }
    const [membersResult, friendsResult, requestsResult, outgoingResult] = await Promise.all([
      client.from('profiles').select('id,display_name,avatar_path').neq('id', user.user.id),
      client.from('friendships').select('friend_id').eq('user_id', user.user.id),
      client.from('friend_requests').select('id,sender_id').eq('receiver_id', user.user.id).eq('status', 'pending'),
      client.from('friend_requests').select('receiver_id').eq('sender_id', user.user.id).eq('status', 'pending'),
    ])
    const failed = membersResult.error || friendsResult.error || requestsResult.error || outgoingResult.error
    if (failed || !membersResult.data || !friendsResult.data || !requestsResult.data || !outgoingResult.data) {
      onNotice(`Couldn't load your private circle: ${failed?.message ?? 'The server returned incomplete data.'}`)
      setLoading(false)
      return
    }
    setCurrentUserId(user.user.id)
    setMembers(membersResult.data.map((person) => ({ id: person.id, name: person.display_name || 'A friend' })))
    const memberProfiles = new Map(membersResult.data.map((person) => [person.id, person]))
    const memberNames = new Map(membersResult.data.map((person) => [person.id, person.display_name.trim()]))
    const friendsWithPhotos = await Promise.all(friendsResult.data.map(async (row): Promise<FriendProfile> => {
      const profile = memberProfiles.get(row.friend_id)
      const friend = { id: row.friend_id, name: memberNames.get(row.friend_id) || 'A friend' }
      if (!profile?.avatar_path) return friend
      const { data: signed, error: photoError } = await client.storage.from('moments').createSignedUrl(profile.avatar_path, 86400)
      if (photoError) {
        onNotice(`Couldn't load ${friend.name}'s profile photo: ${photoError.message}`)
        return friend
      }
      return { ...friend, avatarUrl: signed.signedUrl }
    }))
    setFriends(friendsWithPhotos)
    setRequests(requestsResult.data.map((row) => ({ id: row.id, senderId: row.sender_id, name: memberNames.get(row.sender_id) || 'A friend' })))
    setOutgoing(outgoingResult.data.map((row) => row.receiver_id))
    setLoading(false)
  }, [email, onNotice])

  // Keep the member list and pending requests in sync with the signed-in account.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void loadFriends() }, [loadFriends])

  const requestFriend = async (friendId: string) => {
    if (!supabase || !currentUserId) { onSignIn(); return }
    const { error } = await supabase.rpc('send_friend_request', { target_user: friendId })
    if (error) onNotice(`Couldn't send your friend request: ${error.message}`)
    else { onNotice('Friend request sent.'); void loadFriends() }
  }
  const respond = async (requestId: string, status: 'accepted' | 'declined') => {
    if (!supabase) return
    const { error } = await supabase.from('friend_requests').update({ status }).eq('id', requestId)
    if (error) onNotice(`Couldn't update the friend request: ${error.message}`)
    else { onNotice(status === 'accepted' ? 'You’re friends now.' : 'Friend request declined.'); void loadFriends() }
  }
  const removeFriend = async (friend: FriendProfile) => {
    if (!supabase) return
    setRemovingFriend(true)
    try {
      const { error } = await supabase.rpc('remove_friendship', { other_user: friend.id })
      if (error) throw error
      setFriendToRemove(null)
      onNotice(`${friend.name} was removed from your friends.`)
      void loadFriends()
    } catch (error) {
      console.error('Could not remove friend:', error)
      onNotice("Couldn't remove this friend. Please try again.")
    } finally {
      setRemovingFriend(false)
    }
  }
  const matchingMembers = members.filter((person) => person.name.toLowerCase().includes(search.toLowerCase()) && !friends.some((friend) => friend.id === person.id))

  if (!supabase || !email) return <div className="utility-grid"><section className="utility-card friends-card"><span className="utility-icon"><Users size={20} /></span><p className="eyebrow">YOUR INNER CIRCLE</p><h2>Better, together.</h2><p>Connect your private space to invite friends and share memories with the people you choose.</p><button className="primary-btn" onClick={supabase ? onSignIn : onInvite}>{supabase ? 'Sign in to your private space' : <><Plus size={16} /> Invite a friend</>}</button></section><section className="utility-card friends-list"><p className="eyebrow">YOUR PEOPLE</p><div className="empty-friends"><Users size={20} /><span>Your friends will appear here once they join.</span></div></section></div>

  return <><div className="utility-grid"><section className="utility-card friends-card"><span className="utility-icon"><Users size={20} /></span><p className="eyebrow">YOUR INNER CIRCLE</p><h2>Better, together.</h2><p>Find someone already in your private space, or invite a friend to join.</p><button className="primary-btn" onClick={onInvite}><Plus size={16} /> Invite a friend</button>
    <label className="member-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find someone in your space" /></label>
    <div className="member-list">{loading ? <div className="friends-skeleton-list" role="status" aria-label="Loading members">{Array.from({ length: 3 }, (_, index) => <div className="skeleton-friend-row" key={index} aria-hidden="true"><span className="skeleton-pulse skeleton-avatar" /><span className="skeleton-friend-copy"><i className="skeleton-pulse skeleton-line" /><i className="skeleton-pulse skeleton-line short" /></span></div>)}</div> : matchingMembers.length === 0 ? <small>{search ? 'No matching members.' : 'Everyone here is already your friend.'}</small> : matchingMembers.map((person) => {
      const request = requests.find((item) => item.senderId === person.id)
      const sent = outgoing.includes(person.id)
      return <div className="member-row" key={person.id}><span className="avatar">{person.name.slice(0, 1).toUpperCase()}</span><div><b className="name-with-presence">{person.name}{onlineMemberIds.has(person.id) && <span className="online-dot" role="img" aria-label="Online" />}</b><small>{request ? 'Wants to connect' : sent ? 'Request sent' : 'Member of your private space'}</small></div>{request ? <button className="secondary-btn" onClick={() => void respond(request.id, 'accepted')}><Check size={14} /> Accept</button> : <button className="secondary-btn" disabled={sent} onClick={() => void requestFriend(person.id)}>{sent ? 'Pending' : 'Add friend'}</button>}</div>
    })}</div>
  </section><section className="utility-card friends-list"><p className="eyebrow">YOUR PEOPLE · {friends.length}</p>
    {loading ? <div className="friends-skeleton-list" role="status" aria-label="Loading friends">{Array.from({ length: 4 }, (_, index) => <div className="skeleton-friend-row" key={index} aria-hidden="true"><span className="skeleton-pulse skeleton-avatar" /><span className="skeleton-friend-copy"><i className="skeleton-pulse skeleton-line" /><i className="skeleton-pulse skeleton-line short" /></span></div>)}</div> : <>
      {requests.length > 0 && <div className="requests-block"><b>Friend requests</b>{requests.map((request) => <div className="member-row" key={request.id}><span className="avatar">{request.name.slice(0, 1).toUpperCase()}</span><div><b className="name-with-presence">{request.name}{onlineMemberIds.has(request.senderId) && <span className="online-dot" role="img" aria-label="Online" />}</b><small>Wants to connect</small></div><button className="secondary-btn" onClick={() => void respond(request.id, 'accepted')}><Check size={14} /> Accept</button><button className="icon-btn tiny" onClick={() => void respond(request.id, 'declined')} aria-label={`Decline ${request.name}'s request`}><X size={15} /></button></div>)}</div>}
      {friends.length === 0 ? <div className="empty-friends"><Users size={20} /><span>Your friends will show up here.</span></div> : friends.map((friend) => <div className="friend-row" key={friend.id}><span className="avatar">{friend.avatarUrl ? <img src={friend.avatarUrl} alt="" /> : friend.name.slice(0, 1).toUpperCase()}</span><div><b className="name-with-presence">{friend.name}{onlineMemberIds.has(friend.id) && <span className="online-dot" role="img" aria-label="Online" />}</b><small>{onlineMemberIds.has(friend.id) ? 'Online now' : 'Part of your little corner'}</small></div><button className="icon-btn tiny" onClick={() => setFriendToRemove(friend)} aria-label={`Remove ${friend.name}`}><X size={15} /></button></div>)}
    </>}
  </section></div>
    {friendToRemove && <ConfirmDialog title="Remove friend?" message={`Remove ${friendToRemove.name} from your friends?`} confirmLabel="Remove friend" danger busy={removingFriend} aboveViewer onCancel={() => setFriendToRemove(null)} onConfirm={() => removeFriend(friendToRemove)} />}
  </>
}

type ChatGroup = { id: string; title: string; created_by: string; avatar_path: string | null; avatarUrl?: string; memberIds: string[]; memberCount: number }
type ChatReaction = { message_id: string; user_id: string; emoji: string }
type ChatMessage = {
  id: string
  sender_id: string
  receiver_id?: string | null
  group_id?: string
  body: string
  media_path: string | null
  created_at: string
  updated_at: string
  read_at?: string | null
  delivered_at?: string | null
  reply_to_message_id?: string | null
  reply_excerpt?: string | null
  mediaUrl?: string
  reactions?: ChatReaction[]
  deliveredCount?: number
  seenCount?: number
}
type ChatInboxItem = {
  conversation_type: 'direct' | 'group'
  conversation_id: string
  peer_id: string | null
  group_id: string | null
  title: string
  avatar_path: string | null
  last_message_id: string | null
  last_message_body: string | null
  last_message_media_path: string | null
  last_message_created_at: string | null
  unread_count: number
  pinned: boolean
}
type ChatCall = {
  call_id: string
  room_name: string
  initiator_id: string
  conversation_type: 'direct' | 'group'
  conversation_id: string
  media_type: 'audio' | 'video'
  call_status: 'ringing' | 'active'
  participant_status: 'ringing' | 'accepted' | 'declined' | 'left'
  created_at: string
}
type VoiceNote = { file: File; previewUrl: string }
const isChatMessage = (value: unknown): value is ChatMessage => {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string'
    && typeof row.sender_id === 'string'
    && typeof row.receiver_id === 'string'
    && typeof row.body === 'string'
    && (typeof row.media_path === 'string' || row.media_path === null)
    && typeof row.created_at === 'string'
    && typeof row.updated_at === 'string'
    && (typeof row.read_at === 'string' || row.read_at === null)
}
const isGroupChatMessage = (value: unknown): value is ChatMessage => {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string'
    && typeof row.group_id === 'string'
    && typeof row.sender_id === 'string'
    && typeof row.body === 'string'
    && (typeof row.media_path === 'string' || row.media_path === null)
    && typeof row.created_at === 'string'
    && typeof row.updated_at === 'string'
}
const isChatCall = (value: unknown): value is ChatCall => {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.call_id === 'string'
    && typeof row.room_name === 'string'
    && typeof row.initiator_id === 'string'
    && (row.conversation_type === 'direct' || row.conversation_type === 'group')
    && typeof row.conversation_id === 'string'
    && (row.media_type === 'audio' || row.media_type === 'video')
    && (row.call_status === 'ringing' || row.call_status === 'active')
    && (row.participant_status === 'ringing' || row.participant_status === 'accepted' || row.participant_status === 'declined' || row.participant_status === 'left')
    && typeof row.created_at === 'string'
}

const isMissingChatRpc = (error: { code?: string } | null) => error?.code === 'PGRST202' || error?.code === '42883'
const isMissingColumn = (error: { code?: string; message?: string } | null, column: string) =>
  (error?.code === 'PGRST204' || error?.code === '42703') && error.message?.toLowerCase().includes(column)

async function signChatAttachments(client: NonNullable<typeof supabase>, rows: ChatMessage[], onNotice: (message: string) => void) {
  return Promise.all(rows.map(async (message) => {
    if (!message.media_path) return message
    const { data: signed, error } = await client.storage.from('moments').createSignedUrl(message.media_path, 3600)
    if (error) {
      console.error('Could not open a message attachment:', error)
      onNotice("Couldn't open a message attachment. Please try again.")
    }
    const isVideo = /\.(mp4|quicktime)$/i.test(message.media_path)
    const isAudio = /\.(m4a|webm|ogg)$/i.test(message.media_path)
    const mediaUrl = signed?.signedUrl
      ? isVideo ? `video:${signed.signedUrl}` : isAudio ? `audio:${signed.signedUrl}` : signed.signedUrl
      : undefined
    return { ...message, mediaUrl }
  }))
}

function MessagesPanel({ email, avatarUrl, onlineMembers, chatCallsDatabaseReady, onSignIn, onNotice, onFriends }: { email: string | null; avatarUrl: string | null; onlineMembers: OnlineMember[]; chatCallsDatabaseReady: boolean | null; onSignIn: () => void; onNotice: (message: string) => void; onFriends: () => void }) {
  const [currentUserId, setCurrentUserId] = useState('')
  const [friends, setFriends] = useState<FriendProfile[]>([])
  const [groups, setGroups] = useState<ChatGroup[]>([])
  const [selectedFriend, setSelectedFriend] = useState<FriendProfile | null>(null)
  const [selectedGroup, setSelectedGroup] = useState<ChatGroup | null>(null)
  const [groupMemberNames, setGroupMemberNames] = useState<Record<string, string>>({})
  const [groupMemberAvatarUrls, setGroupMemberAvatarUrls] = useState<Record<string, string>>({})
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inboxItems, setInboxItems] = useState<ChatInboxItem[]>([])
  const [chatUpgradeAvailable, setChatUpgradeAvailable] = useState(false)
  const [callActionBusy, setCallActionBusy] = useState(false)
  const [callServiceAvailable, setCallServiceAvailable] = useState(false)
  const [conversationFilter, setConversationFilter] = useState('')
  const [messageQuery, setMessageQuery] = useState('')
  const [searchResults, setSearchResults] = useState<ChatMessage[]>([])
  const [messageSearchOpen, setMessageSearchOpen] = useState(false)
  const [searchBusy, setSearchBusy] = useState(false)
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null)
  const [reactionPickerId, setReactionPickerId] = useState<string | null>(null)
  const [hasOlderMessages, setHasOlderMessages] = useState(false)
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false)
  const [jumpTargetId, setJumpTargetId] = useState<string | null>(null)
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [draft, setDraft] = useState('')
  const [groupDialogMode, setGroupDialogMode] = useState<'create' | 'add' | null>(null)
  const [groupTitle, setGroupTitle] = useState('')
  const [groupDetailsOpen, setGroupDetailsOpen] = useState(false)
  const [groupDetailsTitle, setGroupDetailsTitle] = useState('')
  const [savingGroupDetails, setSavingGroupDetails] = useState(false)
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null)
  const [groupMemberToRemove, setGroupMemberToRemove] = useState<{ id: string; name: string } | null>(null)
  const [selectedGroupMemberIds, setSelectedGroupMemberIds] = useState<string[]>([])
  const [savingGroup, setSavingGroup] = useState(false)
  const [sending, setSending] = useState(false)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(null)
  const [deleteMessageTarget, setDeleteMessageTarget] = useState<ChatMessage | null>(null)
  const [messageActionsId, setMessageActionsId] = useState<string | null>(null)
  const [attachmentSelected, setAttachmentSelected] = useState(false)
  const [selectedGifFile, setSelectedGifFile] = useState<File | null>(null)
  const [giphyOpen, setGiphyOpen] = useState(false)
  const [voiceRecording, setVoiceRecording] = useState(false)
  const [voiceStarting, setVoiceStarting] = useState(false)
  const [voiceNote, setVoiceNote] = useState<VoiceNote | null>(null)
  const [voiceConsent, setVoiceConsent] = useState(() => {
    try { return localStorage.getItem('our-moments-voice-consent') === 'granted' } catch { return false }
  })
  const [voiceConsentOpen, setVoiceConsentOpen] = useState(false)
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const groupAvatarInputRef = useRef<HTMLInputElement>(null)
  const voiceRecorderRef = useRef<MediaRecorder | null>(null)
  const voiceStreamRef = useRef<MediaStream | null>(null)
  const cancelledRecorderRef = useRef<MediaRecorder | null>(null)
  const voiceStartRequestRef = useRef(0)
  const bottomRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const olderScrollRef = useRef<{ height: number; top: number } | null>(null)
  const onlineMemberIds = new Set(onlineMembers.map((member) => member.id))

  useEffect(() => {
    let active = true
    void fetch('/api/chat/calls/config')
      .then(async (response) => {
        if (!response.ok) throw new Error(`Call service config failed (${response.status}).`)
        const payload: unknown = await response.json()
        if (!payload || typeof payload !== 'object' || !('enabled' in payload) || typeof payload.enabled !== 'boolean') {
          throw new Error('Call service returned an invalid configuration.')
        }
        if (active) setCallServiceAvailable(payload.enabled)
      })
      .catch((error) => {
        console.error('Could not check call service availability:', error)
        if (active) setCallServiceAvailable(false)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const previewUrl = voiceNote?.previewUrl
    return () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }
  }, [voiceNote])
  useEffect(() => () => {
    voiceStartRequestRef.current += 1
    const recorder = voiceRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      cancelledRecorderRef.current = recorder
      recorder.stop()
    }
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  const loadGroups = useCallback(async (userId: string): Promise<ChatGroup[]> => {
    const client = supabase
    if (!client) return []
    const { data: membershipRows, error: membershipError } = await client.from('chat_group_members').select('group_id').eq('user_id', userId)
    if (membershipError) {
      onNotice(`Couldn't load your group chats: ${membershipError.message}`)
      return []
    }
    const groupIds = [...new Set(membershipRows.map((row) => row.group_id))]
    if (!groupIds.length) { setGroups([]); return [] }
    const [groupsResult, membersResult] = await Promise.all([
      client.from('chat_groups').select('id,title,created_by,avatar_path').in('id', groupIds),
      client.from('chat_group_members').select('group_id,user_id').in('group_id', groupIds),
    ])
    let groupRows: Array<{ id: string; title: string; created_by: string; avatar_path: string | null }>
    if (groupsResult.error && isMissingColumn(groupsResult.error, 'avatar_path')) {
      console.warn('Group avatar column is unavailable; loading legacy group details.', groupsResult.error)
      const legacyGroups = await client.from('chat_groups').select('id,title,created_by').in('id', groupIds)
      if (legacyGroups.error) {
        onNotice("Couldn't load your group chats. Please try again.")
        return []
      }
      groupRows = legacyGroups.data.map((group) => ({ ...group, avatar_path: null }))
    } else if (groupsResult.error || !groupsResult.data) {
      console.error('Could not load group details:', groupsResult.error ?? 'The server returned incomplete data.')
      onNotice("Couldn't load your group chats. Please try again.")
      return []
    } else {
      groupRows = groupsResult.data
    }
    if (membersResult.error || !membersResult.data) {
      console.error('Could not load group members:', membersResult.error ?? 'The server returned incomplete data.')
      onNotice("Couldn't load your group chats. Please try again.")
      return []
    }
    const memberIdsByGroup = new Map<string, string[]>()
    membersResult.data.forEach((member) => {
      const current = memberIdsByGroup.get(member.group_id) ?? []
      current.push(member.user_id)
      memberIdsByGroup.set(member.group_id, current)
    })
    const groupsWithMembers = groupRows.map((group) => {
      const memberIds = memberIdsByGroup.get(group.id) ?? []
      return { ...group, memberIds, memberCount: memberIds.length }
    })
    const loadedGroups = await Promise.all(groupsWithMembers.map(async (group) => {
      if (!group.avatar_path) return group
      const { data: signed, error: avatarError } = await client.storage.from('moments').createSignedUrl(group.avatar_path, 86400)
      if (avatarError) {
        console.error('Could not load a group photo:', avatarError)
        onNotice("Couldn't load a group photo. Please try again.")
      }
      return { ...group, avatarUrl: signed?.signedUrl }
    }))
    setGroups(loadedGroups)
    setSelectedGroup((current) => current ? loadedGroups.find((group) => group.id === current.id) ?? null : null)
    return loadedGroups
  }, [onNotice])

  const loadChatInbox = useCallback(async () => {
    const client = supabase
    if (!client) return
    const { data, error } = await client.rpc('read_chat_inbox', { result_limit: 200 })
    if (error && isMissingChatRpc(error)) {
      setChatUpgradeAvailable(false)
      console.warn('Chat inbox RPC is unavailable; using the legacy inbox query.', error)
      try {
        const { data: userData, error: userError } = await client.auth.getUser()
        if (userError || !userData.user) throw userError ?? new Error('No signed-in user.')
        const userId = userData.user.id
        const { data: friendshipRows, error: friendshipError } = await client.from('friendships').select('friend_id').eq('user_id', userId)
        if (friendshipError) throw friendshipError
        const friendIds = friendshipRows.map((row) => row.friend_id)
        const items = new Map<string, ChatInboxItem>(friendIds.map((friendId) => [friendId, {
          conversation_type: 'direct',
          conversation_id: friendId,
          peer_id: friendId,
          group_id: null,
          title: '',
          avatar_path: null,
          last_message_id: null,
          last_message_body: null,
          last_message_media_path: null,
          last_message_created_at: null,
          unread_count: 0,
          pinned: false,
        }]))
        if (friendIds.length) {
          const [sentResult, receivedResult] = await Promise.all([
            client.from('messages').select('id,sender_id,receiver_id,body,media_path,created_at,read_at').eq('sender_id', userId).in('receiver_id', friendIds),
            client.from('messages').select('id,sender_id,receiver_id,body,media_path,created_at,read_at').eq('receiver_id', userId).in('sender_id', friendIds),
          ])
          if (sentResult.error) throw sentResult.error
          if (receivedResult.error) throw receivedResult.error
          const directMessages = [...(sentResult.data ?? []), ...(receivedResult.data ?? [])]
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
          for (const message of directMessages) {
            const peerId = message.sender_id === userId ? message.receiver_id : message.sender_id
            const item = items.get(peerId)
            if (!item) continue
            if (!item.last_message_created_at) {
              item.last_message_id = message.id
              item.last_message_body = message.body
              item.last_message_media_path = message.media_path
              item.last_message_created_at = message.created_at
            }
            if (message.receiver_id === userId && !message.read_at) item.unread_count += 1
          }
        }
        const groupItems: ChatInboxItem[] = []
        try {
          const { data: memberships, error: membershipError } = await client.from('chat_group_members').select('group_id').eq('user_id', userId)
          if (membershipError) throw membershipError
          const groupIds = [...new Set(memberships.map((membership) => membership.group_id))]
          if (groupIds.length) {
            const { data: groupMessages, error: groupMessagesError } = await client.from('chat_group_messages')
              .select('id,group_id,body,media_path,created_at')
              .in('group_id', groupIds)
              .order('created_at', { ascending: false })
              .limit(1000)
            if (groupMessagesError) throw groupMessagesError
            const latestByGroup = new Map<string, typeof groupMessages[number]>()
            for (const message of groupMessages) {
              if (!latestByGroup.has(message.group_id)) latestByGroup.set(message.group_id, message)
            }
            for (const groupId of groupIds) {
              const latest = latestByGroup.get(groupId)
              groupItems.push({
                conversation_type: 'group',
                conversation_id: groupId,
                peer_id: null,
                group_id: groupId,
                title: '',
                avatar_path: null,
                last_message_id: latest?.id ?? null,
                last_message_body: latest?.body ?? null,
                last_message_media_path: latest?.media_path ?? null,
                last_message_created_at: latest?.created_at ?? null,
                unread_count: 0,
                pinned: false,
              })
            }
          }
        } catch (groupError) {
          console.error('Could not refresh group summaries using the legacy query:', groupError)
          onNotice("Couldn't refresh group conversations. Please try again.")
        }
        setInboxItems([...items.values(), ...groupItems])
      } catch (fallbackError) {
        console.error('Could not refresh chat summaries using the legacy query:', fallbackError)
        onNotice("Couldn't refresh your conversation list. Please try again.")
      }
      return
    }
    if (error || !Array.isArray(data)) {
      console.error('Could not refresh chat summaries:', error ?? 'The server returned incomplete data.')
      onNotice("Couldn't refresh your conversation list. Please try again.")
      return
    }
    setChatUpgradeAvailable(true)
    setInboxItems(data as ChatInboxItem[])
  }, [onNotice])

  const markMessageDelivered = useCallback(async (messageId: string, groupMessage: boolean) => {
    const client = supabase
    if (!client || !currentUserId || !chatUpgradeAvailable) return
    const result = groupMessage
      ? await client.from('chat_group_message_receipts')
        .update({ delivered_at: new Date().toISOString() })
        .eq('message_id', messageId).eq('user_id', currentUserId).is('delivered_at', null)
      : await client.from('messages')
        .update({ delivered_at: new Date().toISOString() })
        .eq('id', messageId).eq('receiver_id', currentUserId).is('delivered_at', null)
    if (result.error) {
      console.error('Could not mark a message delivered:', result.error)
    }
  }, [chatUpgradeAvailable, currentUserId])

  useEffect(() => {
    if (!supabase || !email) return
    let active = true
    const loadMembers = async () => {
      const { data: user, error: userError } = await supabase!.auth.getUser()
      if (userError || !user.user) { onNotice(`Couldn't open your inbox: ${userError?.message ?? 'Please sign in again.'}`); return }
      const { data, error } = await supabase!.from('friendships').select('friend_id').eq('user_id', user.user.id)
      if (error) { onNotice(`Couldn't load your friends: ${error.message}`); return }
      if (!active) return
      const { names, error: namesError } = await loadProfileNames(data.map((row) => row.friend_id))
      if (namesError) { onNotice(`Couldn't load friend names: ${namesError.message}`); return }
      const avatarUrls = await loadProfileAvatars(data.map((row) => row.friend_id), onNotice)
      if (!active) return
      const profiles = data.map((row) => ({ id: row.friend_id, name: names.get(row.friend_id) || 'A friend', avatarUrl: avatarUrls.get(row.friend_id) }))
      const loadedGroups = await loadGroups(user.user.id)
      if (!active) return
      setCurrentUserId(user.user.id)
      setFriends(profiles)
      setSelectedFriend((current) => current && profiles.some((friend) => friend.id === current.id) ? current : profiles[0] ?? null)
      setSelectedGroup((current) => current ? loadedGroups.find((group) => group.id === current.id) ?? null : null)
      void loadChatInbox()
    }
    void loadMembers()
    return () => { active = false }
  }, [email, loadChatInbox, loadGroups, onNotice])

  useEffect(() => {
    const client = supabase
    if (!client || !currentUserId) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    let retryTimer: number | undefined
    const subscribe = (retryAttempt = 0) => {
      const currentChannel = client.channel(`chat-group-members-${currentUserId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_members' }, () => { void loadGroups(currentUserId) })
      channel = currentChannel
      currentChannel.subscribe((status) => {
        if (!active || (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT')) return
        console.warn('Group-members channel failed:', status)
        if (retryAttempt === 0) {
          retryTimer = window.setTimeout(() => {
            if (!active) return
            void client.removeChannel(currentChannel)
            subscribe(1)
          }, 5000)
        }
      })
    }
    subscribe()
    return () => {
      active = false
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      if (channel) void client.removeChannel(channel)
    }
  }, [currentUserId, loadGroups])

  useEffect(() => {
    const client = supabase
    if (!client || !currentUserId) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    let retryTimer: number | undefined
    const subscribe = (retryAttempt = 0) => {
      const currentChannel = client.channel(`chat-inbox-${currentUserId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, (payload) => {
          const row = payload.new
          if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string' && 'receiver_id' in row && row.receiver_id === currentUserId && !('delivered_at' in row && row.delivered_at)) {
            void markMessageDelivered(row.id, false)
          }
          void loadChatInbox()
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_messages' }, (payload) => {
          const row = payload.new
          if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string' && 'sender_id' in row && row.sender_id !== currentUserId) {
            void markMessageDelivered(row.id, true)
          }
          void loadChatInbox()
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_groups' }, () => { void loadChatInbox(); void loadGroups(currentUserId) })
      if (chatUpgradeAvailable) {
        currentChannel
          .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_message_receipts' }, () => { void loadChatInbox() })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_pins', filter: `user_id=eq.${currentUserId}` }, () => { void loadChatInbox() })
      }
      channel = currentChannel
      currentChannel.subscribe((status) => {
        if (!active || (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT')) return
        console.warn('Chat inbox channel failed:', status)
        if (retryAttempt === 0) {
          retryTimer = window.setTimeout(() => {
            if (!active) return
            void client.removeChannel(currentChannel)
            subscribe(1)
          }, 5000)
        }
      })
    }
    subscribe()
    return () => {
      active = false
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      if (channel) void client.removeChannel(channel)
    }
  }, [chatUpgradeAvailable, currentUserId, loadChatInbox, loadGroups, markMessageDelivered])

  const selectedGroupId = selectedGroup?.id
  useEffect(() => {
    const client = supabase
    if (!client || !selectedGroupId) return
    let active = true
    const loadGroupMemberNames = async () => {
      const { data, error } = await client.from('chat_group_members').select('user_id').eq('group_id', selectedGroupId)
      if (error) { onNotice(`Couldn't load group members: ${error.message}`); return }
      const { names, error: namesError } = await loadProfileNames(data.map((member) => member.user_id))
      if (namesError) { onNotice(`Couldn't load group member names: ${namesError.message}`); return }
      const avatars = await loadProfileAvatars(data.map((member) => member.user_id), onNotice)
      if (active) {
        setGroupMemberNames(Object.fromEntries(names))
        setGroupMemberAvatarUrls(Object.fromEntries(avatars))
      }
    }
    void loadGroupMemberNames()
    return () => { active = false }
  }, [onNotice, selectedGroupId])

  const loadMessages = useCallback(async () => {
    const client = supabase
    if (!client || !currentUserId || (!selectedFriend && !selectedGroup)) return
    let rows: ChatMessage[]
    let legacyRead = false
    if (selectedGroup) {
      const { data, error } = await client.rpc('read_group_conversation_page', {
        target_group: selectedGroup.id, before_created_at: null, before_message_id: null, page_size: 50,
      })
      if (error && isMissingChatRpc(error)) {
        console.warn('Group conversation page RPC is unavailable; using the legacy query.', error)
        const legacy = await client.from('chat_group_messages').select('*')
          .eq('group_id', selectedGroup.id).order('created_at', { ascending: false }).limit(50)
        if (legacy.error) {
          console.error('Could not load this group chat using the legacy query:', legacy.error)
          onNotice("Couldn't load this group chat. Please try again.")
          return
        }
        legacyRead = true
        rows = (legacy.data ?? []).filter(isGroupChatMessage).reverse()
        if (rows.length !== (legacy.data ?? []).length) { onNotice('The server returned an invalid group message.'); return }
      } else if (error) {
        console.error('Could not load this group chat:', error)
        onNotice("Couldn't load this group chat. Please try again.")
        return
      } else {
        if (!Array.isArray(data)) { onNotice('The server returned an invalid group chat.'); return }
        rows = data.filter(isGroupChatMessage).reverse()
        if (rows.length !== data.length) { onNotice('The server returned an invalid group message.'); return }
      }
    } else {
      const { data, error } = await client.rpc('read_conversation_page', {
        other_user: selectedFriend!.id, before_created_at: null, before_message_id: null, page_size: 50,
      })
      if (error && isMissingChatRpc(error)) {
        console.warn('Conversation page RPC is unavailable; using the legacy conversation RPC.', error)
        const legacy = await client.rpc('read_conversation', { other_user: selectedFriend!.id, page_size: 200 })
        if (legacy.error) {
          console.error('Could not load this conversation using the legacy RPC:', legacy.error)
          onNotice("Couldn't load this conversation. Please try again.")
          return
        }
        legacyRead = true
        if (!Array.isArray(legacy.data)) { onNotice('The server returned an invalid conversation.'); return }
        rows = legacy.data.filter(isChatMessage)
        if (rows.length !== legacy.data.length) { onNotice('The server returned an invalid message.'); return }
      } else if (error) {
        console.error('Could not load this conversation:', error)
        onNotice("Couldn't load this conversation. Please apply the chat update and try again.")
        return
      } else {
        if (!Array.isArray(data)) { onNotice('The server returned an invalid conversation.'); return }
        rows = data.filter(isChatMessage).reverse()
        if (rows.length !== data.length) { onNotice('The server returned an invalid message.'); return }
      }
    }
    setHasOlderMessages(!legacyRead && rows.length === 50)
    const messageIds = rows.map((message) => message.id)
    const [reactionsResult, receiptsResult] = messageIds.length && !legacyRead ? await Promise.all([
      client.from(selectedGroup ? 'chat_group_message_reactions' : 'chat_message_reactions')
        .select('message_id,user_id,emoji').in('message_id', messageIds),
      selectedGroup
        ? client.from('chat_group_message_receipts').select('message_id,user_id,delivered_at,seen_at').in('message_id', messageIds)
        : Promise.resolve({ data: [], error: null }),
    ]) : [{ data: [], error: null }, { data: [], error: null }]
    if (reactionsResult.error) {
      console.error('Could not load message reactions:', reactionsResult.error)
      onNotice("Couldn't load message reactions. Please try again.")
    }
    if (receiptsResult.error) {
      console.error('Could not load group message receipts:', receiptsResult.error)
      onNotice("Couldn't load message status. Please try again.")
    }
    const reactions = new Map<string, ChatReaction[]>()
    for (const reaction of reactionsResult.data ?? []) {
      const current = reactions.get(reaction.message_id) ?? []
      current.push(reaction)
      reactions.set(reaction.message_id, current)
    }
    const receipts = new Map<string, { deliveredCount: number; seenCount: number }>()
    for (const receipt of receiptsResult.data ?? []) {
      const current = receipts.get(receipt.message_id) ?? { deliveredCount: 0, seenCount: 0 }
      if (receipt.delivered_at) current.deliveredCount += 1
      if (receipt.seen_at) current.seenCount += 1
      receipts.set(receipt.message_id, current)
    }
    rows = rows.map((message) => ({
      ...message,
      reactions: reactions.get(message.id) ?? [],
      ...(selectedGroup ? receipts.get(message.id) ?? { deliveredCount: 0, seenCount: 0 } : {}),
    }))
    const withMedia = await signChatAttachments(client, rows, onNotice)
    setMessages(withMedia)
    if (selectedFriend) {
      const received = rows.filter((message) => message.receiver_id === currentUserId)
      const undelivered = received.filter((message) => !message.delivered_at).map((message) => message.id)
      const unread = received.filter((message) => !message.read_at).map((message) => message.id)
      const now = new Date().toISOString()
      if (!legacyRead && undelivered.length) {
        const { error: deliveredError } = await client.from('messages').update({ delivered_at: now }).in('id', undelivered)
        if (deliveredError) {
          console.error('Could not update message delivery status:', deliveredError)
          onNotice("Couldn't update message status. Please try again.")
        }
      }
      if (unread.length) {
        const { error: readError } = await client.from('messages').update({ read_at: now }).in('id', unread)
        if (readError) {
          console.error('Could not mark messages as read:', readError)
          onNotice("Couldn't mark messages as read. Please try again.")
        }
      }
    } else if (selectedGroup && messageIds.length && !legacyRead) {
      const { error: receiptError } = await client.rpc('mark_group_messages_seen', { target_group: selectedGroup.id, message_ids: messageIds })
      if (receiptError) {
        console.error('Could not mark group messages as seen:', receiptError)
        onNotice("Couldn't update group message status. Please try again.")
      }
    }
  }, [currentUserId, onNotice, selectedFriend, selectedGroup])

  const selectedFriendId = selectedFriend?.id
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setMessagesLoading(true)
    void loadMessages().finally(() => setMessagesLoading(false))
    const client = supabase
    if (!client || !currentUserId || (!selectedFriendId && !selectedGroupId)) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    let retryTimer: number | undefined
    const subscribe = (retryAttempt = 0) => {
      const currentChannel = client.channel(`messages-${currentUserId}-${selectedGroupId || selectedFriendId}`)
      if (selectedGroupId) {
        currentChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_messages', filter: `group_id=eq.${selectedGroupId}` }, () => { void loadMessages(); void loadChatInbox() })
        if (chatUpgradeAvailable) {
          currentChannel
            .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_message_reactions' }, () => { void loadMessages() })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_message_receipts' }, () => { void loadMessages() })
        }
      } else {
        currentChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, () => { void loadMessages(); void loadChatInbox() })
        if (chatUpgradeAvailable) currentChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_message_reactions' }, () => { void loadMessages() })
      }
      channel = currentChannel
      currentChannel.subscribe((status) => {
        if (!active || (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT')) return
        console.warn('Chat messages channel failed:', status)
        if (retryAttempt === 0) {
          retryTimer = window.setTimeout(() => {
            if (!active) return
            void client.removeChannel(currentChannel)
            subscribe(1)
          }, 5000)
        }
      })
      void loadChatInbox()
    }
    subscribe()
    return () => {
      active = false
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      if (channel) void client.removeChannel(channel)
    }
  }, [chatUpgradeAvailable, currentUserId, loadChatInbox, loadMessages, selectedFriendId, selectedGroupId])
  useEffect(() => {
    if (!currentUserId || (!selectedFriendId && !selectedGroupId)) return
    const refresh = window.setInterval(() => { void loadMessages(); void loadChatInbox() }, 30000)
    return () => window.clearInterval(refresh)
  }, [currentUserId, loadChatInbox, loadMessages, selectedFriendId, selectedGroupId])
  useEffect(() => {
    const container = messagesContainerRef.current
    const preserve = olderScrollRef.current
    if (container && preserve) {
      olderScrollRef.current = null
      container.scrollTop = preserve.top + (container.scrollHeight - preserve.height)
      return
    }
    if (jumpTargetId) {
      document.getElementById(`chat-message-${jumpTargetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      const clearJump = window.setTimeout(() => setJumpTargetId(null), 0)
      return () => window.clearTimeout(clearJump)
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [jumpTargetId, messages])

  const loadOlderMessages = async () => {
    const client = supabase
    const oldest = messages[0]
    if (!client || !oldest || loadingOlderMessages) return
    setLoadingOlderMessages(true)
    try {
      let data: unknown[] | null = null
      if (selectedGroup) {
        const result = await client.rpc('read_group_conversation_page', {
          target_group: selectedGroup.id, before_created_at: oldest.created_at, before_message_id: oldest.id, page_size: 50,
        })
        if (result.error) throw result.error
        data = result.data
      } else if (selectedFriend) {
        const result = await client.rpc('read_conversation_page', {
          other_user: selectedFriend.id, before_created_at: oldest.created_at, before_message_id: oldest.id, page_size: 50,
        })
        if (result.error) throw result.error
        data = result.data
      }
      if (!Array.isArray(data)) throw new Error('The server returned an invalid message page.')
      const parsed = data.filter(selectedGroup ? isGroupChatMessage : isChatMessage).reverse()
      if (parsed.length !== data.length) throw new Error('The server returned an invalid message.')
      setHasOlderMessages(parsed.length === 50)
      const withMedia = await signChatAttachments(client, parsed, onNotice)
      const container = messagesContainerRef.current
      if (container) olderScrollRef.current = { height: container.scrollHeight, top: container.scrollTop }
      setMessages((current) => [...withMedia, ...current.filter((item) => !parsed.some((older) => older.id === item.id))])
      const olderIds = parsed.map((message) => message.id)
      if (selectedGroup && olderIds.length) {
        const { error } = await client.rpc('mark_group_messages_seen', { target_group: selectedGroup.id, message_ids: olderIds })
        if (error) {
          console.error('Could not mark older group messages as seen:', error)
          onNotice("Couldn't update message status. Please try again.")
        }
      } else if (selectedFriend) {
        const unreadIds = parsed.filter((message) => message.receiver_id === currentUserId && !message.read_at).map((message) => message.id)
        if (unreadIds.length) {
          const { error } = await client.from('messages').update({ delivered_at: new Date().toISOString(), read_at: new Date().toISOString() }).in('id', unreadIds)
          if (error) {
            console.error('Could not mark older messages as read:', error)
            onNotice("Couldn't update message status. Please try again.")
          }
        }
      }
      void loadChatInbox()
    } catch (error) {
      console.error('Could not load older messages:', error)
      onNotice("Couldn't load older messages. Please try again.")
    } finally {
      setLoadingOlderMessages(false)
    }
  }

  const searchCurrentMessages = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = messageQuery.trim()
    if (!query || (!selectedGroup && !selectedFriend)) return
    setSearchBusy(true)
    try {
      const client = supabase
      if (!client) return
      const result = selectedGroup
        ? await client.rpc('search_group_messages', { target_group: selectedGroup.id, query_text: query, result_limit: 50 })
        : await client.rpc('search_direct_messages', { other_user: selectedFriend!.id, query_text: query, result_limit: 50 })
      if (result.error) throw result.error
      const parse = selectedGroup ? isGroupChatMessage : isChatMessage
      if (!Array.isArray(result.data) || result.data.some((row) => !parse(row))) throw new Error('The server returned invalid search results.')
      setSearchResults(result.data as ChatMessage[])
      setMessageSearchOpen(true)
    } catch (error) {
      console.error('Could not search this conversation:', error)
      onNotice("Couldn't search this conversation. Please try again.")
    } finally {
      setSearchBusy(false)
    }
  }

  const jumpToMessage = async (targetId: string) => {
    const client = supabase
    if (!client || (!selectedGroup && !selectedFriend)) return
    try {
      const result = selectedGroup
        ? await client.rpc('read_group_message_context', { target_group: selectedGroup.id, target_message: targetId, page_size: 50 })
        : await client.rpc('read_direct_message_context', { other_user: selectedFriend!.id, target_message: targetId, page_size: 50 })
      if (result.error) throw result.error
      const parse = selectedGroup ? isGroupChatMessage : isChatMessage
      if (!Array.isArray(result.data) || result.data.some((row) => !parse(row))) throw new Error('The server returned an invalid message context.')
      const withMedia = await signChatAttachments(client, result.data as ChatMessage[], onNotice)
      setMessages(withMedia)
      setHasOlderMessages(withMedia.length === 50)
      setJumpTargetId(targetId)
      setMessageSearchOpen(false)
      setMessageActionsId(null)
    } catch (error) {
      console.error('Could not open the selected message:', error)
      onNotice("Couldn't open that message. Please try again.")
    }
  }

  const toggleMessageReaction = async (message: ChatMessage, emoji: string) => {
    const client = supabase
    if (!client || !currentUserId) return
    const existing = message.reactions?.find((reaction) => reaction.user_id === currentUserId)
    const table = selectedGroup ? 'chat_group_message_reactions' : 'chat_message_reactions'
    try {
      const result = existing?.emoji === emoji
        ? await client.from(table).delete().eq('message_id', message.id).eq('user_id', currentUserId)
        : await client.from(table).upsert({ message_id: message.id, user_id: currentUserId, emoji }, { onConflict: 'message_id,user_id' })
      if (result.error) throw result.error
      await loadMessages()
    } catch (error) {
      console.error('Could not update message reaction:', error)
      onNotice("Couldn't update your reaction. Please try again.")
    }
  }

  const toggleCurrentChatPin = async () => {
    const client = supabase
    const conversationType = selectedGroup ? 'group' : 'direct'
    const conversationId = selectedGroup?.id ?? selectedFriend?.id
    if (!client || !conversationId) return
    const existing = inboxItems.find((item) => item.conversation_type === conversationType && item.conversation_id === conversationId)
    try {
      const result = existing?.pinned
        ? await client.from('chat_pins').delete().eq('conversation_type', conversationType).eq('conversation_id', conversationId)
        : await client.from('chat_pins').insert({ user_id: currentUserId, conversation_type: conversationType, conversation_id: conversationId })
      if (result.error) throw result.error
      await loadChatInbox()
      onNotice(existing?.pinned ? 'Conversation unpinned.' : 'Conversation pinned to the top.')
    } catch (error) {
      console.error('Could not update the conversation pin:', error)
      onNotice("Couldn't update this pin. Please try again.")
    }
  }

  const startChatCall = async (mediaType: 'audio' | 'video') => {
    const client = supabase
    const conversationType = selectedGroup ? 'group' : 'direct'
    const conversationId = selectedGroup?.id ?? selectedFriend?.id
    if (!client || !currentUserId || !conversationId || callActionBusy || chatCallsDatabaseReady !== true) return
    setCallActionBusy(true)
    try {
      const { data, error } = await client.rpc('create_chat_call', {
        target_conversation: conversationId,
        requested_media_type: mediaType,
        requested_conversation_type: conversationType,
      })
      if (error) throw error
      if (typeof data !== 'string') throw new Error('The server returned an invalid call.')
      onNotice(`Starting your ${mediaType} call…`)
    } catch (error) {
      console.error('Could not start a chat call:', error)
      onNotice("Couldn't start the call. Check your connection and try again.")
    } finally {
      setCallActionBusy(false)
    }
  }

  const discardVoiceRecording = () => {
    voiceStartRequestRef.current += 1
    const recorder = voiceRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      cancelledRecorderRef.current = recorder
      recorder.stop()
    }
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
    setVoiceRecording(false)
    setVoiceStarting(false)
    setVoiceNote(null)
    setAttachmentSelected(false)
  }
  const startVoiceRecording = async () => {
    if (voiceRecording) {
      voiceRecorderRef.current?.stop()
      return
    }
    if (voiceStarting || sending || editingMessageId) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotice('Voice recording is not supported in this browser.')
      return
    }
    const requestId = ++voiceStartRequestRef.current
    setVoiceStarting(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (requestId !== voiceStartRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      voiceStreamRef.current = stream
      const mimeType = [
        'audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm',
      ].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => {
        cancelledRecorderRef.current = recorder
        if (recorder.state !== 'inactive') recorder.stop()
        onNotice('The voice recording failed. Please try again.')
      }
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop())
        if (voiceStreamRef.current === stream) voiceStreamRef.current = null
        if (voiceRecorderRef.current === recorder) {
          voiceRecorderRef.current = null
          setVoiceRecording(false)
        }
        if (cancelledRecorderRef.current === recorder) {
          cancelledRecorderRef.current = null
          return
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
        if (!blob.size) { onNotice('No audio was recorded. Please try again.'); return }
        const contentType = blob.type.split(';')[0]?.toLowerCase() || 'audio/webm'
        const extension = contentType === 'audio/mp4' ? 'm4a'
          : contentType === 'audio/webm' ? 'webm'
            : contentType === 'audio/ogg' ? 'ogg' : null
        if (!extension) { onNotice('This browser recorded an unsupported audio format.'); return }
        const file = new File([blob], `voice-${crypto.randomUUID()}.${extension}`, { type: contentType })
        if (file.size > 50 * 1024 * 1024) { onNotice('Voice recordings must be smaller than 50 MB.'); return }
        setVoiceNote({ file, previewUrl: URL.createObjectURL(file) })
        setAttachmentSelected(true)
      }
      if (attachmentInputRef.current) attachmentInputRef.current.value = ''
      setAttachmentSelected(false)
      setVoiceNote(null)
      voiceRecorderRef.current = recorder
      recorder.start()
      setVoiceRecording(true)
    } catch (error) {
      if (requestId === voiceStartRequestRef.current) {
        voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
        voiceStreamRef.current = null
        setVoiceRecording(false)
        onNotice(`Couldn't start voice recording: ${error instanceof Error ? error.message : 'Please check microphone access.'}`)
      }
    } finally {
      if (requestId === voiceStartRequestRef.current) setVoiceStarting(false)
    }
  }
  const toggleVoiceRecording = async () => {
    if (voiceRecording) {
      voiceRecorderRef.current?.stop()
      return
    }
    if (!voiceConsent) {
      setVoiceConsentOpen(true)
      return
    }
    await startVoiceRecording()
  }

  const openNewGroup = () => {
    discardVoiceRecording()
    setGroupTitle('')
    setSelectedGroupMemberIds([])
    setGroupDialogMode('create')
  }
  const openAddGroupMembers = () => {
    discardVoiceRecording()
    setSelectedGroupMemberIds([])
    setGroupDialogMode('add')
  }
  const openGroupDetails = () => {
    if (!selectedGroup) return
    setGroupDetailsTitle(selectedGroup.title)
    setGroupDetailsOpen(true)
  }
  const saveGroupDetails = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const client = supabase
    if (!client || !selectedGroup || selectedGroup.created_by !== currentUserId) return
    if (savingGroupDetails) return
    const form = new FormData(event.currentTarget)
    const file = form.get('groupPhoto')
    const photo = file instanceof File && file.size > 0 ? file : null
    const title = groupDetailsTitle.trim()
    if (!title) { onNotice('Give your group a name.'); return }
    if (photo && (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || photo.size > 10 * 1024 * 1024)) {
      onNotice('Choose a JPEG, PNG or WebP group photo smaller than 10 MB.')
      return
    }
    setSavingGroupDetails(true)
    let uploadedPath: string | null = null
    try {
      let avatarPath = selectedGroup.avatar_path
      if (photo) {
        const extension = photo.type === 'image/jpeg' ? 'jpeg' : photo.type.split('/')[1]
        uploadedPath = `group-avatars/${selectedGroup.id}/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await client.storage.from('moments').upload(uploadedPath, photo, { contentType: photo.type })
        if (uploadError) throw uploadError
        avatarPath = uploadedPath
      }
      const { error } = await client.rpc('update_chat_group', {
        target_group: selectedGroup.id, group_title: title, group_avatar_path: avatarPath,
      })
      if (error) throw error
      await loadGroups(currentUserId)
      if (uploadedPath && selectedGroup.avatar_path) {
        const { error: removeError } = await client.storage.from('moments').remove([selectedGroup.avatar_path])
        if (removeError) {
          console.error('Could not remove the previous group photo:', removeError)
          onNotice('Group details were saved, but the previous photo could not be removed.')
        }
      }
      setGroupDetailsOpen(false)
      void loadChatInbox()
      onNotice('Group details updated.')
    } catch (error) {
      console.error('Could not update group details:', error)
      if (uploadedPath) {
        const { error: cleanupError } = await client.storage.from('moments').remove([uploadedPath])
        if (cleanupError) console.error('Could not clean up an unused group photo:', cleanupError)
      }
      onNotice("Couldn't update the group. Please try again.")
    } finally {
      setSavingGroupDetails(false)
      if (groupAvatarInputRef.current) groupAvatarInputRef.current.value = ''
    }
  }
  const removeGroupMember = async () => {
    const client = supabase
    const group = selectedGroup
    const target = groupMemberToRemove
    if (!client || !group || !target || removingMemberId) return
    setRemovingMemberId(target.id)
    try {
      const { error } = await client.rpc('remove_chat_group_member', { target_group: group.id, target_user: target.id })
      if (error) throw error
      await loadGroups(currentUserId)
      setGroupMemberToRemove(null)
      if (target.id === currentUserId) {
        setSelectedGroup(null)
        setMessages([])
        onNotice('You left the group.')
      } else {
        onNotice(`${target.name} was removed from the group.`)
      }
    } catch (error) {
      console.error('Could not update group membership:', error)
      onNotice("Couldn't update group members. Please try again.")
    } finally {
      setRemovingMemberId(null)
    }
  }
  const availableGroupFriends = groupDialogMode === 'add' && selectedGroup
    ? friends.filter((friend) => !selectedGroup.memberIds.includes(friend.id))
    : friends
  const groupMemberLimit = groupDialogMode === 'add' && selectedGroup ? 30 - selectedGroup.memberCount : 29
  const saveGroupMembers = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingGroup) return
    const client = supabase
    if (!client || !currentUserId) { onSignIn(); return }
    if (selectedGroupMemberIds.length === 0) { onNotice('Choose at least one friend.'); return }
    if (selectedGroupMemberIds.length > groupMemberLimit) { onNotice('Groups can have up to 30 members.'); return }
    if (groupDialogMode === 'create' && !groupTitle.trim()) { onNotice('Give your group a name.'); return }
    if (groupDialogMode === 'add' && !selectedGroup) return
    setSavingGroup(true)
    try {
      let groupId = selectedGroup?.id
      if (groupDialogMode === 'create') {
        const { data, error } = await client.rpc('create_chat_group', {
          group_title: groupTitle.trim(), member_ids: selectedGroupMemberIds,
        })
        if (error) throw error
        if (typeof data !== 'string') throw new Error('The server returned an invalid group.')
        groupId = data
      } else {
        const { error } = await client.rpc('add_chat_group_members', {
          target_group: selectedGroup!.id, member_ids: selectedGroupMemberIds,
        })
        if (error) throw error
      }
      const loadedGroups = await loadGroups(currentUserId)
      const loadedGroup = loadedGroups.find((group) => group.id === groupId)
      const fallbackGroup: ChatGroup = groupDialogMode === 'create'
        ? { id: groupId!, title: groupTitle.trim(), created_by: currentUserId, avatar_path: null, memberIds: [currentUserId, ...selectedGroupMemberIds], memberCount: selectedGroupMemberIds.length + 1 }
        : { ...selectedGroup!, memberIds: [...selectedGroup!.memberIds, ...selectedGroupMemberIds], memberCount: selectedGroup!.memberCount + selectedGroupMemberIds.length }
      setSelectedFriend(null)
      setSelectedGroup(loadedGroup ?? fallbackGroup)
      setMessages([])
      setReplyingTo(null)
      setEditingMessageId(null)
      setDraft('')
      setGroupDialogMode(null)
      setSelectedGroupMemberIds([])
      void loadChatInbox()
      onNotice(groupDialogMode === 'create' ? 'Your group chat is ready.' : 'Friends added to the group.')
    } catch (error) {
      onNotice(`Couldn't update the group: ${error instanceof Error ? error.message : 'Please try again.'}`)
    } finally { setSavingGroup(false) }
  }
  const selectFriend = (friend: FriendProfile) => {
    discardVoiceRecording()
    setMessageActionsId(null)
    setMessagesLoading(true)
    setSelectedFriend(friend)
    setSelectedGroup(null)
    setMessages([])
    setHasOlderMessages(false)
    setReplyingTo(null)
    setMessageSearchOpen(false)
    setSearchResults([])
    setEditingMessageId(null)
    setDraft('')
    setAttachmentSelected(false)
    setSelectedGifFile(null)
    if (attachmentInputRef.current) attachmentInputRef.current.value = ''
  }
  const selectGroup = (group: ChatGroup) => {
    discardVoiceRecording()
    setMessageActionsId(null)
    setMessagesLoading(true)
    setSelectedFriend(null)
    setSelectedGroup(group)
    setMessages([])
    setHasOlderMessages(false)
    setReplyingTo(null)
    setMessageSearchOpen(false)
    setSearchResults([])
    setEditingMessageId(null)
    setDraft('')
    setAttachmentSelected(false)
    setSelectedGifFile(null)
    if (attachmentInputRef.current) attachmentInputRef.current.value = ''
  }

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (sending) return
    if (voiceRecording || voiceStarting) { onNotice('Stop the voice recording before sending.'); return }
    if (!supabase || !currentUserId || (!selectedFriend && !selectedGroup)) { onSignIn(); return }
    const form = event.currentTarget
    if (editingMessageId) {
      const body = draft.trim()
      if (!body) return
      setSending(true)
      try {
        const messageTable = selectedGroup ? 'chat_group_messages' : 'messages'
        const { data, error } = await supabase.from(messageTable).update({ body })
          .eq('id', editingMessageId).eq('sender_id', currentUserId).select('id').maybeSingle()
        if (error) throw error
        if (!data) throw new Error('This message is no longer available to edit.')
        setEditingMessageId(null)
        setDraft('')
        setAttachmentSelected(false)
        form.reset()
        await loadMessages()
        await loadChatInbox()
      } catch (error) {
        onNotice(`Couldn't edit your message: ${error instanceof Error ? error.message : 'Something went wrong.'}`)
      } finally { setSending(false) }
      return
    }
    const inputFile = (new FormData(form)).get('attachment')
    const sourceFile = voiceNote?.file ?? selectedGifFile ?? (inputFile instanceof File && inputFile.size > 0 ? inputFile : null)
    if (!draft.trim() && !sourceFile) return
    setSending(true)
    let mediaPath: string | null = null
    try {
      if (sourceFile) {
        if (sourceFile.size > 50 * 1024 * 1024) throw new Error('Choose an attachment smaller than 50 MB.')
        const isAudio = sourceFile.type.toLowerCase().startsWith('audio/')
        const file = isAudio ? sourceFile : await toBrowserCompatibleImage(sourceFile)
        if (file.size > 50 * 1024 * 1024) throw new Error('Choose a photo, video or voice recording smaller than 50 MB.')
        const contentType = file.type.toLowerCase()
        const supportedAudioTypes = ['audio/webm', 'audio/mp4', 'audio/ogg']
        const supportedPhotoVideoTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime']
        if (isAudio ? !supportedAudioTypes.includes(contentType) : !supportedPhotoVideoTypes.includes(contentType)) {
          throw new Error('Choose a supported photo, video or voice recording.')
        }
        const extension = contentType === 'audio/mp4' ? 'm4a' : contentType.split('/')[1] || 'bin'
        mediaPath = selectedGroup
          ? `${currentUserId}/group-messages/${selectedGroup.id}/${crypto.randomUUID()}.${extension}`
          : `${currentUserId}/messages/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await supabase.storage.from('moments').upload(mediaPath, file, { contentType })
        if (uploadError) throw uploadError
      }
      const { error } = selectedGroup
        ? await supabase.from('chat_group_messages').insert({
          group_id: selectedGroup.id, sender_id: currentUserId, body: draft.trim(), media_path: mediaPath,
          ...(replyingTo ? { reply_to_message_id: replyingTo.id } : {}),
        })
        : await supabase.from('messages').insert({
          sender_id: currentUserId, receiver_id: selectedFriend!.id, body: draft.trim(), media_path: mediaPath,
          ...(replyingTo ? { reply_to_message_id: replyingTo.id } : {}),
        })
      if (error) {
        if (mediaPath) await supabase.storage.from('moments').remove([mediaPath])
        throw error
      }
      setDraft('')
      setAttachmentSelected(false)
      setVoiceNote(null)
      setSelectedGifFile(null)
      setReplyingTo(null)
      form.reset()
      await loadMessages()
      await loadChatInbox()
    } catch (error) {
      console.error('Could not send your message:', error)
      onNotice("Couldn't send your message. Please check your connection and try again.")
    } finally { setSending(false) }
  }

  const deleteMessage = async (message: ChatMessage) => {
    if (!supabase || message.sender_id !== currentUserId) return
    setDeletingMessageId(message.id)
    try {
      const messageTable = selectedGroup ? 'chat_group_messages' : 'messages'
      const { data, error } = await supabase.from(messageTable).delete()
        .eq('id', message.id).eq('sender_id', currentUserId).select('id').maybeSingle()
      if (error) throw error
      if (!data) throw new Error('This message is no longer available to delete.')
      if (editingMessageId === message.id) {
        setEditingMessageId(null)
        setDraft('')
      }
      setDeleteMessageTarget(null)
      setMessageActionsId(null)
      if (message.media_path) {
        const { error: mediaError } = await supabase.storage.from('moments').remove([message.media_path])
        if (mediaError) onNotice(`Message deleted, but its attachment couldn't be removed: ${mediaError.message}`)
      }
      await loadMessages()
      await loadChatInbox()
    } catch (error) {
      onNotice(`Couldn't delete your message: ${error instanceof Error ? error.message : 'Something went wrong.'}`)
    } finally { setDeletingMessageId(null) }
  }

  const editMessage = (message: ChatMessage) => {
    discardVoiceRecording()
    setEditingMessageId(message.id)
    setDraft(message.body)
    setReplyingTo(null)
    setAttachmentSelected(false)
    setSelectedGifFile(null)
    if (attachmentInputRef.current) attachmentInputRef.current.value = ''
  }

  const inboxFor = (type: 'direct' | 'group', id: string) => inboxItems.find((item) => item.conversation_type === type && item.conversation_id === id)
  const formatInboxTime = (date: string | null | undefined) => date ? new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
  const inboxPreview = (item: ChatInboxItem | undefined) => item
    ? item.last_message_body || (item.last_message_media_path ? 'Attachment' : 'Start a conversation')
    : 'Start a conversation'
  const filteredFriends = friends
    .filter((friend) => {
      const summary = inboxFor('direct', friend.id)
      const term = conversationFilter.trim().toLowerCase()
      return !term || friend.name.toLowerCase().includes(term) || inboxPreview(summary).toLowerCase().includes(term)
    })
    .sort((a, b) => {
      const first = inboxFor('direct', a.id)
      const second = inboxFor('direct', b.id)
      if (first?.pinned !== second?.pinned) return first?.pinned ? -1 : 1
      return new Date(second?.last_message_created_at ?? 0).getTime() - new Date(first?.last_message_created_at ?? 0).getTime()
    })
  const filteredGroups = groups
    .filter((group) => {
      const summary = inboxFor('group', group.id)
      const term = conversationFilter.trim().toLowerCase()
      return !term || group.title.toLowerCase().includes(term) || inboxPreview(summary).toLowerCase().includes(term)
    })
    .sort((a, b) => {
      const first = inboxFor('group', a.id)
      const second = inboxFor('group', b.id)
      if (first?.pinned !== second?.pinned) return first?.pinned ? -1 : 1
      return new Date(second?.last_message_created_at ?? 0).getTime() - new Date(first?.last_message_created_at ?? 0).getTime()
    })
  if (!supabase || !email) return <div className="utility-card message-empty"><span className="utility-icon"><MessageCircle size={21} /></span><p className="eyebrow">A QUIET LITTLE INBOX</p><h2>Good conversations start somewhere.</h2><p>Sign in to send private messages and photos to friends in your shared space.</p><button className="primary-btn" onClick={onSignIn}>Sign in to your private space</button></div>
  if (!friends.length && !groups.length) return <div className="utility-card message-empty"><span className="utility-icon"><MessageCircle size={21} /></span><p className="eyebrow">A QUIET LITTLE INBOX</p><h2>Your conversations start with a friend.</h2><p>Add a friend to start a private chat with messages, photos, and videos.</p><button className="primary-btn" onClick={onFriends}><Users size={16} /> Find your people</button></div>

  return <>
    <section className="chat-panel utility-card">
      <aside className="chat-people">
        <div className="chat-people-heading"><p className="eyebrow">CHATS</p><button className="icon-btn tiny" onClick={openNewGroup} disabled={!friends.length} aria-label="Create a group chat" title="Create a group chat"><Plus size={16} /></button></div>
        <label className="chat-list-search"><Search size={14} /><input value={conversationFilter} onChange={(event) => setConversationFilter(event.target.value)} placeholder="Find a conversation" aria-label="Find a conversation" /></label>
        {filteredFriends.map((friend) => {
          const summary = inboxFor('direct', friend.id)
          return <button key={friend.id} className={`chat-person ${selectedFriend?.id === friend.id ? 'active' : ''}`} onClick={() => selectFriend(friend)}>
            <ProfileAvatar url={friend.avatarUrl} fallback={friend.name.slice(0, 1).toUpperCase()} />
            <span className="chat-person-copy"><b className="name-with-presence">{friend.name}{onlineMemberIds.has(friend.id) && <span className="online-dot" role="img" aria-label="Online" />}</b><small>{inboxPreview(summary)}</small></span>
            <span className="chat-person-meta">{summary?.unread_count ? <i>{summary.unread_count}</i> : null}<small>{formatInboxTime(summary?.last_message_created_at)}</small></span>
          </button>
        })}
        {filteredGroups.length > 0 && <p className="eyebrow chat-group-label">GROUP CHATS</p>}
        {filteredGroups.map((group) => {
          const summary = inboxFor('group', group.id)
          return <button key={group.id} className={`chat-person ${selectedGroup?.id === group.id ? 'active' : ''}`} onClick={() => selectGroup(group)}>
            <ProfileAvatar url={group.avatarUrl} fallback="G" className="chat-group-avatar" />
            <span className="chat-person-copy"><b>{group.title}</b><small>{inboxPreview(summary)}</small></span>
            <span className="chat-person-meta">{summary?.unread_count ? <i>{summary.unread_count}</i> : null}<small>{formatInboxTime(summary?.last_message_created_at)}</small></span>
          </button>
        })}
        {!filteredFriends.length && !filteredGroups.length && <small className="chat-list-empty">No matching conversations.</small>}
      </aside>
      <div className="chat-room">
        {(selectedFriend || selectedGroup) ? <>
          <header className="chat-header">
            {selectedGroup ? <ProfileAvatar url={selectedGroup.avatarUrl} fallback="G" className="chat-group-avatar" /> : <ProfileAvatar url={selectedFriend?.avatarUrl} fallback={selectedFriend?.name.slice(0, 1).toUpperCase() || 'A'} />}
            <div className="chat-header-copy"><b>{selectedGroup?.title || selectedFriend?.name}</b><small>{selectedGroup ? `${selectedGroup.memberCount} members · group chat` : 'Your private conversation'}</small></div>
            <div className="chat-header-tools">
              <button type="button" className="icon-btn tiny" onClick={() => void startChatCall('audio')} disabled={!callServiceAvailable || chatCallsDatabaseReady !== true || callActionBusy} aria-label={callServiceAvailable && chatCallsDatabaseReady ? 'Start audio call' : 'Audio calls unavailable'} title={callServiceAvailable && chatCallsDatabaseReady ? 'Start audio call' : 'Calls are unavailable right now'}><Phone size={16} /></button>
              <button type="button" className="icon-btn tiny" onClick={() => void startChatCall('video')} disabled={!callServiceAvailable || chatCallsDatabaseReady !== true || callActionBusy} aria-label={callServiceAvailable && chatCallsDatabaseReady ? 'Start video call' : 'Video calls unavailable'} title={callServiceAvailable && chatCallsDatabaseReady ? 'Start video call' : 'Calls are unavailable right now'}><Video size={16} /></button>
              <button type="button" className={`icon-btn tiny${inboxFor(selectedGroup ? 'group' : 'direct', selectedGroup?.id ?? selectedFriend!.id)?.pinned ? ' pinned' : ''}`} onClick={() => void toggleCurrentChatPin()} aria-label={inboxFor(selectedGroup ? 'group' : 'direct', selectedGroup?.id ?? selectedFriend!.id)?.pinned ? 'Unpin conversation' : 'Pin conversation'} title="Pin conversation"><Bookmark size={16} /></button>
              <button type="button" className="icon-btn tiny" onClick={() => { setMessageSearchOpen((open) => !open); setSearchResults([]) }} aria-label="Search messages" title="Search messages"><Search size={16} /></button>
              {selectedGroup && <button type="button" className="icon-btn tiny" onClick={openGroupDetails} aria-label="Group details and members" title="Group details"><Users size={16} /></button>}
              {selectedGroup?.created_by === currentUserId && selectedGroup.memberCount < 30 && <button className="secondary-btn chat-add-members" onClick={openAddGroupMembers} aria-label="Add people to group"><Plus size={14} /> Add people</button>}
            </div>
          </header>
          {messageSearchOpen && <div className="chat-search-area">
            <form className="chat-search-form" onSubmit={(event) => void searchCurrentMessages(event)}>
              <Search size={15} />
              <input value={messageQuery} onChange={(event) => setMessageQuery(event.target.value)} placeholder="Search in this conversation" aria-label="Search messages in this conversation" />
              <button type="submit" className="secondary-btn" disabled={searchBusy || !messageQuery.trim()}>{searchBusy ? 'Searching…' : 'Search'}</button>
              <button type="button" className="icon-btn tiny" onClick={() => { setMessageSearchOpen(false); setSearchResults([]) }} aria-label="Close message search"><X size={15} /></button>
            </form>
            {searchResults.length > 0 && <div className="chat-search-results" role="list" aria-label="Message search results">{searchResults.map((result) => <button type="button" role="listitem" key={result.id} onClick={() => void jumpToMessage(result.id)}><span>{result.body || 'Attachment'}</span><small>{new Date(result.created_at).toLocaleString()}</small></button>)}</div>}
            {!searchBusy && searchResults.length === 0 && messageQuery.trim() && <small className="chat-search-empty">No matching messages yet. Search to see results.</small>}
          </div>}
          <div className="chat-messages" ref={messagesContainerRef}>
            {hasOlderMessages && !messagesLoading && <button type="button" className="chat-load-older" onClick={() => void loadOlderMessages()} disabled={loadingOlderMessages}>{loadingOlderMessages ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
            {messagesLoading ? <div className="chat-message-skeletons" role="status" aria-label="Loading messages">{Array.from({ length: 4 }, (_, index) => <div className={`skeleton-chat-row${index % 2 ? ' mine' : ''}`} key={index} aria-hidden="true"><span className="skeleton-pulse skeleton-avatar" /><span className="skeleton-chat-bubble"><i className="skeleton-pulse skeleton-line" /><i className="skeleton-pulse skeleton-line short" /></span></div>)}</div> : messages.length === 0 ? <div className="chat-placeholder"><MessageCircle size={19} /><span>A little hello can go a long way.</span></div> : messages.map((message, index) => {
              const isMine = message.sender_id === currentUserId
              const senderName = isMine ? 'You' : selectedGroup ? groupMemberNames[message.sender_id] || 'A friend' : selectedFriend?.name || 'A friend'
              const senderAvatarUrl = isMine ? avatarUrl : selectedGroup ? groupMemberAvatarUrls[message.sender_id] : selectedFriend?.avatarUrl
              const sameSenderAsPrevious = messages[index - 1]?.sender_id === message.sender_id
              const actionsOpen = messageActionsId === message.id
              const reactions = [...new Set((message.reactions ?? []).map((reaction) => reaction.emoji))]
              const deliveryStatus = selectedGroup
                ? (message.seenCount === selectedGroup.memberCount - 1 ? 'Seen' : message.deliveredCount ? 'Delivered' : 'Sent')
                : message.read_at ? 'Seen' : message.delivered_at ? 'Delivered' : 'Sent'
              return <div id={`chat-message-${message.id}`} className={`chat-message-row ${isMine ? 'mine' : ''} ${actionsOpen ? 'actions-open' : ''} ${jumpTargetId === message.id ? 'jump-highlight' : ''}`} key={message.id} role="group" tabIndex={0} aria-label={`Message from ${senderName}`} aria-expanded={actionsOpen}
                onClick={(event) => {
                  if (!(event.target instanceof Element && event.target.closest('audio,video,button,input'))) {
                    setMessageActionsId((current) => current === message.id ? null : message.id)
                  }
                }}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault()
                    setMessageActionsId((current) => current === message.id ? null : message.id)
                  }
                }}>
                {sameSenderAsPrevious ? <span className="chat-message-avatar chat-avatar-spacer" aria-hidden="true" /> : <ProfileAvatar url={senderAvatarUrl} fallback={senderName.slice(0, 1).toUpperCase()} className="chat-message-avatar" />}
                <div className={`chat-bubble ${isMine ? 'mine' : ''}`}>
                  {selectedGroup && !isMine && !sameSenderAsPrevious && <b className="chat-sender">{senderName}</b>}
                  {message.reply_to_message_id && <button type="button" className="chat-reply-quote" onClick={() => void jumpToMessage(message.reply_to_message_id!)}><small>Replying to</small><span>{message.reply_excerpt || 'Original message'}</span></button>}
                  {message.mediaUrl && (message.mediaUrl.startsWith('video:') ? <video src={message.mediaUrl.slice(6)} controls playsInline aria-label={message.body || 'Video shared in chat'} /> : message.mediaUrl.startsWith('audio:') ? <VoiceMessagePlayer src={message.mediaUrl.slice(6)} /> : <img src={message.mediaUrl} alt={message.body || 'Photo shared in chat'} />)}
                  {message.body && <p dir="auto">{message.body}</p>}
                  <small className="chat-message-meta">{new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{message.updated_at !== message.created_at && ' · edited'}{isMine && ` · ${deliveryStatus}`}</small>
                  {reactions.length > 0 && <div className="chat-reactions">{reactions.map((emoji) => {
                    const count = message.reactions?.filter((reaction) => reaction.emoji === emoji).length ?? 0
                    const mine = message.reactions?.some((reaction) => reaction.emoji === emoji && reaction.user_id === currentUserId)
                    return <button type="button" key={emoji} className={mine ? 'reacted' : ''} onClick={(event) => { event.stopPropagation(); void toggleMessageReaction(message, emoji) }} aria-label={`${emoji}, ${count} reactions`} title={`${count} reaction${count === 1 ? '' : 's'}`}>{emoji} {count}</button>
                  })}</div>}
                  <div className="chat-message-actions" onClick={(event) => event.stopPropagation()}>
                    <button type="button" className="icon-btn tiny" onClick={() => { setReplyingTo(message); setMessageActionsId(null); setDraft('') }} aria-label="Reply to message" title="Reply"><Reply size={14} /></button>
                    <button type="button" className="icon-btn tiny" onClick={() => setReactionPickerId((current) => current === message.id ? null : message.id)} aria-label="Add reaction" title="Add reaction"><Heart size={14} /></button>
                    {isMine && message.body.trim() && <button type="button" className="icon-btn tiny" onClick={() => editMessage(message)} aria-label="Edit message" title="Edit message" disabled={Boolean(deletingMessageId)}><Pencil size={13} /></button>}
                    {isMine && <button type="button" className="icon-btn tiny" onClick={() => setDeleteMessageTarget(message)} aria-label="Unsend message" title="Unsend message" disabled={deletingMessageId === message.id}><Trash2 size={13} /></button>}
                  </div>
                  {reactionPickerId === message.id && <div className="chat-reaction-picker" onClick={(event) => event.stopPropagation()}>{['❤️', '😂', '👍', '😮', '😢', '🔥'].map((emoji) => <button type="button" key={emoji} onClick={() => { setReactionPickerId(null); void toggleMessageReaction(message, emoji) }} aria-label={`React with ${emoji}`}>{emoji}</button>)}</div>}
                </div>
              </div>
            })}<div ref={bottomRef} />
          </div>
          {replyingTo && <div className="chat-replying-preview"><span><small>Replying to {replyingTo.sender_id === currentUserId ? 'yourself' : selectedGroup ? groupMemberNames[replyingTo.sender_id] || 'a friend' : selectedFriend?.name}</small><b>{replyingTo.body || 'Attachment'}</b></span><button type="button" className="icon-btn tiny" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={15} /></button></div>}
          {(voiceRecording || voiceStarting) && <div className="chat-voice-recording" role="status"><span />{voiceStarting ? 'Waiting for microphone access…' : 'Recording voice message…'}</div>}
          {voiceNote && <div className="chat-voice-preview"><VoiceMessagePlayer src={voiceNote.previewUrl} label="Preview voice message" /><button type="button" className="icon-btn tiny" onClick={() => { setVoiceNote(null); setAttachmentSelected(false) }} aria-label="Remove voice recording" title="Remove voice recording"><X size={15} /></button></div>}
          {selectedGifFile && <div className="chat-selected-gif"><span>GIF ready to send · {selectedGifFile.name}</span><button type="button" className="icon-btn tiny" onClick={() => { setSelectedGifFile(null); setAttachmentSelected(false) }} aria-label="Remove selected GIF"><X size={15} /></button></div>}
          <form className="chat-compose" onSubmit={(event) => void sendMessage(event)}>
            {editingMessageId
              ? <button type="button" className="icon-btn tiny" onClick={() => { setEditingMessageId(null); setDraft(''); setAttachmentSelected(false); if (attachmentInputRef.current) attachmentInputRef.current.value = '' }} aria-label="Cancel editing"><X size={15} /></button>
              : <>
                <label className="chat-attach" aria-label="Attach a photo or video"><Plus size={18} /><input ref={attachmentInputRef} type="file" name="attachment" disabled={voiceRecording || voiceStarting} accept=".heic,.heif,image/heic,image/heif,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime" onChange={(event) => { const hasFile = Boolean(event.currentTarget.files?.length); setAttachmentSelected(hasFile); setSelectedGifFile(null); if (hasFile) setVoiceNote(null) }} /></label>
                <button type="button" className="chat-gif-button" onClick={() => setGiphyOpen(true)} disabled={sending || voiceRecording || voiceStarting}>GIF</button>
                <button type="button" className={`chat-voice-button${voiceRecording ? ' recording' : ''}`} onClick={() => void toggleVoiceRecording()} disabled={sending || voiceStarting} aria-label={voiceRecording ? 'Stop voice recording' : 'Record voice message'} title={voiceRecording ? 'Stop recording' : 'Record a voice message'}>{voiceRecording ? <Square size={15} fill="currentColor" /> : <Mic size={17} />}</button>
              </>}
            <input dir="auto" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={4000} placeholder={editingMessageId ? 'Edit your message…' : `Write to ${selectedGroup?.title || selectedFriend?.name}…`} aria-label={editingMessageId ? 'Edit message' : 'Message'} />
            <button className="primary-btn" disabled={sending || voiceRecording || voiceStarting || (!draft.trim() && !attachmentSelected)} aria-label={editingMessageId ? 'Save message' : 'Send message'}>{editingMessageId ? <Check size={16} /> : <Send size={16} />}</button>
          </form>
        </> : <div className="chat-placeholder"><MessageCircle size={19} /><span>Choose a conversation or create a group chat.</span></div>}
      </div>
    </section>
    {voiceConsentOpen && <Modal title="Allow voice messages" onClose={() => setVoiceConsentOpen(false)}>
      <div className="voice-consent-copy">
        <span className="voice-consent-icon"><Mic size={21} /></span>
        <p>This conversation can use your microphone to record and send private voice messages.</p>
        <small>Your browser will ask for microphone permission. You can stop recording at any time.</small>
      </div>
      <div className="voice-consent-actions">
        <button type="button" className="secondary-btn" onClick={() => setVoiceConsentOpen(false)}>Not now</button>
        <button type="button" className="primary-btn" onClick={() => {
          try { localStorage.setItem('our-moments-voice-consent', 'granted') } catch { /* Browser storage is optional. */ }
          setVoiceConsent(true)
          setVoiceConsentOpen(false)
          void startVoiceRecording()
        }}><Mic size={15} /> Allow and record</button>
      </div>
    </Modal>}
    {giphyOpen && <Modal title="GIFs and stickers" onClose={() => setGiphyOpen(false)}>
      <GiphyPicker
        onClose={() => setGiphyOpen(false)}
        onSelect={(file) => {
          setSelectedGifFile(file)
          setVoiceNote(null)
          setAttachmentSelected(true)
          if (attachmentInputRef.current) attachmentInputRef.current.value = ''
        }}
      />
    </Modal>}
    {groupDialogMode && <Modal title={groupDialogMode === 'create' ? 'Create a group chat' : 'Add friends to your group'} onClose={() => setGroupDialogMode(null)}>
      <form className="auth-form group-create-form" onSubmit={(event) => void saveGroupMembers(event)}>
        {groupDialogMode === 'create' && <label className="form-label">Group name<input value={groupTitle} onChange={(event) => setGroupTitle(event.currentTarget.value)} maxLength={60} placeholder="Weekend plans" required /></label>}
        <fieldset className="group-member-picker">
          <legend>{groupDialogMode === 'create' ? 'Choose friends to add' : 'Choose friends to invite'}</legend>
          {availableGroupFriends.length === 0 ? <p className="group-member-empty">{groupDialogMode === 'add' ? 'All your friends are already in this group.' : 'Add friends before creating a group chat.'}</p> : availableGroupFriends.map((friend) => {
            const checked = selectedGroupMemberIds.includes(friend.id)
            return <label className="group-member-option" key={friend.id}><input type="checkbox" checked={checked} disabled={!checked && selectedGroupMemberIds.length >= groupMemberLimit} onChange={(event) => { const selected = event.currentTarget.checked; setSelectedGroupMemberIds((current) => selected ? [...current, friend.id] : current.filter((id) => id !== friend.id)) }} /><span className="avatar">{friend.avatarUrl ? <img src={friend.avatarUrl} alt="" /> : friend.name.slice(0, 1).toUpperCase()}</span><span>{friend.name}</span></label>
          })}
        </fieldset>
        <p className="group-member-hint">Only you can add members. Group chats are private to the people you choose, with a limit of 30.</p>
        <button className="primary-btn modal-submit" disabled={savingGroup || !selectedGroupMemberIds.length}>{savingGroup ? 'Saving…' : groupDialogMode === 'create' ? 'Create group' : 'Add to group'}</button>
      </form>
    </Modal>}
    {groupDetailsOpen && selectedGroup && <Modal title="Group details" dismissible={!savingGroupDetails} onClose={() => { if (!savingGroupDetails) setGroupDetailsOpen(false) }}>
      <div className="group-details">
        <form className="group-details-form" onSubmit={(event) => void saveGroupDetails(event)}>
          <div className="group-details-avatar"><ProfileAvatar url={selectedGroup.avatarUrl} fallback="G" className="chat-group-avatar" />
            {selectedGroup.created_by === currentUserId && <label className="secondary-btn"><Camera size={14} /> Change photo<input ref={groupAvatarInputRef} type="file" name="groupPhoto" accept="image/jpeg,image/png,image/webp" /></label>}
          </div>
          {selectedGroup.created_by === currentUserId && <label className="form-label">Group name<input value={groupDetailsTitle} onChange={(event) => setGroupDetailsTitle(event.currentTarget.value)} maxLength={60} required /></label>}
          {selectedGroup.created_by === currentUserId && <button className="primary-btn modal-submit" disabled={savingGroupDetails}>{savingGroupDetails ? 'Saving…' : 'Save group details'}</button>}
        </form>
        <div className="group-details-members"><b>Members · {selectedGroup.memberCount}</b>
          {selectedGroup.memberIds.map((memberId) => {
            const memberName = memberId === currentUserId ? 'You' : groupMemberNames[memberId] || 'A friend'
            const canRemove = selectedGroup.created_by === currentUserId && memberId !== currentUserId
            const canLeave = selectedGroup.created_by !== currentUserId && memberId === currentUserId
            return <div className="group-details-member" key={memberId}><ProfileAvatar url={groupMemberAvatarUrls[memberId]} fallback={memberName.slice(0, 1).toUpperCase()} /><span><b>{memberName}</b><small>{memberId === selectedGroup.created_by ? 'Group creator' : 'Member'}</small></span>
              {(canRemove || canLeave) && <button type="button" className={canLeave ? 'secondary-btn' : 'icon-btn tiny'} onClick={() => setGroupMemberToRemove({ id: memberId, name: memberName })} aria-label={canLeave ? 'Leave group' : `Remove ${memberName} from group`} title={canLeave ? 'Leave group' : 'Remove member'}>{canLeave ? 'Leave' : <X size={15} />}</button>}
            </div>
          })}
        </div>
        {selectedGroup.created_by === currentUserId && selectedGroup.memberCount < 30 && <button type="button" className="secondary-btn" onClick={() => { setGroupDetailsOpen(false); openAddGroupMembers() }}><Plus size={14} /> Add people</button>}
      </div>
    </Modal>}
    {deleteMessageTarget && <ConfirmDialog title="Unsend message?" message="This message will be removed for everyone in the conversation." confirmLabel="Unsend message" danger busy={deletingMessageId === deleteMessageTarget.id} aboveViewer onCancel={() => setDeleteMessageTarget(null)} onConfirm={() => deleteMessage(deleteMessageTarget)} />}
    {groupMemberToRemove && selectedGroup && <ConfirmDialog
      title={groupMemberToRemove.id === currentUserId ? 'Leave group?' : 'Remove group member?'}
      message={groupMemberToRemove.id === currentUserId ? 'You will no longer see this group conversation.' : `Remove ${groupMemberToRemove.name} from this group?`}
      confirmLabel={groupMemberToRemove.id === currentUserId ? 'Leave group' : 'Remove member'}
      danger
      busy={removingMemberId === groupMemberToRemove.id}
      aboveViewer
      onCancel={() => setGroupMemberToRemove(null)}
      onConfirm={removeGroupMember}
    />}
  </>
}

function ChatCallCenter({ onNotice, onAvailabilityChange }: { onNotice: (message: string) => void; onAvailabilityChange: (available: boolean) => void }) {
  const [userId, setUserId] = useState<string | null>(null)
  const [activeCall, setActiveCall] = useState<ChatCall | null>(null)
  const [incomingCall, setIncomingCall] = useState<ChatCall | null>(null)
  const [participantNames, setParticipantNames] = useState<Record<string, string>>({})
  const [actionBusy, setActionBusy] = useState(false)
  const [callSchemaReady, setCallSchemaReady] = useState<boolean | null>(null)

  useEffect(() => {
    let active = true
    const loadCurrentUser = async () => {
      if (!supabase) return
      const { data, error } = await supabase.auth.getUser()
      if (error) {
        console.error('Could not load call session:', error)
        onNotice("Couldn't connect to call notifications. Please refresh and try again.")
        return
      }
      if (active) setUserId(data.user?.id ?? null)
    }
    void loadCurrentUser()
    return () => { active = false }
  }, [onNotice])

  const refreshCalls = useCallback(async () => {
    const client = supabase
    if (!client || !userId) return
    const { data, error } = await client.rpc('read_my_chat_calls')
    if (error && isMissingChatRpc(error)) {
      const { data: participantRows, error: participantError } = await client
        .from('chat_call_participants')
        .select('call_id,participant_status')
        .eq('user_id', userId)

      if (participantError || !Array.isArray(participantRows) || participantRows.length === 0) {
        console.warn('Call status RPC and direct call fallback are unavailable.', error ?? participantError)
        setCallSchemaReady(false)
        onAvailabilityChange(false)
        setActiveCall(null)
        setIncomingCall(null)
        setParticipantNames({})
        return
      }

      const callIds = [...new Set(participantRows.map((row) => row.call_id).filter((callId): callId is string => typeof callId === 'string'))]
      const { data: callRows, error: callsError } = await client
        .from('chat_calls')
        .select('id,room_name,initiator_id,conversation_type,conversation_id,media_type,status,created_at')
        .in('id', callIds)
        .in('status', ['ringing', 'active'])

      if (callsError || !Array.isArray(callRows)) {
        console.warn('Direct call status fallback failed.', callsError)
        setCallSchemaReady(false)
        onAvailabilityChange(false)
        setActiveCall(null)
        setIncomingCall(null)
        setParticipantNames({})
        return
      }

      const participantByCall = new Map(participantRows.map((row) => [row.call_id, row.participant_status]))
      const fallbackCalls = callRows.map((call) => ({
        call_id: call.id,
        room_name: call.room_name,
        initiator_id: call.initiator_id,
        conversation_type: call.conversation_type,
        conversation_id: call.conversation_id,
        media_type: call.media_type,
        call_status: call.status,
        participant_status: participantByCall.get(call.id),
        created_at: call.created_at,
      })).filter(isChatCall)
      setCallSchemaReady(true)
      onAvailabilityChange(true)
      const activeCall = fallbackCalls.find((call) => call.participant_status === 'accepted') ?? null
      const incomingCall = fallbackCalls.find((call) => call.participant_status === 'ringing' && call.initiator_id !== userId) ?? null
      setActiveCall(activeCall)
      setIncomingCall(incomingCall)
      setParticipantNames({})
      return
    }
    if (error || !Array.isArray(data)) {
      setCallSchemaReady(true)
      onAvailabilityChange(true)
      console.error('Could not refresh chat calls:', error ?? 'The server returned incomplete data.')
      onNotice("Couldn't refresh call status. Please try again.")
      return
    }
    setCallSchemaReady(true)
    onAvailabilityChange(true)
    const calls = data.filter(isChatCall)
    if (calls.length !== data.length) {
      console.error('The server returned an invalid call record.')
      onNotice("Couldn't refresh call status. Please try again.")
      return
    }
    const activeCall = calls.find((call) => call.participant_status === 'accepted') ?? null
    const incomingCall = calls.find((call) => call.participant_status === 'ringing' && call.initiator_id !== userId) ?? null
    setActiveCall(activeCall)
    setIncomingCall(incomingCall)
    const currentCall = activeCall ?? incomingCall
    if (!currentCall) {
      setParticipantNames({})
      return
    }
    const { data: participantRows, error: participantError } = await client
      .from('chat_call_participants').select('user_id').eq('call_id', currentCall.call_id)
    if (participantError) {
      console.error('Could not load call participants:', participantError)
      return
    }
    const { names, error: namesError } = await loadProfileNames((participantRows ?? []).map((participant) => participant.user_id))
    if (namesError) {
      console.error('Could not load call participant names:', namesError)
      return
    }
    setParticipantNames({ ...Object.fromEntries(names), [userId]: 'You' })
  }, [onAvailabilityChange, onNotice, userId])

  useEffect(() => {
    if (!userId || callSchemaReady !== null) return
    // oxlint-disable-next-line react/set-state-in-effect
    void refreshCalls()
  }, [callSchemaReady, refreshCalls, userId])

  useEffect(() => {
    const client = supabase
    if (!client || !userId || callSchemaReady !== true) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    let retryTimer: number | undefined
    const subscribe = (retryAttempt = 0) => {
      const currentChannel = client.channel(`chat-calls-${userId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_calls' }, () => { void refreshCalls() })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_call_participants' }, () => { void refreshCalls() })
      channel = currentChannel
      currentChannel.subscribe((status) => {
        if (!active || (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT')) return
        console.warn('Chat call channel failed:', status)
        if (retryAttempt === 0) {
          retryTimer = window.setTimeout(() => {
            if (!active) return
            void client.removeChannel(currentChannel)
            subscribe(1)
          }, 5000)
        }
      })
    }
    subscribe()
    const refresh = window.setInterval(() => { void refreshCalls() }, 30000)
    return () => {
      active = false
      window.clearInterval(refresh)
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      if (channel) void client.removeChannel(channel)
    }
  }, [callSchemaReady, refreshCalls, userId])

  const respond = async (response: 'accepted' | 'declined') => {
    const client = supabase
    const call = incomingCall
    if (!client || !call || actionBusy) return
    setActionBusy(true)
    try {
      const { error } = await client.rpc('respond_to_chat_call', { target_call: call.call_id, response })
      if (error) throw error
      await refreshCalls()
    } catch (error) {
      console.error('Could not respond to an incoming call:', error)
      onNotice("Couldn't answer the call. Please try again.")
    } finally {
      setActionBusy(false)
    }
  }

  const endCall = async () => {
    const client = supabase
    const call = activeCall
    if (!client || !call || actionBusy) return
    setActionBusy(true)
    try {
      const { error } = await client.rpc('end_chat_call', { target_call: call.call_id })
      if (error) throw error
      setActiveCall(null)
      await refreshCalls()
    } catch (error) {
      console.error('Could not end the chat call:', error)
      onNotice("Couldn't end the call. Please try again.")
    } finally {
      setActionBusy(false)
    }
  }

  const incomingTitle = incomingCall?.conversation_type === 'group'
    ? 'Your group'
    : participantNames[incomingCall?.initiator_id ?? ''] || 'A friend'

  return <>
    {incomingCall && !activeCall && <Modal title={`Incoming ${incomingCall.media_type} call`} aboveViewer onClose={() => void respond('declined')}>
      <div className="incoming-call-copy"><span className="utility-icon">{incomingCall.media_type === 'video' ? <Video size={20} /> : <Phone size={20} />}</span><p><b>{incomingTitle}</b> is calling {incomingCall.conversation_type === 'group' ? 'your group' : 'you'}.</p></div>
      <div className="incoming-call-actions">
        <button type="button" className="secondary-btn" disabled={actionBusy} onClick={() => void respond('declined')}>Decline</button>
        <button type="button" className="primary-btn" disabled={actionBusy} onClick={() => void respond('accepted')}><Phone size={15} /> Answer</button>
      </div>
    </Modal>}
    {activeCall && <Modal title={activeCall.media_type === 'video' ? 'Video call' : 'Voice call'} aboveViewer dismissible={false} showCloseButton={false} onClose={() => void endCall()}>
      <Suspense fallback={<p className="livekit-call-status" role="status">Preparing your call…</p>}>
        <LiveKitCall callId={activeCall.call_id} mediaType={activeCall.media_type} names={participantNames} onEnd={() => void endCall()} />
      </Suspense>
    </Modal>}
  </>
}

function UtilityPanel({ view, email, onlineMembers, avatarUrl, avatarPath, chatCallsDatabaseReady, onAvatarChange, onSignIn, onNotice, onInvite, onFriends }: { view: View; email: string | null; onlineMembers: OnlineMember[]; avatarUrl: string | null; avatarPath: string | null; chatCallsDatabaseReady: boolean | null; onAvatarChange: (url: string | null, path: string | null) => void; onSignIn: () => void; onNotice: (message: string) => void; onInvite: () => void; onFriends: () => void }) {
  if (view === 'Friends') return <FriendsPanel email={email} onlineMembers={onlineMembers} onSignIn={onSignIn} onNotice={onNotice} onInvite={onInvite} />
  if (view === 'Messages') return <MessagesPanel email={email} avatarUrl={avatarUrl} onlineMembers={onlineMembers} chatCallsDatabaseReady={chatCallsDatabaseReady} onSignIn={onSignIn} onNotice={onNotice} onFriends={onFriends} />
  if (view === 'Profile') return <ProfilePanel email={email} avatarUrl={avatarUrl} avatarPath={avatarPath} onAvatarChange={onAvatarChange} onSignIn={onSignIn} onNotice={onNotice} />
  return <div className="settings-list">{settingItems.map(({ title, detail, icon: Icon }) => {
    return <button className="settings-row" key={title} onClick={() => title === 'Appearance' ? document.querySelector<HTMLButtonElement>('.theme-toggle')?.click() : onNotice(title === 'Your privacy' ? email ? 'Shared moments are visible to your accepted friends only.' : 'Your device-only preview is not published to anyone.' : 'Thanks for reaching out. Your private space is still being set up.')}><span className="utility-icon"><Icon size={18} /></span><span><b>{title}</b><small>{detail}</small></span><ChevronRight size={17} /></button>
  })}</div>
}

function ProfilePanel({ email, avatarUrl, avatarPath, onAvatarChange, onSignIn, onNotice }: { email: string | null; avatarUrl: string | null; avatarPath: string | null; onAvatarChange: (url: string | null, path: string | null) => void; onSignIn: () => void; onNotice: (message: string) => void }) {
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(email?.split('@')[0] ?? 'Your name here')
  const [bio, setBio] = useState('')
  const [stats, setStats] = useState({ photos: 0, albums: 0, friends: 0 })
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [confirmRemovePhoto, setConfirmRemovePhoto] = useState(false)

  useEffect(() => {
    if (!supabase || !email) return
    let active = true
    const loadProfile = async () => {
      const { data: user, error: userError } = await supabase!.auth.getUser()
      if (userError || !user.user) { onNotice(`Couldn't load your profile: ${userError?.message ?? 'Please sign in again.'}`); return }
      const [profile, photoCount, albumCount, friendCount] = await Promise.all([
        supabase!.from('profiles').select('display_name,bio').eq('id', user.user.id).single(),
        supabase!.from('posts').select('id', { count: 'exact', head: true }).eq('user_id', user.user.id),
        supabase!.from('albums').select('id', { count: 'exact', head: true }).eq('owner_id', user.user.id),
        supabase!.from('friendships').select('friend_id', { count: 'exact', head: true }).eq('user_id', user.user.id),
      ])
      const error = profile.error || photoCount.error || albumCount.error || friendCount.error
      if (error) { onNotice(`Couldn't load profile details: ${error.message}`); return }
      if (!active) return
      setName(profile.data.display_name || email.split('@')[0])
      setBio(profile.data.bio || '')
      setStats({ photos: photoCount.count ?? 0, albums: albumCount.count ?? 0, friends: friendCount.count ?? 0 })
    }
    void loadProfile()
    return () => { active = false }
  }, [email, onNotice])

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supabase || !email) return
    const form = new FormData(event.currentTarget)
    const nextName = String(form.get('display_name') || '').trim()
    const nextBio = String(form.get('bio') || '').trim()
    if (!nextName) { onNotice('Add a name before saving your profile.'); return }
    setSaving(true)
    const { data: user, error: userError } = await supabase.auth.getUser()
    if (userError || !user.user) { onNotice(`Couldn't save your profile: ${userError?.message ?? 'Please sign in again.'}`); setSaving(false); return }
    const { error } = await supabase.from('profiles').update({ display_name: nextName, bio: nextBio }).eq('id', user.user.id)
    setSaving(false)
    if (error) { onNotice(`Couldn't save your profile: ${error.message}`); return }
    setName(nextName)
    setBio(nextBio)
    setEditing(false)
    onNotice('Your profile is up to date.')
  }

  const uploadAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const sourceFile = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!sourceFile) return
    if (!isHeicFile(sourceFile) && !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(sourceFile.type)) {
      onNotice('Choose a JPEG, PNG, WebP, GIF, or HEIC photo.')
      return
    }
    if (sourceFile.size > 10 * 1024 * 1024) {
      onNotice('Choose a profile photo smaller than 10 MB.')
      return
    }
    if (!supabase || !email) { onSignIn(); return }
    setAvatarUploading(true)
    let uploadedPath: string | null = null
    try {
      const file = await toBrowserCompatibleImage(sourceFile)
      const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
      const extension = extensions[file.type]
      if (!extension) throw new Error('This image format is not supported. Choose a JPEG, PNG, WebP, GIF, or HEIC photo.')
      if (file.size > 10 * 1024 * 1024) throw new Error('Choose a profile photo smaller than 10 MB.')
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) throw new Error(userError?.message ?? 'Please sign in again.')
      const path = `${user.user.id}/avatars/${crypto.randomUUID()}.${extension}`
      const { error: uploadError } = await supabase.storage.from('moments').upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError) throw uploadError
      uploadedPath = path
      const { data: signed, error: signedError } = await supabase.storage.from('moments').createSignedUrl(path, 86400)
      if (signedError) throw signedError
      const { data: updated, error: updateError } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', user.user.id).select('avatar_path').single()
      if (updateError) throw updateError
      uploadedPath = null
      onAvatarChange(signed.signedUrl, updated.avatar_path)
      if (avatarPath) {
        const { error: removeError } = await supabase.storage.from('moments').remove([avatarPath])
        if (removeError) {
          onNotice(`Your profile photo was updated, but the previous photo couldn't be removed: ${removeError.message}`)
          return
        }
      }
      onNotice('Your profile photo was updated.')
    } catch (error) {
      let cleanupMessage = ''
      if (uploadedPath) {
        const { error: cleanupError } = await supabase.storage.from('moments').remove([uploadedPath])
        if (cleanupError) cleanupMessage = ` The uploaded file couldn't be cleaned up: ${cleanupError.message}`
      }
      onNotice(`Couldn't update your profile photo: ${error instanceof Error ? error.message : 'Please try again.'}${cleanupMessage}`)
    } finally {
      setAvatarUploading(false)
    }
  }

  const removeAvatar = async () => {
    if (!supabase || !email || !avatarPath) return
    setAvatarUploading(true)
    try {
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user) throw new Error(userError?.message ?? 'Please sign in again.')
      const { error: updateError } = await supabase.from('profiles').update({ avatar_path: null }).eq('id', user.user.id).select('id').single()
      if (updateError) throw updateError
      onAvatarChange(null, null)
      setConfirmRemovePhoto(false)
      const { error: removeError } = await supabase.storage.from('moments').remove([avatarPath])
      if (removeError) {
        console.error('Could not remove profile photo file:', removeError)
        onNotice(`Your profile photo was removed, but its stored file couldn't be deleted: ${removeError.message}`)
        return
      }
      onNotice('Your profile photo was removed.')
    } catch (error) {
      console.error('Could not remove profile photo:', error)
      onNotice("Couldn't remove your profile photo. Please try again.")
    } finally {
      setAvatarUploading(false)
    }
  }

  return <>
    <div className="profile-card utility-card"><div className="profile-cover"><span className="profile-cover-empty"><Camera size={16} /><span>Add a cover</span></span></div><div className="profile-info"><span className="avatar avatar-user profile-avatar">{avatarUrl ? <img src={avatarUrl} alt={`${name}'s profile`} /> : name.slice(0, 1).toUpperCase()}</span><h2>{name}</h2><p>{bio || email || 'A little about you, if you like.'}</p><div className="profile-actions"><button className="secondary-btn" onClick={email ? () => setEditing(true) : onSignIn}><UserRound size={15} /> {email ? 'Edit profile' : 'Sign in to edit'}</button>{email && <><button type="button" className="secondary-btn profile-photo-button" onClick={() => avatarInputRef.current?.click()} disabled={avatarUploading} aria-label={avatarUploading ? 'Updating profile photo' : avatarUrl ? 'Change profile photo' : 'Add profile photo'}><Upload size={15} /> {avatarUploading ? 'Updating…' : avatarUrl ? 'Change photo' : 'Add photo'}</button><input ref={avatarInputRef} className="profile-photo-input" type="file" accept=".heic,.heif,image/heic,image/heif,image/jpeg,image/png,image/webp,image/gif" onChange={(event) => void uploadAvatar(event)} disabled={avatarUploading} aria-label="Select a profile photo" />{avatarPath && <button className="secondary-btn" onClick={() => setConfirmRemovePhoto(true)} disabled={avatarUploading}><Trash2 size={14} /> Remove photo</button>}</>}</div><div className="profile-stats"><span><b>{stats.photos}</b> moments</span><span><b>{stats.albums}</b> albums</span><span><b>{stats.friends}</b> friends</span></div></div></div>
    {editing && <Modal title="A little about you" onClose={() => setEditing(false)}><form className="auth-form" onSubmit={(event) => void saveProfile(event)}><label className="form-label">Display name<input name="display_name" maxLength={60} defaultValue={name} required /></label><label className="form-label">A little bio<textarea className="profile-bio-input" name="bio" maxLength={240} defaultValue={bio} placeholder="What should your friends know about you?" /></label><button className="primary-btn modal-submit" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button></form></Modal>}
    {confirmRemovePhoto && <ConfirmDialog title="Remove profile photo?" message="Your profile will show your initials instead." confirmLabel="Remove photo" danger busy={avatarUploading} aboveViewer onCancel={() => setConfirmRemovePhoto(false)} onConfirm={removeAvatar} />}
  </>
}

export default App
