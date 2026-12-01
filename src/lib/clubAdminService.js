// ===================================================================
// clubAdminService.js — Club de clientes, lado del personal
// Lecturas por RLS del tenant; escrituras por funciones club_admin_*.
// ===================================================================

import { supabase } from './supabaseClient';

function traducir(error) {
  const msg = error?.message || 'Error desconocido';
  if (/Could not find the function|PGRST202|relation .*club_|does not exist/i.test(msg)) {
    return 'El Club aún no está activado en la base de datos (falta ejecutar 022_club.sql).';
  }
  if (/No hay una caja activa/i.test(msg)) return 'Abre la caja para confirmar el anticipo.';
  if (/Recurso no disponible|permission denied/i.test(msg)) return 'No tienes permiso para esta acción';
  return msg;
}

async function rpc(nombre, params) {
  const { data, error } = await supabase.rpc(nombre, params);
  if (error) throw new Error(traducir(error));
  return data;
}

async function q(promesa) {
  const { data, error } = await promesa;
  if (error) throw new Error(traducir(error));
  return data;
}

const CUENTA_COLS = 'id, cliente_id, telefono, validada, validada_at, codigo_referido, referido_por_cuenta, created_at, ultimo_acceso, bloqueada_hasta';

// ── Configuración ───────────────────────────────────────────────────
export const cargarConfig = () => q(supabase.from('club_config').select('*').maybeSingle());
export const guardarConfig = (datos) => rpc('club_admin_guardar_config', { p_datos: datos });

// ── Premios ─────────────────────────────────────────────────────────
export const listarRecompensas = () =>
  q(supabase.from('recompensas').select('*').order('activo', { ascending: false }).order('orden').order('puntos'));
export const guardarRecompensa = (r) => rpc('club_admin_guardar_recompensa', {
  p_id: r.id || null, p_nombre: r.nombre, p_descripcion: r.descripcion || null,
  p_puntos: Number(r.puntos) || 0, p_activo: r.activo !== false, p_orden: Number(r.orden) || 0,
});

// ── Cuentas ─────────────────────────────────────────────────────────
export async function listarCuentas({ soloPendientes = false, limite = 300 } = {}) {
  let consulta = supabase.from('club_cuentas')
    .select(`${CUENTA_COLS}, cliente:clientes!club_cuentas_cliente_id_fkey(nombre, puntos_acumulados, email, fecha_nacimiento)`)
    .order('created_at', { ascending: false })
    .limit(limite);
  if (soloPendientes) consulta = consulta.eq('validada', false);
  return q(consulta);
}
export const validarCuenta = (id) => rpc('club_admin_validar_cuenta', { p_cuenta_id: id });
export const cambiarPin = (id, pin) => rpc('club_admin_cambiar_pin', { p_cuenta_id: id, p_pin: pin });
export const ajustarPuntos = (clienteId, puntos, motivo) =>
  rpc('club_admin_ajustar_puntos', { p_cliente_id: clienteId, p_puntos: Number(puntos), p_motivo: motivo });
export const historialPuntos = (clienteId) => q(
  supabase.from('puntos_movimientos').select('id, puntos, tipo, descripcion, created_at')
    .eq('cliente_id', clienteId).order('created_at', { ascending: false }).limit(50),
);

// ── Misiones ────────────────────────────────────────────────────────
export const misionesPendientes = () => q(
  supabase.from('club_misiones_solicitudes')
    .select('id, cliente_id, mision, evidencia, puntos, created_at, cliente:clientes!club_misiones_solicitudes_cliente_id_fkey(nombre)')
    .eq('estado', 'pendiente').order('created_at'),
);
export const resolverMision = (id, aprobar) => rpc('club_admin_resolver_mision', { p_solicitud_id: id, p_aprobar: aprobar });

// ── Canjes ──────────────────────────────────────────────────────────
export const validarCanje = (codigo) => rpc('club_admin_validar_canje', { p_codigo: codigo });
export const canjesRecientes = () => q(
  supabase.from('canjes')
    .select('id, recompensa, puntos, estado, codigo, created_at, usado_at, cliente:clientes!canjes_cliente_id_fkey(nombre)')
    .order('created_at', { ascending: false }).limit(15),
);

// ── Reservas del Club ───────────────────────────────────────────────
export const reservasPorConfirmar = () => q(
  supabase.from('reservas')
    .select('id, sala_id, estacion, cliente, telefono, fecha_hora, anticipo, anticipo_referencia, created_at')
    .eq('estado', 'por_confirmar').order('fecha_hora'),
);
export const verComprobante = (id) => rpc('club_admin_comprobante', { p_reserva_id: id });
export const confirmarReserva = (id, aprobar, motivo = null) =>
  rpc('club_admin_confirmar_reserva', { p_reserva_id: id, p_aprobar: aprobar, p_motivo: motivo });
export const registrarLlegada = (id) => rpc('club_admin_checkin_reserva', { p_reserva_id: id });
