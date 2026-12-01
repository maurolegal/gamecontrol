-- Rollback de 022 — elimina el Club (cuentas, premios, canjes, historial
-- de puntos) y deja reservas/estadísticas como en 020/021.
-- ATENCIÓN: borra las cuentas del Club y el historial de puntos. El saldo
-- de puntos de cada cliente (clientes.puntos_acumulados) se conserva.
-- Reservas del Club 'por_confirmar' pasan a 'cancelada'.
BEGIN;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['club_misiones_solicitudes','canjes'] LOOP
    IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = v_table) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.club_admin_comprobante(uuid);
DROP FUNCTION IF EXISTS public.club_admin_checkin_reserva(uuid);
DROP FUNCTION IF EXISTS public.club_admin_confirmar_reserva(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.club_admin_ajustar_puntos(bigint, integer, text);
DROP FUNCTION IF EXISTS public.club_admin_validar_canje(text);
DROP FUNCTION IF EXISTS public.club_admin_resolver_mision(uuid, boolean);
DROP FUNCTION IF EXISTS public.club_admin_cambiar_pin(uuid, text);
DROP FUNCTION IF EXISTS public.club_admin_validar_cuenta(uuid);
DROP FUNCTION IF EXISTS public.club_admin_guardar_recompensa(uuid, text, text, integer, boolean, integer);
DROP FUNCTION IF EXISTS public.club_admin_guardar_config(jsonb);
DROP FUNCTION IF EXISTS public.club_cancelar_reserva(text, uuid);
DROP FUNCTION IF EXISTS public.club_reservar(text, uuid, text, timestamptz, boolean, text, text);
DROP FUNCTION IF EXISTS public.club_disponibilidad(text, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.club_canjear(text, uuid);
DROP FUNCTION IF EXISTS public.club_solicitar_mision(text, text, text);
DROP FUNCTION IF EXISTS public.club_actualizar_perfil(text, text, date);
DROP FUNCTION IF EXISTS public.club_yo(text);
DROP FUNCTION IF EXISTS public.club_logout(text);
DROP FUNCTION IF EXISTS public.club_login(text, text, text);
DROP FUNCTION IF EXISTS public.club_registro(text, text, text, text, date, boolean, boolean, text);
DROP FUNCTION IF EXISTS public.club_info(text);
DROP FUNCTION IF EXISTS public._club_mision_auto(public.club_cuentas, text, uuid);
DROP FUNCTION IF EXISTS public._club_nuevo_token(uuid, uuid);
DROP FUNCTION IF EXISTS public._club_cuenta_por_token(text);
DROP FUNCTION IF EXISTS public._club_config_por_slug(text);
DROP FUNCTION IF EXISTS public._club_telefono(text);

-- Estadísticas de cliente: versión de 021 (puntos directos al saldo)
CREATE OR REPLACE FUNCTION public.actualizar_stats_cliente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  id_cliente BIGINT;
  v_tenant   uuid := NEW.tenant_id;
BEGIN
  IF v_tenant IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.cliente_id IS NOT NULL THEN
    SELECT c.id INTO id_cliente FROM public.clientes c
    WHERE c.id = NEW.cliente_id AND c.tenant_id = v_tenant;
  ELSIF NEW.cliente IS NOT NULL AND btrim(NEW.cliente) <> '' AND NEW.cliente <> 'Cliente' THEN
    SELECT c.id INTO id_cliente FROM public.clientes c
    WHERE c.tenant_id = v_tenant AND c.nombre = NEW.cliente ORDER BY c.id LIMIT 1;
    IF id_cliente IS NULL THEN
      INSERT INTO public.clientes (tenant_id, nombre, ultima_visita)
      VALUES (v_tenant, NEW.cliente, NOW()) RETURNING id INTO id_cliente;
    END IF;
  END IF;
  IF id_cliente IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.estado = 'finalizada' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'finalizada') THEN
    UPDATE public.clientes SET
      total_sesiones = COALESCE(total_sesiones, 0) + 1,
      total_horas_jugadas = COALESCE(total_horas_jugadas, 0) + (
        CASE WHEN NEW.fecha_fin IS NOT NULL
             THEN EXTRACT(EPOCH FROM (NEW.fecha_fin - NEW.fecha_inicio)) / 3600 ELSE 0 END),
      total_gastado = COALESCE(total_gastado, 0) + COALESCE(NEW.total_general, NEW.tarifa_base, 0),
      ultima_visita = COALESCE(NEW.fecha_fin, NOW()),
      puntos_acumulados = COALESCE(puntos_acumulados, 0) +
        FLOOR(COALESCE(NEW.total_general, NEW.tarifa_base, 0) / 1000)::INTEGER
    WHERE id = id_cliente AND tenant_id = v_tenant;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.actualizar_stats_cliente() FROM PUBLIC, anon, authenticated;

-- Reservas: volver a la lógica de 020
CREATE OR REPLACE FUNCTION public.expirar_reservas_vencidas()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[]);
  UPDATE public.reservas SET
    estado = 'expirada',
    anticipo_estado = CASE WHEN anticipo > 0 THEN 'perdido' ELSE 'ninguno' END,
    updated_at = now()
  WHERE tenant_id = public.current_tenant_id()
    AND estado = 'pendiente'
    AND fecha_hora < now() - interval '10 minutes';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
DROP FUNCTION IF EXISTS public._reservas_expirar(uuid);

UPDATE public.reservas SET estado = 'cancelada', anticipo_estado = 'ninguno',
  motivo_cancelacion = COALESCE(motivo_cancelacion, 'Rollback del Club')
WHERE estado = 'por_confirmar' OR anticipo_estado = 'por_confirmar';

DROP INDEX IF EXISTS public.uq_reservas_estacion_hora_pendiente;
CREATE UNIQUE INDEX IF NOT EXISTS uq_reservas_estacion_hora_pendiente
  ON public.reservas (tenant_id, sala_id, estacion, fecha_hora) WHERE estado = 'pendiente';
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_estado_check;
ALTER TABLE public.reservas ADD CONSTRAINT reservas_estado_check
  CHECK (estado IN ('pendiente','cumplida','cancelada','no_asistio','expirada'));
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_anticipo_estado_check;
ALTER TABLE public.reservas ADD CONSTRAINT reservas_anticipo_estado_check
  CHECK (anticipo_estado IN ('ninguno','retenido','aplicado','devuelto','perdido'));
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_origen_check;
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_comprobante_tamano_chk;
ALTER TABLE public.reservas DROP COLUMN IF EXISTS comprobante;
ALTER TABLE public.reservas DROP COLUMN IF EXISTS anticipo_referencia;
ALTER TABLE public.reservas DROP COLUMN IF EXISTS checkin_at;
ALTER TABLE public.reservas DROP COLUMN IF EXISTS limite_llegada;
ALTER TABLE public.reservas DROP COLUMN IF EXISTS club_cuenta_id;
ALTER TABLE public.reservas DROP COLUMN IF EXISTS origen;

DROP TABLE IF EXISTS public.canjes;
DROP TABLE IF EXISTS public.recompensas;
DROP TABLE IF EXISTS public.club_misiones_solicitudes;
DROP TRIGGER IF EXISTS trg_puntos_sync_saldo ON public.puntos_movimientos;
DROP TABLE IF EXISTS public.puntos_movimientos;
DROP FUNCTION IF EXISTS public.puntos_sync_saldo();
DROP TABLE IF EXISTS public.club_tokens;
DROP TABLE IF EXISTS public.club_cuentas;
DROP TABLE IF EXISTS public.club_config;

COMMIT;
