from django.urls import path, include
from rest_framework.routers import DefaultRouter

from .views.auth_views import RolViewSet, UsuarioViewSet, RegistroConInvitacionView
from .views.bodega_views import BodegaViewSet
from .views.trabajador_views import TrabajadorViewSet
from .views.inventario_views import InventarioViewSet
from .views.dashboard_views import AlertaViewSet, DashboardOperativoView, DashboardResumenView, DuracionStockView, MLAnalyticsView, MLBusquedaView
from .views.movimiento_views import MovimientoInventarioViewSet
from .views.entrega_views import EntregaEPPViewSet, DetalleEntregaEPPViewSet
from .views.unidad_activo_views import UnidadActivoViewSet
from .views.auth_views import MeView
from .views.password_views import PasswordResetRequestView, PasswordResetConfirmView
from .views.auditoria_views import AuditoriaInventarioViewSet
from .views.reporte_views import ReporteEppPorTurnoView, ReportePrestamosPendientesView
from .views.telegram_views import TelegramEstadoVinculacionView, TelegramGenerarCodigoView
from .views.telegram_webhook_views import telegram_webhook
from .views.n8n_views import N8nResolverAlertaView
from .views.salud_views import SaludView
from .views.panol_views import (
    AnalisisView, AsistenteView, ConteoDelDiaView, FichaTrabajadorView, ImportarView, InicioView, RecepcionDetalleView, RecepcionesView, VerificarComprobanteView,
)

router = DefaultRouter()

router.register(r"roles", RolViewSet, basename="rol")
router.register(r"usuarios", UsuarioViewSet, basename="usuario")
router.register(r"trabajadores", TrabajadorViewSet, basename="trabajador")
router.register(r"inventario", InventarioViewSet, basename="inventario")
router.register(r"alertas", AlertaViewSet, basename="alerta")
router.register(r"bodegas", BodegaViewSet, basename="bodega")
router.register(r"movimientos", MovimientoInventarioViewSet, basename="movimiento")
router.register(r"entregas-epp", EntregaEPPViewSet, basename="entrega-epp")
router.register(r"detalles-entrega-epp", DetalleEntregaEPPViewSet, basename="detalle-entrega-epp")
router.register(r"unidades-activo", UnidadActivoViewSet, basename="unidad-activo")
router.register(r"auditorias-inventario", AuditoriaInventarioViewSet, basename="auditoria-inventario")

urlpatterns = [
    path("trabajadores/<int:pk>/ficha/", FichaTrabajadorView.as_view(), name="ficha_trabajador"),
    path("", include(router.urls)),
    path("inicio/", InicioView.as_view(), name="inicio"),
    path("inicio/analisis/", AnalisisView.as_view(), name="inicio_analisis"),
    path("asistente/", AsistenteView.as_view(), name="asistente"),
    path("importar/trabajadores/", ImportarView.as_view(), {"tipo": "trabajadores"}, name="importar_trabajadores"),
    path("importar/productos/", ImportarView.as_view(), {"tipo": "productos"}, name="importar_productos"),
    path("recepciones/", RecepcionesView.as_view(), name="recepciones"),
    path("recepciones/<int:pk>/", RecepcionDetalleView.as_view(), name="recepcion_detalle"),
    path("conteo-del-dia/", ConteoDelDiaView.as_view(), name="conteo_del_dia"),
    path("verificar/<int:pk>/<str:huella>/", VerificarComprobanteView.as_view(), name="verificar_comprobante"),
    path("salud/", SaludView.as_view(), name="salud"),
    path("dashboard/resumen/", DashboardResumenView.as_view(), name="dashboard_resumen"),
    path("dashboard/operativo/", DashboardOperativoView.as_view(), name="dashboard_operativo"),
    path("dashboard/duracion-stock/", DuracionStockView.as_view(), name="dashboard_duracion_stock"),
    path("dashboard/ml-avanzado/", MLAnalyticsView.as_view(), name="dashboard_ml_avanzado"),
    path("dashboard/ml-busqueda/", MLBusquedaView.as_view(), name="dashboard_ml_busqueda"),
    path("reportes/epp-por-turno/", ReporteEppPorTurnoView.as_view(), name="reporte_epp_por_turno"),
    path("reportes/prestamos-pendientes/", ReportePrestamosPendientesView.as_view(), name="reporte_prestamos_pendientes"),
    path("register/", RegistroConInvitacionView.as_view(), name="register"),
    path("me/", MeView.as_view(), name="me"),
    path("password-reset/", PasswordResetRequestView.as_view(), name="password_reset"),
    path("password-reset-confirm/", PasswordResetConfirmView.as_view(), name="password_reset_confirm"),
    path("telegram/estado/", TelegramEstadoVinculacionView.as_view(), name="telegram_estado"),
    path("telegram/generar-codigo/", TelegramGenerarCodigoView.as_view(), name="telegram_generar_codigo"),
    path("telegram/webhook/<str:secreto>/", telegram_webhook, name="telegram_webhook"),
    path("integraciones/n8n/alertas/<int:alerta_id>/resolver/", N8nResolverAlertaView.as_view(), name="n8n_resolver_alerta"),
]