// ===================================================================
// clubService.js — Club de clientes (página pública /c/:slug)
// -------------------------------------------------------------------
// El público NO lee tablas: todo pasa por funciones club_* de la base
// (022_club.sql) que validan el slug o el token del cliente.
// El token de sesión del cliente se guarda en este navegador.
// ===================================================================

import { supabase } from './supabaseClient';

const claveToken = (slug) => `gc-club:${slug}`;

export function leerToken(slug) {
  try { return localStorage.getItem(claveToken(slug)); } catch { return null; }
}
export function guardarToken(slug, token) {
  try { token ? localStorage.setItem(claveToken(slug), token) : localStorage.removeItem(claveToken(slug)); } catch { /* sin almacenamiento */ }
}

function mensaje(error) {
  const msg = error?.message || 'Error de conexión';
  if (/Could not find the function|PGRST202/i.test(msg)) return 'El Club aún no está activado.';
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return 'Sin conexión. Revisa tu internet.';
  return msg;
}

async function rpc(nombre, params) {
  const { data, error } = await supabase.rpc(nombre, params);
  if (error) throw new Error(mensaje(error));
  if (data && typeof data === 'object' && data.error) throw new Error(data.error);
  return data;
}

export class SesionVencida extends Error {
  constructor(msg) { super(msg); this.name = 'SesionVencida'; }
}

async function rpcSesion(nombre, params) {
  try {
    return await rpc(nombre, params);
  } catch (e) {
    if (/Sesión vencida/i.test(e.message)) throw new SesionVencida(e.message);
    throw e;
  }
}

// ── Público ─────────────────────────────────────────────────────────
export const clubInfo = (slug) => rpc('club_info', { p_slug: slug });

export const registrarse = (slug, d) => rpc('club_registro', {
  p_slug: slug,
  p_nombre: d.nombre,
  p_telefono: d.telefono,
  p_pin: d.pin,
  p_fecha_nacimiento: d.fechaNacimiento || null,
  p_acepta_datos: !!d.aceptaDatos,
  p_acepta_promos: !!d.aceptaPromos,
  p_codigo_referido: d.codigoReferido || null,
});

export const entrar = (slug, telefono, pin) =>
  rpc('club_login', { p_slug: slug, p_telefono: telefono, p_pin: pin });

export const salir = (token) => rpc('club_logout', { p_token: token }).catch(() => {});

export const disponibilidad = (slug, desde, hasta) =>
  rpc('club_disponibilidad', { p_slug: slug, p_desde: desde.toISOString(), p_hasta: hasta.toISOString() });

// ── Con sesión ──────────────────────────────────────────────────────
export const yo = (token) => rpcSesion('club_yo', { p_token: token });

export const actualizarPerfil = (token, { email, fechaNacimiento }) =>
  rpcSesion('club_actualizar_perfil', { p_token: token, p_email: email || null, p_fecha_nacimiento: fechaNacimiento || null });

export const solicitarMision = (token, mision, evidencia) =>
  rpcSesion('club_solicitar_mision', { p_token: token, p_mision: mision, p_evidencia: evidencia });

export const canjear = (token, recompensaId) =>
  rpcSesion('club_canjear', { p_token: token, p_recompensa_id: recompensaId });

export const reservar = (token, r) => rpcSesion('club_reservar', {
  p_token: token,
  p_sala_id: r.salaId,
  p_estacion: r.estacion,
  p_fecha_hora: new Date(r.fechaHora).toISOString(),
  p_con_anticipo: !!r.conAnticipo,
  p_referencia: r.referencia || null,
  p_comprobante: r.comprobante || null,
});

export const cancelarReserva = (token, id) =>
  rpcSesion('club_cancelar_reserva', { p_token: token, p_reserva_id: id });

// ── Utilidades ──────────────────────────────────────────────────────

/** Reduce una foto a JPEG (máx. 1280 px) para que pese menos de ~600 KB. */
export async function comprimirImagen(file, maxLado = 1280) {
  if (!file?.type?.startsWith('image/')) throw new Error('El comprobante debe ser una imagen');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('No se pudo leer la imagen'));
      i.src = url;
    });
    const escala = Math.min(1, maxLado / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * escala);
    canvas.height = Math.round(img.height * escala);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.75, 0.6, 0.45, 0.3]) {
      const data = canvas.toDataURL('image/jpeg', q);
      if (data.length <= 850000) return data;
    }
    throw new Error('La imagen es muy pesada. Toma una captura de pantalla del comprobante.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Nivel según puntos ganados en los últimos 90 días. */
export function nivelPorPuntos(p) {
  if (p >= 800) return { nombre: 'Premium', color: '#F59E0B', siguiente: null };
  if (p >= 300) return { nombre: 'VIP', color: '#A855F7', siguiente: { nombre: 'Premium', faltan: 800 - p } };
  if (p >= 100) return { nombre: 'Regular', color: '#4D8DFF', siguiente: { nombre: 'VIP', faltan: 300 - p } };
  return { nombre: 'Nuevo', color: '#00D656', siguiente: { nombre: 'Regular', faltan: 100 - p } };
}

/** Estaciones de una sala del Club (mismo formato que el sistema). */
export function estacionesSala(sala) {
  if (!sala) return [];
  return Array.from({ length: sala.num_estaciones || 1 }, (_, i) => `${sala.prefijo || 'EST'}${i + 1}`);
}

export function formatPesos(n) {
  return `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`;
}

export function formatFechaHora(iso, tz) {
  return new Date(iso).toLocaleString('es-CO', {
    timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

export function formatHoraCorta(iso, tz) {
  return new Date(iso).toLocaleTimeString('es-CO', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
}
