import hashlib
from datetime import UTC, timedelta
from decimal import Decimal

from django.conf import settings
from django.db import models
from django.utils import timezone

from .trabajador import Trabajador
from .usuario import Usuario
from .bodega import Bodega
from .inventario import Inventario  # Importamos Inventario en lugar de EPP directo
from .unidad_activo import UnidadActivo


def ahora():
    """Envoltorio para que los tests puedan simular la fecha."""
    return timezone.now()

class EntregaEPP(models.Model):
    id = models.BigAutoField(primary_key=True)
    """
    Representa la cabecera de una entrega. 
    Ahora incluye la Bodega para soportar múltiples puntos de despacho.
    """
    ESTADOS_ENTREGA = (
        ('PENDIENTE', 'Pendiente'),
        ('COMPLETADA', 'Completada'),
        ('ANULADA', 'Anulada'),
    )

    trabajador = models.ForeignKey(Trabajador, on_delete=models.PROTECT, related_name="entregas_epp", verbose_name="Trabajador")
    usuario = models.ForeignKey(Usuario, on_delete=models.PROTECT, related_name="entregas_registradas", verbose_name="Bodeguero/Supervisor")
    bodega = models.ForeignKey(Bodega, on_delete=models.PROTECT, related_name="entregas", verbose_name="Bodega de Origen")
    
    # default y no auto_now_add: una entrega hecha sin señal conserva la hora
    # en que se firmó, no la hora en que volvió internet.
    fecha_entrega = models.DateTimeField(default=ahora, verbose_name="Fecha de Entrega")
    sincronizada_en = models.DateTimeField(
        blank=True, null=True, verbose_name="Sincronizada en",
        help_text="Solo entregas registradas sin señal: cuándo llegaron al servidor.",
    )
    # Identificador que crea el dispositivo: si la respuesta se pierde y la
    # entrega se reenvía, no se registra dos veces.
    clave_cliente = models.CharField(max_length=40, unique=True, blank=True, null=True, editable=False)
    observacion = models.TextField(blank=True, null=True, verbose_name="Observaciones")
    firma_base64 = models.TextField(blank=True, null=True, verbose_name="Firma Digital")
    estado = models.CharField(max_length=20, choices=ESTADOS_ENTREGA, default='PENDIENTE', verbose_name="Estado")

    # Quién originó la entrega: un bodeguero registrándola a mano, o el
    # trabajador sirviéndose solo en el kiosco. Antes de este campo no había
    # forma de distinguirlas (ambas pasan por el mismo EntregaService con la
    # cuenta de staff logueada en el kiosco), y es justo la métrica que
    # importa para medir si el kiosco redujo la carga del pañol.
    CANALES_ENTREGA = (
        ('BODEGA', 'Bodeguero (registro manual)'),
        ('KIOSCO', 'Kiosco (autoservicio)'),
    )
    canal = models.CharField(
        max_length=10, choices=CANALES_ENTREGA, default='BODEGA', verbose_name="Canal",
    )

    # Geolocalización inmutable de auditoría (SERNAC/SERNATUR/MINSAL/Mandante):
    # coordenadas capturadas en el dispositivo al momento del acto de entrega,
    # no al momento de sincronizar. Por eso van junto con
    # geolocalizacion_capturada_en, que puede ser muy anterior a fecha_entrega
    # cuando la entrega se registró offline y se sincronizó más tarde.
    latitud = models.DecimalField(
        max_digits=10, decimal_places=7, blank=True, null=True, verbose_name="Latitud"
    )
    longitud = models.DecimalField(
        max_digits=10, decimal_places=7, blank=True, null=True, verbose_name="Longitud"
    )
    precision_metros = models.FloatField(
        blank=True, null=True, verbose_name="Precisión GPS (m)",
        help_text="Radio de incertidumbre reportado por el dispositivo (GPSPosition.coords.accuracy).",
    )
    geolocalizacion_capturada_en = models.DateTimeField(
        blank=True, null=True, verbose_name="Geolocalización capturada en",
        help_text="Momento real de la captura GPS en el dispositivo (distinto de fecha_entrega si la entrega se sincronizó después, en modo offline).",
    )

    # Radiografía de consumo por turno (reporte EPP por trabajador/turno):
    # se deriva solo de la hora de entrega, no exige capturar nada nuevo.
    TURNOS = (
        ('dia', 'Día'),
        ('noche', 'Noche'),
    )
    turno = models.CharField(
        max_length=10, choices=TURNOS, blank=True, editable=False,
        verbose_name="Turno",
        help_text="Calculado automáticamente desde la hora de entrega (umbral configurable en settings).",
    )

    class Meta:
        db_table = "entrega_epp"
        verbose_name = "Entrega EPP"
        verbose_name_plural = "Entregas EPP"
        indexes = [
            models.Index(fields=['fecha_entrega', 'estado']),
            models.Index(fields=['turno']),
        ]

    def __str__(self):
        return f"Entrega #{self.id} - {self.trabajador.rut} ({self.bodega.nombre})"

    @staticmethod
    def calcular_turno(momento):
        """Deriva 'dia'/'noche' desde la hora local de entrega, según el
        umbral configurable en settings (TURNO_HORA_INICIO_DIA/_NOCHE)."""
        hora = timezone.localtime(momento).hour if timezone.is_aware(momento) else momento.hour
        hora_inicio_dia = getattr(settings, "TURNO_HORA_INICIO_DIA", 8)
        hora_inicio_noche = getattr(settings, "TURNO_HORA_INICIO_NOCHE", 20)

        if hora_inicio_dia <= hora < hora_inicio_noche:
            return 'dia'
        return 'noche'

    @staticmethod
    def fin_de_turno(momento):
        """Próximo cambio de turno: plazo por defecto para devolver un préstamo."""
        local = timezone.localtime(momento)
        inicio_dia = getattr(settings, "TURNO_HORA_INICIO_DIA", 8)
        inicio_noche = getattr(settings, "TURNO_HORA_INICIO_NOCHE", 20)
        if local.hour < inicio_dia:
            return local.replace(hour=inicio_dia, minute=0, second=0, microsecond=0)
        if local.hour < inicio_noche:
            return local.replace(hour=inicio_noche, minute=0, second=0, microsecond=0)
        return (local + timedelta(days=1)).replace(hour=inicio_dia, minute=0, second=0, microsecond=0)

    @property
    def huella(self):
        """SHA-256 de lo que se firmó. Va impresa en el comprobante: si algún
        dato cambiara después, la huella dejaría de calzar. No incluye la
        devolución, que es posterior a la firma."""
        items = sorted(
            f"{d.id}:{d.inventario_id}:{int(d.cantidad)}:{d.unidad_activo_id or ''}" for d in self.detalles.all()
        )
        partes = [
            self.id, self.trabajador_id, self.usuario_id, self.bodega_id,
            self.fecha_entrega.astimezone(UTC).isoformat(), ",".join(items), self.firma_base64 or "",
        ]
        return hashlib.sha256("|".join(map(str, partes)).encode()).hexdigest()

    def save(self, *args, **kwargs):
        if not self.turno:
            self.turno = self.calcular_turno(self.fecha_entrega or timezone.now())

        super().save(*args, **kwargs)


class DetalleEntregaEPP(models.Model):
    id = models.BigAutoField(primary_key=True)
    """
    Detalle de los productos entregados.
    Vinculado directamente a 'Inventario' para afectar el stock de la bodega correcta.
    """
    entrega = models.ForeignKey(EntregaEPP, on_delete=models.CASCADE, related_name="detalles")
    inventario = models.ForeignKey(Inventario, on_delete=models.PROTECT, verbose_name="Producto en Inventario")
    
    cantidad = models.DecimalField(max_digits=12, decimal_places=0, verbose_name="Cantidad Entregada")
    talla = models.CharField(max_length=20, blank=True, null=True, verbose_name="Talla")
    observacion = models.TextField(blank=True, null=True, verbose_name="Observaciones del Ítem")

    # Precio congelado al momento de la entrega (independiente de cambios futuros
    # en Inventario.precio_unitario), para un seguimiento fiel del dinero entregado.
    precio_unitario = models.DecimalField(
        max_digits=12, decimal_places=0, default=Decimal('0'),
        verbose_name="Precio Unitario al Entregar (CLP)",
    )

    # Regla Minera Teck: caducidad de EPP críticos (cascos, zapatos, etc.)
    fecha_vencimiento_vida_util = models.DateField(
        blank=True, null=True,
        verbose_name="Vencimiento vida útil",
        help_text="Calculado automáticamente al entregar según la vida útil del producto."
    )

    # Módulo de Devoluciones: activos diarios (radios, etc.)
    ESTADOS_DEVOLUCION = (
        ('OPERATIVA', 'Operativa'),
        ('DAÑADA', 'Dañada'),
        ('PERDIDA', 'Perdida'),
    )

    devuelto = models.BooleanField(default=False, verbose_name="¿Devuelto?")
    fecha_devolucion = models.DateTimeField(blank=True, null=True, verbose_name="Fecha de Devolución")
    estado_devolucion = models.CharField(
        max_length=20,
        choices=ESTADOS_DEVOLUCION,
        blank=True, null=True,
        verbose_name="Estado al Devolver",
        help_text="Condición reportada por el pañolero al recibir de vuelta el activo devolutivo.",
    )

    devolver_antes_de = models.DateTimeField(
        blank=True, null=True, verbose_name="Devolver antes de",
        help_text="Solo préstamos. Por defecto, el fin del turno en que se entregó.",
    )
    motivo_devolucion = models.TextField(
        blank=True, default="", verbose_name="Motivo", help_text="Qué pasó, si volvió dañada o se perdió.",
    )

    # Trazabilidad individual: qué unidad física específica se entregó
    # (obligatorio para productos devolutivos, ej. RADIO-S001).
    unidad_activo = models.ForeignKey(
        UnidadActivo,
        on_delete=models.PROTECT,
        null=True, blank=True,
        related_name="entregas_detalle",
        verbose_name="Unidad Entregada",
    )

    class Meta:
        db_table = "detalle_entrega_epp"
        verbose_name = "Detalle Entrega EPP"
        verbose_name_plural = "Detalles Entrega EPP"

    def __str__(self):
        return f"{self.cantidad} x {self.inventario.nombre}"

    @property
    def subtotal(self):
        """Valor en dinero de este ítem entregado (cantidad x precio congelado)."""
        return self.cantidad * self.precio_unitario