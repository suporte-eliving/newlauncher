/**
 * Utilitário DRY para otimizar imagens enviadas pelo revendedor antes do upload,
 * garantindo compatibilidade com o limite rígido de 4 MB do Android TV (DirectImageLoader).
 *
 * - Redimensiona proporcionalmente para caber em até 1280x720 (padrão HD 16:9 da TV Box).
 * - Comprime para <= 1.5 MB usando WebP/JPEG (ou mantém PNG com transparência para logos).
 * - Fallback 100% seguro em ambientes headless/jsdom sem suporte completo a Canvas/ImageBitmap.
 */

export interface ImageResizeOptions {
  maxWidth?: number;
  maxHeight?: number;
  maxBytes?: number;
  preserveAlpha?: boolean;
  initialQuality?: number;
}

export interface ImageResizeResult {
  file: File;
  resized: boolean;
  originalBytes: number;
  finalBytes: number;
  width?: number;
  height?: number;
}

const DEFAULT_MAX_WIDTH = 1280;
const DEFAULT_MAX_HEIGHT = 720;
const DEFAULT_MAX_BYTES = 1_500_000; // 1.5 MB (folga segura abaixo do limite de 4 MB do Android TV)

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      if (typeof canvas.toBlob !== 'function') {
        resolve(null);
        return;
      }
      canvas.toBlob(
        (blob) => resolve(blob),
        mimeType,
        quality,
      );
    } catch {
      resolve(null);
    }
  });
}

function loadImageElement(file: File): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (
      typeof window === 'undefined' ||
      typeof Image === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      resolve(null);
      return;
    }

    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      resolve(null);
      return;
    }

    const img = new Image();
    const cleanup = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // noop
      }
    };

    const timeout = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, 4500);

    img.onload = () => {
      window.clearTimeout(timeout);
      cleanup();
      resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    };
    img.onerror = () => {
      window.clearTimeout(timeout);
      cleanup();
      resolve(null);
    };
    img.src = objectUrl;
  });
}

function replaceFileExtension(filename: string, mimeType: string): string {
  const base = filename.replace(/\.[^.]+$/, '') || 'imagem';
  if (mimeType === 'image/webp') return `${base}.webp`;
  if (mimeType === 'image/png') return `${base}.png`;
  return `${base}.jpg`;
}

export async function resizeImageForTvBox(
  file: File,
  options: ImageResizeOptions = {},
): Promise<ImageResizeResult> {
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxHeight = options.maxHeight ?? DEFAULT_MAX_HEIGHT;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const preserveAlpha = options.preserveAlpha === true;
  const initialQuality = options.initialQuality ?? 0.86;
  const originalBytes = file.size;

  // Ignora arquivos que não são imagem raster suportada
  if (!file.type || !/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    return {
      file,
      resized: false,
      originalBytes,
      finalBytes: originalBytes,
    };
  }

  // Em ambiente sem DOM/Canvas (ex.: testes jsdom sem implementação gráfica), retorna o arquivo original com segurança
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return {
      file,
      resized: false,
      originalBytes,
      finalBytes: originalBytes,
    };
  }

  let source: HTMLImageElement | ImageBitmap | null = null;
  let sourceWidth = 0;
  let sourceHeight = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        source = bitmap;
        sourceWidth = bitmap.width;
        sourceHeight = bitmap.height;
      }
    }
  } catch {
    source = null;
  }

  if (!source) {
    const img = await loadImageElement(file);
    if (img) {
      source = img;
      sourceWidth = img.naturalWidth;
      sourceHeight = img.naturalHeight;
    }
  }

  if (!source || sourceWidth <= 0 || sourceHeight <= 0) {
    return {
      file,
      resized: false,
      originalBytes,
      finalBytes: originalBytes,
    };
  }

  try {
    const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight);
    const needsDimensionResize = scale < 1;
    const needsCompression = originalBytes > maxBytes;

    if (!needsDimensionResize && !needsCompression) {
      return {
        file,
        resized: false,
        originalBytes,
        finalBytes: originalBytes,
        width: sourceWidth,
        height: sourceHeight,
      };
    }

    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        file,
        resized: false,
        originalBytes,
        finalBytes: originalBytes,
        width: sourceWidth,
        height: sourceHeight,
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

    const outputMime =
      preserveAlpha && file.type === 'image/png'
        ? 'image/png'
        : file.type === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    let bestBlob: Blob | null = null;
    if (outputMime === 'image/png') {
      bestBlob = await canvasToBlob(canvas, 'image/png');
      // Se PNG ainda exceder o limite alvo, tenta WebP (preserva alpha com compressão muito melhor)
      if (bestBlob && bestBlob.size > maxBytes) {
        const webpBlob = await canvasToBlob(canvas, 'image/webp', 0.84);
        if (webpBlob && webpBlob.size < bestBlob.size) {
          bestBlob = webpBlob;
        }
      }
    } else {
      const qualities = [initialQuality, 0.78, 0.7, 0.62, 0.54];
      for (const q of qualities) {
        const candidate = await canvasToBlob(canvas, outputMime, q);
        if (!candidate) break;
        bestBlob = candidate;
        if (candidate.size <= maxBytes) break;
      }
    }

    if (!bestBlob || bestBlob.size <= 0) {
      return {
        file,
        resized: false,
        originalBytes,
        finalBytes: originalBytes,
        width: sourceWidth,
        height: sourceHeight,
      };
    }

    // Se a compressão aumentou o tamanho e não houve redução de dimensão, mantém original
    if (!needsDimensionResize && bestBlob.size >= originalBytes) {
      return {
        file,
        resized: false,
        originalBytes,
        finalBytes: originalBytes,
        width: sourceWidth,
        height: sourceHeight,
      };
    }

    const finalMime = bestBlob.type || outputMime;
    const nextFile = new File([bestBlob], replaceFileExtension(file.name, finalMime), {
      type: finalMime,
      lastModified: Date.now(),
    });

    return {
      file: nextFile,
      resized: true,
      originalBytes,
      finalBytes: nextFile.size,
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    if (source && 'close' in source && typeof source.close === 'function') {
      try {
        source.close();
      } catch {
        // noop
      }
    }
  }
}
