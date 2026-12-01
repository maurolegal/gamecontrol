// ===================================================================
// Club público — Registro y entrada (celular + PIN de 4 dígitos)
// ===================================================================

import { useState } from 'react';
import { Gift, Wifi, CalendarDays, Star } from 'lucide-react';
import { Boton, Campo, Aviso, Tarjeta, inputCls, inputStyle } from './ui';
import { registrarse, entrar } from '../../lib/clubService';

function soloDigitos(v, max) {
  return v.replace(/\D/g, '').slice(0, max);
}

export default function ClubAcceso({ info, slug, codigoReferido, onEntrar }) {
  const [modo, setModo] = useState('registro');
  const [form, setForm] = useState({
    nombre: '', telefono: '', fechaNacimiento: '', pin: '', pin2: '',
    codigoReferido: codigoReferido || '', aceptaDatos: false, aceptaPromos: true,
  });
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function enviar(e) {
    e.preventDefault();
    setError('');
    if (modo === 'registro' && form.pin !== form.pin2) {
      setError('Los PIN no coinciden');
      return;
    }
    setCargando(true);
    try {
      const res = modo === 'registro'
        ? await registrarse(slug, form)
        : await entrar(slug, form.telefono, form.pin);
      onEntrar(res.token);
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }

  const p = info.puntos || {};
  const beneficios = [
    { Icon: Gift, texto: `${p.registro || 0} puntos de bienvenida y premios por jugar` },
    { Icon: Star, texto: `Puntos ×${Number(p.multiplicador_cumple || 2)} en tu mes de cumpleaños` },
    info.reservas?.activas && { Icon: CalendarDays, texto: 'Reserva tu estación desde el celular' },
    { Icon: Wifi, texto: 'Clave del WiFi siempre a mano' },
  ].filter(Boolean);

  return (
    <div className="space-y-4">
      {modo === 'registro' && (
        <Tarjeta>
          <ul className="space-y-2.5">
            {beneficios.map(({ Icon, texto }) => (
              <li key={texto} className="flex items-center gap-3 text-sm text-gray-200">
                <span className="w-8 h-8 rounded-lg bg-[#00D656]/10 text-[#00D656] flex items-center justify-center flex-shrink-0">
                  <Icon size={16} />
                </span>
                {texto}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}

      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl" style={{ background: 'var(--gc-input)', border: '1px solid var(--gc-border)' }}>
        {[['registro', 'Registrarme'], ['entrar', 'Ya tengo cuenta']].map(([v, l]) => (
          <button
            key={v}
            type="button"
            onClick={() => { setModo(v); setError(''); }}
            className={`h-10 rounded-lg text-sm font-bold transition-colors ${modo === v ? 'bg-[#00D656] text-black' : 'text-gray-400'}`}
          >
            {l}
          </button>
        ))}
      </div>

      <form onSubmit={enviar} className="space-y-3.5">
        {modo === 'registro' && (
          <Campo etiqueta="Nombre">
            <input className={inputCls} style={inputStyle} value={form.nombre} onChange={set('nombre')}
              autoComplete="name" maxLength={100} placeholder="Tu nombre" required />
          </Campo>
        )}
        <Campo etiqueta="Celular">
          <input className={inputCls} style={inputStyle} value={form.telefono} inputMode="tel" autoComplete="tel"
            onChange={(e) => setForm((f) => ({ ...f, telefono: soloDigitos(e.target.value, 13) }))}
            placeholder="300 123 4567" required />
        </Campo>
        {modo === 'registro' && (
          <Campo etiqueta="Cumpleaños (opcional)" ayuda={`Te damos puntos ×${Number(p.multiplicador_cumple || 2)} todo ese mes. Solo se puede poner una vez.`}>
            <input type="date" className={inputCls} style={inputStyle} value={form.fechaNacimiento} onChange={set('fechaNacimiento')} />
          </Campo>
        )}
        <div className={modo === 'registro' ? 'grid grid-cols-2 gap-2' : ''}>
          <Campo etiqueta={modo === 'registro' ? 'Crea un PIN' : 'PIN'}>
            <input className={`${inputCls} tracking-[0.5em] text-center`} style={inputStyle} value={form.pin}
              type="password" inputMode="numeric" autoComplete={modo === 'registro' ? 'new-password' : 'current-password'}
              onChange={(e) => setForm((f) => ({ ...f, pin: soloDigitos(e.target.value, 4) }))} placeholder="••••" required />
          </Campo>
          {modo === 'registro' && (
            <Campo etiqueta="Repite el PIN">
              <input className={`${inputCls} tracking-[0.5em] text-center`} style={inputStyle} value={form.pin2}
                type="password" inputMode="numeric" autoComplete="new-password"
                onChange={(e) => setForm((f) => ({ ...f, pin2: soloDigitos(e.target.value, 4) }))} placeholder="••••" required />
            </Campo>
          )}
        </div>
        {modo === 'registro' && (
          <>
            <Campo etiqueta="Código de un amigo (opcional)">
              <input className={`${inputCls} uppercase`} style={inputStyle} value={form.codigoReferido}
                onChange={(e) => setForm((f) => ({ ...f, codigoReferido: e.target.value.toUpperCase().slice(0, 6) }))}
                placeholder="ABC123" />
            </Campo>
            <label className="flex items-start gap-3 text-[12px] text-gray-400 leading-snug">
              <input type="checkbox" checked={form.aceptaDatos} onChange={set('aceptaDatos')} className="mt-0.5 w-5 h-5 accent-[#00D656] flex-shrink-0" />
              <span>
                Autorizo a <b className="text-gray-200">{info.nombre}</b> a tratar mis datos (nombre, celular y cumpleaños)
                para manejar mi cuenta del Club, mis puntos y reservas, según la Ley 1581 de 2012. Puedo consultar,
                corregir o pedir que borren mis datos en caja.
              </span>
            </label>
            <label className="flex items-start gap-3 text-[12px] text-gray-400 leading-snug">
              <input type="checkbox" checked={form.aceptaPromos} onChange={set('aceptaPromos')} className="mt-0.5 w-5 h-5 accent-[#00D656] flex-shrink-0" />
              <span>Quiero recibir promociones y avisos del Club (opcional).</span>
            </label>
          </>
        )}

        {error && <Aviso tono="error">{error}</Aviso>}

        <Boton type="submit" className="w-full" cargando={cargando}
          disabled={modo === 'registro' && !form.aceptaDatos}>
          {modo === 'registro' ? 'Crear mi cuenta' : 'Entrar'}
        </Boton>
        {modo === 'entrar' && (
          <p className="text-center text-[12px] text-gray-500">¿Olvidaste tu PIN? Pide que te lo cambien en caja.</p>
        )}
      </form>
    </div>
  );
}
