import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { findInkBounds } from '../utils/leaveSignature.js';

// The director signs each leave decision by hand. Finger, stylus or mouse
// (pointer events); the page does not scroll while signing.
const PAD_HEIGHT = 200;
const MAX_SAVED_HEIGHT = 120; // px - keeps the stored image a few KB
const INK = '#111827';

// Crop the canvas to the ink, scale it down, and return a PNG data URL, or
// null when nothing has been drawn.
const exportSignature = (canvas) => {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const bounds = findInkBounds(ctx.getImageData(0, 0, width, height).data, width, height);
  if (!bounds) return null;
  const pad = 8;
  const sx = Math.max(0, bounds.x - pad);
  const sy = Math.max(0, bounds.y - pad);
  const sw = Math.min(width - sx, bounds.w + pad * 2);
  const sh = Math.min(height - sy, bounds.h + pad * 2);
  const scale = Math.min(1, MAX_SAVED_HEIGHT / sh);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
};

// `document`: what is being signed; `summary`: one line on whose and what.
const SignatureModal = ({ document: documentName, summary, decision, signerName, onCancel, onConfirm }) => {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isApprove = decision === 'approved';

  // Size the drawing buffer to the screen's pixel density so lines stay sharp.
  useEffect(() => {
    const canvas = canvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(PAD_HEIGHT * dpr);
    const ctx = canvas.getContext('2d');
    ctx.lineWidth = 2.6 * dpr;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
  }, []);

  const point = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const onPointerDown = (e) => {
    e.preventDefault();
    canvasRef.current.setPointerCapture?.(e.pointerId);
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1); // a tap leaves a dot
    ctx.stroke();
    drawingRef.current = true;
    setHasInk(true);
    setError('');
  };
  const onPointerMove = (e) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };
  const endStroke = () => { drawingRef.current = false; };

  const clear = () => {
    const canvas = canvasRef.current;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const confirm = async () => {
    const image = exportSignature(canvasRef.current);
    if (!image) {
      setError('กรุณาลงลายมือชื่อในกรอบก่อนกดยืนยัน');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onConfirm(image);
    } catch (e) {
      setError(e?.message || 'บันทึกลายมือชื่อไม่สำเร็จ กรุณาลองใหม่');
      setSaving(false);
    }
  };

  // Rendered into <body>: inside the page, an animated (transformed) parent
  // turns position:fixed into "fixed to that parent", and on a phone the pad
  // came out shifted and cut off.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${isApprove ? 'ลงนามอนุมัติ' : 'ลงนามไม่อนุมัติ'}${documentName}`}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px' }}
    >
      <div className="glass-panel" style={{ width: '100%', maxWidth: '560px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: isApprove ? 'var(--green)' : 'var(--red)' }}>
          ✍️ {isApprove ? 'ลงนามอนุมัติ' : 'ลงนามไม่อนุมัติ'}{documentName}
        </h3>
        <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
          {summary}
        </div>

        <canvas
          ref={canvasRef}
          data-testid="signature-pad"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onPointerLeave={endStroke}
          style={{ width: '100%', height: `${PAD_HEIGHT}px`, background: '#fff', borderRadius: '10px', border: '2px dashed rgba(0,0,0,0.25)', touchAction: 'none', cursor: 'crosshair' }}
        />
        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textAlign: 'center' }}>
          ลงลายมือชื่อในกรอบสีขาว · ลงนามโดย {signerName || 'ผู้อำนวยการ'}
        </div>

        {error && <div role="alert" style={{ color: 'var(--red)', fontWeight: 700, fontSize: '0.85rem' }}>⚠️ {error}</div>}

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" onClick={clear} disabled={saving} style={{ flex: '1 1 90px', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'transparent', color: 'var(--text-main)', fontWeight: 700, cursor: 'pointer' }}>
            🧽 ล้าง
          </button>
          <button type="button" onClick={onCancel} disabled={saving} style={{ flex: '1 1 90px', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'transparent', color: 'var(--text-muted)', fontWeight: 700, cursor: 'pointer' }}>
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving || !hasInk}
            style={{ flex: '2 1 180px', padding: '10px', borderRadius: '8px', border: 'none', background: isApprove ? 'var(--green)' : 'var(--red)', color: '#fff', fontWeight: 800, cursor: saving || !hasInk ? 'not-allowed' : 'pointer', opacity: saving || !hasInk ? 0.6 : 1 }}
          >
            {saving ? '⏳ กำลังบันทึก...' : isApprove ? '✅ ยืนยันอนุมัติและลงนาม' : '❌ ยืนยันไม่อนุมัติและลงนาม'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SignatureModal;
