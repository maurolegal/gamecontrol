// ===================================================================
// Club público — piezas visuales comunes (mobile-first)
// ===================================================================

import { useEffect } from 'react';
import { X, Loader2 } from 'lucide-react';

export function Tarjeta({ children, className = '', style }) {
  return (
    <div
      className={`rounded-2xl p-4 ${className}`}
      style={{ background: 'var(--gc-surface)', border: '1px solid var(--gc-border)', ...style }}
    >
      {children}
    </div>
  );
}

export function Titulo({ children, accion }) {
  return (
    <div className="flex items-center justify-between mb-2 px-1">
      <h2 className="text-[12px] font-bold uppercase tracking-wider text-gray-400">{children}</h2>
      {accion}
    </div>
  );
}

export function Boton({ children, variante = 'primario', cargando = false, className = '', ...props }) {
  const estilos = {
    primario: 'bg-[#00D656] text-black hover:bg-[#1be36a]',
    ambar: 'bg-amber-500 text-black hover:bg-amber-400',
    secundario: 'bg-white/5 text-gray-200 border border-white/10 hover:bg-white/10',
    peligro: 'bg-[#EF4B5F]/10 text-[#EF4B5F] border border-[#EF4B5F]/30 hover:bg-[#EF4B5F]/20',
  };
  return (
    <button
      type="button"
      disabled={cargando || props.disabled}
      className={`h-12 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors
        disabled:opacity-50 disabled:cursor-not-allowed ${estilos[variante]} ${className}`}
      {...props}
    >
      {cargando ? <Loader2 size={18} className="animate-spin" /> : children}
    </button>
  );
}

export function Campo({ etiqueta, ayuda, children }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">{etiqueta}</span>
      {children}
      {ayuda && <span className="block text-[11px] text-gray-500 mt-1">{ayuda}</span>}
    </label>
  );
}

export const inputCls =
  'w-full h-12 rounded-xl px-4 text-[16px] text-white placeholder-gray-600 focus:outline-none focus:border-[#00D656]/60';
export const inputStyle = { background: 'var(--gc-input)', border: '1px solid var(--gc-border)', colorScheme: 'dark' };

export function Aviso({ tono = 'info', children, className = '' }) {
  const colores = {
    info: ['rgba(77,141,255,0.08)', 'rgba(77,141,255,0.3)', '#93B8FF'],
    ok: ['rgba(0,214,86,0.08)', 'rgba(0,214,86,0.3)', '#5EF09A'],
    alerta: ['rgba(245,158,11,0.08)', 'rgba(245,158,11,0.35)', '#FCD34D'],
    error: ['rgba(239,75,95,0.08)', 'rgba(239,75,95,0.35)', '#FCA5B1'],
  }[tono];
  return (
    <div className={`rounded-xl px-3.5 py-3 text-[13px] leading-snug ${className}`}
      style={{ background: colores[0], border: `1px solid ${colores[1]}`, color: colores[2] }}>
      {children}
    </div>
  );
}

/** Hoja inferior (bottom sheet) para acciones y detalles. */
export function Hoja({ abierta, titulo, onCerrar, children }) {
  useEffect(() => {
    if (!abierta) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [abierta]);
  if (!abierta) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-[2px]" onClick={onCerrar} />
      <div
        className="relative w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5"
        style={{ background: 'var(--gc-surface)', borderTop: '1px solid var(--gc-border)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-white">{titulo}</h3>
          <button type="button" onClick={onCerrar} className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center text-gray-400" aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Ícono de Instagram (lucide ya no trae íconos de marcas). */
export function IconoInstagram({ size = 18, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}
