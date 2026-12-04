const heicMimeTypes = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'])

export function isHeicFile(file: File): boolean {
  const extension = file.name.split('.').pop()?.toLowerCase()
  return heicMimeTypes.has(file.type.toLowerCase()) || extension === 'heic' || extension === 'heif'
}

export async function toBrowserCompatibleImage(file: File): Promise<File> {
  if (!isHeicFile(file)) return file

  try {
    const heic2any = (await import('heic2any')).default
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 })
    const jpeg = Array.isArray(converted) ? converted[0] : converted
    if (!jpeg) throw new Error('The HEIC image converter returned no image.')
    const filename = file.name.replace(/\.(heic|heif)$/i, '') || 'moment'
    return new File([jpeg], `${filename}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified })
  } catch (error) {
    throw new Error(`Couldn't convert this HEIC photo. Try exporting it as JPEG and upload again. ${error instanceof Error ? error.message : ''}`.trim())
  }
}
