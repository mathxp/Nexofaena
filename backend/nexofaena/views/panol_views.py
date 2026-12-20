import hmac

from django.core.exceptions import ValidationError
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from nexofaena.models.entrega import EntregaEPP
from nexofaena.models.recepcion import DetalleRecepcion, RecepcionMercaderia
from nexofaena.models.trabajador import Trabajador
from nexofaena.permissions import IsBodeguero
from nexofaena.serializers.trabajador_serializer import TrabajadorSerializer
from nexofaena.services.asistente_service import AsistenteService
from nexofaena.services.dashboard_service import DashboardService
from nexofaena.services.importacion_service import ImportacionService
from nexofaena.services.panol_service import ConteoService, FichaService, InicioService, RecepcionService
from nexofaena.services.reporte_service import ReporteService


def _error(e):
    return Response({"detail": " ".join(e.messages)}, status=status.HTTP_400_BAD_REQUEST)


class InicioView(APIView):
    """Hoy en el pañol."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(InicioService.resumen())


class AnalisisView(APIView):
    """Lo que calculan los modelos, para Inicio. Aparte del resumen porque el
    primer cálculo del día puede tardar unos segundos. Sin dinero ni personas:
    lo ve también el bodeguero."""

    permission_classes = [IsBodeguero]

    def get(self, request):
        datos = DashboardService.obtener_dashboard()
        return Response({
            "semanal": datos.get("prediccion_consumo"),
            "por_producto": [
                {"id": p["inventario_id"], "nombre": p["producto_nombre"], "mes": p["proyeccion_mes"]}
                for p in datos.get("prediccion_consumo_producto", [])[:5]
            ],
            "comprar": datos.get("recomendaciones_reposicion", []),
            "duracion": [
                d for d in datos.get("duracion_stock", [])
                if d["dias_restantes"] is not None and "reserva" not in d["bodega_nombre"].lower()
            ][:6],
        })


class AsistenteView(APIView):
    permission_classes = [IsBodeguero]

    def post(self, request):
        return Response(AsistenteService.responder(request.data.get("pregunta")))


class ImportarView(APIView):
    """POST {filas, bodega?, confirmar}: sin confirmar solo revisa."""

    permission_classes = [IsBodeguero]
    ROLES = {"trabajadores": ("Administrador",), "productos": ("Administrador", "Bodeguero", "Encargado de Bodega")}

    def post(self, request, tipo):
        if request.user.rol.nombre not in self.ROLES[tipo]:
            return Response({"detail": "Tu cuenta no puede cargar estos datos."}, status=status.HTTP_403_FORBIDDEN)
        try:
            resultado = ImportacionService.importar(
                tipo, request.data.get("filas"), usuario=request.user, bodega_id=request.data.get("bodega"),
                confirmar=request.data.get("confirmar") is True,
            )
        except ValidationError as e:
            return _error(e)
        return Response(resultado)


class FichaTrabajadorView(APIView):
    permission_classes = [IsBodeguero]

    def get(self, request, pk):
        trabajador = get_object_or_404(Trabajador, pk=pk)
        return Response({"trabajador": TrabajadorSerializer(trabajador).data, **FichaService.de(trabajador)})


class DetalleRecepcionSerializer(serializers.ModelSerializer):
    producto = serializers.CharField(source="inventario.nombre", read_only=True)

    class Meta:
        model = DetalleRecepcion
        fields = ["id", "inventario", "producto", "cantidad_guia", "cantidad_recibida"]


class RecepcionSerializer(serializers.ModelSerializer):
    detalles = DetalleRecepcionSerializer(many=True, read_only=True)
    usuario_nombre = serializers.CharField(source="usuario.username", read_only=True)
    bodega_nombre = serializers.CharField(source="bodega.nombre", read_only=True)

    class Meta:
        model = RecepcionMercaderia
        fields = ["id", "bodega_nombre", "usuario_nombre", "numero_guia", "proveedor", "fecha", "detalles", "foto_guia"]


class RecepcionesView(APIView):
    permission_classes = [IsBodeguero]

    def get(self, request):
        recientes = RecepcionMercaderia.objects.select_related("bodega", "usuario").prefetch_related("detalles__inventario").defer("foto_guia")[:10]
        datos = RecepcionSerializer(recientes, many=True, context={"sin_foto": True})
        datos.child.fields.pop("foto_guia")  # pesa: solo en el detalle
        return Response(datos.data)

    def post(self, request):
        try:
            recepcion, faltantes = RecepcionService.registrar(
                bodega_id=request.data.get("bodega"), usuario=request.user,
                numero_guia=request.data.get("numero_guia"), proveedor=request.data.get("proveedor"),
                foto_guia=request.data.get("foto_guia"), detalles=request.data.get("detalles"),
            )
        except ValidationError as e:
            return _error(e)
        return Response({"id": recepcion.id, "faltantes": faltantes}, status=status.HTTP_201_CREATED)


class RecepcionDetalleView(APIView):
    permission_classes = [IsBodeguero]

    def get(self, request, pk):
        return Response(RecepcionSerializer(get_object_or_404(RecepcionMercaderia, pk=pk)).data)


class ConteoDelDiaView(APIView):
    permission_classes = [IsBodeguero]

    def get(self, request):
        bodega = request.GET.get("bodega", "")
        if not bodega.isdigit():
            return Response({"detail": "Elige la bodega."}, status=status.HTTP_400_BAD_REQUEST)
        return Response(ConteoService.del_dia(int(bodega)))

    def post(self, request):
        try:
            ConteoService.registrar(
                bodega_id=request.data.get("bodega"), inventario_id=request.data.get("inventario"),
                cantidad=request.data.get("cantidad"), usuario=request.user,
            )
        except ValidationError as e:
            return _error(e)
        # Sin la diferencia: quien cuenta no debe saberla todavía.
        return Response({"success": True}, status=status.HTTP_201_CREATED)


class VerificarComprobanteView(APIView):
    """Público: confirma que un comprobante impreso es auténtico. Solo
    responde a quien tiene la huella (va en el QR del documento), y con el RUT
    enmascarado."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, pk, huella):
        entrega = (
            EntregaEPP.objects.select_related("trabajador", "bodega").prefetch_related("detalles__inventario", "detalles__unidad_activo")
            .filter(pk=pk).first()
        )
        if entrega is None or not hmac.compare_digest(entrega.huella, huella.lower()):
            return Response({"detail": "No corresponde a ningún registro."}, status=status.HTTP_404_NOT_FOUND)
        return Response({
            "id": entrega.id,
            "trabajador": f"{entrega.trabajador.nombres} {entrega.trabajador.apellido_paterno}",
            "rut": ReporteService.mascarar_rut(entrega.trabajador.rut),
            "fecha": entrega.fecha_entrega,
            "bodega": entrega.bodega.nombre,
            "estado": entrega.estado,
            "firmada": bool(entrega.firma_base64),
            "detalles": [
                {"producto": d.inventario.nombre, "codigo": d.unidad_activo.codigo if d.unidad_activo else d.inventario.codigo, "cantidad": int(d.cantidad)}
                for d in entrega.detalles.all()
            ],
        })
