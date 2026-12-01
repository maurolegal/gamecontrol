// ===================================================================
// Club público — Catálogo de premios y canje con código de un solo uso
// ===================================================================

import { useState } from 'react';
import { Gift, Lock } from 'lucide-react';
import { Tarjeta, Boton, Aviso, Hoja } from './ui';
import { canjear } from '../../lib/clubService';

export default function ClubPremios({ info, datos, token, onCambio, onSesionVencida, ir }) {
  const [elegido, setElegido] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const disp = datos.cliente.puntos_disponibles;
  const validada = datos.cuenta.validada;
  const premios = [...(info.recompensas || [])].sort((a, b) => a.puntos - b.puntos);

  async function confirmar() {
    setCargando(true);
    setError('');
    try {
      await canjear(token, elegido.id);
      setElegido(null);
      await onCambio();
      ir('inicio');
    } catch (e) {
      if (e.name === 'SesionVencida') return onSesionVencida();
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between px-1">
        <h1 className="text-xl font-bold text-white">Premios</h1>
        <p className="text-sm text-gray-400">Tienes <b className="text-[#00D656]">{disp}</b> pts</p>
      </div>
      {!validada && (
        <Aviso tono="alerta">Para reclamar premios, primero valida tu cuenta en caja (solo la primera vez).</Aviso>
      )}
      {premios.length === 0 && (
        <Tarjeta><p className="text-sm text-gray-400">Pronto publicaremos los premios. ¡Sigue sumando puntos!</p></Tarjeta>
      )}
      {premios.map((r) => {
        const alcanza = disp >= r.puntos;
        return (
          <Tarjeta key={r.id} className="!p-3.5">
            <div className="flex items-center gap-3">
              <span className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${alcanza ? 'bg-[#00D656]/15 text-[#00D656]' : 'bg-white/5 text-gray-500'}`}>
                {alcanza ? <Gift size={22} /> : <Lock size={20} />}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-[15px] font-bold text-white">{r.nombre}</p>
                {r.descripcion && <p className="text-[12px] text-gray-400">{r.descripcion}</p>}
                <p className="text-[12px] font-bold text-amber-400 mt-0.5">{r.puntos} puntos</p>
                {!alcanza && (
                  <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div className="h-full bg-amber-500" style={{ width: `${Math.min(100, (disp / r.puntos) * 100)}%` }} />
                  </div>
                )}
              </div>
              <Boton className="!h-10 !px-3 text-xs" disabled={!alcanza || !validada}
                onClick={() => { setError(''); setElegido(r); }}>
                {alcanza ? 'Reclamar' : `Faltan ${r.puntos - disp}`}
              </Boton>
            </div>
          </Tarjeta>
        );
      })}

      <Hoja abierta={!!elegido} titulo="Reclamar premio" onCerrar={() => setElegido(null)}>
        {elegido && (
          <div className="space-y-4">
            <p className="text-sm text-gray-300">
              Vas a reclamar <b className="text-white">{elegido.nombre}</b> por <b className="text-amber-400">{elegido.puntos} puntos</b>.
            </p>
            <Aviso tono="info">
              Te daremos un <b>código de 6 números</b> que vence en 15 minutos. Muéstralo en caja y te entregan el premio.
              Los puntos se descuentan cuando el empleado valida el código.
            </Aviso>
            {error && <Aviso tono="error">{error}</Aviso>}
            <Boton className="w-full" cargando={cargando} onClick={confirmar}>Generar código</Boton>
          </div>
        )}
      </Hoja>
    </div>
  );
}
