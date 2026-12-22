const maxBytes = 320000;

function encode(canvas, format, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('图片编码失败'));
    }, format, quality);
  });
}

export async function prepareImage(file) {
  if (file.size <= maxBytes) return file;

  const source = new Image();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    source.src = url;
    await source.decode();
    const {naturalWidth: width, naturalHeight: height} = source;
    const context = canvas.getContext('2d');
    if (!context || !width || !height) throw new Error('图片解码失败');

    // WebP preserves transparency. Browsers without WebP encoding fall back to PNG.
    const format = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    let longest = Math.min(2560, Math.max(width, height));
    while (longest >= 1) {
      const scale = longest / Math.max(width, height);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.88, 0.76, 0.64]) {
        const result = await encode(canvas, format, quality);
        if (result.size <= maxBytes) return result;
        if (result.type === 'image/png') break;
      }
      longest = Math.floor(longest * 0.75);
    }
    throw new Error('图片压缩失败');
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
