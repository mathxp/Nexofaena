from datetime import timedelta
from decimal import Decimal

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from nexofaena.models.alerta import Alerta
from nexofaena.models.auditoria_inventario import AuditoriaInventario
from nexofaena.models.entrega import DetalleEntregaEPP, EntregaEPP
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.tests.base import crear_bodega, crear_producto, crear_trabajador, crear_unidad_activo, crear_usuario


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False)
class PanolTests(TestCase):
    def setUp(self):
        self.usuario = crear_usuario(username="bode", rol_nombre="Bodeguero")
        self.client = APIClient()
        self.client.force_authenticate(self.usuario)
        self.bodega = crear_bodega("Bodega Central")
        self.casco = crear_producto(self.bodega, stock=Decimal("10"), vida_util_dias=30)
        self.radio = crear_producto(self.bodega, nombre="Radio", stock=Decimal("3"), es_devolutivo=True)
        self.r1 = crear_unidad_activo(self.radio, "R-1")
        self.trabajador = crear_trabajador(talla_guantes="9")

    def entregar(self, detalles=None, **extra):
        return self.client.post("/api/entregas-epp/", {
            "trabajador": self.trabajador.id, "bodega": self.bodega.id, "firma_base64": "data:image/png;base64,AA",
            "detalles": detalles or [{"inventario": self.casco.id, "cantidad": 1}], **extra,
        }, format="json")

    # --- Entregas sin señal y GPS ---
    def test_sin_senal_conserva_la_hora_real_y_no_se_duplica_al_reenviar(self):
        real = timezone.now() - timedelta(hours=5)
        datos = {"fecha_sin_conexion": real.isoformat(), "clave_cliente": "abc-1"}
        self.assertEqual(self.entregar(**datos).status_code, 201)
        self.assertEqual(self.entregar(**datos).status_code, 200)

        entrega = EntregaEPP.objects.get()
        self.assertEqual(entrega.fecha_entrega, real)
        self.assertIsNotNone(entrega.sincronizada_en)
        self.assertEqual(MovimientoInventario.objects.get().fecha, real)
        self.casco.refresh_from_db()
        self.assertEqual(self.casco.stock_actual, 9)

    def test_no_se_cree_una_hora_futura(self):
        self.entregar(fecha_sin_conexion=(timezone.now() + timedelta(days=2)).isoformat())
        self.assertLessEqual(EntregaEPP.objects.get().fecha_entrega, timezone.now())

    def test_guarda_el_gps_y_una_coordenada_mala_no_impide_entregar(self):
        self.entregar(latitud=-30.2312345678, longitud=-71.08, precision_metros=12.5)
        self.assertEqual(EntregaEPP.objects.get().latitud, Decimal("-30.2312346"))
        self.assertEqual(self.entregar(latitud="x", longitud=1).status_code, 201)

    # --- Préstamos ---
    def prestar(self):
        self.entregar([{"inventario": self.radio.id, "cantidad": 1, "unidad_activo": self.r1.id}])
        return DetalleEntregaEPP.objects.get(unidad_activo=self.r1)

    def test_el_prestamo_vence_al_fin_del_turno_y_aparece_atrasado(self):
        prestamo = self.prestar()
        self.assertIn(timezone.localtime(prestamo.devolver_antes_de).hour, (8, 20))
        DetalleEntregaEPP.objects.update(devolver_antes_de=timezone.now() - timedelta(hours=1))
        inicio = self.client.get("/api/inicio/").data
        self.assertEqual(inicio["prestamos_atrasados"]["cantidad"], 1)
        self.assertEqual(inicio["prestamos_atrasados"]["ejemplo"]["codigo"], "R-1")
        self.assertTrue(self.client.get(f"/api/trabajadores/{self.trabajador.id}/ficha/").data["en_su_poder"][0]["atrasado"])

    def test_perdida_exige_motivo_da_de_baja_y_no_vuelve_al_stock(self):
        ruta = f"/api/detalles-entrega-epp/{self.prestar().id}/devolver/"
        self.assertEqual(self.client.post(ruta, {"estado_devolucion": "PERDIDA"}, format="json").status_code, 400)
        respuesta = self.client.post(ruta, {"estado_devolucion": "PERDIDA", "observacion": "Cayó al chancador"}, format="json")
        self.assertEqual(respuesta.status_code, 200, respuesta.data)
        self.r1.refresh_from_db()
        self.radio.refresh_from_db()
        self.assertEqual((self.r1.estado, self.radio.stock_actual), ("DE_BAJA", 2))
        self.assertTrue(Alerta.objects.filter(mensaje__contains="Cayó al chancador").exists())

    # --- Ficha ---
    def test_la_ficha_avisa_lo_retirado_antes_de_su_vida_util(self):
        self.entregar()
        ficha = self.client.get(f"/api/trabajadores/{self.trabajador.id}/ficha/").data
        self.assertEqual(ficha["recientes"]["Casco de seguridad"], {"hace_dias": 0, "dura_dias": 30})
        self.assertEqual(ficha["trabajador"]["talla_guantes"], "9")

    # --- Recepción ---
    def recibir(self, guia=20, recibida=16, **extra):
        return self.client.post("/api/recepciones/", {
            "bodega": self.bodega.id, "numero_guia": "48213", "proveedor": "Proveedor X",
            "detalles": [{"inventario": self.casco.id, "cantidad_guia": guia, "cantidad_recibida": recibida}], **extra,
        }, format="json")

    def test_recibir_suma_lo_que_llego_y_avisa_lo_que_falto(self):
        self.assertEqual(self.recibir().data["faltantes"], ["4 de Casco de seguridad"])
        self.casco.refresh_from_db()
        self.assertEqual(self.casco.stock_actual, 26)
        self.assertTrue(Alerta.objects.filter(mensaje__contains="48213").exists())
        self.assertEqual(self.recibir().status_code, 400, "la misma guía no entra dos veces")
        self.assertNotIn("foto_guia", self.client.get("/api/recepciones/").data[0])

    def test_recibir_rechaza_una_foto_que_no_es_imagen(self):
        self.assertEqual(self.recibir(foto_guia="data:text/html;base64,AA").status_code, 400)

    # --- Conteo ---
    def test_conteo_a_ciegas_y_la_diferencia_solo_al_final(self):
        ruta = f"/api/conteo-del-dia/?bodega={self.bodega.id}"
        antes = self.client.get(ruta).data
        self.assertEqual([p["nombre"] for p in antes["productos"]], ["Casco de seguridad"], "los préstamos no se cuentan aquí")
        self.assertNotIn("stock", str(antes))
        self.assertIsNone(antes["resultado"])

        datos = {"bodega": self.bodega.id, "inventario": self.casco.id, "cantidad": 8}
        respuesta = self.client.post("/api/conteo-del-dia/", datos, format="json")
        self.assertEqual(respuesta.data, {"success": True})
        self.assertEqual(self.client.post("/api/conteo-del-dia/", datos, format="json").status_code, 400)

        final = self.client.get(ruta).data["resultado"]
        self.assertEqual(final["auditoria"], AuditoriaInventario.objects.get().id)
        resultado = final["filas"][0]
        self.assertEqual((resultado["sistema"], resultado["diferencia"], resultado["valor_clp"]), (10, -2, -2000))
        self.casco.refresh_from_db()
        self.assertEqual(self.casco.stock_actual, 10, "contar no ajusta: lo autoriza un encargado")
        self.assertEqual(AuditoriaInventario.objects.get().estado, "CERRADA")

    # --- Verificación pública ---
    def test_el_qr_verifica_y_una_huella_alterada_no(self):
        datos = self.entregar().data["data"]
        publico = APIClient()
        respuesta = publico.get(f"/api/verificar/{datos['id']}/{datos['huella']}/")
        self.assertEqual(respuesta.status_code, 200)
        self.assertNotIn(self.trabajador.rut, str(respuesta.data), "RUT enmascarado")
        self.assertEqual(publico.get(f"/api/verificar/{datos['id']}/{'0' * 64}/").status_code, 404)

    def test_devolver_no_cambia_la_huella_de_lo_firmado(self):
        prestamo = self.prestar()
        antes = EntregaEPP.objects.get().huella
        self.client.post(f"/api/detalles-entrega-epp/{prestamo.id}/devolver/", {}, format="json")
        self.assertEqual(EntregaEPP.objects.get().huella, antes)

    def test_el_dinero_solo_lo_ve_la_jefatura(self):
        self.assertNotIn("gasto_mes_clp", self.client.get("/api/inicio/").data)
        self.client.force_authenticate(crear_usuario(username="sup", rol_nombre="Supervisor"))
        self.assertIn("gasto_mes_clp", self.client.get("/api/inicio/").data)
