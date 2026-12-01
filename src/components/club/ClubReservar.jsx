// ===================================================================
// Club público — Reservar estación (con o sin anticipo) + mis reservas
// ===================================================================

import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Upload, CheckCircle2, Ticket } from 'lucide-react';
import { Tarjeta, Titulo, Boton, Aviso, Campo, Hoja, inputCls, inputStyle } from './ui';
import {
  reservar, cancelarReserva, disponibilidad, comprimirImagen, estacionesSala,
  formatPesos, formatFechaHora, formatHoraCorta,
} from '../../lib/clubService';

const ESTADOS = {
  pendiente: ['Confirmada', '#00D656'],
  por_confirmar: ['Pago por confirmar', '#F59E0B'],
  cumplida: ['Cumplida', '#4D8DFF'],
  cancelada: ['Cancelada', '#9CA3AF'],
  expirada: ['Liberada', '#EF4B5F'],
  no_asistio: ['No llegaste', '#EF4B5F'],
};

function fechaLocal(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function ClubReservar({ info, datos, token, slug, estacionQR, onCambio, onSesionVencida }) {
  const cfg = info.reservas || {};
  const salas = info.salas || [];
  const validada = datos.cuenta.validada;
  const permiteAnticipo = Number(cfg.anticipo_fijo) > 0;
  const tz = info.timezone;

  const salaQR = estacionQR ? salas.find((s) => estacionesSala(s).includes(estacionQR)) : null;
  const [salaId, setSalaId] = useState(salaQR?.id || salas[0]?.id || '');
  const [estacion, setEstacion] = useState(salaQR ? estacionQR : '');
  const [fecha, setFecha] = useState(fechaLocal());
  const [hora, setHora] = useState('');
  const [conAnticipo, setConAnticipo] = useState(!validada && permiteAnticipo);
  const [referencia, setReferencia] = useState('');
  const [comprobante, setComprobante] = useState(null);
  const [ocupadas, setOcupadas] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [exito, setExito] = useState(null);
  const [cancelar, setCancelar] = useState(null);

  const sala = salas.find((s) => s.id === salaId);
  const estaciones = estacionesSala(sala);
  useEffect(() => {
    if (sala && !estaciones.includes(estacion)) setEstacion(estaciones[0] || '');
  }, [salaId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Horarios ocupados del día elegido (sin datos de otros clientes)
  useEffect(() => {
    if (!fecha) return;
    const desde = new Date(`${fecha}T00:00:00`);
    const hasta = new Date(`${fecha}T23:59:59`);
    disponibilidad(slug, desde, hasta).then((d) => setOcupadas(d || [])).catch(() => setOcupadas([]));
  }, [fecha, slug, exito]);

  const ocupadasEstacion = useMemo(
    () => ocupadas.filter((o) => o.sala_id === salaId && o.estacion === estacion)
      .map((o) => o.fecha_hora).sort(),
    [ocupadas, salaId, estacion],
  );

  const maxFecha = fechaLocal(new Date(Date.now() + (cfg.dias_max || 14) * 86400000));
  const activas = (datos.reservas || []).filter((r) => ['pendiente', 'por_confirmar'].includes(r.estado));
  const historial = (datos.reservas || []).filter((r) => !['pendiente', 'por_confirmar'].includes(r.estado));

  async function elegirComprobante(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      setComprobante(await comprimirImagen(file));
    } catch (err) {
      setError(err.message);
    }
  }

  async function enviar() {
    setError('');
    if (!estacion || !fecha || !hora) return setError('Elige estación, fecha y hora');
    setCargando(true);
    try {
      const fechaHora = new Date(`${fecha}T${hora}`);
      const res = await reservar(token, { salaId, estacion, fechaHora, conAnticipo, referencia, comprobante });
      setExito({ ...res, fechaHora, estacion, sala: sala?.nombre });
      setHora(''); setReferencia(''); setComprobante(null);
      await onCambio();
    } catch (e) {
      if (e.name === 'SesionVencida') return onSesionVencida();
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }

  async function confirmarCancelacion() {
    setCargando(true);
    try {
      await cancelarReserva(token, cancelar.id);
      setCancelar(null);
      await onCambio();
    } catch (e) {
      if (e.name === 'SesionVencida') return onSesionVencida();
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }

  if (!cfg.activas) {
    return <Tarjeta><p className="text-sm text-gray-400">Las reservas en línea no están disponibles por ahora. Escríbenos para reservar.</p></Tarjeta>;
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-white px-1">Reservar</h1>

      {activas.length > 0 && (
        <div>
          <Titulo>Tus reservas</Titulo>
          <div className="space-y-2">
            {activas.map((r) => <FilaReserva key={r.id} r={r} tz={tz} onCancelar={() => setCancelar(r)} />)}
          </div>
        </div>
      )}

      {exito && (
        <Aviso tono="ok">
          <div className="flex gap-2">
            <CheckCircle2 size={18} className="flex-shrink-0 mt-0.5" />
            <span>
              {exito.estado === 'por_confirmar'
                ? <>Recibimos tu reserva de <b>{exito.estacion}</b>. Queda <b>confirmada cuando verifiquemos el pago</b>.</>
                : <>¡Listo! <b>{exito.estacion}</b> reservada para {formatFechaHora(exito.fechaHora, tz)}.
                   Debes estar en el local <b>{cfg.llegada_previa_min} minutos antes</b> o la reserva se libera.</>}
            </span>
          </div>
        </Aviso>
      )}

      {activas.length >= (cfg.max_activas || 1) ? (
        <Aviso tono="info">Ya tienes {activas.length === 1 ? 'una reserva activa' : `${activas.length} reservas activas`}. Úsala o cancélala para hacer otra.</Aviso>
      ) : (
        <Tarjeta className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2">
            <Campo etiqueta="Fecha">
              <input type="date" className={inputCls} style={inputStyle} value={fecha} min={fechaLocal()} max={maxFecha}
                onChange={(e) => setFecha(e.target.value)} />
            </Campo>
            <Campo etiqueta="Hora de inicio">
              <input type="time" className={inputCls} style={inputStyle} value={hora} onChange={(e) => setHora(e.target.value)} />
            </Campo>
          </div>
          {salas.length > 1 && (
            <Campo etiqueta="Sala">
              <select className={inputCls} style={inputStyle} value={salaId} onChange={(e) => setSalaId(e.target.value)}>
                {salas.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </Campo>
          )}
          <div>
            <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Estación</span>
            <div className="flex flex-wrap gap-1.5">
              {estaciones.map((id) => (
                <button key={id} type="button" onClick={() => setEstacion(id)}
                  className={`h-10 px-3.5 rounded-xl text-sm font-bold border ${estacion === id ? 'bg-[#4D8DFF] text-white border-[#4D8DFF]' : 'border-white/10 text-gray-300 bg-white/5'}`}>
                  {id}
                </button>
              ))}
            </div>
            {ocupadasEstacion.length > 0 ? (
              <p className="text-[12px] text-amber-300 mt-2">
                {estacion} ya está reservada a las {ocupadasEstacion.map((f) => formatHoraCorta(f, tz)).join(', ')} (no se puede 1 hora antes ni después).
              </p>
            ) : estacion ? (
              <p className="text-[12px] text-gray-500 mt-2">{estacion} no tiene reservas este día.</p>
            ) : null}
          </div>

          {/* Tipo de reserva */}
          <div className="space-y-2">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500">Tipo de reserva</span>
            <OpcionTipo
              activa={!conAnticipo} onClick={() => setConAnticipo(false)} deshabilitada={!validada}
              titulo="Sin anticipo"
              texto={validada
                ? `Debes estar en el local ${cfg.llegada_previa_min} minutos antes o la reserva se libera.`
                : 'Disponible cuando valides tu cuenta en caja.'}
            />
            {permiteAnticipo && (
              <OpcionTipo
                activa={conAnticipo} onClick={() => setConAnticipo(true)}
                titulo={`Con anticipo de ${formatPesos(cfg.anticipo_fijo)}`}
                texto="Tu estación queda guardada hasta 10 minutos después de la hora. Se descuenta al pagar tu sesión."
              />
            )}
          </div>

          {conAnticipo && (
            <div className="space-y-3 rounded-xl p-3" style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.25)' }}>
              <p className="text-sm text-gray-200">Paga <b>{formatPesos(cfg.anticipo_fijo)}</b> a:</p>
              {info.pago?.qr_imagen_url && (
                <img src={info.pago.qr_imagen_url} alt="QR de pago" className="w-44 h-44 object-contain mx-auto rounded-xl bg-white p-2" />
              )}
              {(info.pago?.cuentas || []).map((c, i) => (
                <p key={i} className="text-[13px] text-gray-300">
                  <b className="text-white">{c.banco}</b> · {c.tipo} · <span className="tabular-nums">{c.numero}</span><br />
                  <span className="text-gray-500">{c.titular}</span>
                </p>
              ))}
              <label className="h-12 rounded-xl flex items-center justify-center gap-2 text-sm font-bold text-gray-200 bg-white/5 border border-white/10 cursor-pointer">
                <Upload size={16} /> {comprobante ? 'Cambiar comprobante' : 'Subir comprobante'}
                <input type="file" accept="image/*" className="hidden" onChange={elegirComprobante} />
              </label>
              {comprobante && <img src={comprobante} alt="Comprobante" className="max-h-40 mx-auto rounded-lg" />}
              <Campo etiqueta="Referencia de la transferencia (opcional)">
                <input className={inputCls} style={inputStyle} value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={80} placeholder="Ej: M123456" />
              </Campo>
            </div>
          )}

          {error && <Aviso tono="error">{error}</Aviso>}
          <Boton className="w-full" variante={conAnticipo ? 'ambar' : 'primario'} cargando={cargando}
            disabled={!conAnticipo && !validada} onClick={enviar}>
            <CalendarDays size={16} /> {conAnticipo ? 'Enviar reserva y comprobante' : 'Reservar'}
          </Boton>
        </Tarjeta>
      )}

      {historial.length > 0 && (
        <div>
          <Titulo>Recientes</Titulo>
          <div className="space-y-2">{historial.map((r) => <FilaReserva key={r.id} r={r} tz={tz} />)}</div>
        </div>
      )}

      <Hoja abierta={!!cancelar} titulo="Cancelar reserva" onCerrar={() => setCancelar(null)}>
        {cancelar && (
          <div className="space-y-4">
            <p className="text-sm text-gray-300">¿Cancelar tu reserva de <b className="text-white">{cancelar.estacion}</b> para {formatFechaHora(cancelar.fecha_hora, tz)}?</p>
            {cancelar.anticipo_estado === 'retenido' && (
              <Aviso tono="alerta">Ya pagaste un anticipo. Para pedir la devolución, escríbenos o pregunta en caja.</Aviso>
            )}
            <Boton variante="peligro" className="w-full" cargando={cargando} onClick={confirmarCancelacion}>Sí, cancelar</Boton>
          </div>
        )}
      </Hoja>
    </div>
  );
}

function OpcionTipo({ activa, onClick, titulo, texto, deshabilitada }) {
  return (
    <button type="button" onClick={onClick} disabled={deshabilitada}
      className={`w-full text-left rounded-xl p-3 border transition-colors disabled:opacity-50 ${activa ? 'border-[#00D656]/60 bg-[#00D656]/10' : 'border-white/10 bg-white/[0.03]'}`}>
      <p className={`text-sm font-bold ${activa ? 'text-[#00D656]' : 'text-gray-200'}`}>{titulo}</p>
      <p className="text-[12px] text-gray-400 mt-0.5">{texto}</p>
    </button>
  );
}

function FilaReserva({ r, tz, onCancelar }) {
  const [label, color] = ESTADOS[r.estado] || [r.estado, '#9CA3AF'];
  return (
    <Tarjeta className="!p-3.5">
      <div className="flex items-center gap-3">
        <Ticket size={20} className="text-[#4D8DFF] flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-white">{r.estacion} · {r.sala}</p>
          <p className="text-[12px] text-gray-400">{formatFechaHora(r.fecha_hora, tz)}</p>
          {r.estado === 'pendiente' && r.limite_llegada && !r.checkin_at && (
            <p className="text-[11px] text-amber-300">Llega antes de las {formatHoraCorta(r.limite_llegada, tz)}</p>
          )}
          <span className="text-[11px] font-bold" style={{ color }}>{label}</span>
        </div>
        {onCancelar && (
          <button type="button" onClick={onCancelar} className="text-[12px] font-bold text-[#EF4B5F]">Cancelar</button>
        )}
      </div>
    </Tarjeta>
  );
}
