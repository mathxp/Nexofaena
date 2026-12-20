from datetime import date
from types import SimpleNamespace

from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from nexofaena.services.ml_service import MLService
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.tests.base import crear_bodega, crear_producto, crear_usuario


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


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False, DASHBOARD_RECALCULO_EN_SEGUNDO_PLANO=False)
class DuracionStockEndpointTests(TestCase):
    def test_el_bodeguero_ve_los_dias_de_stock(self):
        cache.clear()
        cliente = APIClient()
        cliente.force_authenticate(crear_usuario(username="bodeguero_dur"))

        respuesta = cliente.get("/api/dashboard/duracion-stock/")

        self.assertEqual(respuesta.status_code, 200)
        self.assertIsInstance(respuesta.data, list)


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False)
class PrestamosNoSonConsumoTests(TestCase):
    def test_no_recomienda_comprar_lo_que_se_presta(self):
        bodega = crear_bodega()
        radio = crear_producto(bodega, nombre="Radio", stock=1, es_devolutivo=True)
        casco = crear_producto(bodega, stock=1)
        for producto in (radio, casco):
            MovimientoInventario.objects.create(
                usuario=crear_usuario(username=f"u{producto.id}"), bodega=bodega, inventario=producto,
                tipo_movimiento="SALIDA", cantidad=30, stock_anterior=31, stock_actual=1,
            )
        analitica = MLService.analitica_stock()
        self.assertEqual({d["producto_nombre"] for d in analitica["duracion_stock"]}, {"Casco de seguridad"})
        self.assertNotIn("Radio", str(analitica))

