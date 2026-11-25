"""Alertas de vencimiento de certificaciones de trabajadores.

En producción (Render, plan gratis) no hay tareas programadas, así que el
chequeo no depende de un cron: se ejecuta al registrar o editar una
certificación y, como máximo una vez al día, en la primera visita al
sistema (ver verificar_una_vez_al_dia). También existe el comando
verificar_vencimientos para correrlo a mano.
"""
import logging
from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from nexofaena.models.alerta import Alerta, TipoAlerta
from nexofaena.models.certificacion import DIAS_AVISO_VENCIMIENTO, CertificacionTrabajador

logger = logging.getLogger("nexofaena")

PREFIJO_VENCIDA = "Certificación vencida"
PREFIJO_POR_VENCER = "Certificación por vencer"


def _fecha(fecha):
    return fecha.strftime("%d-%m-%Y")


class CertificacionService:
    @staticmethod
    def verificar(certificacion):
        """Crea la alerta que corresponda (una por etapa: "por vencer" y
        "vencida"). No repite una alerta ya creada para la misma etapa, y si
        la certificación se renueva cierra las alertas que quedaron abiertas."""
        estado = certificacion.estado
        abiertas = Alerta.objects.filter(certificacion=certificacion, leida=False)

        if estado == CertificacionTrabajador.VIGENTE:
            abiertas.update(leida=True)  # renovada: ya no hay nada que atender
            return None

        prefijo = PREFIJO_VENCIDA if estado == CertificacionTrabajador.VENCIDA else PREFIJO_POR_VENCER
        if Alerta.objects.filter(certificacion=certificacion, mensaje__startswith=prefijo).exists():
            return None

        # Pasó de "por vencer" a "vencida": la alerta anterior queda superada.
        abiertas.update(leida=True)

        trabajador = certificacion.trabajador
        nombre = f"{trabajador.nombres} {trabajador.apellido_paterno}".strip()
        dias = certificacion.dias_para_vencer
        if estado == CertificacionTrabajador.VENCIDA:
            detalle = f"venció el {_fecha(certificacion.fecha_vencimiento)} (hace {abs(dias)} día(s))"
        else:
            detalle = f"vence el {_fecha(certificacion.fecha_vencimiento)} (en {dias} día(s))"

        alerta = Alerta.objects.create(
            certificacion=certificacion,
            tipo_alerta=TipoAlerta.CERTIFICACION,
            mensaje=(
                f"{prefijo}: {certificacion.nombre} de {nombre} ({trabajador.cargo or 'sin cargo'}) {detalle}. "
                "Coordina la renovación antes de asignarle tareas que la requieran."
            ),
        )
        logger.info("Alerta de certificación | certificacion_id=%s | estado=%s", certificacion.id, estado)
        return alerta

    @staticmethod
    def verificar_todas():
        """Revisa las certificaciones de trabajadores activos que vencen
        dentro del período de aviso o ya vencieron. Devuelve cuántas alertas creó."""
        limite = timezone.localdate() + timedelta(days=DIAS_AVISO_VENCIMIENTO)
        pendientes = (
            CertificacionTrabajador.objects
            .filter(trabajador__activo=True, fecha_vencimiento__lte=limite)
            .select_related("trabajador")
        )
        return sum(1 for c in pendientes if CertificacionService.verificar(c))

    @staticmethod
    def verificar_una_vez_al_dia():
        """Revisión diaria sin cron: la primera llamada del día la ejecuta; las
        siguientes no hacen nada (candado en caché por fecha)."""
        clave = f"nexofaena:certificaciones:verificadas:{timezone.localdate().isoformat()}"
        if not cache.add(clave, True, 60 * 60 * 26):
            return 0
        try:
            return CertificacionService.verificar_todas()
        except Exception:  # nunca debe romper la página que la disparó
            cache.delete(clave)
            logger.exception("Falló la revisión diaria de certificaciones")
            return 0
