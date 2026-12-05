import React, { useMemo } from 'react';
import QRCode from 'qrcode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
  testId?: string;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
}

/**
 * Gera QR Code vetorial ISO/IEC 18004 100% client-side (zero envio de chave PIX ou senha Wi-Fi a terceiros),
 * escaneável pela câmera de qualquer banco brasileiro, celular ou leitor Android Enterprise.
 */
export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({
  value,
  size = 128,
  label = 'QR Code',
  testId = 'nl-qrcode-svg',
  errorCorrectionLevel = 'M',
}) => {
  const margin = 2;

  const matrix = useMemo(() => {
    const clean = value.trim();
    if (!clean) return null;
    try {
      const qr = QRCode.create(clean, { errorCorrectionLevel });
      const count = qr.modules.size;
      const segments: string[] = [];
      for (let y = 0; y < count; y += 1) {
        let runStart = -1;
        for (let x = 0; x <= count; x += 1) {
          const on = x < count && Boolean(qr.modules.get(x, y));
          if (on && runStart === -1) {
            runStart = x;
          } else if (!on && runStart !== -1) {
            const runLen = x - runStart;
            segments.push(`M${runStart + margin} ${y + margin}h${runLen}v1h-${runLen}z`);
            runStart = -1;
          }
        }
      }
      return { count, pathData: segments.join('') };
    } catch {
      return null;
    }
  }, [value, errorCorrectionLevel]);

  if (!matrix) {
    return (
      <div
        role="img"
        aria-label={`${label} indisponível`}
        style={{
          width: size,
          height: size,
          borderRadius: 8,
          background: 'rgba(255,255,255,0.08)',
          border: '1px dashed rgba(255,255,255,0.2)',
          display: 'grid',
          placeItems: 'center',
          fontSize: 11,
          color: 'var(--nl-text-muted)',
          textAlign: 'center',
          padding: 6,
          flexShrink: 0,
          maxWidth: '100%',
        }}
      >
        QR Code
      </div>
    );
  }

  const viewBoxSize = matrix.count + margin * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      role="img"
      aria-label={label}
      data-testid={testId}
      data-qr-value={value}
      data-qr-ec={errorCorrectionLevel}
      shapeRendering="crispEdges"
      style={{
        background: '#ffffff',
        borderRadius: 6,
        display: 'block',
        flexShrink: 0,
        maxWidth: '100%',
        height: 'auto',
        boxShadow: '0 4px 14px rgba(0, 0, 0, 0.45)',
      }}
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
      <path d={matrix.pathData} fill="#09090b" />
    </svg>
  );
};
