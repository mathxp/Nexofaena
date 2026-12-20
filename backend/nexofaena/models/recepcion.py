from django.db import models
from django.utils import timezone

from .bodega import Bodega
from .inventario import Inventario
from .usuario import Usuario


class RecepcionMercaderia(models.Model):
    """Ingreso de mercadería contra una guía de despacho, con la foto de la
    guía como respaldo."""

    bodega = models.ForeignKey(Bodega, on_delete=models.PROTECT, related_name="recepciones")
    usuario = models.ForeignKey(Usuario, on_delete=models.PROTECT, related_name="recepciones")
    numero_guia = models.CharField(max_length=40, verbose_name="N° de guía de despacho")
    proveedor = models.CharField(max_length=120, verbose_name="Proveedor")
    foto_guia = models.TextField(blank=True, default="", verbose_name="Foto de la guía (data URI)")
    fecha = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        db_table = "recepcion_mercaderia"
        ordering = ["-fecha"]

    def __str__(self):
        return f"Guía {self.numero_guia} · {self.proveedor}"


class DetalleRecepcion(models.Model):
    recepcion = models.ForeignKey(RecepcionMercaderia, on_delete=models.CASCADE, related_name="detalles")
    inventario = models.ForeignKey(Inventario, on_delete=models.PROTECT)
    cantidad_guia = models.DecimalField(max_digits=12, decimal_places=0)
    cantidad_recibida = models.DecimalField(max_digits=12, decimal_places=0)

    class Meta:
        db_table = "detalle_recepcion"
