import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

/**
 * Phase 7 — handtekening-canvas voor de eindklant (sectie 10 van de
 * projectbrief). Pointer Events (niet losse mouse-/touch-handlers) voor
 * consistent gedrag op telefoon, tablet én desktop-muis in één implementatie.
 * `devicePixelRatio`-bewuste sizing zodat lijnen scherp blijven op een
 * high-DPI telefoonscherm.
 */
export interface SignatureCanvasHandle {
  clear: () => void;
  isEmpty: () => boolean;
  /** PNG als data-URL, of `null` wanneer nog niets getekend is. */
  toDataUrl: () => string | null;
}

export interface SignatureCanvasProps {
  /** Wordt aangeroepen na elke tekenbeweging, zodat de omringende pagina bv. een knop kan (de)activeren. */
  onChange?: () => void;
}

export const SignatureCanvas = forwardRef<SignatureCanvasHandle, SignatureCanvasProps>(function SignatureCanvas(
  { onChange },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const hasDrawnRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let lastCssWidth = 0;
    let lastCssHeight = 0;

    const applyStyle = (context: CanvasRenderingContext2D) => {
      context.lineWidth = 2.5;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.strokeStyle = '#111111';
      context.fillStyle = '#111111';
    };

    /**
     * Fase 39 — klantmelding 26/11/2026: "Op de gsm kon niet ondertekend
     * worden, op het witte veld konden we niet schrijven. Op de computer wel."
     * Oorzaak: dit luisterde op `window.resize`, en op een gsm vuurt die
     * telkens de adresbalk in-/uitschuift tijdens het scrollen en wanneer het
     * toetsenbord (naam klant) opent of sluit. Elke keer werd het canvas
     * leeggemaakt en als "niet getekend" gemarkeerd. Nu:
     *  - enkel herschalen als het canvas zelf effectief van grootte verandert
     *    (ResizeObserver op het element, niet op het venster);
     *  - een bestaande handtekening blijft behouden (wordt herschaald
     *    teruggezet i.p.v. gewist).
     */
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const cssWidth = Math.round(rect.width);
      const cssHeight = Math.round(rect.height);
      if (cssWidth === 0 || cssHeight === 0) return;
      if (cssWidth === lastCssWidth && cssHeight === lastCssHeight) return;

      let snapshot: HTMLCanvasElement | null = null;
      if (hasDrawnRef.current && canvas.width > 0 && canvas.height > 0) {
        snapshot = document.createElement('canvas');
        snapshot.width = canvas.width;
        snapshot.height = canvas.height;
        snapshot.getContext('2d')?.drawImage(canvas, 0, 0);
      }

      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(cssWidth * ratio));
      canvas.height = Math.max(1, Math.round(cssHeight * ratio));
      lastCssWidth = cssWidth;
      lastCssHeight = cssHeight;
      const context = canvas.getContext('2d');
      if (!context) return;
      if (snapshot) {
        context.drawImage(snapshot, 0, 0, canvas.width, canvas.height);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      applyStyle(context);
    };

    resize();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => resize());
      observer.observe(canvas);
      return () => observer.disconnect();
    }
    window.addEventListener('orientationchange', resize);
    return () => window.removeEventListener('orientationchange', resize);
  }, []);

  /**
   * Fase 39 — extra vangnet voor oudere iOS-versies die `touch-action: none`
   * niet altijd respecteren: native (niet-passieve) touch-listeners die het
   * scrollen van de pagina tegenhouden zolang er op het canvas getekend wordt.
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const preventScroll = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    canvas.addEventListener('touchstart', preventScroll, { passive: false });
    canvas.addEventListener('touchmove', preventScroll, { passive: false });
    return () => {
      canvas.removeEventListener('touchstart', preventScroll);
      canvas.removeEventListener('touchmove', preventScroll);
    };
  }, []);

  useImperativeHandle(ref, () => ({
    clear: () => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (canvas && context) {
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.restore();
      }
      hasDrawnRef.current = false;
    },
    isEmpty: () => !hasDrawnRef.current,
    toDataUrl: () => (hasDrawnRef.current ? (canvasRef.current?.toDataURL('image/png') ?? null) : null),
  }));

  function pointFromEvent(event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Sommige mobiele browsers weigeren pointer capture — tekenen werkt ook zonder.
    }
    isDrawingRef.current = true;
    const point = pointFromEvent(event);
    lastPointRef.current = point;
    const context = canvasRef.current?.getContext('2d');
    if (context) {
      context.beginPath();
      context.arc(point.x, point.y, 1.25, 0, Math.PI * 2);
      context.fill();
      hasDrawnRef.current = true;
      onChange?.();
    }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawingRef.current) return;
    event.preventDefault();
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const from = lastPointRef.current;
    const to = pointFromEvent(event);
    if (!context || !from) return;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    lastPointRef.current = to;
    hasDrawnRef.current = true;
    onChange?.();
  }

  function handlePointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    isDrawingRef.current = false;
    lastPointRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onContextMenu={(event) => event.preventDefault()}
      style={{ WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}
      className="relative z-10 block h-48 w-full touch-none select-none rounded-lg bg-white"
      aria-label="Handtekening — teken hier met je vinger of stylus"
    />
  );
});
