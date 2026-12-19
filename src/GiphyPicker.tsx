import { Search } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'

type GiphyImage = { url: string }
type GiphyResult = { id: string; title: string; images?: { fixed_width?: GiphyImage; downsized_medium?: GiphyImage } }

function isGiphyResult(value: unknown): value is GiphyResult {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  const images = row.images && typeof row.images === 'object' ? row.images as Record<string, unknown> : null
  const image = images?.fixed_width && typeof images.fixed_width === 'object' ? images.fixed_width as Record<string, unknown> : null
  return typeof row.id === 'string' && typeof row.title === 'string' && typeof image?.url === 'string'
}

export function GiphyPicker({ onSelect, onClose }: { onSelect: (file: File) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'gifs' | 'stickers'>('gifs')
  const [results, setResults] = useState<GiphyResult[]>([])
  const [loading, setLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const apiKey = import.meta.env.VITE_GIPHY_API_KEY

  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!apiKey) {
      console.warn('GIPHY search is not configured for this build.')
      setErrorMessage("GIF search isn't available right now.")
      return
    }
    if (!query.trim() || loading) return
    setLoading(true)
    setErrorMessage('')
    try {
      const endpoint = kind === 'gifs' ? 'gifs/search' : 'stickers/search'
      const url = new URL(`https://api.giphy.com/v1/${endpoint}`)
      url.search = new URLSearchParams({ api_key: apiKey, q: query.trim(), limit: '24', rating: 'g', lang: 'en' }).toString()
      const response = await fetch(url)
      if (!response.ok) throw new Error(`GIPHY search failed (${response.status}).`)
      const payload: unknown = await response.json()
      if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) {
        throw new Error('GIPHY returned an invalid search response.')
      }
      const valid = payload.data.filter(isGiphyResult)
      setResults(valid)
    } catch (error) {
      console.error('Could not search GIPHY:', error)
      setResults([])
      setErrorMessage("Couldn't search GIFs right now. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  const choose = async (gif: GiphyResult) => {
    const url = gif.images?.fixed_width?.url || gif.images?.downsized_medium?.url
    if (!url) return
    setLoading(true)
    setErrorMessage('')
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`GIPHY media request failed (${response.status}).`)
      const blob = await response.blob()
      if (!blob.type.startsWith('image/')) throw new Error('GIPHY returned an unsupported image.')
      onSelect(new File([blob], `giphy-${gif.id}.gif`, { type: 'image/gif' }))
      onClose()
    } catch (error) {
      console.error('Could not prepare the selected GIPHY media:', error)
      setErrorMessage("Couldn't prepare that GIF to send. Please choose another one.")
    } finally {
      setLoading(false)
    }
  }

  return <div className="giphy-picker">
    <p className="giphy-disclosure">Searches are sent to GIPHY. Selected media is uploaded to your private chat storage when sent.</p>
    {!apiKey ? <p className="giphy-empty">GIF search isn't available right now.</p> : <>
      <div className="giphy-tabs">
        <button type="button" className={kind === 'gifs' ? 'active' : ''} onClick={() => { setKind('gifs'); setResults([]) }}>GIFs</button>
        <button type="button" className={kind === 'stickers' ? 'active' : ''} onClick={() => { setKind('stickers'); setResults([]) }}>Stickers</button>
      </div>
      <form className="giphy-search" onSubmit={(event) => void search(event)}>
        <Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${kind}`} aria-label={`Search ${kind}`} />
        <button type="submit" className="primary-btn" disabled={loading || !query.trim()} aria-label="Search GIFs">{loading ? '…' : 'Search'}</button>
      </form>
      {errorMessage && <p className="giphy-error" role="status">{errorMessage}</p>}
      {loading && <p className="giphy-empty" role="status">Loading…</p>}
      {!loading && results.length > 0 && <div className="giphy-results">{results.map((gif) => <button type="button" key={gif.id} onClick={() => void choose(gif)} aria-label={`Send ${gif.title || 'GIF'}`}><img src={gif.images?.fixed_width?.url} alt={gif.title} loading="lazy" /></button>)}</div>}
      {!loading && query && results.length === 0 && !errorMessage && <p className="giphy-empty">No results found. Try another search.</p>}
      <small className="giphy-attribution">Powered by GIPHY</small>
    </>}
  </div>
}
