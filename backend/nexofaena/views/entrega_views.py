import logging
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db.models import BooleanField, Case, Q, When
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime

from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.serializers import BooleanField as BooleanSerializerField

from nexofaena.models.entrega import EntregaEPP, DetalleEntregaEPP
from nexofaena.permissions import IsBodeguero
from nexofaena.serializers.entrega_serializer import EntregaEPPSerializer, DetalleEntregaEPPSerializer
from nexofaena.services.entrega_service import EntregaService
from nexofaena.views.mixins import LimiteListaMixin


logger = logging.getLogger("nexofaena")


class EntregaEPPViewSet(LimiteListaMixin, viewsets.ModelViewSet):
    serializer_class = EntregaEPPSerializer
    permission_classes = [IsAuthenticated]
    # Una entrega firmada es un respaldo: se crea y se consulta, pero no se
    # edita ni se borra por la API (tampoco devolvería el stock).
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        queryset = (
            EntregaEPP.objects
            .select_related("trabajador", "usuario", "bodega")
            .prefetch_related("detalles__inventario", "detalles__unidad_activo")
            .order_by("-fecha_entrega")
        )

        # ?mes=AAAA-MM: Reportes pide un mes a la vez en vez de todo el
        # historial (con meses de entregas eran varios MB por carga).
        mes = self.request.GET.get("mes", "")
        if len(mes) == 7 and mes[4] == "-" and mes[:4].isdigit() and mes[5:].isdigit():
            queryset = queryset.filter(fecha_entrega__year=int(mes[:4]), fecha_entrega__month=int(mes[5:]))

        # ?fecha=AAAA-MM-DD (día local) y ?trabajador=<id>
        fecha = parse_date(self.request.GET.get("fecha", "") or "")
        if fecha:
            queryset = queryset.filter(fecha_entrega__date=fecha)

        # ?desde= y ?hasta= (días locales, ambos incluidos)
        desde, hasta = (parse_date(self.request.GET.get(k, "") or "") for k in ("desde", "hasta"))
        if desde:
            queryset = queryset.filter(fecha_entrega__date__gte=desde)
        if hasta:
            queryset = queryset.filter(fecha_entrega__date__lte=hasta)

        if self._sin_firma():
            # Las firmas pesan: un mes de entregas con ellas son varios MB.
            queryset = queryset.defer("firma_base64").annotate(
                firmada=Case(When(Q(firma_base64__isnull=True) | Q(firma_base64=""), then=False), default=True, output_field=BooleanField()),
            )

        trabajador = self.request.GET.get("trabajador", "")
        if trabajador.isdigit():
            queryset = queryset.filter(trabajador_id=trabajador)

        return queryset

    def _sin_firma(self):
        return self.action == "list" and self.request.GET.get("sin_firma") == "1"

    def get_serializer(self, *args, **kwargs):
        serializer = super().get_serializer(*args, **kwargs)
        if self._sin_firma():
            campos = serializer.child.fields
            campos.pop("firma_base64")
            campos.pop("huella")  # se calcula con la firma
            campos["firmada"] = BooleanSerializerField(read_only=True)
        return serializer

    @staticmethod
    def _geolocalizacion(data):
        """Coordenadas del dispositivo, o nada si vienen incompletas o corruptas
        (el GPS es evidencia extra: nunca impide registrar la entrega)."""
        try:
            latitud, longitud = float(data["latitud"]), float(data["longitud"])
            if not (-90 <= latitud <= 90 and -180 <= longitud <= 180):
                return None
            precision = data.get("precision_metros")
            return {
                "latitud": Decimal(f"{latitud:.7f}"),
                "longitud": Decimal(f"{longitud:.7f}"),
                "precision_metros": float(precision) if precision is not None else None,
                "geolocalizacion_capturada_en": parse_datetime(str(data.get("geolocalizacion_capturada_en") or "")),
            }
        except (KeyError, TypeError, ValueError):
            return None

    def create(self, request, *args, **kwargs):
        data = request.data
        clave = str(data.get("clave_cliente") or "")[:40]

        # Reenvío de una entrega que ya había llegado (se perdió la respuesta).
        repetida = self.get_queryset().filter(clave_cliente=clave, usuario=request.user).first() if clave else None
        if repetida:
            return Response({"success": True, "message": "La entrega ya estaba registrada.", "data": self.get_serializer(repetida).data})

        try:
            entrega = EntregaService.crear_entrega(
                trabajador_id=data.get("trabajador"),
                usuario_id=request.user.id,
                bodega_id=data.get("bodega"),
                firma_base64=data.get("firma_base64"),
                observacion=data.get("observacion", ""),
                estado=data.get("estado", "COMPLETADA"),
                canal=data.get("canal", "BODEGA"),
                detalles=data.get("detalles", []),
                fecha_sin_conexion=data.get("fecha_sin_conexion"),
                clave_cliente=clave,
                geolocalizacion=self._geolocalizacion(data),
            )
        except ValidationError as e:
            logger.warning(
                "Entrega rechazada | usuario=%s | trabajador=%s | error=%s",
                request.user.username,
                data.get("trabajador"),
                e.messages,
            )

            return Response(
                {"detail": " ".join(e.messages)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        logger.info(
            "Entrega creada | entrega_id=%s | usuario=%s",
            entrega.id,
            request.user.username,
        )

        serializer = self.get_serializer(entrega)

        return Response(
            {
                "success": True,
                "message": "Entrega registrada correctamente.",
                "data": serializer.data,
            },
            status=status.HTTP_201_CREATED,
        )


class DetalleEntregaEPPViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Expone los ítems entregados para el Módulo de Devoluciones
    (activos diarios como radios de comunicación).
    """

    serializer_class = DetalleEntregaEPPSerializer
    permission_classes = [IsBodeguero]

    def get_queryset(self):
        queryset = (
            DetalleEntregaEPP.objects
            .select_related("inventario", "entrega", "entrega__trabajador", "entrega__bodega", "unidad_activo")
            .filter(unidad_activo__isnull=False)
        )

        bodega = self.request.GET.get("bodega")
        pendientes = self.request.GET.get("pendientes")
        trabajador = self.request.GET.get("trabajador")

        if bodega:
            queryset = queryset.filter(entrega__bodega_id=bodega)

        if trabajador:
            # Usado por el kiosco de autoservicio: apenas reconoce a alguien,
            # le muestra sus propios equipos devolutivos pendientes (ej.
            # radios) para que pueda devolverlos ahí mismo, sin bodeguero.
            queryset = queryset.filter(entrega__trabajador_id=trabajador)

        if self.request.GET.get("devueltas") == "hoy":
            return queryset.filter(devuelto=True, fecha_devolucion__date=timezone.localdate()).order_by("-fecha_devolucion")

        if pendientes is not None:
            es_pendiente = pendientes.lower() in ["true", "1", "si", "sí"]
            queryset = queryset.filter(devuelto=not es_pendiente)

            if not es_pendiente:
                return queryset.order_by("-fecha_devolucion")

        return queryset.order_by("-entrega__fecha_entrega")

    @action(detail=True, methods=["post"])
    def devolver(self, request, pk=None):
        estado = request.data.get("estado_devolucion", "OPERATIVA")
        if estado in ("DAÑADA", "PERDIDA") and not str(request.data.get("observacion", "")).strip():
            return Response({"detail": "Escribe qué pasó con el equipo."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            detalle = EntregaService.registrar_devolucion(
                detalle_id=pk,
                usuario_id=request.user.id,
                observacion=request.data.get("observacion", ""),
                estado_devolucion=estado,
            )
        except ValidationError as e:
            return Response(
                {"detail": " ".join(e.messages)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        logger.info(
            "Devolución registrada | detalle_id=%s | usuario=%s",
            detalle.id,
            request.user.username,
        )

        serializer = self.get_serializer(detalle)

        return Response(
            {
                "success": True,
                "message": "Devolución registrada correctamente.",
                "data": serializer.data,
            },
            status=status.HTTP_200_OK,
        )
