-- ===================================================================
-- 022 — CLUB DE CLIENTES (página pública de puntos, premios y reservas)
-- -------------------------------------------------------------------
-- Página pública /club/<slug> donde el cliente:
--   * se registra con celular + PIN de 4 dígitos (sin WhatsApp por ahora)
--   * ve sus puntos, historial, nivel y premios que puede reclamar
--   * gana puntos con misiones (registro, perfil, Instagram, historia,
--     referidos) y puntos ×2 en su mes de cumpleaños
--   * reclama premios con un código de un solo uso que valida el empleado
--   * reserva estación con o sin anticipo y ve la clave del WiFi
--
-- Reglas del negocio:
--   * Las misiones, el canje y las reservas sin anticipo requieren que un
--     empleado VALIDE la cuenta en caja (primera visita). Evita cuentas
--     falsas mientras no haya verificación por WhatsApp.
--   * Reserva SIN anticipo desde el Club: el cliente debe estar en el
--     local `llegada_previa_min` (30) minutos antes; si el empleado no
--     registra su llegada a tiempo, se libera sola.
--   * Reserva CON anticipo: valor FIJO (config). El cliente paga por
--     transferencia/QR y sube el comprobante; queda 'por_confirmar' hasta
--     que el empleado la aprueba (ahí el anticipo entra a la caja abierta).
--   * Los puntos se descuentan cuando el empleado valida el canje.
--
-- Seguridad:
--   * El público (anon) NUNCA lee tablas: solo ejecuta funciones club_*
--     SECURITY DEFINER que validan slug / token y devuelven sus datos.
--   * PIN con bcrypt; bloqueo 15 min tras 5 intentos fallidos.
--   * Sesión del cliente: token aleatorio; en la base solo se guarda su
--     hash SHA-256. Vence a los 60 días.
--   * El personal lee las tablas por RLS de su tenant; las escrituras del
--     personal también son por funciones (club_admin_*).
--
-- Puntos: nueva tabla puntos_movimientos (historial). clientes.puntos_
-- acumulados se mantiene como saldo y se actualiza por trigger. Los saldos
-- actuales quedan registrados como "Saldo anterior".
--
-- Requiere: 009, 010, 011 (rpc_require_context), 015, 020, pgcrypto
-- (schema extensions, viene en Supabase). Recomendado haber aplicado 021.
-- Rollback: 022_club.rollback.sql
-- ===================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ── 1. Configuración del Club por negocio ──────────────────────────
CREATE TABLE IF NOT EXISTS public.club_config (
  tenant_id            uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  slug                 text NOT NULL UNIQUE
                       CHECK (slug = lower(slug) AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 40),
  activo               boolean NOT NULL DEFAULT true,
  nombre_publico       text,
  mensaje_bienvenida   text,
  instagram_usuario    text,
  instagram_url        text,
  maps_url             text,
  whatsapp             text,
  horario              text,
  wifi_red             text,
  wifi_clave           text,
  puntos_registro      integer NOT NULL DEFAULT 20 CHECK (puntos_registro >= 0),
  puntos_perfil        integer NOT NULL DEFAULT 10 CHECK (puntos_perfil >= 0),
  puntos_instagram     integer NOT NULL DEFAULT 15 CHECK (puntos_instagram >= 0),
  puntos_historia      integer NOT NULL DEFAULT 25 CHECK (puntos_historia >= 0),
  puntos_referido      integer NOT NULL DEFAULT 50 CHECK (puntos_referido >= 0),
  multiplicador_cumple numeric(4,2) NOT NULL DEFAULT 2 CHECK (multiplicador_cumple >= 1),
  reservas_activas     boolean NOT NULL DEFAULT true,
  reservas_dias_max    integer NOT NULL DEFAULT 14 CHECK (reservas_dias_max BETWEEN 1 AND 90),
  anticipo_fijo        numeric(12,2) NOT NULL DEFAULT 0 CHECK (anticipo_fijo >= 0),
  llegada_previa_min   integer NOT NULL DEFAULT 30 CHECK (llegada_previa_min BETWEEN 0 AND 240),
  max_reservas_activas integer NOT NULL DEFAULT 1 CHECK (max_reservas_activas BETWEEN 1 AND 10),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  updated_by           uuid
);

-- ── 2. Cuentas de clientes del Club ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.club_cuentas (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  cliente_id           bigint NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  telefono             text NOT NULL CHECK (telefono ~ '^[0-9]{7,15}$'),
  pin_hash             text NOT NULL,
  validada             boolean NOT NULL DEFAULT false,
  validada_por         uuid,
  validada_at          timestamptz,
  codigo_referido      text NOT NULL,
  referido_por_cuenta  uuid REFERENCES public.club_cuentas(id) ON DELETE SET NULL,
  referido_premiado    boolean NOT NULL DEFAULT false,
  acepta_datos_at      timestamptz NOT NULL,
  intentos_fallidos    integer NOT NULL DEFAULT 0,
  bloqueada_hasta      timestamptz,
  ultimo_acceso        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, telefono),
  UNIQUE (tenant_id, codigo_referido),
  UNIQUE (cliente_id)
);
CREATE INDEX IF NOT EXISTS idx_club_cuentas_pendientes
  ON public.club_cuentas (tenant_id, created_at DESC) WHERE NOT validada;

CREATE TABLE IF NOT EXISTS public.club_tokens (
  token_hash  text PRIMARY KEY,
  cuenta_id   uuid NOT NULL REFERENCES public.club_cuentas(id) ON DELETE CASCADE,
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  expira_at   timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_club_tokens_cuenta ON public.club_tokens (cuenta_id);

-- ── 3. Historial de puntos ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.puntos_movimientos (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  cliente_id  bigint NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  puntos      integer NOT NULL CHECK (puntos <> 0),
  tipo        text NOT NULL CHECK (tipo IN ('saldo_inicial','sesion','mision','referido','canje','ajuste')),
  descripcion text NOT NULL,
  referencia  text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_puntos_mov_cliente
  ON public.puntos_movimientos (tenant_id, cliente_id, created_at DESC);

-- Saldo anterior (antes de crear el trigger de sincronización)
INSERT INTO public.puntos_movimientos (tenant_id, cliente_id, puntos, tipo, descripcion)
SELECT c.tenant_id, c.id, c.puntos_acumulados, 'saldo_inicial', 'Saldo anterior'
FROM public.clientes c
WHERE c.tenant_id IS NOT NULL
  AND COALESCE(c.puntos_acumulados, 0) <> 0
  AND NOT EXISTS (SELECT 1 FROM public.puntos_movimientos m WHERE m.cliente_id = c.id);

CREATE OR REPLACE FUNCTION public.puntos_sync_saldo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.clientes
  SET puntos_acumulados = COALESCE(puntos_acumulados, 0) + NEW.puntos
  WHERE id = NEW.cliente_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_puntos_sync_saldo ON public.puntos_movimientos;
CREATE TRIGGER trg_puntos_sync_saldo
  AFTER INSERT ON public.puntos_movimientos
  FOR EACH ROW EXECUTE FUNCTION public.puntos_sync_saldo();

CREATE OR REPLACE FUNCTION public._club_sumar_puntos(
  p_tenant uuid, p_cliente bigint, p_puntos integer, p_tipo text,
  p_descripcion text, p_referencia text DEFAULT NULL, p_created_by uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(p_puntos, 0) = 0 THEN RETURN; END IF;
  INSERT INTO public.puntos_movimientos (tenant_id, cliente_id, puntos, tipo, descripcion, referencia, created_by)
  VALUES (p_tenant, p_cliente, p_puntos, p_tipo, p_descripcion, p_referencia, p_created_by);
END;
$$;

-- ── 4. Misiones, premios y canjes ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.club_misiones_solicitudes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  cliente_id   bigint NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  mision       text NOT NULL CHECK (mision IN ('registro','perfil','instagram','historia')),
  estado       text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobada','rechazada')),
  evidencia    text,
  puntos       integer NOT NULL DEFAULT 0,
  revisada_por uuid,
  revisada_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_club_misiones_tenant
  ON public.club_misiones_solicitudes (tenant_id, estado, created_at DESC);
-- Registro, perfil e Instagram: una sola vez aprobada por cliente
CREATE UNIQUE INDEX IF NOT EXISTS uq_club_mision_unica
  ON public.club_misiones_solicitudes (cliente_id, mision)
  WHERE mision IN ('registro','perfil','instagram') AND estado = 'aprobada';
-- Una sola solicitud pendiente por misión
CREATE UNIQUE INDEX IF NOT EXISTS uq_club_mision_pendiente
  ON public.club_misiones_solicitudes (cliente_id, mision) WHERE estado = 'pendiente';

CREATE TABLE IF NOT EXISTS public.recompensas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  nombre      text NOT NULL CHECK (length(trim(nombre)) > 0),
  descripcion text,
  puntos      integer NOT NULL CHECK (puntos > 0),
  activo      boolean NOT NULL DEFAULT true,
  orden       integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recompensas_tenant ON public.recompensas (tenant_id, activo, orden);

CREATE TABLE IF NOT EXISTS public.canjes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  cliente_id     bigint NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  recompensa_id  uuid REFERENCES public.recompensas(id) ON DELETE SET NULL,
  recompensa     text NOT NULL,
  puntos         integer NOT NULL CHECK (puntos > 0),
  codigo         text NOT NULL CHECK (codigo ~ '^[0-9]{6}$'),
  estado         text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','usado','vencido','anulado')),
  expira_at      timestamptz NOT NULL,
  usado_at       timestamptz,
  usado_por      uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_canjes_tenant ON public.canjes (tenant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_canjes_codigo_pendiente
  ON public.canjes (tenant_id, codigo) WHERE estado = 'pendiente';

-- ── 5. Reservas: origen Club, llegada previa y anticipo por confirmar ─
ALTER TABLE public.reservas ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'local';
ALTER TABLE public.reservas ADD COLUMN IF NOT EXISTS club_cuenta_id uuid REFERENCES public.club_cuentas(id) ON DELETE SET NULL;
ALTER TABLE public.reservas ADD COLUMN IF NOT EXISTS limite_llegada timestamptz;
ALTER TABLE public.reservas ADD COLUMN IF NOT EXISTS checkin_at timestamptz;
ALTER TABLE public.reservas ADD COLUMN IF NOT EXISTS anticipo_referencia text;
ALTER TABLE public.reservas ADD COLUMN IF NOT EXISTS comprobante text;

ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_origen_check;
ALTER TABLE public.reservas ADD CONSTRAINT reservas_origen_check CHECK (origen IN ('local','club'));
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_estado_check;
ALTER TABLE public.reservas ADD CONSTRAINT reservas_estado_check
  CHECK (estado IN ('pendiente','por_confirmar','cumplida','cancelada','no_asistio','expirada'));
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_anticipo_estado_check;
ALTER TABLE public.reservas ADD CONSTRAINT reservas_anticipo_estado_check
  CHECK (anticipo_estado IN ('ninguno','por_confirmar','retenido','aplicado','devuelto','perdido'));
ALTER TABLE public.reservas DROP CONSTRAINT IF EXISTS reservas_comprobante_tamano_chk;
ALTER TABLE public.reservas ADD CONSTRAINT reservas_comprobante_tamano_chk
  CHECK (comprobante IS NULL OR length(comprobante) <= 900000);

DROP INDEX IF EXISTS public.uq_reservas_estacion_hora_pendiente;
CREATE UNIQUE INDEX IF NOT EXISTS uq_reservas_estacion_hora_pendiente
  ON public.reservas (tenant_id, sala_id, estacion, fecha_hora)
  WHERE estado IN ('pendiente','por_confirmar');

-- Liberación automática (personal y Club comparten la lógica)
CREATE OR REPLACE FUNCTION public._reservas_expirar(p_tenant uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.reservas SET
    estado = 'expirada',
    anticipo_estado = CASE WHEN anticipo > 0 THEN 'perdido' ELSE 'ninguno' END,
    updated_at = now()
  WHERE tenant_id = p_tenant
    AND estado = 'pendiente'
    AND (
      fecha_hora < now() - interval '10 minutes'
      -- Club sin anticipo: no se registró la llegada a tiempo
      OR (limite_llegada IS NOT NULL AND checkin_at IS NULL AND now() > limite_llegada)
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.expirar_reservas_vencidas()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[]);
  RETURN public._reservas_expirar(public.current_tenant_id());
END;
$$;

-- ── 6. Estadísticas de cliente: puntos por historial, cumpleaños, referidos
CREATE OR REPLACE FUNCTION public.actualizar_stats_cliente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  id_cliente  BIGINT;
  v_tenant    uuid := NEW.tenant_id;
  v_total     numeric;
  v_puntos    integer;
  v_tz        text;
  v_cumple    boolean := false;
  v_mult      numeric := 1;
  v_cfg       public.club_config;
  v_cuenta    public.club_cuentas;
BEGIN
  IF v_tenant IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.cliente_id IS NOT NULL THEN
    SELECT c.id INTO id_cliente
    FROM public.clientes c
    WHERE c.id = NEW.cliente_id AND c.tenant_id = v_tenant;
  ELSIF NEW.cliente IS NOT NULL AND btrim(NEW.cliente) <> '' AND NEW.cliente <> 'Cliente' THEN
    SELECT c.id INTO id_cliente
    FROM public.clientes c
    WHERE c.tenant_id = v_tenant AND c.nombre = NEW.cliente
    ORDER BY c.id
    LIMIT 1;

    IF id_cliente IS NULL THEN
      INSERT INTO public.clientes (tenant_id, nombre, ultima_visita)
      VALUES (v_tenant, NEW.cliente, NOW())
      RETURNING id INTO id_cliente;
    END IF;
  END IF;

  IF id_cliente IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.estado = 'finalizada' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'finalizada') THEN
    v_total := COALESCE(NEW.total_general, NEW.tarifa_base, 0);

    UPDATE public.clientes SET
      total_sesiones = COALESCE(total_sesiones, 0) + 1,
      total_horas_jugadas = COALESCE(total_horas_jugadas, 0) + (
        CASE WHEN NEW.fecha_fin IS NOT NULL
             THEN EXTRACT(EPOCH FROM (NEW.fecha_fin - NEW.fecha_inicio)) / 3600
             ELSE 0 END
      ),
      total_gastado = COALESCE(total_gastado, 0) + v_total,
      ultima_visita = COALESCE(NEW.fecha_fin, NOW())
    WHERE id = id_cliente AND tenant_id = v_tenant;

    -- Puntos: 1 por cada $1.000; ×multiplicador en el mes de cumpleaños
    SELECT * INTO v_cfg FROM public.club_config WHERE tenant_id = v_tenant;
    SELECT COALESCE(NULLIF(datos->>'timezone', ''), 'America/Bogota') INTO v_tz
    FROM public.configuracion WHERE tenant_id = v_tenant LIMIT 1;
    v_tz := COALESCE(v_tz, 'America/Bogota');

    SELECT EXTRACT(MONTH FROM c.fecha_nacimiento) = EXTRACT(MONTH FROM (now() AT TIME ZONE v_tz))
    INTO v_cumple
    FROM public.clientes c WHERE c.id = id_cliente;

    IF COALESCE(v_cumple, false) AND v_cfg.tenant_id IS NOT NULL THEN
      v_mult := v_cfg.multiplicador_cumple;
    END IF;

    v_puntos := FLOOR(FLOOR(v_total / 1000) * v_mult)::integer;
    PERFORM public._club_sumar_puntos(
      v_tenant, id_cliente, v_puntos, 'sesion',
      CASE WHEN v_mult > 1 THEN 'Sesión ' || COALESCE(NEW.estacion, '') || ' (cumpleaños ×' || trim(to_char(v_mult, 'FM90.##')) || ')'
           ELSE 'Sesión ' || COALESCE(NEW.estacion, '') END,
      NEW.id::text
    );

    -- Referidos: al terminar su primera sesión, premia a ambos
    SELECT * INTO v_cuenta FROM public.club_cuentas
    WHERE cliente_id = id_cliente AND tenant_id = v_tenant;
    IF v_cuenta.id IS NOT NULL AND v_cuenta.validada
       AND v_cuenta.referido_por_cuenta IS NOT NULL AND NOT v_cuenta.referido_premiado
       AND v_cfg.tenant_id IS NOT NULL AND v_cfg.puntos_referido > 0 THEN
      UPDATE public.club_cuentas SET referido_premiado = true WHERE id = v_cuenta.id;
      PERFORM public._club_sumar_puntos(v_tenant, id_cliente, v_cfg.puntos_referido, 'referido',
        'Bienvenida por referido', v_cuenta.referido_por_cuenta::text);
      PERFORM public._club_sumar_puntos(v_tenant, r.cliente_id, v_cfg.puntos_referido, 'referido',
        'Referiste a ' || (SELECT nombre FROM public.clientes WHERE id = id_cliente), v_cuenta.id::text)
      FROM public.club_cuentas r WHERE r.id = v_cuenta.referido_por_cuenta AND r.tenant_id = v_tenant;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.actualizar_stats_cliente() FROM PUBLIC, anon, authenticated;

-- ── 7. RLS: el personal lee lo de su negocio; el público no lee nada ─
ALTER TABLE public.club_config               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_cuentas              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_tokens               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.puntos_movimientos        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_misiones_solicitudes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recompensas               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canjes                    ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['club_config','club_cuentas','puntos_movimientos',
                                 'club_misiones_solicitudes','recompensas','canjes'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_select', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.current_tenant_id() AND public.current_tenant_role() IN (''administrador'',''supervisor'',''operador''))',
      v_table || '_select', v_table);
  END LOOP;
END $$;
-- club_tokens: sin políticas (solo funciones).

REVOKE ALL ON public.club_config, public.club_cuentas, public.club_tokens, public.puntos_movimientos,
  public.club_misiones_solicitudes, public.recompensas, public.canjes FROM anon, authenticated;
GRANT SELECT ON public.club_config, public.club_cuentas, public.puntos_movimientos,
  public.club_misiones_solicitudes, public.recompensas, public.canjes TO authenticated;
GRANT ALL ON public.club_config, public.club_cuentas, public.club_tokens, public.puntos_movimientos,
  public.club_misiones_solicitudes, public.recompensas, public.canjes TO service_role;
-- El PIN nunca se expone, ni al personal
REVOKE SELECT ON public.club_cuentas FROM authenticated;
GRANT SELECT (id, tenant_id, cliente_id, telefono, validada, validada_por, validada_at, codigo_referido,
  referido_por_cuenta, referido_premiado, acepta_datos_at, bloqueada_hasta, ultimo_acceso, created_at)
  ON public.club_cuentas TO authenticated;

-- ── 8. Helpers internos ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._club_telefono(p_tel text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN d IS NULL OR d = '' THEN NULL
    WHEN length(d) = 12 AND left(d, 2) = '57' THEN right(d, 10)   -- +57 Colombia
    ELSE d
  END
  FROM (SELECT regexp_replace(COALESCE(p_tel, ''), '\D', '', 'g') AS d) s
$$;

CREATE OR REPLACE FUNCTION public._club_config_por_slug(p_slug text)
RETURNS public.club_config
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg public.club_config;
BEGIN
  SELECT cc.* INTO v_cfg
  FROM public.club_config cc
  JOIN public.tenants t ON t.id = cc.tenant_id AND t.status = 'active'
  WHERE cc.slug = lower(trim(COALESCE(p_slug, ''))) AND cc.activo;
  IF v_cfg.tenant_id IS NULL THEN
    RAISE EXCEPTION 'Club no encontrado';
  END IF;
  RETURN v_cfg;
END;
$$;

CREATE OR REPLACE FUNCTION public._club_cuenta_por_token(p_token text)
RETURNS public.club_cuentas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
BEGIN
  SELECT c.* INTO v_cuenta
  FROM public.club_tokens t
  JOIN public.club_cuentas c ON c.id = t.cuenta_id
  JOIN public.club_config cc ON cc.tenant_id = c.tenant_id AND cc.activo
  WHERE t.token_hash = encode(sha256(convert_to(COALESCE(p_token, ''), 'UTF8')), 'hex')
    AND t.expira_at > now();
  IF v_cuenta.id IS NULL THEN
    RAISE EXCEPTION 'Sesión vencida. Vuelve a entrar.';
  END IF;
  UPDATE public.club_cuentas SET ultimo_acceso = now() WHERE id = v_cuenta.id;
  RETURN v_cuenta;
END;
$$;

CREATE OR REPLACE FUNCTION public._club_nuevo_token(p_cuenta uuid, p_tenant uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  DELETE FROM public.club_tokens WHERE cuenta_id = p_cuenta AND expira_at < now();
  INSERT INTO public.club_tokens (token_hash, cuenta_id, tenant_id, expira_at)
  VALUES (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), p_cuenta, p_tenant, now() + interval '60 days');
  RETURN v_token;
END;
$$;

-- Otorga una misión automática (registro / perfil) si corresponde
CREATE OR REPLACE FUNCTION public._club_mision_auto(p_cuenta public.club_cuentas, p_mision text, p_revisor uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg    public.club_config;
  v_puntos integer;
  v_cli    public.clientes;
BEGIN
  IF NOT p_cuenta.validada THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM public.club_misiones_solicitudes
             WHERE cliente_id = p_cuenta.cliente_id AND mision = p_mision AND estado = 'aprobada') THEN
    RETURN 0;
  END IF;
  SELECT * INTO v_cfg FROM public.club_config WHERE tenant_id = p_cuenta.tenant_id;
  IF p_mision = 'perfil' THEN
    SELECT * INTO v_cli FROM public.clientes WHERE id = p_cuenta.cliente_id;
    IF v_cli.fecha_nacimiento IS NULL OR COALESCE(v_cli.email, '') = '' THEN RETURN 0; END IF;
    v_puntos := v_cfg.puntos_perfil;
  ELSIF p_mision = 'registro' THEN
    v_puntos := v_cfg.puntos_registro;
  ELSE
    RETURN 0;
  END IF;

  INSERT INTO public.club_misiones_solicitudes (tenant_id, cliente_id, mision, estado, puntos, revisada_por, revisada_at)
  VALUES (p_cuenta.tenant_id, p_cuenta.cliente_id, p_mision, 'aprobada', v_puntos, p_revisor, now());
  PERFORM public._club_sumar_puntos(p_cuenta.tenant_id, p_cuenta.cliente_id, v_puntos, 'mision',
    CASE p_mision WHEN 'registro' THEN 'Bienvenida al Club' ELSE 'Perfil completo' END, p_mision, p_revisor);
  RETURN v_puntos;
END;
$$;

-- ── 9. Funciones PÚBLICAS (anon) ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.club_info(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg  public.club_config;
  v_conf jsonb;
BEGIN
  v_cfg := public._club_config_por_slug(p_slug);
  SELECT datos INTO v_conf FROM public.configuracion WHERE tenant_id = v_cfg.tenant_id LIMIT 1;

  RETURN jsonb_build_object(
    'slug', v_cfg.slug,
    'nombre', COALESCE(NULLIF(v_cfg.nombre_publico, ''), (SELECT name FROM public.tenants WHERE id = v_cfg.tenant_id)),
    'mensaje', v_cfg.mensaje_bienvenida,
    'instagram_usuario', v_cfg.instagram_usuario,
    'instagram_url', v_cfg.instagram_url,
    'maps_url', v_cfg.maps_url,
    'whatsapp', v_cfg.whatsapp,
    'horario', v_cfg.horario,
    'timezone', COALESCE(NULLIF(v_conf->>'timezone', ''), 'America/Bogota'),
    'puntos', jsonb_build_object(
      'registro', v_cfg.puntos_registro, 'perfil', v_cfg.puntos_perfil,
      'instagram', v_cfg.puntos_instagram, 'historia', v_cfg.puntos_historia,
      'referido', v_cfg.puntos_referido, 'multiplicador_cumple', v_cfg.multiplicador_cumple),
    'reservas', jsonb_build_object(
      'activas', v_cfg.reservas_activas, 'dias_max', v_cfg.reservas_dias_max,
      'anticipo_fijo', v_cfg.anticipo_fijo, 'llegada_previa_min', v_cfg.llegada_previa_min,
      'max_activas', v_cfg.max_reservas_activas),
    'pago', jsonb_build_object(
      'qr_imagen_url', v_conf->>'qr_imagen_url',
      'cuentas', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('banco', m.banco, 'tipo', m.tipo, 'numero', m.numero, 'titular', m.titular))
        FROM public.medios_pago m WHERE m.tenant_id = v_cfg.tenant_id AND COALESCE(m.activo, true)), '[]'::jsonb)),
    'recompensas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'nombre', r.nombre, 'descripcion', r.descripcion, 'puntos', r.puntos)
                       ORDER BY r.orden, r.puntos)
      FROM public.recompensas r WHERE r.tenant_id = v_cfg.tenant_id AND r.activo), '[]'::jsonb),
    'salas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', s.id, 'nombre', s.nombre,
               'tipo', lower(COALESCE(s.equipamiento->>'tipo_consola', s.tipo, 'pc')),
               'prefijo', COALESCE(s.equipamiento->>'prefijo', 'EST'),
               'num_estaciones', COALESCE(s.num_estaciones, 1),
               'tarifas', s.tarifas) ORDER BY s.nombre)
      FROM public.salas s WHERE s.tenant_id = v_cfg.tenant_id AND COALESCE(s.activa, true)), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.club_registro(
  p_slug text, p_nombre text, p_telefono text, p_pin text,
  p_fecha_nacimiento date DEFAULT NULL, p_acepta_datos boolean DEFAULT false,
  p_acepta_promos boolean DEFAULT false, p_codigo_referido text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_cfg      public.club_config;
  v_tel      text := public._club_telefono(p_telefono);
  v_nombre   text := left(btrim(COALESCE(p_nombre, '')), 100);
  v_cliente  bigint;
  v_ref      uuid;
  v_codigo   text;
  v_cuenta   uuid;
BEGIN
  v_cfg := public._club_config_por_slug(p_slug);

  IF length(v_nombre) < 2 THEN RAISE EXCEPTION 'Escribe tu nombre'; END IF;
  IF v_tel IS NULL OR v_tel !~ '^[0-9]{7,15}$' THEN RAISE EXCEPTION 'Celular inválido'; END IF;
  IF COALESCE(p_pin, '') !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'El PIN debe tener 4 números'; END IF;
  IF NOT COALESCE(p_acepta_datos, false) THEN
    RAISE EXCEPTION 'Debes aceptar el tratamiento de datos para registrarte';
  END IF;
  IF p_fecha_nacimiento IS NOT NULL AND (p_fecha_nacimiento > CURRENT_DATE OR p_fecha_nacimiento < DATE '1900-01-01') THEN
    RAISE EXCEPTION 'Fecha de cumpleaños inválida';
  END IF;
  -- Freno anti-spam: máximo 40 registros por hora por negocio
  IF (SELECT count(*) FROM public.club_cuentas
      WHERE tenant_id = v_cfg.tenant_id AND created_at > now() - interval '1 hour') >= 40 THEN
    RAISE EXCEPTION 'Demasiados registros. Intenta en unos minutos.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.club_cuentas WHERE tenant_id = v_cfg.tenant_id AND telefono = v_tel) THEN
    RAISE EXCEPTION 'Este celular ya está registrado. Entra con tu PIN.';
  END IF;

  IF NULLIF(btrim(COALESCE(p_codigo_referido, '')), '') IS NOT NULL THEN
    SELECT id INTO v_ref FROM public.club_cuentas
    WHERE tenant_id = v_cfg.tenant_id AND codigo_referido = upper(btrim(p_codigo_referido));
    IF v_ref IS NULL THEN RAISE EXCEPTION 'El código de referido no existe'; END IF;
  END IF;

  -- ¿Ya es cliente? (mismo celular en el CRM del negocio, sin cuenta del Club)
  SELECT c.id INTO v_cliente
  FROM public.clientes c
  WHERE c.tenant_id = v_cfg.tenant_id
    AND public._club_telefono(c.telefono) = v_tel
    AND NOT EXISTS (SELECT 1 FROM public.club_cuentas x WHERE x.cliente_id = c.id)
  ORDER BY c.id
  LIMIT 1;

  IF v_cliente IS NULL THEN
    INSERT INTO public.clientes (tenant_id, nombre, telefono, fecha_nacimiento, categoria, estado,
                                 fecha_registro, acepta_promociones)
    VALUES (v_cfg.tenant_id, v_nombre, v_tel, p_fecha_nacimiento, 'nuevo', 'activo',
            now(), COALESCE(p_acepta_promos, false))
    RETURNING id INTO v_cliente;
  ELSE
    UPDATE public.clientes SET
      fecha_nacimiento = COALESCE(fecha_nacimiento, p_fecha_nacimiento),
      acepta_promociones = COALESCE(p_acepta_promos, acepta_promociones)
    WHERE id = v_cliente;
  END IF;

  LOOP
    v_codigo := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.club_cuentas WHERE tenant_id = v_cfg.tenant_id AND codigo_referido = v_codigo);
  END LOOP;

  INSERT INTO public.club_cuentas (tenant_id, cliente_id, telefono, pin_hash, codigo_referido,
                                   referido_por_cuenta, acepta_datos_at)
  VALUES (v_cfg.tenant_id, v_cliente, v_tel, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), v_codigo,
          v_ref, now())
  RETURNING id INTO v_cuenta;

  IF v_ref IS NOT NULL THEN
    UPDATE public.clientes SET referido_por = (SELECT cliente_id FROM public.club_cuentas WHERE id = v_ref)
    WHERE id = v_cliente AND referido_por IS NULL;
  END IF;

  RETURN jsonb_build_object('token', public._club_nuevo_token(v_cuenta, v_cfg.tenant_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.club_login(p_slug text, p_telefono text, p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_cfg    public.club_config;
  v_cuenta public.club_cuentas;
BEGIN
  v_cfg := public._club_config_por_slug(p_slug);
  SELECT * INTO v_cuenta FROM public.club_cuentas
  WHERE tenant_id = v_cfg.tenant_id AND telefono = public._club_telefono(p_telefono);

  IF v_cuenta.id IS NULL THEN
    RAISE EXCEPTION 'Celular o PIN incorrectos';
  END IF;
  IF v_cuenta.bloqueada_hasta IS NOT NULL AND v_cuenta.bloqueada_hasta > now() THEN
    RAISE EXCEPTION 'Demasiados intentos. Intenta de nuevo en 15 minutos o pide ayuda en caja.';
  END IF;
  IF extensions.crypt(COALESCE(p_pin, ''), v_cuenta.pin_hash) <> v_cuenta.pin_hash THEN
    UPDATE public.club_cuentas SET
      intentos_fallidos = intentos_fallidos + 1,
      bloqueada_hasta = CASE WHEN intentos_fallidos + 1 >= 5 THEN now() + interval '15 minutes' END
    WHERE id = v_cuenta.id;
    RETURN jsonb_build_object('error', 'Celular o PIN incorrectos');
  END IF;

  UPDATE public.club_cuentas SET intentos_fallidos = 0, bloqueada_hasta = NULL WHERE id = v_cuenta.id;
  RETURN jsonb_build_object('token', public._club_nuevo_token(v_cuenta.id, v_cfg.tenant_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.club_logout(p_token text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.club_tokens
  WHERE token_hash = encode(sha256(convert_to(COALESCE(p_token, ''), 'UTF8')), 'hex');
$$;

CREATE OR REPLACE FUNCTION public.club_yo(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_cfg    public.club_config;
  v_cli    public.clientes;
  v_puntos_90 integer;
  v_pendiente_canje integer;
BEGIN
  v_cuenta := public._club_cuenta_por_token(p_token);
  SELECT * INTO v_cfg FROM public.club_config WHERE tenant_id = v_cuenta.tenant_id;
  SELECT * INTO v_cli FROM public.clientes WHERE id = v_cuenta.cliente_id;
  PERFORM public._reservas_expirar(v_cuenta.tenant_id);

  UPDATE public.canjes SET estado = 'vencido'
  WHERE cliente_id = v_cli.id AND estado = 'pendiente' AND expira_at < now();

  SELECT COALESCE(sum(puntos), 0) INTO v_puntos_90 FROM public.puntos_movimientos
  WHERE cliente_id = v_cli.id AND puntos > 0 AND tipo <> 'saldo_inicial' AND created_at > now() - interval '90 days';
  SELECT COALESCE(sum(puntos), 0) INTO v_pendiente_canje FROM public.canjes
  WHERE cliente_id = v_cli.id AND estado = 'pendiente';

  RETURN jsonb_build_object(
    'cliente', jsonb_build_object(
      'nombre', v_cli.nombre, 'email', v_cli.email, 'fecha_nacimiento', v_cli.fecha_nacimiento,
      'puntos', COALESCE(v_cli.puntos_acumulados, 0),
      'puntos_disponibles', COALESCE(v_cli.puntos_acumulados, 0) - v_pendiente_canje,
      'puntos_90_dias', v_puntos_90,
      'total_sesiones', COALESCE(v_cli.total_sesiones, 0),
      'acepta_promociones', v_cli.acepta_promociones),
    'cuenta', jsonb_build_object(
      'validada', v_cuenta.validada, 'codigo_referido', v_cuenta.codigo_referido,
      'telefono', v_cuenta.telefono,
      'referidos', (SELECT count(*) FROM public.club_cuentas WHERE referido_por_cuenta = v_cuenta.id)),
    'wifi', jsonb_build_object('red', v_cfg.wifi_red, 'clave', v_cfg.wifi_clave),
    'historial', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('puntos', m.puntos, 'tipo', m.tipo, 'descripcion', m.descripcion,
                                          'fecha', m.created_at) ORDER BY m.created_at DESC)
      FROM (SELECT * FROM public.puntos_movimientos WHERE cliente_id = v_cli.id
            ORDER BY created_at DESC LIMIT 30) m), '[]'::jsonb),
    'misiones', COALESCE((
      SELECT jsonb_object_agg(x.mision, x.estado) FROM (
        SELECT DISTINCT ON (mision) mision, estado, created_at
        FROM public.club_misiones_solicitudes WHERE cliente_id = v_cli.id
        ORDER BY mision, (estado = 'aprobada') DESC, created_at DESC) x), '{}'::jsonb),
    'historia_disponible_desde', (
      SELECT max(created_at) + interval '7 days' FROM public.club_misiones_solicitudes
      WHERE cliente_id = v_cli.id AND mision = 'historia' AND estado IN ('pendiente','aprobada')),
    'canjes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', c.id, 'recompensa', c.recompensa, 'puntos', c.puntos,
                                          'codigo', c.codigo, 'expira_at', c.expira_at) ORDER BY c.created_at DESC)
      FROM public.canjes c WHERE c.cliente_id = v_cli.id AND c.estado = 'pendiente'), '[]'::jsonb),
    'reservas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', r.id, 'sala_id', r.sala_id, 'estacion', r.estacion, 'fecha_hora', r.fecha_hora,
               'estado', r.estado, 'anticipo', r.anticipo, 'anticipo_estado', r.anticipo_estado,
               'limite_llegada', r.limite_llegada, 'checkin_at', r.checkin_at,
               'sala', (SELECT nombre FROM public.salas WHERE id = r.sala_id)) ORDER BY r.fecha_hora)
      FROM public.reservas r
      WHERE r.cliente_id = v_cli.id AND r.tenant_id = v_cuenta.tenant_id
        AND (r.estado IN ('pendiente','por_confirmar') OR r.fecha_hora > now() - interval '1 day')), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.club_actualizar_perfil(p_token text, p_email text DEFAULT NULL,
                                                         p_fecha_nacimiento date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_email  text := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
BEGIN
  v_cuenta := public._club_cuenta_por_token(p_token);
  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Email inválido';
  END IF;
  IF p_fecha_nacimiento IS NOT NULL AND (p_fecha_nacimiento > CURRENT_DATE OR p_fecha_nacimiento < DATE '1900-01-01') THEN
    RAISE EXCEPTION 'Fecha de cumpleaños inválida';
  END IF;
  IF v_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.clientes WHERE tenant_id = v_cuenta.tenant_id AND lower(email) = v_email AND id <> v_cuenta.cliente_id
  ) THEN
    RAISE EXCEPTION 'Ese email ya está registrado';
  END IF;

  UPDATE public.clientes SET
    email = COALESCE(v_email, email),
    -- El cumpleaños solo se puede poner una vez (evita cambiarlo para ganar ×2)
    fecha_nacimiento = COALESCE(fecha_nacimiento, p_fecha_nacimiento)
  WHERE id = v_cuenta.cliente_id;

  RETURN jsonb_build_object('puntos_ganados', public._club_mision_auto(v_cuenta, 'perfil'));
END;
$$;

CREATE OR REPLACE FUNCTION public.club_solicitar_mision(p_token text, p_mision text, p_evidencia text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_cfg    public.club_config;
  v_ev     text := left(NULLIF(btrim(COALESCE(p_evidencia, '')), ''), 120);
BEGIN
  v_cuenta := public._club_cuenta_por_token(p_token);
  SELECT * INTO v_cfg FROM public.club_config WHERE tenant_id = v_cuenta.tenant_id;

  IF p_mision NOT IN ('instagram', 'historia') THEN RAISE EXCEPTION 'Misión no válida'; END IF;
  IF v_ev IS NULL THEN RAISE EXCEPTION 'Escribe tu usuario de Instagram'; END IF;
  IF EXISTS (SELECT 1 FROM public.club_misiones_solicitudes
             WHERE cliente_id = v_cuenta.cliente_id AND mision = p_mision AND estado = 'pendiente') THEN
    RAISE EXCEPTION 'Ya enviaste esta misión; está pendiente de revisión';
  END IF;
  IF p_mision = 'instagram' AND EXISTS (SELECT 1 FROM public.club_misiones_solicitudes
      WHERE cliente_id = v_cuenta.cliente_id AND mision = 'instagram' AND estado = 'aprobada') THEN
    RAISE EXCEPTION 'Ya ganaste esta misión';
  END IF;
  IF p_mision = 'historia' AND EXISTS (SELECT 1 FROM public.club_misiones_solicitudes
      WHERE cliente_id = v_cuenta.cliente_id AND mision = 'historia' AND estado = 'aprobada'
        AND created_at > now() - interval '7 days') THEN
    RAISE EXCEPTION 'Puedes ganar esta misión una vez por semana';
  END IF;

  INSERT INTO public.club_misiones_solicitudes (tenant_id, cliente_id, mision, evidencia, puntos)
  VALUES (v_cuenta.tenant_id, v_cuenta.cliente_id, p_mision, v_ev,
          CASE p_mision WHEN 'instagram' THEN v_cfg.puntos_instagram ELSE v_cfg.puntos_historia END);
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_canjear(p_token text, p_recompensa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_rec    public.recompensas;
  v_saldo  integer;
  v_pend   integer;
  v_codigo text;
  v_expira timestamptz := now() + interval '15 minutes';
BEGIN
  v_cuenta := public._club_cuenta_por_token(p_token);
  IF NOT v_cuenta.validada THEN
    RAISE EXCEPTION 'Para reclamar premios, primero valida tu cuenta en caja (solo la primera vez)';
  END IF;
  SELECT * INTO v_rec FROM public.recompensas
  WHERE id = p_recompensa_id AND tenant_id = v_cuenta.tenant_id AND activo;
  IF v_rec.id IS NULL THEN RAISE EXCEPTION 'Ese premio ya no está disponible'; END IF;

  -- Bloquea al cliente para evitar canjes simultáneos
  SELECT COALESCE(puntos_acumulados, 0) INTO v_saldo FROM public.clientes WHERE id = v_cuenta.cliente_id FOR UPDATE;
  UPDATE public.canjes SET estado = 'vencido'
  WHERE cliente_id = v_cuenta.cliente_id AND estado = 'pendiente' AND expira_at < now();
  SELECT COALESCE(sum(puntos), 0) INTO v_pend FROM public.canjes
  WHERE cliente_id = v_cuenta.cliente_id AND estado = 'pendiente';
  IF v_saldo - v_pend < v_rec.puntos THEN
    RAISE EXCEPTION 'No tienes puntos suficientes';
  END IF;
  IF (SELECT count(*) FROM public.canjes WHERE cliente_id = v_cuenta.cliente_id AND estado = 'pendiente') >= 3 THEN
    RAISE EXCEPTION 'Tienes 3 códigos sin usar. Úsalos en caja o espera a que venzan.';
  END IF;

  LOOP
    v_codigo := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.canjes
                          WHERE tenant_id = v_cuenta.tenant_id AND codigo = v_codigo AND estado = 'pendiente');
  END LOOP;

  INSERT INTO public.canjes (tenant_id, cliente_id, recompensa_id, recompensa, puntos, codigo, expira_at)
  VALUES (v_cuenta.tenant_id, v_cuenta.cliente_id, v_rec.id, v_rec.nombre, v_rec.puntos, v_codigo, v_expira);

  RETURN jsonb_build_object('codigo', v_codigo, 'expira_at', v_expira, 'recompensa', v_rec.nombre);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_disponibilidad(p_slug text, p_desde timestamptz, p_hasta timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg public.club_config;
BEGIN
  v_cfg := public._club_config_por_slug(p_slug);
  IF p_hasta - p_desde > interval '3 days' THEN RAISE EXCEPTION 'Rango demasiado grande'; END IF;
  PERFORM public._reservas_expirar(v_cfg.tenant_id);
  -- Solo horarios ocupados: sin nombres ni datos del cliente
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('sala_id', r.sala_id, 'estacion', r.estacion, 'fecha_hora', r.fecha_hora))
    FROM public.reservas r
    WHERE r.tenant_id = v_cfg.tenant_id AND r.estado IN ('pendiente','por_confirmar')
      AND r.fecha_hora BETWEEN p_desde - interval '2 hours' AND p_hasta + interval '2 hours'), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_reservar(
  p_token text, p_sala_id uuid, p_estacion text, p_fecha_hora timestamptz,
  p_con_anticipo boolean DEFAULT false, p_referencia text DEFAULT NULL, p_comprobante text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_cfg    public.club_config;
  v_sala   record;
  v_cli    public.clientes;
  v_num    integer;
  v_id     uuid;
  v_ref    text := left(NULLIF(btrim(COALESCE(p_referencia, '')), ''), 80);
BEGIN
  v_cuenta := public._club_cuenta_por_token(p_token);
  SELECT * INTO v_cfg FROM public.club_config WHERE tenant_id = v_cuenta.tenant_id;
  SELECT * INTO v_cli FROM public.clientes WHERE id = v_cuenta.cliente_id;
  PERFORM public._reservas_expirar(v_cuenta.tenant_id);

  IF NOT v_cfg.reservas_activas THEN RAISE EXCEPTION 'Las reservas en línea no están disponibles'; END IF;
  IF p_con_anticipo AND v_cfg.anticipo_fijo <= 0 THEN RAISE EXCEPTION 'Este negocio no recibe anticipos en línea'; END IF;
  IF NOT p_con_anticipo AND NOT v_cuenta.validada THEN
    RAISE EXCEPTION 'Para reservar sin anticipo, primero valida tu cuenta en caja (solo la primera vez). También puedes reservar con anticipo.';
  END IF;

  SELECT s.id, COALESCE(s.equipamiento->>'prefijo', 'EST') AS prefijo, COALESCE(s.num_estaciones, 1) AS num
  INTO v_sala FROM public.salas s
  WHERE s.id = p_sala_id AND s.tenant_id = v_cuenta.tenant_id AND COALESCE(s.activa, true);
  IF v_sala.id IS NULL THEN RAISE EXCEPTION 'Sala no disponible'; END IF;
  IF p_estacion IS NULL OR left(p_estacion, length(v_sala.prefijo)) <> v_sala.prefijo THEN
    RAISE EXCEPTION 'Estación no válida';
  END IF;
  BEGIN
    v_num := substr(p_estacion, length(v_sala.prefijo) + 1)::integer;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Estación no válida';
  END;
  IF v_num < 1 OR v_num > v_sala.num THEN RAISE EXCEPTION 'Estación no válida'; END IF;

  IF p_fecha_hora IS NULL
     OR p_fecha_hora < now() + make_interval(mins => CASE WHEN p_con_anticipo THEN 30 ELSE v_cfg.llegada_previa_min + 15 END) THEN
    RAISE EXCEPTION 'Reserva con más anticipación (mínimo % minutos antes)',
      CASE WHEN p_con_anticipo THEN 30 ELSE v_cfg.llegada_previa_min + 15 END;
  END IF;
  IF p_fecha_hora > now() + make_interval(days => v_cfg.reservas_dias_max) THEN
    RAISE EXCEPTION 'Solo puedes reservar con hasta % días de anticipación', v_cfg.reservas_dias_max;
  END IF;
  IF (SELECT count(*) FROM public.reservas WHERE cliente_id = v_cli.id AND tenant_id = v_cuenta.tenant_id
        AND estado IN ('pendiente','por_confirmar')) >= v_cfg.max_reservas_activas THEN
    RAISE EXCEPTION 'Ya tienes % reserva(s) activa(s). Cancélala o úsala antes de hacer otra.', v_cfg.max_reservas_activas;
  END IF;
  IF EXISTS (SELECT 1 FROM public.reservas
             WHERE tenant_id = v_cuenta.tenant_id AND sala_id = p_sala_id AND estacion = p_estacion
               AND estado IN ('pendiente','por_confirmar')
               AND abs(extract(epoch FROM (fecha_hora - p_fecha_hora))) < 3600) THEN
    RAISE EXCEPTION 'Esa estación ya está reservada cerca de esa hora. Elige otra hora o estación.';
  END IF;

  IF p_con_anticipo THEN
    IF v_ref IS NULL AND p_comprobante IS NULL THEN
      RAISE EXCEPTION 'Sube el comprobante o escribe la referencia de la transferencia';
    END IF;
    IF p_comprobante IS NOT NULL AND (p_comprobante !~ '^data:image/(jpeg|png|webp);base64,' OR length(p_comprobante) > 900000) THEN
      RAISE EXCEPTION 'El comprobante debe ser una imagen de máximo 600 KB';
    END IF;
  END IF;

  INSERT INTO public.reservas (
    tenant_id, sala_id, estacion, cliente, telefono, cliente_id, fecha_hora, estado,
    anticipo, anticipo_metodo, anticipo_estado, anticipo_referencia, comprobante,
    origen, club_cuenta_id, limite_llegada, notas
  ) VALUES (
    v_cuenta.tenant_id, p_sala_id, p_estacion, left(v_cli.nombre, 100), v_cuenta.telefono, v_cli.id, p_fecha_hora,
    CASE WHEN p_con_anticipo THEN 'por_confirmar' ELSE 'pendiente' END,
    CASE WHEN p_con_anticipo THEN v_cfg.anticipo_fijo ELSE 0 END,
    CASE WHEN p_con_anticipo THEN 'transferencia' END,
    CASE WHEN p_con_anticipo THEN 'por_confirmar' ELSE 'ninguno' END,
    CASE WHEN p_con_anticipo THEN v_ref END,
    CASE WHEN p_con_anticipo THEN p_comprobante END,
    'club', v_cuenta.id,
    CASE WHEN p_con_anticipo THEN NULL ELSE p_fecha_hora - make_interval(mins => v_cfg.llegada_previa_min) END,
    'Reserva desde el Club'
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'estado', CASE WHEN p_con_anticipo THEN 'por_confirmar' ELSE 'pendiente' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_cancelar_reserva(p_token text, p_reserva_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_res    public.reservas;
BEGIN
  v_cuenta := public._club_cuenta_por_token(p_token);
  SELECT * INTO v_res FROM public.reservas
  WHERE id = p_reserva_id AND cliente_id = v_cuenta.cliente_id AND tenant_id = v_cuenta.tenant_id FOR UPDATE;
  IF v_res.id IS NULL OR v_res.estado NOT IN ('pendiente','por_confirmar') THEN
    RAISE EXCEPTION 'Esta reserva ya no se puede cancelar';
  END IF;
  UPDATE public.reservas SET
    estado = 'cancelada',
    -- Con anticipo ya confirmado: queda retenido; la devolución la decide el negocio
    anticipo_estado = CASE WHEN anticipo_estado = 'retenido' THEN 'perdido'
                           WHEN anticipo_estado = 'por_confirmar' THEN 'ninguno'
                           ELSE anticipo_estado END,
    motivo_cancelacion = 'Cancelada por el cliente desde el Club',
    updated_at = now()
  WHERE id = v_res.id;
  RETURN jsonb_build_object('ok', true, 'anticipo_retenido', v_res.anticipo_estado = 'retenido');
END;
$$;

-- ── 10. Funciones del PERSONAL (authenticated) ─────────────────────
CREATE OR REPLACE FUNCTION public.club_admin_guardar_config(p_datos jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_slug   text := lower(btrim(COALESCE(p_datos->>'slug', '')));
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador']::text[]);
  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(v_slug) NOT BETWEEN 3 AND 40 THEN
    RAISE EXCEPTION 'La dirección solo puede tener letras minúsculas, números y guiones (3 a 40)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.club_config WHERE slug = v_slug AND tenant_id <> v_tenant) THEN
    RAISE EXCEPTION 'Esa dirección ya la usa otro negocio';
  END IF;

  INSERT INTO public.club_config AS c (
    tenant_id, slug, activo, nombre_publico, mensaje_bienvenida, instagram_usuario, instagram_url,
    maps_url, whatsapp, horario, wifi_red, wifi_clave, puntos_registro, puntos_perfil, puntos_instagram,
    puntos_historia, puntos_referido, multiplicador_cumple, reservas_activas, reservas_dias_max,
    anticipo_fijo, llegada_previa_min, max_reservas_activas, updated_at, updated_by
  ) VALUES (
    v_tenant, v_slug,
    COALESCE((p_datos->>'activo')::boolean, true),
    NULLIF(btrim(p_datos->>'nombre_publico'), ''),
    NULLIF(btrim(p_datos->>'mensaje_bienvenida'), ''),
    NULLIF(ltrim(btrim(p_datos->>'instagram_usuario'), '@'), ''),
    NULLIF(btrim(p_datos->>'instagram_url'), ''),
    NULLIF(btrim(p_datos->>'maps_url'), ''),
    NULLIF(btrim(p_datos->>'whatsapp'), ''),
    NULLIF(btrim(p_datos->>'horario'), ''),
    NULLIF(btrim(p_datos->>'wifi_red'), ''),
    NULLIF(btrim(p_datos->>'wifi_clave'), ''),
    COALESCE((p_datos->>'puntos_registro')::integer, 20),
    COALESCE((p_datos->>'puntos_perfil')::integer, 10),
    COALESCE((p_datos->>'puntos_instagram')::integer, 15),
    COALESCE((p_datos->>'puntos_historia')::integer, 25),
    COALESCE((p_datos->>'puntos_referido')::integer, 50),
    COALESCE((p_datos->>'multiplicador_cumple')::numeric, 2),
    COALESCE((p_datos->>'reservas_activas')::boolean, true),
    COALESCE((p_datos->>'reservas_dias_max')::integer, 14),
    COALESCE((p_datos->>'anticipo_fijo')::numeric, 0),
    COALESCE((p_datos->>'llegada_previa_min')::integer, 30),
    COALESCE((p_datos->>'max_reservas_activas')::integer, 1),
    now(), public.current_app_user_id()
  )
  ON CONFLICT (tenant_id) DO UPDATE SET
    slug = EXCLUDED.slug, activo = EXCLUDED.activo, nombre_publico = EXCLUDED.nombre_publico,
    mensaje_bienvenida = EXCLUDED.mensaje_bienvenida, instagram_usuario = EXCLUDED.instagram_usuario,
    instagram_url = EXCLUDED.instagram_url, maps_url = EXCLUDED.maps_url, whatsapp = EXCLUDED.whatsapp,
    horario = EXCLUDED.horario, wifi_red = EXCLUDED.wifi_red, wifi_clave = EXCLUDED.wifi_clave,
    puntos_registro = EXCLUDED.puntos_registro, puntos_perfil = EXCLUDED.puntos_perfil,
    puntos_instagram = EXCLUDED.puntos_instagram, puntos_historia = EXCLUDED.puntos_historia,
    puntos_referido = EXCLUDED.puntos_referido, multiplicador_cumple = EXCLUDED.multiplicador_cumple,
    reservas_activas = EXCLUDED.reservas_activas, reservas_dias_max = EXCLUDED.reservas_dias_max,
    anticipo_fijo = EXCLUDED.anticipo_fijo, llegada_previa_min = EXCLUDED.llegada_previa_min,
    max_reservas_activas = EXCLUDED.max_reservas_activas,
    updated_at = now(), updated_by = EXCLUDED.updated_by;

  RETURN jsonb_build_object('slug', v_slug);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_admin_guardar_recompensa(
  p_id uuid, p_nombre text, p_descripcion text, p_puntos integer, p_activo boolean DEFAULT true, p_orden integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_id     uuid := p_id;
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador']::text[]);
  IF btrim(COALESCE(p_nombre, '')) = '' THEN RAISE EXCEPTION 'Escribe el nombre del premio'; END IF;
  IF COALESCE(p_puntos, 0) <= 0 THEN RAISE EXCEPTION 'Los puntos deben ser mayores a 0'; END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.recompensas (tenant_id, nombre, descripcion, puntos, activo, orden)
    VALUES (v_tenant, btrim(p_nombre), NULLIF(btrim(COALESCE(p_descripcion, '')), ''), p_puntos,
            COALESCE(p_activo, true), COALESCE(p_orden, 0))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.recompensas SET
      nombre = btrim(p_nombre), descripcion = NULLIF(btrim(COALESCE(p_descripcion, '')), ''),
      puntos = p_puntos, activo = COALESCE(p_activo, true), orden = COALESCE(p_orden, 0), updated_at = now()
    WHERE id = v_id AND tenant_id = v_tenant;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recurso no disponible'; END IF;
  END IF;
  RETURN jsonb_build_object('id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_admin_validar_cuenta(p_cuenta_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta public.club_cuentas;
  v_user   uuid := public.current_app_user_id();
  v_pts    integer := 0;
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[], 'club_cuentas', p_cuenta_id);
  UPDATE public.club_cuentas SET validada = true, validada_por = v_user, validada_at = now(),
         intentos_fallidos = 0, bloqueada_hasta = NULL
  WHERE id = p_cuenta_id AND NOT validada
  RETURNING * INTO v_cuenta;
  IF v_cuenta.id IS NULL THEN RAISE EXCEPTION 'La cuenta ya estaba validada'; END IF;
  v_pts := public._club_mision_auto(v_cuenta, 'registro', v_user) + public._club_mision_auto(v_cuenta, 'perfil', v_user);
  RETURN jsonb_build_object('puntos_otorgados', v_pts);
END;
$$;

-- Restablecer el PIN (el cliente lo olvidó): el empleado lo cambia en caja
CREATE OR REPLACE FUNCTION public.club_admin_cambiar_pin(p_cuenta_id uuid, p_pin text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[], 'club_cuentas', p_cuenta_id);
  IF COALESCE(p_pin, '') !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'El PIN debe tener 4 números'; END IF;
  UPDATE public.club_cuentas SET pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
         intentos_fallidos = 0, bloqueada_hasta = NULL
  WHERE id = p_cuenta_id;
  DELETE FROM public.club_tokens WHERE cuenta_id = p_cuenta_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_admin_resolver_mision(p_solicitud_id uuid, p_aprobar boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sol  public.club_misiones_solicitudes;
  v_user uuid := public.current_app_user_id();
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[], 'club_misiones_solicitudes', p_solicitud_id);
  SELECT * INTO v_sol FROM public.club_misiones_solicitudes WHERE id = p_solicitud_id FOR UPDATE;
  IF v_sol.estado <> 'pendiente' THEN RAISE EXCEPTION 'Esta misión ya fue revisada'; END IF;
  IF p_aprobar AND NOT EXISTS (SELECT 1 FROM public.club_cuentas WHERE cliente_id = v_sol.cliente_id AND validada) THEN
    RAISE EXCEPTION 'Primero valida la cuenta del cliente';
  END IF;

  UPDATE public.club_misiones_solicitudes SET
    estado = CASE WHEN p_aprobar THEN 'aprobada' ELSE 'rechazada' END,
    revisada_por = v_user, revisada_at = now()
  WHERE id = v_sol.id;

  IF p_aprobar THEN
    PERFORM public._club_sumar_puntos(v_sol.tenant_id, v_sol.cliente_id, v_sol.puntos, 'mision',
      CASE v_sol.mision WHEN 'instagram' THEN 'Nos sigues en Instagram' ELSE 'Historia en Instagram' END,
      v_sol.id::text, v_user);
  END IF;
  RETURN jsonb_build_object('ok', true, 'puntos', CASE WHEN p_aprobar THEN v_sol.puntos ELSE 0 END);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_admin_validar_canje(p_codigo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_user   uuid := public.current_app_user_id();
  v_canje  public.canjes;
  v_saldo  integer;
  v_nombre text;
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[]);
  SELECT * INTO v_canje FROM public.canjes
  WHERE tenant_id = v_tenant AND codigo = btrim(COALESCE(p_codigo, '')) AND estado = 'pendiente'
  FOR UPDATE;
  IF v_canje.id IS NULL THEN RAISE EXCEPTION 'Código no válido o ya usado'; END IF;
  IF v_canje.expira_at < now() THEN
    UPDATE public.canjes SET estado = 'vencido' WHERE id = v_canje.id;
    RAISE EXCEPTION 'El código venció. El cliente debe generar uno nuevo.';
  END IF;
  SELECT COALESCE(puntos_acumulados, 0), nombre INTO v_saldo, v_nombre
  FROM public.clientes WHERE id = v_canje.cliente_id FOR UPDATE;
  IF v_saldo < v_canje.puntos THEN
    UPDATE public.canjes SET estado = 'anulado' WHERE id = v_canje.id;
    RAISE EXCEPTION 'El cliente ya no tiene puntos suficientes';
  END IF;

  UPDATE public.canjes SET estado = 'usado', usado_at = now(), usado_por = v_user WHERE id = v_canje.id;
  PERFORM public._club_sumar_puntos(v_tenant, v_canje.cliente_id, -v_canje.puntos, 'canje',
    'Canje: ' || v_canje.recompensa, v_canje.id::text, v_user);

  RETURN jsonb_build_object('cliente', v_nombre, 'recompensa', v_canje.recompensa,
                            'puntos', v_canje.puntos, 'saldo', v_saldo - v_canje.puntos);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_admin_ajustar_puntos(p_cliente_id bigint, p_puntos integer, p_motivo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_saldo  integer;
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador']::text[]);
  IF COALESCE(p_puntos, 0) = 0 THEN RAISE EXCEPTION 'Indica los puntos a sumar o restar'; END IF;
  IF btrim(COALESCE(p_motivo, '')) = '' THEN RAISE EXCEPTION 'Escribe el motivo del ajuste'; END IF;
  SELECT COALESCE(puntos_acumulados, 0) INTO v_saldo FROM public.clientes
  WHERE id = p_cliente_id AND tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurso no disponible'; END IF;
  IF v_saldo + p_puntos < 0 THEN RAISE EXCEPTION 'El saldo no puede quedar negativo'; END IF;
  PERFORM public._club_sumar_puntos(v_tenant, p_cliente_id, p_puntos, 'ajuste', 'Ajuste: ' || btrim(p_motivo),
                                    NULL, public.current_app_user_id());
  RETURN jsonb_build_object('saldo', v_saldo + p_puntos);
END;
$$;

-- Reserva del Club con anticipo: aprobar (entra a la caja) o rechazar
CREATE OR REPLACE FUNCTION public.club_admin_confirmar_reserva(p_reserva_id uuid, p_aprobar boolean, p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res      public.reservas;
  v_venta_id uuid;
  v_user     uuid := public.current_app_user_id();
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[], 'reservas', p_reserva_id);
  SELECT * INTO v_res FROM public.reservas WHERE id = p_reserva_id FOR UPDATE;
  IF v_res.estado <> 'por_confirmar' THEN RAISE EXCEPTION 'Esta reserva no está por confirmar'; END IF;

  IF NOT p_aprobar THEN
    UPDATE public.reservas SET estado = 'cancelada', anticipo_estado = 'ninguno',
      motivo_cancelacion = COALESCE(NULLIF(btrim(COALESCE(p_motivo, '')), ''), 'Pago no confirmado'),
      updated_by = v_user, updated_at = now()
    WHERE id = v_res.id;
    RETURN jsonb_build_object('ok', true, 'estado', 'cancelada');
  END IF;

  -- El trigger de 015 asigna el turno y exige caja abierta
  INSERT INTO public.ventas (
    tenant_id, sala_id, usuario_id, cliente, estacion, fecha_inicio, fecha_cierre, metodo_pago, estado,
    subtotal_tiempo, subtotal_productos, descuento, total, notas, monto_transferencia
  ) VALUES (
    v_res.tenant_id, v_res.sala_id, v_user, v_res.cliente, v_res.estacion, now(), now(), 'transferencia', 'cerrada',
    0, 0, 0, v_res.anticipo,
    '[ANTICIPO_RESERVA] ' || to_char(v_res.fecha_hora, 'YYYY-MM-DD HH24:MI') || ' [CLUB] [RESERVA:' || v_res.id::text || ']'
      || COALESCE(' Ref: ' || v_res.anticipo_referencia, ''),
    v_res.anticipo
  ) RETURNING id INTO v_venta_id;

  UPDATE public.reservas SET estado = 'pendiente', anticipo_estado = 'retenido', anticipo_venta_id = v_venta_id,
    updated_by = v_user, updated_at = now()
  WHERE id = v_res.id;
  RETURN jsonb_build_object('ok', true, 'estado', 'pendiente', 'venta_id', v_venta_id);
END;
$$;

-- El cliente del Club llegó al local (cumple la llegada previa)
CREATE OR REPLACE FUNCTION public.club_admin_checkin_reserva(p_reserva_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[], 'reservas', p_reserva_id);
  UPDATE public.reservas SET checkin_at = now(), updated_by = public.current_app_user_id(), updated_at = now()
  WHERE id = p_reserva_id AND estado = 'pendiente' AND checkin_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'La reserva ya no está pendiente'; END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Comprobante (pesado): se pide aparte solo cuando el empleado lo abre
CREATE OR REPLACE FUNCTION public.club_admin_comprobante(p_reserva_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_img text;
BEGIN
  PERFORM public.rpc_require_context(ARRAY['administrador','supervisor','operador']::text[], 'reservas', p_reserva_id);
  SELECT comprobante INTO v_img FROM public.reservas WHERE id = p_reserva_id;
  RETURN v_img;
END;
$$;

-- ── 11. Permisos de ejecución ──────────────────────────────────────
DO $$
DECLARE
  f text;
BEGIN
  -- Internas: nadie las llama directamente
  FOREACH f IN ARRAY ARRAY[
    'public.puntos_sync_saldo()',
    'public._club_sumar_puntos(uuid,bigint,integer,text,text,text,uuid)',
    'public._reservas_expirar(uuid)',
    'public._club_config_por_slug(text)',
    'public._club_cuenta_por_token(text)',
    'public._club_nuevo_token(uuid,uuid)',
    'public._club_mision_auto(public.club_cuentas,text,uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;

  -- Públicas: página del Club (anon) — validan slug/token por dentro
  FOREACH f IN ARRAY ARRAY[
    'public.club_info(text)',
    'public.club_registro(text,text,text,text,date,boolean,boolean,text)',
    'public.club_login(text,text,text)',
    'public.club_logout(text)',
    'public.club_yo(text)',
    'public.club_actualizar_perfil(text,text,date)',
    'public.club_solicitar_mision(text,text,text)',
    'public.club_canjear(text,uuid)',
    'public.club_disponibilidad(text,timestamptz,timestamptz)',
    'public.club_reservar(text,uuid,text,timestamptz,boolean,text,text)',
    'public.club_cancelar_reserva(text,uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', f);
  END LOOP;

  -- Personal: validan rol y negocio por dentro
  FOREACH f IN ARRAY ARRAY[
    'public.club_admin_guardar_config(jsonb)',
    'public.club_admin_guardar_recompensa(uuid,text,text,integer,boolean,integer)',
    'public.club_admin_validar_cuenta(uuid)',
    'public.club_admin_cambiar_pin(uuid,text)',
    'public.club_admin_resolver_mision(uuid,boolean)',
    'public.club_admin_validar_canje(text)',
    'public.club_admin_ajustar_puntos(bigint,integer,text)',
    'public.club_admin_confirmar_reserva(uuid,boolean,text)',
    'public.club_admin_checkin_reserva(uuid)',
    'public.club_admin_comprobante(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- ── 12. Realtime (avisos al personal) ──────────────────────────────
DO $$
DECLARE
  v_table text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN RETURN; END IF;
  -- club_cuentas NO se publica (evita enviar columnas sensibles); el panel la consulta.
  FOREACH v_table IN ARRAY ARRAY['club_misiones_solicitudes','canjes'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = v_table) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;

COMMIT;
