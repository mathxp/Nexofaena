from django.db import models
from django.utils import timezone

from .trabajador import Trabajador

# Con cuántos días de anticipación se avisa que una certificación vence.
DIAS_AVISO_VENCIMIENTO = 30


class CertificacionTrabajador(models.Model):
    """Certificación o habilitación de un trabajador con fecha de vencimiento
    (trabajo en altura, inducción de faena, licencia interna, primeros
    auxilios, rigger...). Sirve para saber quién está habilitado y avisar
    antes de que una venza."""

    VIGENTE = "VIGENTE"
    POR_VENCER = "POR_VENCER"
    VENCIDA = "VENCIDA"

    trabajador = models.ForeignKey(
        Trabajador, on_delete=models.CASCADE, related_name="certificaciones", verbose_name="Trabajador",
    )
    nombre = models.CharField(max_length=120, verbose_name="Certificación")
    entidad_emisora = models.CharField(max_length=120, blank=True, default="", verbose_name="Entidad emisora")
    codigo = models.CharField(max_length=60, blank=True, default="", verbose_name="N° o código del certificado")
    fecha_emision = models.DateField(null=True, blank=True, verbose_name="Fecha de emisión")
    fecha_vencimiento = models.DateField(db_index=True, verbose_name="Fecha de vencimiento")
    observacion = models.TextField(blank=True, default="", verbose_name="Observación")
    fecha_creacion = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "certificacion_trabajador"
        ordering = ["fecha_vencimiento"]
        verbose_name = "Certificación de trabajador"
        verbose_name_plural = "Certificaciones de trabajadores"

    def __str__(self):
        return f"{self.nombre} · {self.trabajador} (vence {self.fecha_vencimiento})"

    @property
    def dias_para_vencer(self):
        """Negativo si ya venció."""
        return (self.fecha_vencimiento - timezone.localdate()).days

    @property
    def estado(self):
        dias = self.dias_para_vencer
        if dias < 0:
            return self.VENCIDA
        if dias <= DIAS_AVISO_VENCIMIENTO:
            return self.POR_VENCER
        return self.VIGENTE
