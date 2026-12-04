const heicMimeTypes = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'])

export function isHeicFile(file: File): boolean {
  const extension = file.name.split('.').pop()?.toLowerCase()
  return heicMimeTypes.has(file.type.toLowerCase()) || extension === 'heic' || extension === 'heif'
}

export async function toBrowserCompatibleImage(file: File): Promise<File> {
  if (!isHeicFile(file)) return file

  try {
    let timeoutId: number | undefined
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error('Conversion timed out after 60 seconds.')), 60_000)
    })
    try {
      return await Promise.race([
        (async () => {
          const { heicTo } = await import('heic-to/csp')
          const jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 })
          if (jpeg.size === 0) throw new Error('The HEIC image converter returned an empty image.')
          const filename = file.name.replace(/\.(heic|heif)$/i, '') || 'moment'
          return new File([jpeg], `${filename}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified })
        })(),
        timeout,
      ])
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
    }
  } catch (error) {
    throw new Error(`Couldn't convert this HEIC photo. Try exporting it as JPEG and upload again. ${error instanceof Error ? error.message : ''}`.trim())
  }
}
