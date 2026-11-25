from datetime import timedelta

from django.utils import timezone
from rest_framework import viewsets

from nexofaena.models.certificacion import DIAS_AVISO_VENCIMIENTO, CertificacionTrabajador
from nexofaena.permissions import IsSupervisor
from nexofaena.serializers.certificacion_serializer import CertificacionTrabajadorSerializer
from nexofaena.services.certificacion_service import CertificacionService


class CertificacionTrabajadorViewSet(viewsets.ModelViewSet):
    """Certificaciones de los trabajadores. Las gestionan Administrador y
    Supervisor (prevención de riesgos).

    Filtros: ?trabajador=<id>  ?estado=VENCIDA|POR_VENCER|VIGENTE
    """

    serializer_class = CertificacionTrabajadorSerializer
    permission_classes = [IsSupervisor]

    def get_queryset(self):
        queryset = CertificacionTrabajador.objects.select_related("trabajador").filter(trabajador__activo=True)

        trabajador = self.request.query_params.get("trabajador")
        if trabajador:
            queryset = queryset.filter(trabajador_id=trabajador)

        hoy = timezone.localdate()
        aviso = hoy + timedelta(days=DIAS_AVISO_VENCIMIENTO)
        estado = self.request.query_params.get("estado")
        if estado == CertificacionTrabajador.VENCIDA:
            queryset = queryset.filter(fecha_vencimiento__lt=hoy)
        elif estado == CertificacionTrabajador.POR_VENCER:
            queryset = queryset.filter(fecha_vencimiento__gte=hoy, fecha_vencimiento__lte=aviso)
        elif estado == CertificacionTrabajador.VIGENTE:
            queryset = queryset.filter(fecha_vencimiento__gt=aviso)

        return queryset.order_by("fecha_vencimiento", "id")

    def list(self, request, *args, **kwargs):
        CertificacionService.verificar_una_vez_al_dia()
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        CertificacionService.verificar(serializer.save())

    def perform_update(self, serializer):
        CertificacionService.verificar(serializer.save())
