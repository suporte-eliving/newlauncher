import React, { useMemo } from 'react';
import QRCode from 'qrcode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
  testId?: string;
}

/**
 * Gera QR Code vetorial ISO/IEC 18004 100% client-side (zero envio de chave PIX a terceiros),
 * escaneável pela câmera de qualquer banco brasileiro ou celular (WhatsApp / PIX EMV BR Code).
 */
export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({
  value,
  size = 128,
  label = 'QR Code',
  testId = 'nl-qrcode-svg',
}) => {
  const matrix = useMemo(() => {
    const clean = value.trim();
    if (!clean) return null;
    try {
      const qr = QRCode.create(clean, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < count; y += 1) {
        for (let x = 0; x < count; x += 1) {
          if (qr.modules.get(x, y)) {
            cells.push({ x, y });
          }
        }
      }
      return { count, cells };
    } catch {
      return null;
    }
  }, [value]);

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

  const margin = 2;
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
      {matrix.cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x + margin}
          y={cell.y + margin}
          width={1}
          height={1}
          fill="#09090b"
        />
      ))}
    </svg>
  );
};
