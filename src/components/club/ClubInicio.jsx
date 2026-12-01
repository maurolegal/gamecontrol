// ===================================================================
// Club público — Inicio: puntos, nivel, WiFi, códigos, historial, info
// ===================================================================

import { useEffect, useState } from 'react';
import {
  Wifi, Copy, Check, Gift, Target, CalendarDays, MapPin, Clock, MessageCircle,
  ShieldCheck, LogOut, Ticket,
} from 'lucide-react';
import { Tarjeta, Titulo, Aviso, Boton, IconoInstagram } from './ui';
import { nivelPorPuntos, formatFechaHora } from '../../lib/clubService';

function Copiar({ texto }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      onClick={() => { navigator.clipboard?.writeText(texto).then(() => { setOk(true); setTimeout(() => setOk(false), 1500); }); }}
      className="h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-gray-200 flex items-center gap-1.5"
    >
      {ok ? <Check size={14} className="text-[#00D656]" /> : <Copy size={14} />} {ok ? 'Copiada' : 'Copiar'}
    </button>
  );
}

function CodigoCanje({ canje }) {
  const [ahora, setAhora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const restante = Math.max(0, new Date(canje.expira_at).getTime() - ahora);
  const mm = Math.floor(restante / 60000);
  const ss = String(Math.floor((restante % 60000) / 1000)).padStart(2, '0');
  return (
    <div className="rounded-xl p-3 text-center" style={{ background: 'rgba(0,214,86,0.07)', border: '1px dashed rgba(0,214,86,0.45)' }}>
      <p className="text-xs text-gray-400">{canje.recompensa} · {canje.puntos} pts</p>
      <p className="text-3xl font-black tracking-[0.25em] text-[#00D656] tabular-nums my-1">{canje.codigo}</p>
      <p className="text-[11px] text-gray-400">
        {restante > 0 ? <>Muéstralo en caja · vence en <b className="text-white">{mm}:{ss}</b></> : 'Venció. Reclámalo de nuevo.'}
      </p>
    </div>
  );
}

export default function ClubInicio({ info, datos, ir, onSalir }) {
  const { cliente, cuenta, wifi, canjes, reservas, historial } = datos;
  const [verTodo, setVerTodo] = useState(false);
  const nivel = nivelPorPuntos(cliente.puntos_90_dias || 0);
  const disp = cliente.puntos_disponibles;
  const premios = info.recompensas || [];
  const alcanzables = premios.filter((r) => r.puntos <= disp).length;
  const siguiente = premios.filter((r) => r.puntos > disp).sort((a, b) => a.puntos - b.puntos)[0];
  const tz = info.timezone;
  const proximas = (reservas || []).filter((r) => ['pendiente', 'por_confirmar'].includes(r.estado));

  return (
    <div className="space-y-4">
      {/* Puntos */}
      <div
        className="rounded-3xl p-5 relative overflow-hidden"
        style={{ background: 'linear-gradient(145deg, rgba(0,214,86,0.18), rgba(17,22,31,0.95) 60%)', border: '1px solid rgba(0,214,86,0.3)' }}
      >
        <div className="flex items-center justify-between">
          <p className="text-sm text-gray-300">Hola, <b className="text-white">{cliente.nombre.split(' ')[0]}</b></p>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold" style={{ background: `${nivel.color}22`, color: nivel.color, border: `1px solid ${nivel.color}55` }}>
            {nivel.nombre}
          </span>
        </div>
        <p className="mt-3 text-[13px] text-gray-400">Puntos disponibles</p>
        <p className="text-5xl font-black text-white tabular-nums leading-none mt-1">{disp.toLocaleString('es-CO')}</p>
        {disp !== cliente.puntos && (
          <p className="text-[11px] text-gray-400 mt-1">{cliente.puntos - disp} apartados en códigos sin usar</p>
        )}
        <div className="mt-4">
          {alcanzables > 0 ? (
            <button type="button" onClick={() => ir('premios')} className="text-sm font-bold text-[#00D656]">
              🎁 Ya puedes reclamar {alcanzables} premio{alcanzables > 1 ? 's' : ''} →
            </button>
          ) : siguiente ? (
            <>
              <div className="flex justify-between text-[12px] text-gray-400 mb-1">
                <span>Te faltan <b className="text-white">{siguiente.puntos - disp}</b> para {siguiente.nombre}</span>
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full bg-[#00D656]" style={{ width: `${Math.min(100, (disp / siguiente.puntos) * 100)}%` }} />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {!cuenta.validada && (
        <Aviso tono="alerta">
          <div className="flex gap-2.5">
            <ShieldCheck size={18} className="flex-shrink-0 mt-0.5" />
            <span>
              <b>Valida tu cuenta en caja</b> (solo la primera vez): di tu celular <b>{cuenta.telefono}</b>.
              Así se activan tus {info.puntos?.registro || 0} puntos de bienvenida, las misiones, los premios y las reservas sin anticipo.
            </span>
          </div>
        </Aviso>
      )}

      {canjes?.length > 0 && (
        <div className="space-y-2">
          <Titulo>Tus códigos</Titulo>
          {canjes.map((c) => <CodigoCanje key={c.id} canje={c} />)}
        </div>
      )}

      {/* Accesos rápidos */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { v: 'premios', l: 'Premios', Icon: Gift, c: '#00D656' },
          { v: 'misiones', l: 'Gana puntos', Icon: Target, c: '#F59E0B' },
          info.reservas?.activas && { v: 'reservar', l: 'Reservar', Icon: CalendarDays, c: '#4D8DFF' },
        ].filter(Boolean).map(({ v, l, Icon, c }) => (
          <button key={v} type="button" onClick={() => ir(v)}
            className="h-20 rounded-2xl flex flex-col items-center justify-center gap-1.5 text-[12px] font-bold text-gray-200"
            style={{ background: 'var(--gc-surface)', border: '1px solid var(--gc-border)' }}>
            <span style={{ color: c }}><Icon size={22} /></span>{l}
          </button>
        ))}
      </div>

      {/* WiFi */}
      {(wifi?.red || wifi?.clave) && (
        <Tarjeta>
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#4D8DFF]/15 text-[#4D8DFF] flex items-center justify-center flex-shrink-0"><Wifi size={20} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-gray-500 uppercase tracking-wider font-bold">WiFi {wifi.red ? `· ${wifi.red}` : ''}</p>
              <p className="text-base font-bold text-white break-all">{wifi.clave || 'Sin clave'}</p>
            </div>
            {wifi.clave && <Copiar texto={wifi.clave} />}
          </div>
        </Tarjeta>
      )}

      {proximas.length > 0 && (
        <div>
          <Titulo accion={<button type="button" onClick={() => ir('reservar')} className="text-xs font-bold text-[#4D8DFF]">Ver</button>}>
            Tu reserva
          </Titulo>
          {proximas.map((r) => (
            <Tarjeta key={r.id} className="!p-3.5">
              <div className="flex items-center gap-3">
                <Ticket size={20} className="text-[#4D8DFF] flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">{r.estacion} · {r.sala}</p>
                  <p className="text-[12px] text-gray-400">{formatFechaHora(r.fecha_hora, tz)}</p>
                  {r.estado === 'por_confirmar' && <p className="text-[11px] text-amber-300">Pago por confirmar</p>}
                  {r.limite_llegada && !r.checkin_at && r.estado === 'pendiente' && (
                    <p className="text-[11px] text-amber-300">Llega antes de las {new Date(r.limite_llegada).toLocaleTimeString('es-CO', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true })} o se libera</p>
                  )}
                </div>
              </div>
            </Tarjeta>
          ))}
        </div>
      )}

      {/* Historial */}
      <div>
        <Titulo>Tus puntos</Titulo>
        <Tarjeta className="!p-0 overflow-hidden">
          {historial.length === 0 ? (
            <p className="p-4 text-sm text-gray-500">Aún no tienes movimientos. ¡Juega una partida y empieza a sumar!</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {(verTodo ? historial : historial.slice(0, 6)).map((m, i) => (
                <li key={i} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-gray-200 truncate">{m.descripcion}</p>
                    <p className="text-[11px] text-gray-500">{new Date(m.fecha).toLocaleDateString('es-CO', { timeZone: tz, day: 'numeric', month: 'short' })}</p>
                  </div>
                  <span className={`text-sm font-bold tabular-nums ${m.puntos > 0 ? 'text-[#00D656]' : 'text-[#EF4B5F]'}`}>
                    {m.puntos > 0 ? '+' : ''}{m.puntos}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {historial.length > 6 && (
            <button type="button" onClick={() => setVerTodo((v) => !v)} className="w-full py-3 text-xs font-bold text-gray-400 border-t border-white/5">
              {verTodo ? 'Ver menos' : 'Ver todo'}
            </button>
          )}
        </Tarjeta>
      </div>

      {/* Info del local */}
      <InfoLocal info={info} />

      <Boton variante="secundario" className="w-full" onClick={onSalir}>
        <LogOut size={16} /> Cerrar sesión
      </Boton>
    </div>
  );
}

export function InfoLocal({ info }) {
  const ig = info.instagram_url || (info.instagram_usuario ? `https://instagram.com/${info.instagram_usuario}` : null);
  const wa = info.whatsapp ? `https://wa.me/${String(info.whatsapp).replace(/\D/g, '').replace(/^(3\d{9})$/, '57$1')}` : null;
  const filas = [
    info.horario && { Icon: Clock, texto: info.horario },
    info.maps_url && { Icon: MapPin, texto: 'Cómo llegar', href: info.maps_url },
    wa && { Icon: MessageCircle, texto: 'Escríbenos por WhatsApp', href: wa },
    ig && { Icon: IconoInstagram, texto: info.instagram_usuario ? `@${info.instagram_usuario}` : 'Instagram', href: ig },
  ].filter(Boolean);
  if (filas.length === 0) return null;
  return (
    <div>
      <Titulo>El local</Titulo>
      <Tarjeta className="!p-0 overflow-hidden">
        <ul className="divide-y divide-white/5">
          {filas.map(({ Icon, texto, href }) => {
            const contenido = (
              <span className="flex items-center gap-3 px-4 py-3.5 text-sm text-gray-200">
                <Icon size={18} className="text-gray-400 flex-shrink-0" />
                <span className="whitespace-pre-line">{texto}</span>
              </span>
            );
            return <li key={texto}>{href ? <a href={href} target="_blank" rel="noreferrer">{contenido}</a> : contenido}</li>;
          })}
        </ul>
      </Tarjeta>
    </div>
  );
}
