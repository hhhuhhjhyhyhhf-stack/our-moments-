import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision'

export type FaceBox = {
  x: number
  y: number
  width: number
  height: number
}

let detectorPromise: Promise<FaceDetector> | undefined

async function getDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      return FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite' },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      })
    })()
  }

  try {
    return await detectorPromise
  } catch (error) {
    detectorPromise = undefined
    throw error
  }
}

export async function detectFaces(file: File): Promise<FaceBox[]> {
  const imageUrl = URL.createObjectURL(file)
  const image = new Image()
  image.src = imageUrl

  try {
    await image.decode()
    const result = await (await getDetector()).detect(image)
    return result.detections.flatMap(({ boundingBox }) => {
      if (!boundingBox) return []
      const left = Math.max(0, boundingBox.originX / image.naturalWidth)
      const top = Math.max(0, boundingBox.originY / image.naturalHeight)
      const right = Math.min(1, (boundingBox.originX + boundingBox.width) / image.naturalWidth)
      const bottom = Math.min(1, (boundingBox.originY + boundingBox.height) / image.naturalHeight)
      if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return []
      return [{ x: left, y: top, width: right - left, height: bottom - top }]
    }).slice(0, 20)
  } finally {
    URL.revokeObjectURL(imageUrl)
  }
}
