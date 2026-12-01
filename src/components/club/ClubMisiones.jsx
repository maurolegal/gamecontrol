// ===================================================================
// Club público — Misiones para ganar puntos + invitar amigos + perfil
// ===================================================================

import { useState } from 'react';
import { CheckCircle2, Clock, UserPlus, Share2, Cake, Camera, Sparkles, ShieldCheck } from 'lucide-react';
import { Tarjeta, Boton, Aviso, Hoja, Campo, inputCls, inputStyle, IconoInstagram } from './ui';
import { solicitarMision, actualizarPerfil } from '../../lib/clubService';

function Estado({ estado }) {
  if (estado === 'aprobada') return <span className="flex items-center gap-1 text-[12px] font-bold text-[#00D656]"><CheckCircle2 size={14} /> Ganada</span>;
  if (estado === 'pendiente') return <span className="flex items-center gap-1 text-[12px] font-bold text-amber-400"><Clock size={14} /> En revisión</span>;
  return null;
}

export default function ClubMisiones({ info, datos, token, slug, onCambio, onSesionVencida }) {
  const p = info.puntos || {};
  const m = datos.misiones || {};
  const validada = datos.cuenta.validada;
  const [hoja, setHoja] = useState(null); // 'instagram' | 'historia' | 'perfil'
  const [usuarioIg, setUsuarioIg] = useState('');
  const [email, setEmail] = useState(datos.cliente.email || '');
  const [cumple, setCumple] = useState(datos.cliente.fecha_nacimiento || '');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');

  const historiaBloqueada = datos.historia_disponible_desde && new Date(datos.historia_disponible_desde) > new Date();
  const ig = info.instagram_url || (info.instagram_usuario ? `https://instagram.com/${info.instagram_usuario}` : null);
  const enlaceReferido = `${window.location.origin}/c/${slug}?ref=${datos.cuenta.codigo_referido}`;

  async function enviar(accion) {
    setCargando(true);
    setError('');
    try {
      const res = await accion();
      setHoja(null);
      setMensaje(res?.puntos_ganados > 0 ? `¡Ganaste ${res.puntos_ganados} puntos!` : 'Listo. Te avisamos cuando lo revisen en caja.');
      await onCambio();
    } catch (e) {
      if (e.name === 'SesionVencida') return onSesionVencida();
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }

  async function compartir() {
    const texto = `Únete al Club de ${info.nombre} con mi código ${datos.cuenta.codigo_referido} y ganamos ${p.referido} puntos cada uno 🎮`;
    try {
      if (navigator.share) await navigator.share({ title: info.nombre, text: texto, url: enlaceReferido });
      else {
        await navigator.clipboard?.writeText(`${texto} ${enlaceReferido}`);
        setMensaje('Enlace copiado. Pégalo en WhatsApp.');
      }
    } catch { /* cancelado */ }
  }

  const misiones = [
    { id: 'registro', Icon: ShieldCheck, titulo: 'Bienvenida al Club', desc: 'Se activa cuando validas tu cuenta en caja.', puntos: p.registro, estado: m.registro },
    { id: 'perfil', Icon: Sparkles, titulo: 'Completa tu perfil', desc: 'Agrega tu email y tu cumpleaños.', puntos: p.perfil, estado: m.perfil,
      accion: m.perfil !== 'aprobada' && (() => { setError(''); setHoja('perfil'); }) },
    ig && { id: 'instagram', Icon: IconoInstagram, titulo: `Síguenos en Instagram${info.instagram_usuario ? ` @${info.instagram_usuario}` : ''}`, desc: 'Lo confirmamos en caja.', puntos: p.instagram, estado: m.instagram,
      accion: !['aprobada', 'pendiente'].includes(m.instagram) && (() => { setError(''); setHoja('instagram'); }) },
    ig && { id: 'historia', Icon: Camera, titulo: 'Sube una historia etiquetándonos', desc: 'Una vez por semana. Lo confirmamos en caja.', puntos: p.historia,
      estado: m.historia === 'pendiente' ? 'pendiente' : historiaBloqueada ? 'aprobada' : null,
      accion: m.historia !== 'pendiente' && !historiaBloqueada && (() => { setError(''); setHoja('historia'); }) },
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold text-white px-1">Gana puntos</h1>
      {!validada && <Aviso tono="alerta">Las misiones se aprueban cuando validas tu cuenta en caja (solo la primera vez).</Aviso>}
      {mensaje && <Aviso tono="ok">{mensaje}</Aviso>}

      {misiones.map(({ id, Icon, titulo, desc, puntos, estado, accion }) => (
        <Tarjeta key={id} className="!p-3.5">
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-xl bg-amber-500/12 text-amber-400 flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(245,158,11,0.12)' }}>
              <Icon size={20} />
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-bold text-white">{titulo}</p>
              <p className="text-[12px] text-gray-400">{desc}</p>
              <div className="mt-1"><Estado estado={estado} /></div>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="text-sm font-black text-amber-400">+{puntos}</p>
              {accion && <button type="button" onClick={accion} className="mt-1 text-[12px] font-bold text-[#00D656]">Hacer</button>}
            </div>
          </div>
        </Tarjeta>
      ))}

      {/* Cumpleaños */}
      <Tarjeta className="!p-3.5">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 text-pink-400" style={{ background: 'rgba(236,72,153,0.12)' }}><Cake size={20} /></span>
          <div className="flex-1">
            <p className="text-[14px] font-bold text-white">Tu mes de cumpleaños</p>
            <p className="text-[12px] text-gray-400">
              Todos tus puntos por jugar valen ×{Number(p.multiplicador_cumple || 2)} ese mes.
              {!datos.cliente.fecha_nacimiento && ' Agrega tu cumpleaños en tu perfil.'}
            </p>
          </div>
        </div>
      </Tarjeta>

      {/* Referidos */}
      <Tarjeta style={{ background: 'linear-gradient(145deg, rgba(77,141,255,0.15), var(--gc-surface) 70%)' }}>
        <div className="flex items-start gap-3">
          <span className="w-11 h-11 rounded-xl bg-[#4D8DFF]/15 text-[#4D8DFF] flex items-center justify-center flex-shrink-0"><UserPlus size={20} /></span>
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-bold text-white">Invita a tus amigos</p>
            <p className="text-[12px] text-gray-400">Cuando tu amigo juegue su primera partida, ganan <b className="text-white">{p.referido} puntos cada uno</b>.</p>
            <p className="mt-2 text-[12px] text-gray-400">Tu código: <b className="text-lg text-white tracking-widest">{datos.cuenta.codigo_referido}</b></p>
            {datos.cuenta.referidos > 0 && <p className="text-[12px] text-[#00D656]">Has invitado a {datos.cuenta.referidos}.</p>}
          </div>
        </div>
        <Boton variante="secundario" className="w-full mt-3" onClick={compartir}><Share2 size={16} /> Compartir mi invitación</Boton>
      </Tarjeta>

      <Hoja abierta={hoja === 'instagram' || hoja === 'historia'} titulo={hoja === 'historia' ? 'Historia en Instagram' : 'Síguenos en Instagram'} onCerrar={() => setHoja(null)}>
        <div className="space-y-4">
          <ol className="text-sm text-gray-300 space-y-1.5 list-decimal pl-5">
            {hoja === 'historia' ? (
              <>
                <li>Sube una historia desde el local y etiqueta a <b>@{info.instagram_usuario || 'nosotros'}</b>.</li>
                <li>Escribe tu usuario aquí y muéstrala en caja.</li>
              </>
            ) : (
              <>
                <li>Abre nuestro Instagram y toca <b>Seguir</b>.</li>
                <li>Escribe tu usuario aquí. Lo confirmamos en caja.</li>
              </>
            )}
          </ol>
          {ig && (
            <a href={ig} target="_blank" rel="noreferrer"
              className="h-12 rounded-xl flex items-center justify-center gap-2 text-sm font-bold text-white"
              style={{ background: 'linear-gradient(90deg,#F58529,#DD2A7B,#8134AF)' }}>
              <IconoInstagram size={18} /> Abrir Instagram
            </a>
          )}
          <Campo etiqueta="Tu usuario de Instagram">
            <input className={inputCls} style={inputStyle} value={usuarioIg} onChange={(e) => setUsuarioIg(e.target.value)} placeholder="@tu_usuario" autoCapitalize="none" />
          </Campo>
          {error && <Aviso tono="error">{error}</Aviso>}
          <Boton className="w-full" cargando={cargando} disabled={!usuarioIg.trim()}
            onClick={() => enviar(() => solicitarMision(token, hoja, usuarioIg.trim()))}>
            Enviar
          </Boton>
        </div>
      </Hoja>

      <Hoja abierta={hoja === 'perfil'} titulo="Completa tu perfil" onCerrar={() => setHoja(null)}>
        <div className="space-y-4">
          <Campo etiqueta="Email">
            <input type="email" className={inputCls} style={inputStyle} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" autoCapitalize="none" />
          </Campo>
          <Campo etiqueta="Cumpleaños" ayuda={datos.cliente.fecha_nacimiento ? 'Ya registrado. Para cambiarlo, pídelo en caja.' : 'Solo se puede poner una vez.'}>
            <input type="date" className={inputCls} style={inputStyle} value={cumple || ''} disabled={!!datos.cliente.fecha_nacimiento}
              onChange={(e) => setCumple(e.target.value)} />
          </Campo>
          {error && <Aviso tono="error">{error}</Aviso>}
          <Boton className="w-full" cargando={cargando}
            onClick={() => enviar(() => actualizarPerfil(token, { email, fechaNacimiento: datos.cliente.fecha_nacimiento ? null : cumple }))}>
            Guardar
          </Boton>
        </div>
      </Hoja>
    </div>
  );
}
