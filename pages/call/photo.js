// 拍照 → base64 data URL。按 Rokid 官方 wx.media.createCameraContext 方式实现。
// 参考 yodaos-project/AIUI samples/scanner 与 shczhen/rokid-agora-seoul-guide 的 photo.js。

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

// 分块编码：避免一次性把整张图展开到调用栈（Ink 栈较小，整图展开会溢出）。
// 3072 是 3 的倍数，base64 三字节一组，分块边界不会切断编码组。
// 注意：不能对 subarray 取 .buffer（那会返回整个底层 buffer），要 slice 出独立副本。
function encodePhotoChunked(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 3072) {
    parts.push(wx.arrayBufferToBase64(bytes.slice(i, i + 3072).buffer));
  }
  return parts.join('');
}

// 按文件头识别真实格式，不信任 mimeType 字段。
function sniffMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((v, i) => bytes[i] === v)) return 'image/png';
  const tag = (s) => String.fromCharCode(...bytes.subarray(s, s + 4));
  if (
    bytes.length >= 20 &&
    tag(0) === 'RIFF' &&
    tag(8) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(tag(12))
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * 拍一张照片并返回 { dataUrl, mime, size }。
 * takePhoto 必须在用户点击的同步调用链里触发，所以本函数在第一个 await 前不做任何异步操作。
 */
export async function capturePhotoDataUrl(cameraCtx) {
  // official docs: "建议在上传前缩小尺寸并压缩图片" — normal quality keeps the Data URL small
  const photo = await cameraCtx.takePhoto({ quality: 'normal' });
  const data = photo?.data;
  if (!data || !data.byteLength) throw new Error('EMPTY_PHOTO');
  if (data.byteLength > MAX_PHOTO_BYTES) throw new Error('PHOTO_TOO_LARGE');
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
  const mime = sniffMime(bytes);
  if (!mime) throw new Error('UNSUPPORTED_PHOTO_FORMAT');
  const base64 = encodePhotoChunked(bytes);
  return { dataUrl: `data:${mime};base64,${base64}`, mime, size: bytes.length };
}

export const PHOTO_ERROR_HINTS = {
  EMPTY_PHOTO: '没拍到画面，请再试一次',
  PHOTO_TOO_LARGE: '照片太大，请离远一点再拍',
  UNSUPPORTED_PHOTO_FORMAT: '照片格式不支持',
  CAMERA_UNAVAILABLE: '摄像头不可用',
  PHOTO_GATE: '请在点击后立即拍照，不要重复连点',
  LLM_UNAVAILABLE: '眼镜本地模型不可用，需走云端方案',
};
