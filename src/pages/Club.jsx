// ===================================================================
// PÁGINA: Club de clientes (panel del personal) — /club
// -------------------------------------------------------------------
// Pendientes: validar cuentas, aprobar misiones, confirmar anticipos.
// Validar código de canje (siempre visible).
// Cuentas: buscar, validar, cambiar PIN, ajustar puntos.
// Premios y Configuración (WiFi, Instagram, puntos, reservas, QR): admin.
// ===================================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Crown, ShieldCheck, Gift, Settings2, Users, Ticket, Check, X, RefreshCw, ExternalLink,
  KeyRound, Search, Printer, Download, Image as ImageIcon, Plus, Pencil,
} from 'lucide-react';
import Modal from '../components/ui/Modal';
import { useNotifications } from '../hooks/useNotifications';
import { usePermisos } from '../hooks/usePermisos';
import { useSalas } from '../hooks/useSalas';
import { subscribe as realtimeSubscribe } from '../lib/realtimeService';
import { formatCOP } from '../lib/formatCurrency';
import * as club from '../lib/clubAdminService';

const inputCls = 'w-full h-10 rounded-lg px-3 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-[#00D656]/50';
const inputStyle = { background: 'var(--gc-input)', border: '1px solid var(--gc-border)' };
const panel = { background: 'var(--gc-surface)', border: '1px solid var(--gc-border)' };

function fechaCorta(iso) {
  return new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

function Seccion({ titulo, contador, children, accion }) {
  return (
    <section className="rounded-xl p-4" style={panel}>
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          {titulo}
          {contador > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500 text-black text-[11px] font-bold flex items-center justify-center">{contador}</span>}
        </h3>
        {accion}
      </div>
      {children}
    </section>
  );
}

function Vacio({ children }) {
  return <p className="text-sm text-gray-500 py-2">{children}</p>;
}

function BotonMini({ children, tono = 'neutro', ...props }) {
  const t = {
    ok: 'bg-[#00D656] text-black hover:bg-[#1be36a]',
    no: 'bg-white/5 border border-[#EF4B5F]/30 text-[#EF4B5F] hover:bg-[#EF4B5F]/10',
    neutro: 'bg-white/5 border border-white/10 text-gray-200 hover:bg-white/10',
  }[tono];
  return (
    <button type="button" className={`h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1 disabled:opacity-50 ${t}`} {...props}>
      {children}
    </button>
  );
}

// ── Validar código de canje ─────────────────────────────────────────
function ValidarCanje({ onHecho }) {
  const { exito, error } = useNotifications();
  const [codigo, setCodigo] = useState('');
  const [cargando, setCargando] = useState(false);
  const [ultimo, setUltimo] = useState(null);

  async function validar(e) {
    e.preventDefault();
    if (codigo.length !== 6) return;
    setCargando(true);
    try {
      const r = await club.validarCanje(codigo);
      setUltimo(r);
      setCodigo('');
      exito(`Entregar: ${r.recompensa} a ${r.cliente}`);
      onHecho?.();
    } catch (err) {
      error(err.message);
    } finally {
      setCargando(false);
    }
  }

  return (
    <div className="rounded-xl p-4" style={{ background: 'linear-gradient(135deg, rgba(0,214,86,0.12), var(--gc-surface) 60%)', border: '1px solid rgba(0,214,86,0.3)' }}>
      <form onSubmit={validar} className="flex flex-wrap items-end gap-2">
        <label className="flex-1 min-w-[180px]">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">Validar código de premio</span>
          <input
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            placeholder="000000"
            className="w-full h-12 rounded-lg px-3 text-2xl font-black tracking-[0.3em] text-white tabular-nums focus:outline-none"
            style={inputStyle}
          />
        </label>
        <button type="submit" disabled={codigo.length !== 6 || cargando}
          className="h-12 px-5 rounded-lg bg-[#00D656] text-black font-bold text-sm flex items-center gap-2 disabled:opacity-40">
          <Ticket size={16} /> {cargando ? 'Validando…' : 'Validar'}
        </button>
      </form>
      {ultimo && (
        <p className="mt-3 text-sm text-gray-200">
          ✅ Entregar <b className="text-white">{ultimo.recompensa}</b> a <b className="text-white">{ultimo.cliente}</b> · −{ultimo.puntos} pts (quedan {ultimo.saldo})
        </p>
      )}
    </div>
  );
}

// ── Pendientes ──────────────────────────────────────────────────────
function Pendientes({ datos, recargar, salas }) {
  const { exito, error } = useNotifications();
  const [ocupado, setOcupado] = useState(null);
  const [comprobante, setComprobante] = useState(null); // { reserva, img }

  async function accion(id, fn, msg) {
    setOcupado(id);
    try {
      const r = await fn();
      exito(typeof msg === 'function' ? msg(r) : msg);
      await recargar();
    } catch (e) {
      error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  async function abrirComprobante(r) {
    setComprobante({ reserva: r, img: null, cargando: true });
    try {
      const img = await club.verComprobante(r.id);
      setComprobante({ reserva: r, img, cargando: false });
    } catch (e) {
      error(e.message);
      setComprobante(null);
    }
  }

  const nombreSala = (id) => salas.find((s) => s.id === id)?.nombre || '';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <Seccion titulo="Cuentas por validar" contador={datos.cuentas.length}>
        <p className="text-[11px] text-gray-500 mb-2">Pide al cliente su celular y confirma que sea él. Al validar recibe sus puntos de bienvenida.</p>
        {datos.cuentas.length === 0 ? <Vacio>No hay cuentas pendientes.</Vacio> : (
          <ul className="divide-y divide-white/5">
            {datos.cuentas.map((c) => (
              <li key={c.id} className="py-2.5 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{c.cliente?.nombre}</p>
                  <p className="text-[11px] text-gray-500 tabular-nums">{c.telefono} · {fechaCorta(c.created_at)}</p>
                </div>
                <BotonMini tono="ok" disabled={ocupado === c.id}
                  onClick={() => accion(c.id, () => club.validarCuenta(c.id), (r) => `Cuenta validada (+${r?.puntos_otorgados || 0} pts)`)}>
                  <ShieldCheck size={13} /> Validar
                </BotonMini>
              </li>
            ))}
          </ul>
        )}
      </Seccion>

      <Seccion titulo="Misiones por aprobar" contador={datos.misiones.length}>
        {datos.misiones.length === 0 ? <Vacio>No hay misiones pendientes.</Vacio> : (
          <ul className="divide-y divide-white/5">
            {datos.misiones.map((m) => {
              const usuario = (m.evidencia || '').replace(/^@/, '');
              return (
                <li key={m.id} className="py-2.5 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{m.cliente?.nombre}</p>
                    <p className="text-[11px] text-gray-400">
                      {m.mision === 'instagram' ? 'Sigue en Instagram' : 'Historia en Instagram'} · +{m.puntos} ·{' '}
                      <a href={`https://instagram.com/${usuario}`} target="_blank" rel="noreferrer" className="text-[#4D8DFF] hover:underline">@{usuario}</a>
                    </p>
                  </div>
                  <BotonMini tono="ok" disabled={ocupado === m.id}
                    onClick={() => accion(m.id, () => club.resolverMision(m.id, true), `Misión aprobada (+${m.puntos} pts)`)}>
                    <Check size={13} />
                  </BotonMini>
                  <BotonMini tono="no" disabled={ocupado === m.id}
                    onClick={() => accion(m.id, () => club.resolverMision(m.id, false), 'Misión rechazada')}>
                    <X size={13} />
                  </BotonMini>
                </li>
              );
            })}
          </ul>
        )}
      </Seccion>

      <Seccion titulo="Anticipos por confirmar" contador={datos.reservas.length}>
        <p className="text-[11px] text-gray-500 mb-2">Revisa que el pago esté en la cuenta. Al confirmar, el anticipo entra a la caja abierta.</p>
        {datos.reservas.length === 0 ? <Vacio>No hay anticipos pendientes.</Vacio> : (
          <ul className="divide-y divide-white/5">
            {datos.reservas.map((r) => (
              <li key={r.id} className="py-2.5 flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[160px]">
                  <p className="text-sm font-semibold text-white">{r.cliente} · {r.estacion}</p>
                  <p className="text-[11px] text-gray-400">
                    {nombreSala(r.sala_id)} · {fechaCorta(r.fecha_hora)} · <b className="text-[#00D656]">{formatCOP(r.anticipo)}</b>
                    {r.anticipo_referencia && <> · Ref: {r.anticipo_referencia}</>}
                  </p>
                </div>
                <BotonMini onClick={() => abrirComprobante(r)}><ImageIcon size={13} /> Ver</BotonMini>
                <BotonMini tono="ok" disabled={ocupado === r.id}
                  onClick={() => accion(r.id, () => club.confirmarReserva(r.id, true), 'Pago confirmado: reserva activa y anticipo en caja')}>
                  <Check size={13} /> Confirmar
                </BotonMini>
                <BotonMini tono="no" disabled={ocupado === r.id}
                  onClick={() => accion(r.id, () => club.confirmarReserva(r.id, false, 'Pago no confirmado'), 'Reserva rechazada')}>
                  <X size={13} />
                </BotonMini>
              </li>
            ))}
          </ul>
        )}
      </Seccion>

      <Seccion titulo="Últimos canjes">
        {datos.canjes.length === 0 ? <Vacio>Aún no hay canjes.</Vacio> : (
          <ul className="divide-y divide-white/5">
            {datos.canjes.map((c) => (
              <li key={c.id} className="py-2 flex items-center justify-between gap-2 text-sm">
                <span className="text-gray-200 truncate">{c.cliente?.nombre} · {c.recompensa}</span>
                <span className={`text-[11px] font-bold ${c.estado === 'usado' ? 'text-[#00D656]' : c.estado === 'pendiente' ? 'text-amber-400' : 'text-gray-500'}`}>
                  {c.estado === 'usado' ? `Entregado ${fechaCorta(c.usado_at)}` : c.estado === 'pendiente' ? `Código ${c.codigo}` : c.estado}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Seccion>

      <Modal abierto={!!comprobante} titulo="Comprobante de pago" onCerrar={() => setComprobante(null)} size="sm">
        {comprobante && (
          <div className="space-y-3">
            <p className="text-sm text-gray-300">
              {comprobante.reserva.cliente} · {formatCOP(comprobante.reserva.anticipo)}
              {comprobante.reserva.anticipo_referencia && <> · Ref: <b>{comprobante.reserva.anticipo_referencia}</b></>}
            </p>
            {comprobante.cargando ? <p className="text-sm text-gray-500">Cargando…</p>
              : comprobante.img ? <img src={comprobante.img} alt="Comprobante" className="w-full rounded-lg" />
              : <p className="text-sm text-gray-500">El cliente no subió imagen; revisa por la referencia.</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ── Cuentas ─────────────────────────────────────────────────────────
function Cuentas({ esAdmin }) {
  const { exito, error } = useNotifications();
  const [cuentas, setCuentas] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [cargando, setCargando] = useState(false);
  const [pin, setPin] = useState(null);       // { cuenta, valor }
  const [ajuste, setAjuste] = useState(null); // { cuenta, puntos, motivo }
  const [historial, setHistorial] = useState(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try { setCuentas(await club.listarCuentas()); } catch (e) { error(e.message); } finally { setCargando(false); }
  }, [error]);
  useEffect(() => { cargar(); }, [cargar]);

  const filtradas = useMemo(() => {
    const t = busqueda.trim().toLowerCase();
    if (!t) return cuentas;
    return cuentas.filter((c) => c.telefono.includes(t.replace(/\D/g, '') || '~') || (c.cliente?.nombre || '').toLowerCase().includes(t));
  }, [cuentas, busqueda]);

  async function ejecutar(fn, msg, cerrar) {
    try { await fn(); exito(msg); cerrar?.(); await cargar(); } catch (e) { error(e.message); }
  }

  return (
    <Seccion titulo={`Cuentas del Club (${cuentas.length})`}
      accion={<BotonMini onClick={cargar}><RefreshCw size={13} className={cargando ? 'animate-spin' : ''} /></BotonMini>}>
      <div className="relative mb-3">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
        <input className={`${inputCls} pl-9`} style={inputStyle} value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por nombre o celular" />
      </div>
      {filtradas.length === 0 ? <Vacio>{cargando ? 'Cargando…' : 'Sin resultados.'}</Vacio> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500">
                <th className="py-2">Cliente</th><th>Celular</th><th>Puntos</th><th>Estado</th><th>Último acceso</th><th />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filtradas.map((c) => (
                <tr key={c.id}>
                  <td className="py-2.5 text-white font-semibold">{c.cliente?.nombre}</td>
                  <td className="text-gray-400 tabular-nums">{c.telefono}</td>
                  <td className="text-amber-400 font-bold tabular-nums">
                    <button type="button" className="hover:underline" onClick={async () => {
                      try { setHistorial({ cuenta: c, movs: await club.historialPuntos(c.cliente_id) }); } catch (e) { error(e.message); }
                    }}>{c.cliente?.puntos_acumulados ?? 0}</button>
                  </td>
                  <td>{c.validada
                    ? <span className="text-[11px] font-bold text-[#00D656]">Validada</span>
                    : <span className="text-[11px] font-bold text-amber-400">Sin validar</span>}
                    {c.bloqueada_hasta && new Date(c.bloqueada_hasta) > new Date() && <span className="ml-1 text-[11px] text-[#EF4B5F]">· bloqueada</span>}
                  </td>
                  <td className="text-[11px] text-gray-500">{c.ultimo_acceso ? fechaCorta(c.ultimo_acceso) : '—'}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      {!c.validada && (
                        <BotonMini tono="ok" onClick={() => ejecutar(() => club.validarCuenta(c.id), 'Cuenta validada')}><ShieldCheck size={13} /></BotonMini>
                      )}
                      <BotonMini title="Cambiar PIN" onClick={() => setPin({ cuenta: c, valor: '' })}><KeyRound size={13} /></BotonMini>
                      {esAdmin && <BotonMini title="Ajustar puntos" onClick={() => setAjuste({ cuenta: c, puntos: '', motivo: '' })}>±</BotonMini>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal abierto={!!pin} titulo="Cambiar PIN" onCerrar={() => setPin(null)} size="sm">
        {pin && (
          <div className="space-y-3">
            <p className="text-sm text-gray-300">Nuevo PIN para <b className="text-white">{pin.cuenta.cliente?.nombre}</b> ({pin.cuenta.telefono}). Se cerrarán sus sesiones abiertas.</p>
            <input className={`${inputCls} text-center text-xl tracking-[0.5em]`} style={inputStyle} value={pin.valor} inputMode="numeric"
              onChange={(e) => setPin({ ...pin, valor: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="••••" />
            <button type="button" disabled={pin.valor.length !== 4}
              onClick={() => ejecutar(() => club.cambiarPin(pin.cuenta.id, pin.valor), 'PIN actualizado', () => setPin(null))}
              className="w-full h-10 rounded-lg bg-[#00D656] text-black font-bold text-sm disabled:opacity-40">Guardar PIN</button>
          </div>
        )}
      </Modal>

      <Modal abierto={!!ajuste} titulo="Ajustar puntos" onCerrar={() => setAjuste(null)} size="sm">
        {ajuste && (
          <div className="space-y-3">
            <p className="text-sm text-gray-300">{ajuste.cuenta.cliente?.nombre} tiene <b className="text-amber-400">{ajuste.cuenta.cliente?.puntos_acumulados ?? 0}</b> pts.</p>
            <input className={inputCls} style={inputStyle} value={ajuste.puntos} inputMode="numeric" placeholder="Ej: 50 o -20"
              onChange={(e) => setAjuste({ ...ajuste, puntos: e.target.value.replace(/[^\d-]/g, '') })} />
            <input className={inputCls} style={inputStyle} value={ajuste.motivo} placeholder="Motivo (obligatorio)" maxLength={120}
              onChange={(e) => setAjuste({ ...ajuste, motivo: e.target.value })} />
            <button type="button" disabled={!Number(ajuste.puntos) || !ajuste.motivo.trim()}
              onClick={() => ejecutar(() => club.ajustarPuntos(ajuste.cuenta.cliente_id, ajuste.puntos, ajuste.motivo), 'Puntos ajustados', () => setAjuste(null))}
              className="w-full h-10 rounded-lg bg-[#00D656] text-black font-bold text-sm disabled:opacity-40">Aplicar</button>
          </div>
        )}
      </Modal>

      <Modal abierto={!!historial} titulo={`Puntos · ${historial?.cuenta.cliente?.nombre || ''}`} onCerrar={() => setHistorial(null)} size="sm">
        {historial && (
          historial.movs.length === 0 ? <Vacio>Sin movimientos.</Vacio> : (
            <ul className="divide-y divide-white/5">
              {historial.movs.map((m) => (
                <li key={m.id} className="py-2 flex justify-between gap-3 text-sm">
                  <span className="text-gray-300">{m.descripcion}<span className="block text-[11px] text-gray-500">{fechaCorta(m.created_at)}</span></span>
                  <span className={`font-bold tabular-nums ${m.puntos > 0 ? 'text-[#00D656]' : 'text-[#EF4B5F]'}`}>{m.puntos > 0 ? '+' : ''}{m.puntos}</span>
                </li>
              ))}
            </ul>
          )
        )}
      </Modal>
    </Seccion>
  );
}

// ── Premios ─────────────────────────────────────────────────────────
function Premios({ esAdmin }) {
  const { exito, error } = useNotifications();
  const [lista, setLista] = useState([]);
  const [form, setForm] = useState(null);

  const cargar = useCallback(async () => {
    try { setLista(await club.listarRecompensas()); } catch (e) { error(e.message); }
  }, [error]);
  useEffect(() => { cargar(); }, [cargar]);

  async function guardar() {
    try {
      await club.guardarRecompensa(form);
      exito('Premio guardado');
      setForm(null);
      await cargar();
    } catch (e) { error(e.message); }
  }

  return (
    <Seccion titulo="Premios del catálogo"
      accion={esAdmin && <BotonMini tono="ok" onClick={() => setForm({ nombre: '', descripcion: '', puntos: '', activo: true, orden: 0 })}><Plus size={13} /> Nuevo premio</BotonMini>}>
      {!esAdmin && <p className="text-[11px] text-gray-500 mb-2">Solo el administrador puede editar los premios.</p>}
      {lista.length === 0 ? <Vacio>Aún no hay premios. Crea el primero (ej: Gaseosa 60 pts, 30 minutos 100 pts, 1 hora 180 pts).</Vacio> : (
        <ul className="divide-y divide-white/5">
          {lista.map((r) => (
            <li key={r.id} className={`py-2.5 flex items-center gap-3 ${r.activo ? '' : 'opacity-50'}`}>
              <Gift size={18} className="text-[#00D656] flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white">{r.nombre} {!r.activo && <span className="text-[11px] text-gray-500">(oculto)</span>}</p>
                {r.descripcion && <p className="text-[11px] text-gray-500">{r.descripcion}</p>}
              </div>
              <span className="text-sm font-bold text-amber-400 tabular-nums">{r.puntos} pts</span>
              {esAdmin && <BotonMini onClick={() => setForm({ ...r })}><Pencil size={13} /></BotonMini>}
            </li>
          ))}
        </ul>
      )}

      <Modal abierto={!!form} titulo={form?.id ? 'Editar premio' : 'Nuevo premio'} onCerrar={() => setForm(null)} size="sm">
        {form && (
          <div className="space-y-3">
            <input className={inputCls} style={inputStyle} value={form.nombre} placeholder="Nombre (ej: 1 hora de juego)" maxLength={80}
              onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
            <input className={inputCls} style={inputStyle} value={form.descripcion || ''} placeholder="Descripción (opcional)" maxLength={160}
              onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} style={inputStyle} value={form.puntos} inputMode="numeric" placeholder="Puntos"
                onChange={(e) => setForm({ ...form, puntos: e.target.value.replace(/\D/g, '') })} />
              <input className={inputCls} style={inputStyle} value={form.orden} inputMode="numeric" placeholder="Orden"
                onChange={(e) => setForm({ ...form, orden: e.target.value.replace(/\D/g, '') })} />
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} className="w-4 h-4 accent-[#00D656]" />
              Visible para los clientes
            </label>
            <button type="button" onClick={guardar} disabled={!form.nombre.trim() || !Number(form.puntos)}
              className="w-full h-10 rounded-lg bg-[#00D656] text-black font-bold text-sm disabled:opacity-40">Guardar</button>
          </div>
        )}
      </Modal>
    </Seccion>
  );
}

// ── Configuración + QR ──────────────────────────────────────────────
const CONFIG_DEFAULT = {
  slug: '', activo: true, nombre_publico: '', mensaje_bienvenida: '', instagram_usuario: '', instagram_url: '',
  maps_url: '', whatsapp: '', horario: '', wifi_red: '', wifi_clave: '', puntos_registro: 20, puntos_perfil: 10,
  puntos_instagram: 15, puntos_historia: 25, puntos_referido: 50, multiplicador_cumple: 2, reservas_activas: true,
  reservas_dias_max: 14, anticipo_fijo: 0, llegada_previa_min: 30, max_reservas_activas: 1,
};

function Campo({ etiqueta, ayuda, children, ancho = '' }) {
  return (
    <label className={`block ${ancho}`}>
      <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">{etiqueta}</span>
      {children}
      {ayuda && <span className="block text-[11px] text-gray-500 mt-1">{ayuda}</span>}
    </label>
  );
}

function Configuracion({ config, onGuardado, salas, esAdmin }) {
  const { exito, error } = useNotifications();
  const [f, setF] = useState(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setF({ ...CONFIG_DEFAULT, ...(config || {}), slug: config?.slug || '' });
  }, [config]);

  if (!f) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const num = (k) => (e) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, '') });

  async function guardar() {
    setGuardando(true);
    try {
      await club.guardarConfig(f);
      exito('Club guardado');
      await onGuardado();
    } catch (e) {
      error(e.message);
    } finally {
      setGuardando(false);
    }
  }

  const dis = !esAdmin;
  return (
    <div className="space-y-4">
      {!esAdmin && <p className="text-[12px] text-gray-500">Solo el administrador puede cambiar la configuración.</p>}
      {!config && esAdmin && (
        <div className="rounded-xl px-4 py-3 text-sm text-amber-300" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)' }}>
          El Club aún no está creado. Elige la dirección (ej: <b>mi-local</b>), completa los datos y guarda.
        </div>
      )}
      <fieldset disabled={dis} className="space-y-4">
        <Seccion titulo="General">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Campo etiqueta="Dirección del Club" ayuda={f.slug ? `${window.location.origin}/c/${f.slug}` : 'Letras minúsculas, números y guiones'}>
              <input className={inputCls} style={inputStyle} value={f.slug} placeholder="mi-local"
                onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
            </Campo>
            <Campo etiqueta="Nombre que ven los clientes">
              <input className={inputCls} style={inputStyle} value={f.nombre_publico || ''} onChange={set('nombre_publico')} placeholder="Nombre del negocio" />
            </Campo>
            <Campo etiqueta="Mensaje de bienvenida" ancho="md:col-span-2">
              <input className={inputCls} style={inputStyle} value={f.mensaje_bienvenida || ''} onChange={set('mensaje_bienvenida')} placeholder="Juega, suma puntos y gana premios" />
            </Campo>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" checked={f.activo} onChange={set('activo')} className="w-4 h-4 accent-[#00D656]" /> Club activo (visible al público)
            </label>
          </div>
        </Seccion>

        <Seccion titulo="WiFi y contacto">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Campo etiqueta="Nombre de la red WiFi"><input className={inputCls} style={inputStyle} value={f.wifi_red || ''} onChange={set('wifi_red')} /></Campo>
            <Campo etiqueta="Clave del WiFi" ayuda="Solo la ven los clientes registrados. Cámbiala cuando quieras.">
              <input className={inputCls} style={inputStyle} value={f.wifi_clave || ''} onChange={set('wifi_clave')} />
            </Campo>
            <Campo etiqueta="Usuario de Instagram"><input className={inputCls} style={inputStyle} value={f.instagram_usuario || ''} onChange={set('instagram_usuario')} placeholder="@milocal" /></Campo>
            <Campo etiqueta="WhatsApp del local"><input className={inputCls} style={inputStyle} value={f.whatsapp || ''} onChange={set('whatsapp')} placeholder="300 123 4567" /></Campo>
            <Campo etiqueta="Enlace de Google Maps"><input className={inputCls} style={inputStyle} value={f.maps_url || ''} onChange={set('maps_url')} placeholder="https://maps.app.goo.gl/..." /></Campo>
            <Campo etiqueta="Horario"><input className={inputCls} style={inputStyle} value={f.horario || ''} onChange={set('horario')} placeholder="Lun a Dom · 10 a. m. – 11 p. m." /></Campo>
          </div>
        </Seccion>

        <Seccion titulo="Puntos por misión">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {[
              ['puntos_registro', 'Bienvenida (al validar)'],
              ['puntos_perfil', 'Perfil completo'],
              ['puntos_instagram', 'Seguir en Instagram'],
              ['puntos_historia', 'Historia (1 por semana)'],
              ['puntos_referido', 'Referido (cada uno)'],
              ['multiplicador_cumple', 'Multiplicador cumpleaños'],
            ].map(([k, l]) => (
              <Campo key={k} etiqueta={l}><input className={inputCls} style={inputStyle} value={f[k]} inputMode="decimal" onChange={num(k)} /></Campo>
            ))}
          </div>
          <p className="text-[11px] text-gray-500 mt-2">Por jugar: 1 punto por cada $1.000 de la sesión (×multiplicador en su mes de cumpleaños).</p>
        </Seccion>

        <Seccion titulo="Reservas desde el Club">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="flex items-center gap-2 text-sm text-gray-300 col-span-2 md:col-span-4">
              <input type="checkbox" checked={f.reservas_activas} onChange={set('reservas_activas')} className="w-4 h-4 accent-[#00D656]" /> Permitir reservas en línea
            </label>
            <Campo etiqueta="Anticipo fijo ($)" ayuda="0 = solo sin anticipo"><input className={inputCls} style={inputStyle} value={f.anticipo_fijo} inputMode="numeric" onChange={num('anticipo_fijo')} /></Campo>
            <Campo etiqueta="Sin anticipo: llegar antes (min)"><input className={inputCls} style={inputStyle} value={f.llegada_previa_min} inputMode="numeric" onChange={num('llegada_previa_min')} /></Campo>
            <Campo etiqueta="Días máximos para reservar"><input className={inputCls} style={inputStyle} value={f.reservas_dias_max} inputMode="numeric" onChange={num('reservas_dias_max')} /></Campo>
            <Campo etiqueta="Reservas activas por cliente"><input className={inputCls} style={inputStyle} value={f.max_reservas_activas} inputMode="numeric" onChange={num('max_reservas_activas')} /></Campo>
          </div>
          <p className="text-[11px] text-gray-500 mt-2">El anticipo se paga al QR / cuentas configurados en Ajustes → Medios de pago, y se confirma en "Pendientes".</p>
        </Seccion>
      </fieldset>

      {esAdmin && (
        <button type="button" onClick={guardar} disabled={guardando || f.slug.length < 3}
          className="h-11 px-6 rounded-lg bg-[#00D656] text-black font-bold text-sm disabled:opacity-40">
          {guardando ? 'Guardando…' : 'Guardar configuración'}
        </button>
      )}

      {config?.slug && <CodigosQR slug={config.slug} salas={salas} nombre={config.nombre_publico} />}
    </div>
  );
}

function CodigosQR({ slug, salas, nombre }) {
  const base = `${window.location.origin}/c/${slug}`;
  const items = useMemo(() => {
    const lista = [{ etiqueta: 'General (caja / TV)', url: base }];
    for (const s of salas) {
      const prefijo = s.prefijo || 'EST';
      for (let i = 1; i <= (s.numEstaciones || 1); i++) {
        lista.push({ etiqueta: `${prefijo}${i} · ${s.nombre}`, url: `${base}?e=${encodeURIComponent(`${prefijo}${i}`)}` });
      }
    }
    return lista;
  }, [base, salas]);
  const [imagenes, setImagenes] = useState({});

  useEffect(() => {
    let vivo = true;
    Promise.all(items.map((it) => QRCode.toDataURL(it.url, { width: 360, margin: 1 }).then((img) => [it.url, img])))
      .then((pares) => { if (vivo) setImagenes(Object.fromEntries(pares)); });
    return () => { vivo = false; };
  }, [items]);

  function imprimir() {
    const w = window.open('', '_blank');
    if (!w) return;
    const tarjetas = items.map((it) => `
      <div class="t"><img src="${imagenes[it.url]}" /><b>${it.etiqueta}</b><span>Escanea y gana puntos</span></div>`).join('');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR Club</title>
      <style>body{font-family:system-ui,sans-serif;margin:16px}h1{font-size:18px}
      .g{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
      .t{border:1px dashed #999;border-radius:12px;padding:12px;text-align:center;break-inside:avoid}
      .t img{width:100%;max-width:200px}.t b{display:block;margin-top:6px}.t span{font-size:12px;color:#555}</style>
      </head><body><h1>Club ${nombre || ''} — ${base}</h1><div class="g">${tarjetas}</div>
      <script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
  }

  return (
    <Seccion titulo="Códigos QR"
      accion={<BotonMini onClick={imprimir} disabled={Object.keys(imagenes).length === 0}><Printer size={13} /> Imprimir todos</BotonMini>}>
      <p className="text-[11px] text-gray-500 mb-3">
        Pon el general en caja y en la TV, y uno en cada estación: así sabemos desde dónde se registran y se preselecciona la estación al reservar.{' '}
        <a href={base} target="_blank" rel="noreferrer" className="text-[#4D8DFF] inline-flex items-center gap-1">Abrir el Club <ExternalLink size={11} /></a>
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        {items.map((it) => (
          <div key={it.url} className="rounded-lg p-2 text-center bg-white">
            {imagenes[it.url] ? <img src={imagenes[it.url]} alt={it.etiqueta} className="w-full" /> : <div className="aspect-square" />}
            <p className="text-[11px] font-bold text-black mt-1 truncate">{it.etiqueta}</p>
            {imagenes[it.url] && (
              <a href={imagenes[it.url]} download={`qr-${it.etiqueta.split(' ')[0]}.png`} className="text-[10px] text-blue-600 inline-flex items-center gap-1">
                <Download size={10} /> PNG
              </a>
            )}
          </div>
        ))}
      </div>
    </Seccion>
  );
}

// ── Página ──────────────────────────────────────────────────────────
export default function Club() {
  const { esAdmin } = usePermisos();
  const { salas } = useSalas();
  const { error } = useNotifications();
  const [tab, setTab] = useState('pendientes');
  const [config, setConfig] = useState(undefined);
  const [pend, setPend] = useState({ cuentas: [], misiones: [], reservas: [], canjes: [] });
  const [noActivado, setNoActivado] = useState(false);

  const cargarConfig = useCallback(async () => {
    try { setConfig(await club.cargarConfig()); setNoActivado(false); } catch (e) {
      if (/022_club/.test(e.message)) setNoActivado(true); else error(e.message);
      setConfig(null);
    }
  }, [error]);

  const cargarPendientes = useCallback(async () => {
    try {
      const [cuentas, misiones, reservas, canjes] = await Promise.all([
        club.listarCuentas({ soloPendientes: true, limite: 100 }),
        club.misionesPendientes(),
        club.reservasPorConfirmar(),
        club.canjesRecientes(),
      ]);
      setPend({ cuentas, misiones, reservas, canjes });
    } catch (e) {
      if (!/022_club/.test(e.message)) error(e.message);
    }
  }, [error]);

  useEffect(() => { cargarConfig(); cargarPendientes(); }, [cargarConfig, cargarPendientes]);

  // Avisos en vivo + revisión periódica de cuentas nuevas
  useEffect(() => {
    const unsubs = ['club_misiones_solicitudes', 'canjes', 'reservas'].map((t) => realtimeSubscribe(t, cargarPendientes));
    const timer = setInterval(cargarPendientes, 30000);
    return () => { unsubs.forEach((u) => u()); clearInterval(timer); };
  }, [cargarPendientes]);

  const totalPend = pend.cuentas.length + pend.misiones.length + pend.reservas.length;
  const tabs = [
    { v: 'pendientes', l: 'Pendientes', Icon: ShieldCheck, n: totalPend },
    { v: 'cuentas', l: 'Cuentas', Icon: Users },
    { v: 'premios', l: 'Premios', Icon: Gift },
    { v: 'config', l: 'Configuración y QR', Icon: Settings2 },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2"><Crown size={20} className="text-amber-400" /> Club de clientes</h2>
          <p className="text-xs text-gray-500 mt-0.5">Puntos, premios, misiones y reservas desde el celular del cliente.</p>
        </div>
        {config?.slug && (
          <a href={`/c/${config.slug}`} target="_blank" rel="noreferrer"
            className="h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-gray-200 flex items-center gap-1.5">
            <ExternalLink size={13} /> Ver página del Club
          </a>
        )}
      </div>

      {noActivado ? (
        <div className="rounded-xl px-4 py-3 text-sm text-amber-300" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)' }}>
          El Club aún no está activado en la base de datos. Ejecuta <code>022_club.sql</code> en Supabase.
        </div>
      ) : (
        <>
          <ValidarCanje onHecho={cargarPendientes} />

          <div className="flex gap-1 overflow-x-auto">
            {tabs.map(({ v, l, Icon, n }) => (
              <button key={v} type="button" onClick={() => setTab(v)}
                className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap ${tab === v ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
                <Icon size={14} /> {l}
                {n > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-black text-[10px] flex items-center justify-center">{n}</span>}
              </button>
            ))}
          </div>

          {tab === 'pendientes' && <Pendientes datos={pend} recargar={cargarPendientes} salas={salas} />}
          {tab === 'cuentas' && <Cuentas esAdmin={esAdmin} />}
          {tab === 'premios' && <Premios esAdmin={esAdmin} />}
          {tab === 'config' && config !== undefined && (
            <Configuracion config={config} onGuardado={cargarConfig} salas={salas} esAdmin={esAdmin} />
          )}
        </>
      )}
    </div>
  );
}
