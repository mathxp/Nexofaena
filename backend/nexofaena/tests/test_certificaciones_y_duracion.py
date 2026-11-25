from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from nexofaena.models.alerta import Alerta, TipoAlerta
from nexofaena.models.certificacion import CertificacionTrabajador
from nexofaena.services.certificacion_service import CertificacionService
from nexofaena.services.dashboard_service import DashboardService
from nexofaena.services.ml_service import MLService
from nexofaena.tests.base import crear_trabajador, crear_usuario


def producto(stock_reposicion=7):
    bodega = SimpleNamespace(nombre="Bodega Central")
    return SimpleNamespace(id=1, nombre="Casco", codigo="RM-0001", bodega=bodega, tiempo_reposicion_dias=stock_reposicion)


class DuracionStockTests(SimpleTestCase):
    HOY = date(2026, 11, 24)

    def test_dias_y_fecha_de_agotamiento(self):
        fila = MLService._duracion_producto(producto(), 26, 2.0, self.HOY, "Random Forest")

        self.assertEqual(fila["dias_restantes"], 13)
        self.assertEqual(fila["fecha_agotamiento"], "2026-12-07")
        self.assertEqual(fila["consumo_semanal"], 14)
        self.assertEqual(fila["estado"], "pronto")  # 13 días: más que la reposición (7), menos que el doble

    def test_estados_segun_el_tiempo_de_reposicion(self):
        self.assertEqual(MLService._duracion_producto(producto(), 10, 2.0, self.HOY, "x")["estado"], "pedir_ya")
        self.assertEqual(MLService._duracion_producto(producto(), 100, 2.0, self.HOY, "x")["estado"], "ok")
        self.assertEqual(MLService._duracion_producto(producto(), 0, 2.0, self.HOY, "x")["estado"], "agotado")

    def test_sin_consumo_no_inventa_dias(self):
        fila = MLService._duracion_producto(producto(), 25, 0, self.HOY, "x")
        self.assertEqual((fila["estado"], fila["dias_restantes"], fila["fecha_agotamiento"]), ("sin_consumo", None, None))


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False)
class CertificacionesTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.force_authenticate(crear_usuario(username="supervisor_cert", rol_nombre="Supervisor"))
        self.trabajador = crear_trabajador(rut="22222222-2", nombres="Ana", apellido_paterno="Rojas", cargo="Soldador")
        self.hoy = timezone.localdate()

    def crear(self, dias, nombre="Trabajo en altura"):
        return self.client.post("/api/certificaciones/", {
            "trabajador": self.trabajador.id, "nombre": nombre,
            "fecha_vencimiento": (self.hoy + timedelta(days=dias)).isoformat(),
        }, format="json")

    def test_por_vencer_genera_una_sola_alerta(self):
        respuesta = self.crear(10)

        self.assertEqual(respuesta.status_code, 201, respuesta.data)
        self.assertEqual(respuesta.data["estado"], "POR_VENCER")
        cert = CertificacionTrabajador.objects.get()
        CertificacionService.verificar(cert)  # repetir no duplica
        alertas = Alerta.objects.filter(certificacion=cert)
        self.assertEqual(alertas.count(), 1)
        self.assertEqual(alertas.get().tipo_alerta, TipoAlerta.CERTIFICACION)
        self.assertIn("Ana Rojas", alertas.get().mensaje)

    def test_vigente_no_genera_alerta(self):
        self.crear(200)
        self.assertFalse(Alerta.objects.exists())

    def test_al_vencer_cierra_la_anterior_y_avisa_de_nuevo(self):
        self.crear(5)
        cert = CertificacionTrabajador.objects.get()
        cert.fecha_vencimiento = self.hoy - timedelta(days=1)
        cert.save()

        CertificacionService.verificar(cert)

        self.assertEqual(Alerta.objects.filter(certificacion=cert).count(), 2)
        abierta = Alerta.objects.get(certificacion=cert, leida=False)
        self.assertTrue(abierta.mensaje.startswith("Certificación vencida"))

    def test_renovarla_cierra_sus_alertas(self):
        self.crear(5)
        cert = CertificacionTrabajador.objects.get()

        self.client.patch(f"/api/certificaciones/{cert.id}/", {
            "fecha_vencimiento": (self.hoy + timedelta(days=365)).isoformat(),
        }, format="json")

        self.assertFalse(Alerta.objects.filter(certificacion=cert, leida=False).exists())

    def test_vencimiento_anterior_a_la_emision_se_rechaza(self):
        respuesta = self.client.post("/api/certificaciones/", {
            "trabajador": self.trabajador.id, "nombre": "Rigger",
            "fecha_emision": self.hoy.isoformat(), "fecha_vencimiento": (self.hoy - timedelta(days=3)).isoformat(),
        }, format="json")
        self.assertEqual(respuesta.status_code, 400)

    def test_filtro_por_estado(self):
        self.crear(-3, "Licencia interna")
        self.crear(10, "Inducción")
        self.crear(300, "Primeros auxilios")

        nombres = lambda estado: [c["nombre"] for c in self.client.get(f"/api/certificaciones/?estado={estado}").data]  # noqa: E731
        self.assertEqual(nombres("VENCIDA"), ["Licencia interna"])
        self.assertEqual(nombres("POR_VENCER"), ["Inducción"])
        self.assertEqual(nombres("VIGENTE"), ["Primeros auxilios"])

    def test_el_bodeguero_no_las_gestiona(self):
        self.client.force_authenticate(crear_usuario(username="bodeguero_cert"))
        self.assertEqual(self.client.get("/api/certificaciones/").status_code, 403)

    def test_revision_diaria_sin_cron_corre_una_sola_vez(self):
        CertificacionTrabajador.objects.create(
            trabajador=self.trabajador, nombre="Altura", fecha_vencimiento=self.hoy + timedelta(days=3),
        )

        operativo = DashboardService.obtener_operativo()  # primera visita del día: revisa
        self.assertEqual(Alerta.objects.filter(tipo_alerta=TipoAlerta.CERTIFICACION).count(), 1)
        self.assertEqual(operativo["certificaciones_por_vencer"], 1)
        self.assertEqual(operativo["certificaciones_vencidas"], 0)
        self.assertEqual(CertificacionService.verificar_una_vez_al_dia(), 0, "la segunda vez no hace nada")


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False, DASHBOARD_RECALCULO_EN_SEGUNDO_PLANO=False)
class DuracionStockEndpointTests(TestCase):
    def test_el_bodeguero_ve_los_dias_de_stock(self):
        cache.clear()
        cliente = APIClient()
        cliente.force_authenticate(crear_usuario(username="bodeguero_dur"))

        respuesta = cliente.get("/api/dashboard/duracion-stock/")

        self.assertEqual(respuesta.status_code, 200)
        self.assertIsInstance(respuesta.data, list)
