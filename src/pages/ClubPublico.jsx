// ===================================================================
// PÁGINA PÚBLICA: Club de clientes — /c/:slug
// -------------------------------------------------------------------
// Se llega por QR (caja, estaciones, TV). Parámetros opcionales:
//   ?ref=ABC123  código de referido (prellena el registro)
//   ?e=PS51      estación desde la que se escaneó (preselecciona)
// Sin login de personal: todo pasa por funciones club_* (022_club.sql).
// ===================================================================

import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Home, Gift, Target, CalendarDays, Loader2, Gamepad2 } from 'lucide-react';
import ClubAcceso from '../components/club/ClubAcceso';
import ClubInicio, { InfoLocal } from '../components/club/ClubInicio';
import ClubPremios from '../components/club/ClubPremios';
import ClubMisiones from '../components/club/ClubMisiones';
import ClubReservar from '../components/club/ClubReservar';
import { Tarjeta, Titulo } from '../components/club/ui';
import { clubInfo, yo, leerToken, guardarToken, salir } from '../lib/clubService';

const CLAVE_ESTACION = 'gc-club-estacion';

export default function ClubPublico() {
  const { slug: slugParam } = useParams();
  const slug = (slugParam || '').toLowerCase();
  const [params] = useSearchParams();
  const codigoReferido = params.get('ref') || '';

  const [estacionQR] = useState(() => {
    const e = params.get('e');
    try {
      if (e) sessionStorage.setItem(CLAVE_ESTACION, e);
      return e || sessionStorage.getItem(CLAVE_ESTACION) || '';
    } catch { return e || ''; }
  });

  const [info, setInfo] = useState(null);
  const [errorInfo, setErrorInfo] = useState('');
  const [token, setToken] = useState(() => leerToken(slug));
  const [datos, setDatos] = useState(null);
  const [vista, setVista] = useState('inicio');

  useEffect(() => {
    clubInfo(slug).then((d) => {
      setInfo(d);
      document.title = `Club · ${d.nombre}`;
    }).catch((e) => setErrorInfo(e.message));
  }, [slug]);

  const cerrarSesion = useCallback(() => {
    if (token) salir(token);
    guardarToken(slug, null);
    setToken(null);
    setDatos(null);
    setVista('inicio');
  }, [slug, token]);

  const recargar = useCallback(async () => {
    if (!token) return;
    try {
      setDatos(await yo(token));
    } catch (e) {
      if (e.name === 'SesionVencida') cerrarSesion();
    }
  }, [token, cerrarSesion]);

  const recargarTodo = useCallback(async () => {
    await Promise.all([recargar(), clubInfo(slug).then(setInfo).catch(() => {})]);
  }, [recargar, slug]);

  useEffect(() => { recargar(); }, [recargar]);

  // Mantener al día (validación en caja, canjes usados) sin recargar la página
  useEffect(() => {
    if (!token) return undefined;
    const t = setInterval(recargar, 60000);
    const alVolver = () => { if (document.visibilityState === 'visible') recargar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', alVolver); };
  }, [token, recargar]);

  function alEntrar(nuevoToken) {
    guardarToken(slug, nuevoToken);
    setToken(nuevoToken);
  }

  const ir = (v) => { setVista(v); window.scrollTo({ top: 0 }); };

  if (errorInfo) {
    return (
      <Pantalla>
        <div className="text-center py-24">
          <Gamepad2 size={40} className="mx-auto text-gray-600 mb-3" />
          <p className="text-white font-bold">{errorInfo === 'Club no encontrado' ? 'Este Club no existe o no está activo' : errorInfo}</p>
        </div>
      </Pantalla>
    );
  }
  if (!info || (token && !datos)) {
    return (
      <Pantalla>
        <div className="flex items-center justify-center py-32 text-gray-400"><Loader2 className="animate-spin" /></div>
      </Pantalla>
    );
  }

  const comun = { info, datos, token, slug, onCambio: recargarTodo, onSesionVencida: cerrarSesion, ir };

  return (
    <Pantalla conTabs={!!datos}>
      <header className="pt-6 pb-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#00D656]">Club</p>
        <h1 className="text-2xl font-black text-white leading-tight">{info.nombre}</h1>
        {!datos && info.mensaje && <p className="text-sm text-gray-400 mt-1">{info.mensaje}</p>}
        {estacionQR && <p className="text-[12px] text-gray-500 mt-1">Estás en <b className="text-gray-300">{estacionQR}</b></p>}
      </header>

      {!datos ? (
        <div className="space-y-5">
          <ClubAcceso info={info} slug={slug} codigoReferido={codigoReferido} onEntrar={alEntrar} />
          {(info.recompensas || []).length > 0 && (
            <div>
              <Titulo>Premios que puedes ganar</Titulo>
              <Tarjeta className="!p-0 overflow-hidden">
                <ul className="divide-y divide-white/5">
                  {info.recompensas.slice(0, 5).map((r) => (
                    <li key={r.id} className="px-4 py-3 flex justify-between text-sm">
                      <span className="text-gray-200">{r.nombre}</span>
                      <span className="font-bold text-amber-400">{r.puntos} pts</span>
                    </li>
                  ))}
                </ul>
              </Tarjeta>
            </div>
          )}
          <InfoLocal info={info} />
        </div>
      ) : (
        <>
          {vista === 'inicio' && <ClubInicio {...comun} onSalir={cerrarSesion} />}
          {vista === 'premios' && <ClubPremios {...comun} />}
          {vista === 'misiones' && <ClubMisiones {...comun} />}
          {vista === 'reservar' && <ClubReservar {...comun} estacionQR={estacionQR} />}
          <BarraTabs vista={vista} ir={ir} reservas={info.reservas?.activas} />
        </>
      )}
    </Pantalla>
  );
}

function Pantalla({ children, conTabs = false }) {
  return (
    <div className="min-h-[100dvh]" style={{ background: 'var(--gc-bg)' }}>
      <div className="max-w-md mx-auto px-4" style={{ paddingBottom: conTabs ? 'calc(env(safe-area-inset-bottom) + 96px)' : '40px' }}>
        {children}
      </div>
    </div>
  );
}

function BarraTabs({ vista, ir, reservas }) {
  const tabs = [
    { v: 'inicio', l: 'Inicio', Icon: Home },
    { v: 'premios', l: 'Premios', Icon: Gift },
    { v: 'misiones', l: 'Gana puntos', Icon: Target },
    reservas && { v: 'reservar', l: 'Reservar', Icon: CalendarDays },
  ].filter(Boolean);
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40"
      style={{ background: 'rgba(9,13,20,0.94)', backdropFilter: 'blur(16px)', borderTop: '1px solid var(--gc-border)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div className="max-w-md mx-auto grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
        {tabs.map(({ v, l, Icon }) => (
          <button key={v} type="button" onClick={() => ir(v)}
            className={`h-16 flex flex-col items-center justify-center gap-1 text-[11px] font-bold ${vista === v ? 'text-[#00D656]' : 'text-gray-500'}`}>
            <Icon size={21} />{l}
          </button>
        ))}
      </div>
    </nav>
  );
}

