from django.conf import settings
from django.db import models

from .inventario import Inventario
from .bodega import Bodega
from .entrega import DetalleEntregaEPP


class TipoAlerta(models.TextChoices):
    STOCK_BAJO = "STOCK_BAJO", "Stock Bajo"
    STOCK_CRITICO = "STOCK_CRITICO", "Stock Crítico"
    VENCIMIENTO = "VENCIMIENTO", "Vencimiento"
    ANOMALIA_CONSUMO = "ANOMALIA_CONSUMO", "Anomalía de Consumo"
    MANTENIMIENTO = "MANTENIMIENTO", "Mantenimiento"
    CIERRE_TURNO = "CIERRE_TURNO", "Cierre de Turno"
    SISTEMA = "SISTEMA", "Sistema"
    INTENTO_SUPLANTACION = "INTENTO_SUPLANTACION", "Intento de Suplantación"
    ENROLAMIENTO_ROSTRO = "ENROLAMIENTO_ROSTRO", "Registro de Rostro"
    CERTIFICACION = "CERTIFICACION", "Vencimiento de Certificación"


# Alertas que solo existen con el Plan Facial.
TIPOS_ALERTA_FACIAL = (TipoAlerta.INTENTO_SUPLANTACION, TipoAlerta.ENROLAMIENTO_ROSTRO)


class AlertaQuerySet(models.QuerySet):
    def visibles(self):
        """Las que corresponden al plan contratado: sin el Plan Facial no se
        muestran sus alertas antiguas (siguen guardadas en la base)."""
        if settings.PLAN_FACIAL:
            return self
        return self.exclude(tipo_alerta__in=TIPOS_ALERTA_FACIAL)


class Alerta(models.Model):
    objects = AlertaQuerySet.as_manager()

    inventario = models.ForeignKey(
        Inventario,
        on_delete=models.CASCADE,
        related_name="alertas",
        null=True,
        blank=True,
        verbose_name="Producto"
    )

    detalle_entrega = models.ForeignKey(
        DetalleEntregaEPP,
        on_delete=models.CASCADE,
        related_name="alertas",
        null=True,
        blank=True,
        verbose_name="Entrega Asociada",
        help_text="Vincula la alerta de vencimiento con la entrega específica que la originó."
    )

    certificacion = models.ForeignKey(
        "nexofaena.CertificacionTrabajador",
        on_delete=models.CASCADE,
        related_name="alertas",
        null=True,
        blank=True,
        verbose_name="Certificación",
    )

    bodega = models.ForeignKey(
        Bodega,
        on_delete=models.CASCADE,
        related_name="alertas",
        null=True,
        blank=True,
        verbose_name="Bodega"
    )

    tipo_alerta = models.CharField(
        max_length=30,
        choices=TipoAlerta.choices,
        default=TipoAlerta.SISTEMA,
        db_index=True,
        verbose_name="Tipo de alerta"
    )

    mensaje = models.TextField(
        verbose_name="Mensaje"
    )

    leida = models.BooleanField(
        default=False,
        db_index=True,
        verbose_name="Leída"
    )

    fecha_alerta = models.DateTimeField(
        auto_now_add=True,
        db_index=True,
        verbose_name="Fecha"
    )

    class Meta:
        db_table = "alerta"
        ordering = ["-fecha_alerta"]
        verbose_name = "Alerta"
        verbose_name_plural = "Alertas"

    def __str__(self):
        nombre_producto = (
            self.inventario.nombre
            if self.inventario
            else "Sistema"
        )

        return f"{self.tipo_alerta} - {nombre_producto}"